import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {planSave} from './core/merge.js';
import * as Names from './core/noteNames.js';
import {encode} from './core/noteText.js';
import {inTurn, isError, NoteProblem, Vault, whileOutdated} from './core/vault.js';

Gio._promisify(Gio.File.prototype, 'create_async');
Gio._promisify(Gio.File.prototype, 'set_display_name_async');
Gio._promisify(Gio.OutputStream.prototype, 'close_async');

const TRASH = '.trash';

/** Everything the app does with notes beyond reading and ticking. */
export class Notes extends Vault {
    #searchable = new Map();

    /**
     * Brings the file and the editor together. [base] is the text both sides last agreed on, [mine]
     * what the editor holds now. Also used with no local changes, to pick up new text from disk.
     *
     * The result's `text` is what the file now holds. `conflictCopy` is the path of the other
     * version if both changed the same lines, and `gone` is set if the note was deleted elsewhere.
     */
    sync(path, base, mine) {
        return inTurn(() => whileOutdated(async () => {
            const disk = await this.#loadIfThere(path);
            const plan = planSave(base, mine, disk?.text ?? null);
            switch (plan.kind) {
            case 'gone':
                return {text: mine, gone: true};
            case 'nothing':
                return {text: plan.text};
            case 'write':
                if (disk)
                    await this.write(path, encode(plan.text, disk), disk.etag);
                else
                    await this.#create(path, encode(plan.text));
                return {text: plan.text};
            case 'keepBoth': {
                // The other device's version is made safe first, only then is it replaced.
                const stamp = GLib.DateTime.new_now_local().format('%Y-%m-%d %H%M');
                const conflictCopy = await this.#createFree(Names.folder(path),
                    `${Names.title(path)} (conflict ${stamp})`, encode(plan.theirs, disk));
                await this.write(path, encode(plan.text, disk), disk.etag);
                return {text: plan.text, conflictCopy};
            }
            }
        }));
    }

    async #loadIfThere(path) {
        try {
            return await this.load(path);
        } catch (error) {
            if (error instanceof NoteProblem && error.kind === 'missing')
                return null;
            throw error;
        }
    }

    /** Creates a note and returns its path; an existing one is never overwritten. */
    create(folder, title, text = '') {
        return inTurn(() => this.#createFree(folder, Names.sanitize(title) ?? 'Untitled', encode(text)));
    }

    async #createFree(folder, title, bytes) {
        const path = await this.#freePath(folder, title);
        await this.#create(path, bytes);
        return path;
    }

    async #create(path, bytes) {
        GLib.mkdir_with_parents(this.file(path).get_parent().get_path(), 0o755);
        const stream = await this.file(path).create_async(Gio.FileCreateFlags.NONE, GLib.PRIORITY_DEFAULT, null);
        await stream.close_async(GLib.PRIORITY_DEFAULT, null);
        // Not into the stream: GJS frees the bytes of write_all_async before they are written.
        if (bytes.length)
            await this.write(path, bytes, null);
    }

    async #freePath(folder, title) {
        return Names.join(folder, Names.unique(title, await this.#names(folder)) + Names.EXTENSION);
    }

    async #names(folder) {
        try {
            const files = this.file(folder).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            return [...files].map(info => info.get_name());
        } catch (error) {
            if (isError(error, Gio.IOErrorEnum.NOT_FOUND))
                return [];
            throw error;
        }
    }

    /** Returns the new path, or null if another note already has that name. */
    rename(path, title) {
        return inTurn(async () => {
            const name = Names.sanitize(title) + Names.EXTENSION;
            const current = path.slice(path.lastIndexOf('/') + 1);
            if (name === current)
                return path;
            const folder = Names.folder(path);
            // Two names that differ only in case would be the same file on the phone.
            const others = (await this.#names(folder)).filter(it => it !== current);
            if (others.some(it => it.toLowerCase() === name.toLowerCase()))
                return null;
            await this.file(path).set_display_name_async(name, GLib.PRIORITY_DEFAULT, null);
            return Names.join(folder, name);
        });
    }

    /** Moves the note to `.trash`, where Obsidian keeps deleted notes too. Returns where it is now. */
    trash(path) {
        return inTurn(async () => {
            const to = await this.#freePath(TRASH, Names.title(path));
            this.#move(path, to);
            return to;
        });
    }

    /** Takes a note back out of the trash. Returns its path, which is new if the old one is taken. */
    restore(trashed, path) {
        return inTurn(async () => {
            const to = await this.#freePath(Names.folder(path), Names.title(path));
            this.#move(trashed, to);
            return to;
        });
    }

    #move(from, to) {
        GLib.mkdir_with_parents(this.file(to).get_parent().get_path(), 0o755);
        this.file(from).move(this.file(to), Gio.FileCopyFlags.NOFOLLOW_SYMLINKS, null, null);
    }

    /**
     * The [entries] that have all words of [query] in their title or text, with a `snippet`. Title
     * matches come first. Null if [cancellable] was cancelled.
     */
    async search(query, entries, cancellable) {
        const words = query.toLowerCase().split(/\s+/).filter(Boolean);
        const inTitle = [];
        const inText = [];
        for (const entry of entries) {
            const title = Names.title(entry.path).toLowerCase();
            const text = await this.#searchableText(entry);
            if (cancellable.is_cancelled())
                return null;
            const lower = text.toLowerCase();
            if (!words.every(word => title.includes(word) || lower.includes(word)))
                continue;
            const found = words.map(word => lower.indexOf(word)).filter(at => at >= 0);
            const from = Math.max(0, Math.min(...found, text.length) - 30);
            const snippet = found.length ? text.slice(from, from + 140).replace(/\s+/g, ' ').trim() : '';
            const hit = {...entry, snippet: from > 0 && snippet ? `…${snippet}` : snippet};
            (words.every(word => title.includes(word)) ? inTitle : inText).push(hit);
        }
        return [...inTitle, ...inText];
    }

    async #searchableText({path, modified}) {
        const known = this.#searchable.get(path);
        if (known?.modified === modified)
            return known.text;
        let text = '';
        try {
            ({text} = await this.load(path));
        } catch (error) {
            if (!(error instanceof NoteProblem))
                console.warn(`Could not search ${path}: ${error.message}`);
        }
        this.#searchable.set(path, {modified, text});
        return text;
    }
}
