import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Names from './core/noteNames.js';
import {isCancelled, Vault} from './core/vault.js';
import {wrappingLabel} from './noteRows.js';

/** More rows would take a moment to build, and typing finds the others. */
const MAX_ROWS = 100;

/** All notes in the folder, the latest first, with a field to find one by its name. [onChoose] gets a path. */
export const NoteChooser = GObject.registerClass(
class PoaNoteChooser extends St.BoxLayout {
    #onChoose;
    #entry;
    #rows;
    #paths = [];
    #current = '';
    #loading = null;

    constructor(onChoose) {
        super({x_expand: true, visible: false});
        this.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this.#onChoose = onChoose;

        this.#entry = new St.Entry({hint_text: 'Find note', style_class: 'poa-entry', can_focus: true, x_expand: true});
        this.#entry.clutter_text.connect('text-changed', () => this.#show());
        this.#entry.clutter_text.connect('activate', () => {
            const [first] = this.#matches();
            if (first)
                this.#onChoose(first);
        });
        this.#rows = new St.BoxLayout({style_class: 'poa-rows', x_expand: true});
        this.#rows.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        this.add_child(this.#entry);
        this.add_child(new St.ScrollView({
            child: this.#rows,
            style_class: 'poa-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
        }));
        this.connect('destroy', () => this.#loading?.cancel());
    }

    /** Shows the notes in [folder]. [current] is the path of the one that is chosen now. */
    async open(folder, current) {
        this.#current = current;
        this.#paths = [];
        this.#entry.text = '';
        this.#rows.destroy_all_children();
        this.show();
        this.#entry.grab_key_focus();

        this.#loading?.cancel();
        const loading = this.#loading = new Gio.Cancellable();
        try {
            const notes = await new Vault(folder).entries(loading);
            if (loading.is_cancelled())
                return;
            this.#paths = notes.sort((a, b) => b.modified - a.modified || a.path.localeCompare(b.path)).map(({path}) => path);
            this.#show();
        } catch (error) {
            if (!loading.is_cancelled() && !isCancelled(error))
                this.#say(error.message);
        }
    }

    close() {
        this.#loading?.cancel();
        this.hide();
    }

    #matches() {
        const words = this.#entry.text.toLowerCase().split(/\s+/).filter(Boolean);
        return this.#paths.filter(path => words.every(word => path.toLowerCase().includes(word)));
    }

    #say(text) {
        this.#rows.destroy_all_children();
        this.#rows.add_child(wrappingLabel({text, style_class: 'poa-row'}));
    }

    #show() {
        if (!this.#paths.length && !this.#entry.text)
            return;
        const paths = this.#matches();
        if (!paths.length) {
            this.#say('No note has that name');
            return;
        }
        this.#rows.destroy_all_children();
        for (const path of paths.slice(0, MAX_ROWS))
            this.#rows.add_child(this.#buildRow(path));
        if (paths.length > MAX_ROWS)
            this.#rows.add_child(wrappingLabel({text: 'Type to find older notes', style_class: 'poa-row'}));
    }

    #buildRow(path) {
        const label = (text, params) => {
            const it = new St.Label({text, y_align: Clutter.ActorAlign.CENTER, ...params});
            it.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            return it;
        };
        const box = new St.BoxLayout({style_class: 'poa-item', x_expand: true});
        box.add_child(label(Names.title(path), {x_expand: true}));
        if (Names.folder(path))
            box.add_child(label(Names.folder(path), {opacity: 150}));
        if (path === this.#current)
            box.add_child(new St.Icon({icon_name: 'object-select-symbolic', style_class: 'popup-menu-icon'}));
        const button = new St.Button({child: box, style_class: 'poa-row poa-choice', can_focus: true, x_expand: true, accessible_name: Names.title(path)});
        button.connect('clicked', () => this.#onChoose(path));
        return button;
    }
});
