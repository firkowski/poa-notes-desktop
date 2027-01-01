import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {isRule, webLinks} from './core/markdown.js';
import {toPoints} from './offsets.js';

/** Beyond this, styling everything would make typing noticeably slow. */
const MAX_LINE = 5000;

/** Pango draws fully transparent text as if it were opaque. */
const HIDDEN = 'rgba(128, 128, 128, 0.005)';

const HEADING = /^ {0,3}(#{1,6})\s/;
const MARKER = /^\s*((?:[-*+]|\d+[.)])(?:\s+(\[.\]))?)\s/u;
const QUOTE = /^ {0,3}>/;
const FENCE = /^\s*(?:```|~~~)/;

const INLINE = [
    [/(\*\*|__)(?=\S)[^*_]+?(?<=\S)\1/g, 'bold'],
    [/(?<![*\w])\*(?=[^\s*])[^*]+?(?<=[^\s*])\*(?!\*)|(?<![_\w])_(?=[^\s_])[^_]+?(?<=[^\s_])_(?![_\w])/g, 'italic'],
    [/~~(?=\S)[^~]+?(?<=\S)~~/g, 'strike'],
    [/==(?=\S)[^=]+?(?<=\S)==/g, 'highlight'],
    [/`[^`]+`/g, 'code'],
    [/!?\[\[[^[\]]+\]\]|\[[^[\]]*\]\([^()\s]+\)/g, 'accent'],
    [/(?<!\S)#(?=[\p{L}\p{N}_/-]*[^\d\s])[\p{L}\p{N}_/-]+/gu, 'accent'],
];

/**
 * What is drawn in place of the beginning of [line]: a box for a task such as `- [ ] `, or a dot for
 * a bullet such as `- `. `start` and `end` say which characters that covers. Null if there is none.
 */
export function findMarker(line) {
    const match = isRule(line) ? null : MARKER.exec(line);
    if (!match)
        return null;
    const [all, mark, box] = match;
    const numbered = /^\d/.test(mark);
    if (numbered && !box)
        return null;
    // A box stands in for the bullet too, but a number stays readable beside it.
    const start = numbered ? all.lastIndexOf(box) : all.indexOf(mark);
    return {start, end: all.length, type: numbered ? 'numberedBox' : box ? 'box' : 'dot', checked: !!box && box[1].trim() !== ''};
}

/** Styles Markdown source as it is typed, leaving every character in place. */
export class Highlighter {
    #buffer;
    #tags;

    constructor(buffer) {
        this.#buffer = buffer;
        const tag = properties => {
            const it = new Gtk.TextTag(properties);
            buffer.tag_table.add(it);
            return it;
        };
        // Later ones win where two disagree.
        this.#tags = {
            faint: tag({}),
            accent: tag({}),
            link: tag({underline: Pango.Underline.SINGLE}),
            code: tag({family: 'monospace'}),
            highlight: tag({}),
            bold: tag({weight: Pango.Weight.BOLD}),
            italic: tag({style: Pango.Style.ITALIC}),
            strike: tag({strikethrough: true}),
            heading1: tag({scale: 1.4}),
            heading2: tag({scale: 1.25}),
            heading3: tag({scale: 1.12}),
            // Hidden below what is drawn there, and equally wide whether it is `[ ]` or `[x]`. The
            // sizes make room for the box: `- [ ]` has more characters than the `[ ]` after a number.
            box: tag({family: 'monospace', scale: 0.42, foreground: HIDDEN}),
            numberedBox: tag({family: 'monospace', scale: 0.7, foreground: HIDDEN}),
            dot: tag({family: 'monospace', foreground: HIDDEN}),
        };
    }

    /** [text] and [accent] are colors of the current theme. */
    setColors(text, accent) {
        const faded = (color, alpha) => {
            const copy = color.copy();
            copy.alpha *= alpha;
            return copy;
        };
        this.#tags.faint.foreground_rgba = faded(text, 0.6);
        this.#tags.accent.foreground_rgba = accent;
        this.#tags.link.foreground_rgba = accent;
        this.#tags.code.background_rgba = faded(text, 0.08);
        this.#tags.highlight.background = 'rgba(245, 197, 66, 0.33)';
    }

    /** Whether a marker is drawn at [iter]. Inside code, for example, none is. */
    hasMarker(iter) {
        return ['box', 'numberedBox', 'dot'].some(it => iter.has_tag(this.#tags[it]));
    }

    /** Whether what is at [iter] can be clicked to open it in the browser. */
    hasLink(iter) {
        return iter.has_tag(this.#tags.link);
    }

    /** Restyles the lines of [text] that [start] to [end] touches. */
    highlight(text, start = 0, end = text.length) {
        const from = start <= 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
        const nextBreak = text.indexOf('\n', end);
        const to = nextBreak < 0 ? text.length : nextBreak;
        const iter = point => this.#buffer.get_iter_at_offset(point);

        let point = toPoints(text, from);
        const lines = text.slice(from, to).split('\n');
        this.#buffer.remove_all_tags(iter(point), iter(point + toPoints(text.slice(from, to))));
        let fenced = text.slice(0, from).split('\n').filter(line => FENCE.test(line)).length % 2 === 1;
        for (const line of lines) {
            const add = (tag, first = 0, last = line.length) => {
                if (last > first)
                    this.#buffer.apply_tag(this.#tags[tag], iter(point + toPoints(line, first)), iter(point + toPoints(line, last)));
            };
            const isFence = FENCE.test(line);
            if (fenced || isFence)
                add('code');
            else if (line.length <= MAX_LINE)
                this.#highlightLine(line, add);
            if (isFence)
                fenced = !fenced;
            point += toPoints(line) + 1;
        }
    }

    #highlightLine(line, add) {
        const heading = HEADING.exec(line);
        if (heading) {
            add('bold');
            if (heading[1].length <= 3)
                add(`heading${heading[1].length}`);
            add('faint', heading[0].length - 1 - heading[1].length, heading[0].length);
        }
        const item = isRule(line) ? null : MARKER.exec(line);
        if (item)
            add('accent', item[0].indexOf(item[1]), item[0].length);
        const marker = findMarker(line);
        if (marker) {
            // The space at the end keeps its size, and with it the height of a line without text.
            add(marker.type, marker.start, marker.end - 1);
            if (marker.checked) {
                add('faint', marker.end);
                add('strike', marker.end);
            }
        }
        if (QUOTE.test(line) || isRule(line))
            add('faint');
        for (const [pattern, tag] of INLINE) {
            for (const match of line.matchAll(pattern))
                add(tag, match.index, match.index + match[0].length);
        }
        for (const {start, end} of webLinks(line))
            add('link', start, end);
    }
}
