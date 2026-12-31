/**
 * A note's text as the app works with it (`\n` line endings, no byte-order mark) plus what is
 * needed to write it back exactly as it was. Rewriting a whole file's line endings because one
 * word changed would make every sync a conflict candidate.
 */
const BOM = '\uFEFF';

/** Null when the file isn't valid UTF-8; editing it would destroy the original bytes. */
export function decode(bytes) {
    let raw;
    try {
        raw = new TextDecoder('utf-8', {fatal: true, ignoreBOM: true}).decode(bytes);
    } catch {
        return null;
    }
    const bom = raw.startsWith(BOM);
    if (bom)
        raw = raw.slice(1);
    const crlfCount = raw.split('\r\n').length - 1;
    // Files with mixed endings are left untouched: only a uniform file can be restored.
    const crlf = crlfCount > 0 && crlfCount === raw.split('\n').length - 1;
    return {text: crlf ? raw.replaceAll('\r\n', '\n') : raw, crlf, bom};
}

/** The bytes for [text], in the style of the file that [like] was decoded from. */
export function encode(text, like = {crlf: false, bom: false}) {
    const body = like.crlf ? text.replaceAll('\r\n', '\n').replaceAll('\n', '\r\n') : text;
    return new TextEncoder().encode(like.bom ? BOM + body : body);
}
