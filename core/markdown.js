/**
 * A small Markdown reader covering what Obsidian notes use day to day: headings, lists, tasks,
 * quotes and callouts, code, tables, links, wikilinks, tags, highlights and frontmatter.
 *
 * Patterns that could backtrack for a long time on odd input are written out by hand: this also runs
 * inside GNOME Shell, where a slow note would freeze the whole desktop.
 */

const headingMark = /^ {0,3}(#{1,6})(?=\s|$)/;
const task = /^(\s*)(?:[-*+]|\d+[.)])\s+\[(.)\](?:\s+(.*))?$/u;
const bullet = /^(\s*)[-*+]\s+(.*)$/;
const ordered = /^(\s*)(\d+)[.)]\s+(.*)$/;
const callout = /^\[!([\w-]+)\][+-]?\s*(.*)$/;
const fence = /^\s*(`{3,}|~{3,})(.*)$/;

/** Deeper items are shown no further to the side, or they would run out of room. */
const MAX_LEVEL = 6;

const isSpace = char => char !== undefined && /\s/.test(char);
const isWord = char => char !== undefined && /[\p{L}\p{Nd}]/u.test(char);
const isBlank = text => !text.trim();

/**
 * Turns a note into rows of
 * - `type`: paragraph, heading, task, bullet, ordered, quote, code, table or rule
 * - `line`: the index of its first source line, and `source`: that line verbatim. This is what lets
 *   a tick find its way back into the file.
 * - `text` and `spans`, see [inline]
 * - `level`, `marker`, `checked`
 *
 * Parses at most [maxBlocks] rows; callers that need to know about truncation ask for one more.
 */
export function parse(text, maxBlocks = Infinity) {
    const lines = text.split('\n').map(line => line.endsWith('\r') ? line.slice(0, -1) : line);
    const out = [];
    // How far the list items are indented that the current one is nested in.
    const parents = [];
    let i = frontmatterEnd(lines);
    while (i < lines.length && out.length < maxBlocks) {
        const line = lines[i];
        const open = fence.exec(line);
        if (isBlank(line)) {
            i++;
        } else if (open && !open[2].includes('`')) {
            const start = i++;
            const body = [];
            while (i < lines.length && !isClosingFence(lines[i], open[1]))
                body.push(lines[i++]);
            i++;
            out.push(block('code', start, {text: body.join('\n'), spans: []}));
        } else if (line.includes('|') && lines[i + 1]?.includes('|') && isTableDivider(lines[i + 1])) {
            const start = i;
            const rows = [cells(line)];
            i += 2;
            while (i < lines.length && lines[i].includes('|'))
                rows.push(cells(lines[i++]));
            out.push(block('table', start, {text: layoutTable(rows), spans: []}));
        } else {
            const row = singleLine(line, i);
            if (['task', 'bullet', 'ordered'].includes(row.type)) {
                const columns = indentation(line);
                while (parents.at(-1) >= columns)
                    parents.pop();
                row.level = Math.min(parents.length, MAX_LEVEL);
                parents.push(columns);
            }
            const previous = out.at(-1);
            const continues = previous?.type === row.type && (row.type === 'paragraph' || row.type === 'quote') &&
                !isBlank(lines[i - 1]) && previous.level === row.level;
            if (continues)
                append(previous, row);
            else
                out.push(row);
            i++;
        }
    }
    return out;
}

const block = (type, line, content, source = '', more = {}) =>
    ({type, line, source, level: 0, marker: '', checked: false, ...content, ...more});

function singleLine(line, index) {
    const row = (type, text, more) => block(type, index, inline(text), line, more);

    let found = headingMark.exec(line);
    if (found)
        return row('heading', headingText(line.slice(found[0].length)), {level: found[1].length});
    if (isRule(line))
        return block('rule', index, {text: '', spans: []}, line);
    if ((found = task.exec(line)))
        return row('task', found[3] ?? '', {checked: !isBlank(found[2])});
    if ((found = bullet.exec(line)))
        return row('bullet', found[2], {marker: '•'});
    if ((found = ordered.exec(line)))
        return row('ordered', found[3], {marker: `${found[2]}.`});
    const quoted = readQuote(line);
    if (quoted) {
        const title = callout.exec(quoted.body);
        if (!title)
            return row('quote', quoted.body, {level: quoted.level});
        const shown = isBlank(title[2]) ? title[1][0].toUpperCase() + title[1].slice(1) : title[2];
        return row('quote', `**${shown}**`, {level: quoted.level});
    }
    return row('paragraph', line.trim());
}

