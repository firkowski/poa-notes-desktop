import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {isRule} from './core/markdown.js';
import {toPoints} from './offsets.js';

/** Beyond this, styling everything would make typing noticeably slow. */
const MAX_LINE = 5000;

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
    [/!?\[\[[^[\]]+\]\]|\[[^[\]]*\]\([^()\s]+\)|https?:\/\/\S+/g, 'accent'],
    [/(?<!\S)#(?=[\p{L}\p{N}_/-]*[^\d\s])[\p{L}\p{N}_/-]+/gu, 'accent'],
];

/** Where the box of the task on [line] is, as `{start, end, checked}`, or null. */
export function findBox(line) {
    const marker = isRule(line) ? null : MARKER.exec(`${line} `);
    if (!marker?.[2])
        return null;
    const start = marker[0].lastIndexOf(marker[2]);
    return {start, end: start + marker[2].length, checked: marker[2][1].trim() !== ''};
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
            code: tag({family: 'monospace'}),
            highlight: tag({}),
            bold: tag({weight: Pango.Weight.BOLD}),
            italic: tag({style: Pango.Style.ITALIC}),
            strike: tag({strikethrough: true}),
            heading1: tag({scale: 1.4}),
            heading2: tag({scale: 1.25}),
            heading3: tag({scale: 1.12}),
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
        this.#tags.code.background_rgba = faded(text, 0.08);
        this.#tags.highlight.background = 'rgba(245, 197, 66, 0.33)';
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
        const marker = isRule(line) ? null : MARKER.exec(line);
        if (marker) {
            const start = marker[0].indexOf(marker[1]);
            add('accent', start, start + marker[1].length);
            if (findBox(line)?.checked) {
                add('faint', marker[0].length);
                add('strike', marker[0].length);
            }
        }
        if (QUOTE.test(line) || isRule(line))
            add('faint');
        for (const [pattern, tag] of INLINE) {
            for (const match of line.matchAll(pattern))
                add(tag, match.index, match.index + match[0].length);
        }
    }
}
