/**
 * Markdown-aware editing: pure functions over text and cursor. An edit replaces `start`..`end` with
 * `replacement`, then selects `selectionStart`..`selectionEnd`.
 */
import {parse} from './markdown.js';

const listItem = /^(\s*)(?:([-*+])|(\d+)([.)]))(\s+)(\[.\] ?)?(.*)$/u;
const quote = /^(\s*>\s?)(.*)$/;
const task = /^(\s*(?:[-*+]|\d+[.)])\s+\[)(.)(\].*)$/u;
const bullet = /^(\s*)([-*+])(\s+)(.*)$/;

const isBlank = text => !text.trim();

const edit = (start, end, replacement, selectionStart, selectionEnd = selectionStart) =>
    ({start, end, replacement, selectionStart, selectionEnd});

export const apply = (text, change) =>
    text.slice(0, change.start) + change.replacement + text.slice(change.end);

/** The smallest edit that turns [old] into [now]; keeps the cursor and undo history sensible. */
export function diff(old, now, cursor) {
    if (old === now)
        return null;
    const max = Math.min(old.length, now.length);
    let prefix = 0;
    while (prefix < max && old[prefix] === now[prefix])
        prefix++;
    let suffix = 0;
    while (suffix < max - prefix && old[old.length - 1 - suffix] === now[now.length - 1 - suffix])
        suffix++;
    // Half an emoji can't be put into a text field.
    if (prefix > 0 && isHigh(old[prefix - 1]))
        prefix--;
    if (suffix > 0 && isLow(old[old.length - suffix]))
        suffix--;
    const oldEnd = old.length - suffix;
    const nowEnd = now.length - suffix;
    const selection = cursor <= prefix ? cursor : cursor >= oldEnd ? cursor + nowEnd - oldEnd : nowEnd;
    return edit(prefix, oldEnd, now.slice(prefix, nowEnd), selection);
}

const isHigh = unit => unit >= '\uD800' && unit <= '\uDBFF';
const isLow = unit => unit >= '\uDC00' && unit <= '\uDFFF';

/** Continues (or ends) a list after a line break was typed just before [cursor]. */
export function continueList(text, cursor) {
    if (cursor < 1 || cursor > text.length || text[cursor - 1] !== '\n')
        return null;
    const lineStart = cursor < 2 ? 0 : text.lastIndexOf('\n', cursor - 2) + 1;
    if (cursor - 1 < lineStart)
        return null;
    const line = text.slice(lineStart, cursor - 1);
    const item = listItem.exec(line);
    let prefix;
    if (item) {
        const [, indent, mark, number, delimiter, gap, box, content] = item;
        if (isBlank(content))
            return edit(lineStart, cursor, '', lineStart);
        const marker = mark ?? `${BigInt(number) + 1n}${delimiter}`;
        prefix = indent + marker + gap + (box ? '[ ] ' : '');
    } else {
        const quoted = quote.exec(line);
        if (!quoted)
            return null;
        if (isBlank(quoted[2]))
            return edit(lineStart, cursor, '', lineStart);
        prefix = quoted[1];
    }
    return edit(cursor, cursor, prefix, cursor + prefix.length);
}

/** Wraps the selection in [mark], or removes it if it is already there. */
export function toggleWrap(text, start, end, mark) {
    const n = mark.length;
    const selected = text.slice(start, end);
    if (start >= n && text.startsWith(mark, end) && text.startsWith(mark, start - n))
        return edit(start - n, end + n, selected, start - n, end - n);
    if (selected.length >= 2 * n && selected.startsWith(mark) && selected.endsWith(mark)) {
        const inner = selected.slice(n, -n);
        return edit(start, end, inner, start, start + inner.length);
    }
    return edit(start, end, mark + selected + mark, start + n, end + n);
}