/** Leaves out closing marks, as in `## Title ##`. */
function headingText(rest) {
    const text = rest.trim();
    let end = text.length;
    while (text[end - 1] === '#')
        end--;
    return end < text.length && isSpace(text[end - 1]) ? text.slice(0, end).trimEnd() : text;
}

function readQuote(line) {
    let i = 0;
    while (i < 3 && line[i] === ' ')
        i++;
    let level = 0;
    while (line[i] === '>') {
        level++;
        i++;
        if (isSpace(line[i]))
            i++;
    }
    return level ? {level, body: line.slice(i)} : null;
}

/** Whether a line is a divider such as `---` or `* * *`. */
export function isRule(line) {
    const start = line.search(/[^ ]/);
    if (start < 0 || start > 3 || !'-*_'.includes(line[start]))
        return false;
    let marks = 0;
    for (const char of line) {
        if (char === line[start])
            marks++;
        else if (!isSpace(char))
            return false;
    }
    return marks >= 3;
}

/** Index of the first line after YAML frontmatter, or 0 when there is none. */
export function frontmatterEnd(lines) {
    if (lines[0].trimEnd() !== '---')
        return 0;
    return lines.findIndex((line, i) => i > 0 && line.trimEnd() === '---') + 1;
}

function isClosingFence(line, mark) {
    const text = line.trim();
    return text.length >= mark.length && [...text].every(char => char === mark[0]);
}

/** How many columns of space a line starts with. Tabs reach to the next multiple of four. */
export function indentation(line) {
    let columns = 0;
    for (const char of line) {
        if (!isSpace(char))
            break;
        columns += char === '\t' ? 4 - columns % 4 : 1;
    }
    return columns;
}

function append(to, row) {
    const offset = to.text.length + 1;
    to.text += `\n${row.text}`;
    for (const span of row.spans)
        to.spans.push({...span, start: span.start + offset, end: span.end + offset});
}

function isTableDivider(line) {
    return withoutOuterPipes(line).split('|').every(cell => /^:?-+:?$/.test(cell.trim()));
}

function withoutOuterPipes(line) {
    const row = line.trim();
    const body = row.startsWith('|') ? row.slice(1) : row;
    return body.endsWith('|') && !body.endsWith('\\|') ? body.slice(0, -1) : body;
}

const cells = row => withoutOuterPipes(row).split(/(?<!\\)\|/)
    .map(cell => inline(cell.trim().replaceAll('\\|', '|')).text);

function layoutTable(rows) {
    const columns = Math.max(...rows.map(row => row.length));
    const widths = Array.from({length: columns}, (_, c) => rows.reduce((max, row) => Math.max(max, (row[c] ?? '').length), 0));
    return rows.map(row => widths.map((width, c) => (row[c] ?? '').padEnd(width)).join('  ').trimEnd()).join('\n');
}

/**
 * Reads one line's worth of styles. `spans` are `{start, end, style, target}` over the plain `text`,
 * with the style being bold, italic, strike, code, highlight, tag, link or wikilink. The target is
 * the URL of a link or the note name of a wikilink.
 */
export const inline = source => new InlineParser(source).run();

/** Where the links to web and mail addresses are in the source of a line, as `{start, end, url}`. */
export function webLinks(line) {
    if (!line.includes(':'))
        return [];
    const parser = new InlineParser(line);
    parser.run();
    return parser.links.filter(({url}) => /^(?:https?:\/\/|mailto:)./i.test(url));
}

/** Nobody nests this deep on purpose, and every level takes up some of the stack. */
const MAX_DEPTH = 32;

class InlineParser {
    /** Where links are in the source. One that contains another comes first. */
    links = [];

    #s;
    #out = '';
    #spans = [];
    #depth = 0;

    /** Delimiters known to have no closing partner further on, so hostile input stays linear-ish. */
    #unclosed = new Set();

    // Where each bracket closes. Looked up once, as searching from every bracket takes forever on long lines.
    #brackets = null;
    #parentheses = null;

    constructor(source) {
        this.#s = source;
    }

