/**
 * The folder of notes on disk. The files are the only source of truth: there is no database to drift
 * out of step with what Syncthing delivers. Notes are addressed by path relative to the folder
 * ("Lists/Shopping.md"), the same identity Syncthing, Obsidian and the Android app use.
 *
 * Nothing here blocks, because waiting for a disk inside GNOME Shell would freeze the whole desktop.
 */
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Names from './noteNames.js';
import {decode, encode} from './noteText.js';

Gio._promisify(Gio.File.prototype, 'query_info_async');
Gio._promisify(Gio.File.prototype, 'load_contents_async');
Gio._promisify(Gio.File.prototype, 'replace_contents_bytes_async', 'replace_contents_finish');
Gio._promisify(Gio.File.prototype, 'replace_async');
Gio._promisify(Gio.OutputStream.prototype, 'close_async');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async');

const MAX_BYTES = 1_000_000;
const ATTEMPTS = 5;
const SETTLE_MS = 100;

const PROBLEMS = {
    unavailable: 'Can’t reach the notes folder',
    missing: 'This note was moved, renamed or deleted',
    notText: 'This file isn’t plain text, so it can’t be shown',
    tooLarge: 'This note is too large to show',
};

/** A note that can't be shown, with a `message` made for people. `kind` is a key of PROBLEMS. */
export class NoteProblem extends Error {
    constructor(kind) {
        super(PROBLEMS[kind]);
        this.kind = kind;
    }
}

export const isError = (error, code) => error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, code);
export const isCancelled = error => isError(error, Gio.IOErrorEnum.CANCELLED);

let lastChange = Promise.resolve();

/** Changes wait for each other, so two quick ticks can't overwrite one another. */
export function inTurn(change) {
    const result = lastChange.then(change);
    lastChange = result.catch(() => {});
    return result;
}

/** Runs [change] again if the file it was based on turned out to be outdated when it was written. */
export async function whileOutdated(change) {
    for (let attempt = 1; ; attempt++) {
        try {
            return await change();
        } catch (error) {
            if (attempt === ATTEMPTS || !isError(error, Gio.IOErrorEnum.WRONG_ETAG))
                throw error;
        }
    }
}

export class Vault {
    #root;

    constructor(folder) {
        this.#root = Gio.File.new_for_path(folder);
    }

    file(path) {
        return this.#root.resolve_relative_path(path);
    }

    /** The note's text, plus what [write] needs. Throws a [NoteProblem] if there is nothing to show. */
    async load(path, cancellable = null) {
        const file = this.file(path);
        try {
            const info = await file.query_info_async('standard::size,standard::type',
                Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable);
            if (info.get_file_type() === Gio.FileType.DIRECTORY)
                throw new NoteProblem('missing');
            if (info.get_size() > MAX_BYTES)
                throw new NoteProblem('tooLarge');
            const [bytes, etag] = await file.load_contents_async(cancellable);
            const note = decode(bytes);
            if (!note)
                throw new NoteProblem('notText');
            return {...note, etag};
        } catch (error) {
            if (isError(error, Gio.IOErrorEnum.NOT_FOUND))
                throw new NoteProblem(await this.isAvailable() ? 'missing' : 'unavailable');
            throw error;
        }
    }

    async isAvailable() {
        try {
            const info = await this.#root.query_info_async('standard::type',
                Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, null);
            return info.get_file_type() === Gio.FileType.DIRECTORY;
        } catch {
            return false;
        }
    }

    /**
     * Changes a note with [edit], which gets the current text and returns the new one, or null to
     * leave the note alone. Returns what [edit] did. If the file changes in the meantime, [edit] is
     * asked again with the new text, so nothing that Syncthing delivers is overwritten.
     */
    change(path, edit) {
        return inTurn(() => whileOutdated(async () => {
            const note = await this.load(path);
            const text = edit(note.text);
            if (text !== null && text !== note.text)
                await this.write(path, encode(text, note), note.etag);
            return text;
        }));
    }

    /** Swaps in a finished file, so that neither a crash nor Syncthing ever sees half a note. */
    async write(path, bytes, etag) {
        const file = this.file(path);
        if (bytes.length) {
            await file.replace_contents_bytes_async(new GLib.Bytes(bytes), etag, false, Gio.FileCreateFlags.NONE, null);
            return;
        }
        // GIO never answers when it is asked to write nothing, and everything after it would wait forever.
        const stream = await file.replace_async(etag, false, Gio.FileCreateFlags.NONE, GLib.PRIORITY_DEFAULT, null);
        await stream.close_async(GLib.PRIORITY_DEFAULT, null);
    }

    /** The paths of all notes, in alphabetical order. */
    async list(cancellable = null) {
        const notes = await this.entries(cancellable);
        return notes.map(({path}) => path).sort((a, b) => a.localeCompare(b));
    }

    /** All notes as `{path, modified}`, in no particular order. */
    async entries(cancellable = null) {
        const notes = [];
        const folders = [''];
        while (folders.length) {
            const folder = folders.pop();
            let entries;
            try {
                entries = await this.#children(folder, cancellable);
            } catch (error) {
                if (isCancelled(error))
                    throw error;
                if (!folder)
                    throw new NoteProblem('unavailable');
                continue; // Removed while we were listing.
            }
            for (const info of entries) {
                const name = info.get_name();
                if (name.startsWith('.'))
                    continue; // .obsidian, .trash, .stfolder, .stversions, .git
                const path = Names.join(folder, name);
                if (info.get_file_type() !== Gio.FileType.DIRECTORY) {
                    if (Names.isNote(name))
                        notes.push({path, modified: info.get_attribute_uint64('time::modified')});
                } else if (!info.get_is_symlink()) {
                    folders.push(path);
                }
            }
        }
        return notes;
    }

    async #children(folder, cancellable) {
        const entries = await this.file(folder).enumerate_children_async(
            'standard::name,standard::type,standard::is-symlink,time::modified',
            Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable);
        const all = [];
        while (true) {
            const some = await entries.next_files_async(100, GLib.PRIORITY_DEFAULT, cancellable);
            if (!some.length)
                return all;
            all.push(...some);
        }
    }

    /** Calls [onChange] soon after the note's file changed in any way. Returns a function that stops it. */
    watch(path, onChange) {
        const monitor = this.file(path).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        let timer = 0;
        const handler = monitor.connect('changed', () => {
            // A single save causes several events.
            timer ||= GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_MS, () => {
                timer = 0;
                onChange();
                return GLib.SOURCE_REMOVE;
            });
        });
        return () => {
            monitor.disconnect(handler);
            monitor.cancel();
            if (timer)
                GLib.source_remove(timer);
        };
    }
}
