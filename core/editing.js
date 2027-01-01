/**
 * Markdown-aware editing: pure functions over text and cursor. An edit replaces `start`..`end` with
 * `replacement`, then selects `selectionStart`..`selectionEnd`.
 */
import {frontmatterEnd, indentation, isRule, parse} from './markdown.js';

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

/** Whether the selection touches a list item, which [indent] and [outdent] are for. */
export function isInList(text, start, end) {
    const items = findItems(text.split('\n'));
    const [first, last] = selectedLines(text, start, end);
    return items.slice(first, last + 1).includes(true);
}

/** Makes the selected items subitems of the one above them. Null if none of them can be. */
export const indent = (text, start, end) => moveItems(text, start, end, (lines, items, index) => {
    const own = indentation(lines[index]);
    // The subitem closest below the one above, if it has any: the new one goes along with them.
    let child = null;
    for (let i = index - 1; i >= 0; i--) {
        if (isBlank(lines[i]))
            continue;
        const columns = indentation(lines[i]);
        if (columns > own) {
            if (items[i])
                child = space(lines[i]);
        } else if (items[i] && columns === own) {
            return child ?? space(lines[i]) + indentUnit(lines, items, lines[i]);
        } else if (items[i] || columns === 0) {
            // Either the item this one is in already, or the end of the list.
            return null;
        }
    }
    return null;
});

/** Takes the selected items out of the one they belong to. Null if none of them is in another. */
export const outdent = (text, start, end) => moveItems(text, start, end, (lines, items, index) => {
    const own = indentation(lines[index]);
    if (!own)
        return null;
    const parent = lines.findLastIndex((line, i) => i < index && items[i] && indentation(line) < own);
    return parent < 0 ? '' : space(lines[parent]);
});

/**
 * Gives the selected items the space in front that [target] finds for them, or leaves them if that is
 * null. Their subitems come along.
 */
function moveItems(text, start, end, target) {
    const old = text.split('\n');
    const items = findItems(old);
    const lines = [...old];
    const [first, last] = selectedLines(text, start, end);
    for (let index = first; index <= last;) {
        if (!items[index]) {
            index++;
            continue;
        }
        const next = endOfItem(lines, index);
        const from = space(lines[index]);
        const to = target(lines, items, index);
        for (let i = index; to !== null && i < next; i++) {
            lines[i] = lines[i].startsWith(from) ? to + lines[i].slice(from.length)
                : to + ' '.repeat(indentation(lines[i]) - indentation(from)) + lines[i].trimStart();
        }
        index = next;
    }
    const change = diff(text, lines.join('\n'), end);
    // The same place in the same line, counted from its end because the change is at its start.
    const moved = at => {
        const line = lineAt(text, at);
        const toEnd = startOfLine(old, line) + old[line].length - at;
        return startOfLine(lines, line) + Math.max(0, lines[line].length - toEnd);
    };
    return change && {...change, selectionStart: moved(start), selectionEnd: moved(end)};
}

const space = line => /^\s*/.exec(line)[0];
const lineAt = (text, at) => text.slice(0, at).split('\n').length - 1;
const startOfLine = (lines, index) => lines.slice(0, index).reduce((sum, line) => sum + line.length + 1, 0);

/** One more step in the style of this note; a tab, like in Obsidian, if it has no nested items yet. */
function indentUnit(lines, items, parent) {
    const example = lines.find((line, i) => items[i] && space(line));
    if (!example || space(example).includes('\t'))
        return '\t';
    // Below a number, two spaces are not enough to count as nested.
    const [, , mark, number, delimiter] = listItem.exec(parent);
    return ' '.repeat(Math.max(space(example).length, (mark ?? number + delimiter).length + 1));
}

/** Which lines are list items. Those in code and in the properties at the top are not. */
function findItems(lines) {
    const from = frontmatterEnd(lines);
    let fenced = false;
    return lines.map((line, i) => {
        if (i < from)
            return false;
        if (/^\s*(?:```|~~~)/.test(line)) {
            fenced = !fenced;
            return false;
        }
        return !fenced && listItem.test(line) && !isRule(line);
    });
}

function selectedLines(text, start, end) {
    // A selection that ends with a line break doesn't reach into the line after it.
    const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
    return [lineAt(text, start), lineAt(text, last)];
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