    run() {
        this.#parse(0, this.#s.length);
        return {text: this.#out, spans: this.#spans.sort((a, b) => a.start - b.start)};
    }

    #parse(from, to) {
        if (this.#depth === MAX_DEPTH) {
            this.#out += this.#s.slice(from, to);
            return;
        }
        this.#depth++;
        let i = from;
        while (i < to) {
            const next = this.#step(i, to);
            if (next > i)
                i = next;
            else
                this.#out += this.#s[i++];
        }
        this.#depth--;
    }

    /** Consumes a construct at [i] and returns the index after it, or [i] if there is none. */
    #step(i, to) {
        const s = this.#s;
        switch (s[i]) {
        case '\\':
            if (i + 1 >= to || isWord(s[i + 1]) || isSpace(s[i + 1]))
                return i;
            this.#out += s[i + 1];
            return i + 2;
        case '`': return this.#code(i, to);
        case '!': return s[i + 1] === '[' && i + 1 < to ? this.#link(i + 1, to, i) : i;
        case '[': return this.#link(i, to, i);
        case '*':
        case '_': return this.#emphasis(i, to);
        case '~': return this.#pair(i, to, '~~', 'strike');
        case '=': return this.#pair(i, to, '==', 'highlight');
        case '%': {
            const end = s.startsWith('%%', i) ? this.#find('%%', i + 2, to) : -1;
            return end < 0 ? i : end + 2;
        }
        case '<': return this.#autolink(i, to);
        case 'h': return this.#bareUrl(i, to);
        case '#': return this.#tag(i, to);
        default: return i;
        }
    }

    #find(what, from, to) {
        if (this.#unclosed.has(what))
            return -1;
        const at = this.#s.indexOf(what, from);
        if (at < 0)
            this.#unclosed.add(what);
        return at < 0 || at + what.length > to ? -1 : at;
    }

    #styled(style, body, target) {
        const start = this.#out.length;
        body();
        if (this.#out.length > start)
            this.#spans.push({start, end: this.#out.length, style, ...target !== undefined && {target}});
    }

    #runLength(i, to) {
        let end = i;
        while (end < to && this.#s[end] === this.#s[i])
            end++;
        return end - i;
    }

    #literal(i, count) {
        this.#out += this.#s.slice(i, i + count);
        return i + count;
    }

    #code(i, to) {
        const run = this.#runLength(i, to);
        const end = this.#codeEnd(i, to);
        if (end < 0)
            return this.#literal(i, run);
        let body = this.#s.slice(i + run, end - run);
        if (body.length > 2 && body.startsWith(' ') && body.endsWith(' ') && !isBlank(body))
            body = body.slice(1, -1);
        this.#styled('code', () => (this.#out += body));
        return end;
    }

    /** Index after the code span opening at [i], or -1. */
    #codeEnd(i, to) {
        const run = this.#runLength(i, to);
        const key = `\`${run}`;
        if (this.#unclosed.has(key))
            return -1;
        let j = i + run;
        while (j < to) {
            if (this.#s[j] !== '`') {
                j++;
                continue;
            }
            const close = this.#runLength(j, to);
            j += close;
            if (close === run)
                return j;
        }
        if (to === this.#s.length)
            this.#unclosed.add(key);
        return -1;
    }

    /** [none] is what to return if there is no link: where the caller started. */
    #link(i, to, none) {
        const s = this.#s;
        if (s.startsWith('[[', i)) {
            const end = this.#find(']]', i + 2, to);
            if (end < 0)
                return none;
            const inner = s.slice(i + 2, end);
            const bar = inner.indexOf('|');
            const target = (bar < 0 ? inner : inner.slice(0, bar)).trim();
            if (!target || inner.includes('['))
                return none;
            // Images can be given a width as their alias: ![[photo.png|200]]
            const alias = bar < 0 ? '' : inner.slice(bar + 1).trim();
            this.#styled('wikilink', () => (this.#out += /^\p{Nd}*$/u.test(alias) ? target : alias), target);
            return end + 2;
        }
        this.#brackets ??= this.#partners('[', ']', true);
        const close = this.#brackets[i];
        if (close < 0 || close + 1 >= to || s[close + 1] !== '(')
            return none;
        this.#parentheses ??= this.#partners('(', ')', false);
        const end = this.#parentheses[close + 1];
        if (end < 0 || end >= to)
            return none;
        let url = s.slice(close + 2, end).trim().replace(/\s+["'].*["']$/, '');
        if (url.length > 1 && url.startsWith('<') && url.endsWith('>'))
            url = url.slice(1, -1);
        this.links.push({start: i, end: end + 1, url});
        this.#styled('link', () => {
            if (close > i + 1)
                this.#parse(i + 1, close);
            else
                this.#out += url;
        }, url);
        return end + 1;
    }

    /** For each [open], the index of the [close] that belongs to it, or -1. */
    #partners(open, close, escapes) {
        const s = this.#s;
        const partner = new Int32Array(s.length).fill(-1);
        const waiting = [];
        for (let i = 0; i < s.length; i++) {
            if (s[i] === '\\' && escapes)
                i++;
            else if (s[i] === open)
                waiting.push(i);
            else if (s[i] === close && waiting.length)
                partner[waiting.pop()] = i;
        }
        return partner;
    }

    #emphasis(i, to) {
        const s = this.#s;
        const mark = s[i];
        const run = this.#runLength(i, to);
        if (mark === '_' && isWord(s[i - 1]))
            return this.#literal(i, run);
        if (run >= 3) {
            const end = this.#closing(i, to, mark.repeat(3));
            if (end >= 0) {
                this.#styled('bold', () => this.#styled('italic', () => this.#parse(i + 3, end)));
                return end + 3;
            }
        }
        if (run >= 2) {
            const end = this.#closing(i, to, mark.repeat(2));
            if (end >= 0) {
                this.#styled('bold', () => this.#parse(i + 2, end));
                return end + 2;
            }
        }
        const end = this.#closing(i, to, mark);
        if (end < 0 || run >= 2)
            return this.#literal(i, run);
        this.#styled('italic', () => this.#parse(i + 1, end));
        return end + 1;
    }

    #pair(i, to, mark, style) {
        if (!this.#s.startsWith(mark, i))
            return i;
        const end = this.#closing(i, to, mark);
        if (end < 0)
            return i;
        this.#styled(style, () => this.#parse(i + mark.length, end));
        return end + mark.length;
    }

    /** Index of the delimiter that closes the [mark] opening at [i], or -1. */
    #closing(i, to, mark) {
        const s = this.#s;
        const n = mark.length;
        if (i + n >= to || isSpace(s[i + n]) || this.#unclosed.has(mark))
            return -1;
        let j = i + n;
        while (j < to) {
            if (s[j] === '\\') {
                j += 2;
            } else if (s[j] === '`') {
                const end = this.#codeEnd(j, to);
                j = end < 0 ? j + 1 : end;
            } else if (s[j] === mark[0]) {
                const run = this.#runLength(j, to);
                const fits = n === 1 ? run % 2 === 1 : run >= n;
                const at = j + run - n;
                const wordInside = mark[0] === '_' && isWord(s[j + run]);
                if (fits && at >= i + n && !isSpace(s[j - 1]) && !wordInside)
                    return at;
                j += run;
            } else {
                j++;
            }
        }
        if (to === s.length)
            this.#unclosed.add(mark);
        return -1;
    }

    #autolink(i, to) {
        if (!this.#s.startsWith('<http', i))
            return i;
        const end = this.#find('>', i, to);
        if (end < 0 || /\s/.test(this.#s.slice(i, end)))
            return i;
        const url = this.#s.slice(i + 1, end);
        this.links.push({start: i, end: end + 1, url});
        this.#styled('link', () => (this.#out += url), url);
        return end + 1;
    }

    #bareUrl(i, to) {
        const s = this.#s;
        if (!s.startsWith('https://', i) && !s.startsWith('http://', i) || isWord(s[i - 1]))
            return i;
        let end = i;
        while (end < to && !isSpace(s[end]) && !'<>"'.includes(s[end]))
            end++;
        while (end > i && ".,;:!?*_~'".includes(s[end - 1]))
            end--;
        const count = char => s.slice(i, end).split(char).length - 1;
        if (s[end - 1] === ')' && count('(') < count(')'))
            end--;
        const url = s.slice(i, end);
        this.links.push({start: i, end, url});
        this.#styled('link', () => (this.#out += url), url);
        return end;
    }

    #tag(i, to) {
        const s = this.#s;
        if (i > 0 && !isSpace(s[i - 1]))
            return i;
        let end = i + 1;
        while (end < to && (isWord(s[end]) || '_-/'.includes(s[end])))
            end++;
        const name = s.slice(i + 1, end);
        if (/^\p{Nd}*$/u.test(name))
            return i;
        this.#styled('tag', () => (this.#out += s.slice(i, end)), name);
        return end;
    }
}
