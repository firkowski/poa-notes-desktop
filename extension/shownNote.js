import Gio from 'gi://Gio';

import * as Editing from './core/editing.js';
import {parse} from './core/markdown.js';
import {merge} from './core/merge.js';
import * as Names from './core/noteNames.js';
import {isCancelled, NoteProblem, Vault} from './core/vault.js';

/** As on Android. More would make GNOME Shell sluggish, and nobody reads that much in a menu. */
const MAX_ROWS = 250;
const MAX_CHARACTERS = 30_000;

/**
 * The note that one of the settings points at, kept up to date with its file. Calls [onChange] with
 * this object whenever there is something new to show: `title`, and either `rows` or a `message`.
 */
export class ShownNote {
    title = '';
    rows = [];
    message = '';

    /** Whether the message can be dealt with in the settings. */
    needsSetup = false;

    #settings;
    #key;
    #onChange;
    #handlers;
    #vault = null;
    #path = '';
    #text = '';
    #stopWatching = null;
    #loading = null;

    constructor(settings, key, onChange) {
        this.#settings = settings;
        this.#key = key;
        this.#onChange = onChange;
        this.#handlers = [
            settings.connect('changed::folder', () => this.#attach()),
            settings.connect(`changed::${key}`, () => this.#attach()),
            settings.connect('changed::hide-done', () => this.#show(this.#text)),
        ];
        this.#attach();
    }

    destroy() {
        this.#handlers.forEach(id => this.#settings.disconnect(id));
        this.#detach();
        this.#onChange = () => {};
    }

    /** The note's file, or null if none is chosen. */
    get file() {
        return this.#vault?.file(this.#path) ?? null;
    }

    /** False if the task isn't there any more. */
    async tick(row) {
        return this.#change(text => Editing.toggleTaskLine(text, row.line, row.source));
    }

    async add(title) {
        return this.#change(text => Editing.addTask(text, title));
    }

    /**
     * Deletes a task. Returns a function that brings it back, also if the note has changed since, or
     * null if the task isn't there any more. That function returns false if it can't be done.
     */
    async remove(row) {
        const vault = this.#vault;
        let before;
        let after;
        const removed = await this.#change(text => {
            before = text;
            return (after = Editing.removeTask(text, row.line, row.source));
        });
        const undo = async () => vault === this.#vault && this.#change(text => merge(after, before, text));
        return removed ? undo : null;
    }

    async #change(edit) {
        const vault = this.#vault;
        const text = await vault.change(this.#path, edit);
        if (vault === this.#vault)
            await this.#load();
        return text !== null;
    }

    #detach() {
        this.#stopWatching?.();
        this.#stopWatching = null;
        this.#loading?.cancel();
        this.#loading = null;
        this.#vault = null;
    }

    #attach() {
        this.#detach();
        const folder = this.#settings.get_string('folder');
        this.#path = this.#settings.get_string(this.#key);
        this.title = Names.title(this.#path);
        if (!folder || !this.#path) {
            this.title = 'Poa Notes';
            this.#showMessage(folder ? 'Choose a note to show here' : 'Choose your notes folder to get started', true);
            return;
        }
        this.#vault = new Vault(folder);
        this.#stopWatching = this.#vault.watch(this.#path, () => this.#load());
        this.#load();
    }

    async #load() {
        this.#loading?.cancel();
        const loading = this.#loading = new Gio.Cancellable();
        try {
            const {text} = await this.#vault.load(this.#path, loading);
            if (!loading.is_cancelled())
                this.#show(text);
        } catch (error) {
            if (loading.is_cancelled() || isCancelled(error))
                return;
            if (!(error instanceof NoteProblem))
                console.error(error);
            this.#showMessage(error.message, error instanceof NoteProblem);
        }
    }

    #show(text) {
        if (!this.#vault)
            return;
        this.#text = text;
        const hideDone = this.#settings.get_boolean('hide-done');
        const rows = [];
        let characters = 0;
        for (const row of parse(text, MAX_ROWS + 1)) {
            if (hideDone && row.type === 'task' && row.checked)
                continue;
            characters += row.text.length;
            if (rows.length === MAX_ROWS || characters > MAX_CHARACTERS) {
                rows.push({type: 'more', text: 'Open the note to see the rest…', spans: [], level: 0});
                break;
            }
            rows.push(row);
        }
        if (rows.length) {
            this.rows = rows;
            this.message = '';
            this.needsSetup = false;
            this.#onChange(this);
        } else {
            this.#showMessage(text.trim() ? 'All done' : 'Nothing written yet', false);
        }
    }

    #showMessage(message, needsSetup) {
        this.rows = [];
        this.message = message;
        this.needsSetup = needsSetup;
        this.#onChange(this);
    }
}
