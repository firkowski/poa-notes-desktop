/** File naming rules that work on Android, Linux and inside Obsidian links. */

export const EXTENSION = '.md';
const MAX_BYTES = 180;
const forbidden = /[\\/:*?"<>|#^[\]\p{Cc}]/gu;
const syncConflict = /\.sync-conflict-\d{8}-\d{6}(-[A-Z0-9]{7})?/;

const byteLength = text => new TextEncoder().encode(text).length;
const hasExtension = name => name.toLowerCase().endsWith(EXTENSION);

/** Turns whatever was typed into a safe file name without extension, or null if nothing is left. */
export function sanitize(title) {
    let name = title.replace(forbidden, ' ').replace(/\s+/g, ' ')
        .trim().replace(/^\.+/, '').replace(/[. ]+$/, '').trim();
    if (byteLength(name) > MAX_BYTES) {
        const characters = [...name];
        while (byteLength(characters.join('')) > MAX_BYTES)
            characters.pop();
        name = characters.join('');
    }
    return name.trim() || null;
}

/** Adds " 2", " 3"… until the name is free. Case-insensitive, as Android's storage is. */
export function unique(name, existing) {
    const taken = new Set([...existing].map(it => it.toLowerCase()));
    const isTaken = candidate => taken.has((candidate + EXTENSION).toLowerCase());
    if (!isTaken(name))
        return name;
    let n = 2;
    while (isTaken(`${name} ${n}`))
        n++;
    return `${name} ${n}`;
}

export const isNote = fileName => !fileName.startsWith('.') && hasExtension(fileName);

export const isSyncConflict = fileName => syncConflict.test(fileName);

export function title(path) {
    const file = path.slice(path.lastIndexOf('/') + 1);
    const bare = hasExtension(file) ? file.slice(0, -EXTENSION.length) : file;
    return bare.replace(new RegExp(syncConflict, 'g'), '');
}

export const folder = path => path.slice(0, Math.max(0, path.lastIndexOf('/')));

export const join = (parent, file) => parent ? `${parent}/${file}` : file;