/** Plain line → open task → done → open…, for every line the selection touches. */
export function toggleTasks(text, start, end) {
    return editLines(text, start, end, line => {
        const existing = task.exec(line);
        if (existing)
            return setTask(line, isBlank(existing[2]));
        const item = bullet.exec(line);
        if (item)
            return `${item[1]}${item[2]}${item[3]}[ ] ${item[4]}`;
        const indent = /^[ \t]*/.exec(line)[0];
        return `${indent}- [ ] ${line.slice(indent.length)}`;
    });
}

function editLines(text, start, end, change) {
    const from = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
    const nextBreak = text.indexOf('\n', end);
    const to = nextBreak < 0 ? text.length : nextBreak;
    const lines = text.slice(from, to).split('\n');
    const now = lines.map(line => isBlank(line) && lines.length > 1 ? line : change(line)).join('\n');
    if (start !== end)
        return edit(from, to, now, from, from + now.length);
    const cursor = Math.min(Math.max(from + now.length - (to - end), from), from + now.length);
    return edit(from, to, now, cursor);
}

function setTask(line, done) {
    const [, before, , after] = task.exec(line);
    return before + (done ? 'x' : ' ') + after;
}

/**
 * Flips the task shown as [expected] on [lineIndex]. The list may be showing an older version of the
 * file, so the line has to match: if it moved, the nearest identical line is used, and if it is gone
 * (already ticked on the phone, say) nothing happens and the result is null.
 */
export function toggleTaskLine(text, lineIndex, expected) {
    const found = task.exec(expected);
    const lines = text.split('\n');
    const index = found ? findLine(lines, lineIndex, expected) : -1;
    if (index < 0)
        return null;
    const ending = lines[index].slice(expected.length);
    lines[index] = setTask(expected, isBlank(found[2])) + ending;
    return lines.join('\n');
}

/** Takes out a task, found like in [toggleTaskLine], along with everything indented below it. */
export function removeTask(text, lineIndex, expected) {
    const lines = text.split('\n');
    const index = task.test(expected) ? findLine(lines, lineIndex, expected) : -1;
    if (index < 0)
        return null;
    lines.splice(index, endOfItem(lines, index) - index);
    return lines.join('\n');
}

function findLine(lines, near, expected) {
    let index = -1;
    lines.forEach((line, i) => {
        if (withoutReturn(line) === expected && (index < 0 || Math.abs(i - near) < Math.abs(index - near)))
            index = i;
    });
    return index;
}

const indentation = line => /^\s*/.exec(line)[0].length;

/** The line after the item at [index]. Whatever is indented further belongs to it. */
function endOfItem(lines, index) {
    let end = index + 1;
    while (end < lines.length && !isBlank(lines[end]) && indentation(lines[end]) > indentation(lines[index]))
        end++;
    return end;
}

/** Only files that mix line endings still have these; their rows are shown without. */
const withoutReturn = line => line.endsWith('\r') ? line.slice(0, -1) : line;

/**
 * Adds an open task at the top level. It goes below the last open one, so that a section with
 * finished tasks can stay at the end of the note; without open tasks below the last one, and
 * otherwise at the end. Null if there is no title.
 */
export function addTask(text, title) {
    const name = title.replace(/\s+/g, ' ').trim();
    if (!name)
        return null;
    const all = parse(text).filter(block => block.type === 'task');
    const level = Math.min(...all.map(block => block.level));
    const tasks = all.filter(block => block.level === level);
    const sibling = tasks.findLast(block => !block.checked) ?? tasks.at(-1);
    if (!sibling)
        return `${text}${!text || text.endsWith('\n') ? '' : '\n'}- [ ] ${name}\n`;

    const lines = text.split('\n');
    const [, indent, mark, number, delimiter, gap] = listItem.exec(sibling.source);
    const marker = mark ?? `${BigInt(number) + 1n}${delimiter}`;
    const ending = lines[sibling.line].slice(sibling.source.length);
    lines.splice(endOfItem(lines, sibling.line), 0, `${indent}${marker}${gap}[ ] ${name}${ending}`);
    return lines.join('\n');
}
