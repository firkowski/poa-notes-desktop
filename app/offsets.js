/**
 * JavaScript counts an emoji as two characters, GTK as one. Texts are handled the JavaScript way
 * everywhere, and only positions that go to or come from GTK ("points") are converted.
 */
const PAIR = /[\uD800-\uDBFF][\uDC00-\uDFFF]/g;

export function toPoints(text, index = text.length) {
    const before = index >= text.length ? text : text.slice(0, index);
    return before.length - (before.match(PAIR)?.length ?? 0);
}

export function fromPoints(text, point) {
    let index = point;
    for (const pair of text.matchAll(PAIR)) {
        if (pair.index >= index)
            break;
        index++;
    }
    return index;
}
