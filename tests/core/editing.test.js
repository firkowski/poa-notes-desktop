import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as Editing from '../../core/editing.js';

/** `|` marks the cursor, just after the freshly typed line break. */
function enter(marked) {
    const cursor = marked.indexOf('|');
    const text = marked.replace('|', '');
    const edit = Editing.continueList(text, cursor);
    if (!edit)
        return null;
    const result = Editing.apply(text, edit);
    return `${result.slice(0, edit.selectionStart)}|${result.slice(edit.selectionStart)}`;
}

test('enter continues lists', () => {
    assert.equal(enter('- [x] a\n|'), '- [x] a\n- [ ] |');
    assert.equal(enter('  * a\n|\nz'), '  * a\n  * |\nz');
    assert.equal(enter('9. a\n|'), '9. a\n10. |');
    assert.equal(enter('> q\n|'), '> q\n> |');
    assert.equal(enter('plain\n|'), null);
    assert.equal(enter('\n|'), null);
});

test('enter on an empty item ends the list', () => {
    assert.equal(enter('- a\n- \n|'), '- a\n|');
    assert.equal(enter('- [ ] a\n- [ ] \n|'), '- [ ] a\n|');
});

test('wrap toggles', () => {
    const on = Editing.toggleWrap('a word b', 2, 6, '**');
    assert.equal(Editing.apply('a word b', on), 'a **word** b');
    const off = Editing.toggleWrap('a **word** b', on.selectionStart, on.selectionEnd, '**');
    assert.equal(Editing.apply('a **word** b', off), 'a word b');
    assert.deepEqual([off.selectionStart, off.selectionEnd], [2, 6]);
});

test('tasks toggle', () => {
    const toggled = text => Editing.apply(text, Editing.toggleTasks(text, 0, text.length));
    assert.equal(toggled('a'), '- [ ] a');
    assert.equal(toggled('  - a'), '  - [ ] a');
    assert.equal(toggled('- [ ] a'), '- [x] a');
    assert.equal(toggled('- [x] a'), '- [ ] a');
    assert.equal(toggled('a\n\nb'), '- [ ] a\n\n- [ ] b');
    assert.equal(toggled(''), '- [ ] ');
});

/** `|` marks the cursor, or both ends of the selection. Null if nothing can move. */
function move(marked, how) {
    const text = marked.replaceAll('|', '');
    const start = marked.indexOf('|');
    const last = marked.lastIndexOf('|');
    const edit = how(text, start, last > start ? last - 1 : last);
    if (!edit)
        return null;
    const result = Editing.apply(text, edit);
    const selected = last > start ? `|${result.slice(edit.selectionStart, edit.selectionEnd)}|` : '|';
    return result.slice(0, edit.selectionStart) + selected + result.slice(edit.selectionEnd);
}
const right = marked => move(marked, Editing.indent);
const left = marked => move(marked, Editing.outdent);

test('items become subitems and back', () => {
    assert.equal(right('- [ ] a\n- [ ] b|\n- c'), '- [ ] a\n\t- [ ] b|\n- c');
    assert.equal(left('- [ ] a\n\t- [ ] b|\n- c'), '- [ ] a\n- [ ] b|\n- c');
    assert.equal(right('- a\n- |'), '- a\n\t- |');
    assert.equal(right('- a\n\t- b\n\t- |c'), '- a\n\t- b\n\t\t- |c');
    assert.equal(left('- a\n\t- b\n\t\t- c|'), '- a\n\t- b\n\t- c|');
    assert.equal(left('  - a|'), '- a|');
    assert.equal(right('- a\n\n- b|'), '- a\n\n\t- b|');
});

test('subitems move along', () => {
    assert.equal(right('- a\n- b|\n\t- c\n  note\n- d'), '- a\n\t- b|\n\t\t- c\n\t  note\n- d');
    assert.equal(left('- a\n\t- b|\n\t\t- c\n- d'), '- a\n- b|\n\t- c\n- d');
    assert.equal(left('- a\n  - b|\n\t- c'), '- a\n- b|\n  - c');
});

test('items move only as far as makes sense', () => {
    for (const text of ['- a|\n- b', '- a\n\t- b|', '- a\n\n## Later\n- b|'])
        assert.equal(right(text), null);
    assert.equal(left('- a\n- b|'), null);
    for (const text of ['a|', 'a\n---|', '---\n- a\n- b|\n---', '```\n- a\n- b|\n```']) {
        assert.equal(right(text), null);
        assert.equal(Editing.isInList(text.replace('|', ''), text.indexOf('|'), text.indexOf('|')), false);
    }
});

test('subitems are indented like the others in the note', () => {
    assert.equal(right('- a\n  - b\n- c\n- d|'), '- a\n  - b\n- c\n  - d|');
    assert.equal(right('- a\n    - b\n- c|'), '- a\n    - b\n    - c|');
    assert.equal(right('- a\n  - b\n\n1. c\n2. d|'), '- a\n  - b\n\n1. c\n   2. d|');
});

test('several items move at once', () => {
    assert.equal(right('- a\n- |b\n- c|\n- d'), '- a\n\t- |b\n\t- c|\n- d');
    assert.equal(left('- a\n\t- |b\n\t- c\n|- d'), '- a\n- |b\n- c\n|- d');
    // The first has nothing to belong to, so the others go below it, and no further.
    assert.equal(right('|- a\n- b\n- c|'), '|- a\n\t- b\n\t- c|');
    assert.equal(right('|- a\n\t- b\n\t- c|'), null);
});

test('cursor stays put when lines get a prefix', () => {
    const edit = Editing.toggleTasks('x\nabc\ny', 3, 3);
    assert.equal(Editing.apply('x\nabc\ny', edit), 'x\n- [ ] abc\ny');
    assert.equal(edit.selectionStart, 'x\n- [ ] a'.length);
});

test('a tick finds a line that moved', () => {
    assert.equal(Editing.toggleTaskLine('new\n- [ ] a\n- [ ] b', 0, '- [ ] a'), 'new\n- [x] a\n- [ ] b');
    assert.equal(Editing.toggleTaskLine('- [ ] a\n- [ ] a', 1, '- [ ] a'), '- [ ] a\n- [x] a');
    assert.equal(Editing.toggleTaskLine('- [x] a', 0, '- [x] a'), '- [ ] a');
    assert.equal(Editing.toggleTaskLine('- [x] a', 0, '- [ ] a'), null);
    assert.equal(Editing.toggleTaskLine('a', 0, 'a'), null);
    assert.equal(Editing.toggleTaskLine('- [ ] a\r\nb\n', 0, '- [ ] a'), '- [x] a\r\nb\n');
});

test('diff is minimal and keeps the cursor on its text', () => {
    assert.equal(Editing.diff('a', 'a', 0), null);
    const edit = Editing.diff('one\ntwo\nthree', 'zero\none\ntwo\nthree', 5);
    assert.equal(Editing.apply('one\ntwo\nthree', edit), 'zero\none\ntwo\nthree');
    assert.equal(edit.selectionStart, 10);
    assert.equal(Editing.apply('aaa', Editing.diff('aaa', 'aa', 3)), 'aa');
    assert.equal(Editing.diff('🍎', '🍏', 0).replacement, '🍏');
});

test('new tasks go below the last open one', () => {
    const add = (text, title = 'new') => Editing.addTask(text, title);
    assert.equal(add('- [ ] a\n- [ ] b\n'), '- [ ] a\n- [ ] b\n- [ ] new\n');
    assert.equal(add('- [ ] a'), '- [ ] a\n- [ ] new');
    assert.equal(add('- [ ] a\n\n## Done\n- [x] b\n'), '- [ ] a\n- [ ] new\n\n## Done\n- [x] b\n');
    assert.equal(add('- [x] a\n- [x] b\nend'), '- [x] a\n- [x] b\n- [ ] new\nend');
});

test('new tasks look like the others', () => {
    assert.equal(Editing.addTask('* [ ] a', 'new'), '* [ ] a\n* [ ] new');
    assert.equal(Editing.addTask('1. [ ] a', 'new'), '1. [ ] a\n2. [ ] new');
    assert.equal(Editing.addTask('- [ ] a\r\nb\n', 'new'), '- [ ] a\r\n- [ ] new\r\nb\n');
});

test('new tasks do not end up inside another task', () => {
    assert.equal(Editing.addTask('- [ ] party\n  - [ ] cake\n  note\n- [x] b', 'new'),
        '- [ ] party\n  - [ ] cake\n  note\n- [ ] new\n- [x] b');
});

test('new tasks in a note without any', () => {
    assert.equal(Editing.addTask('', 'new'), '- [ ] new\n');
    assert.equal(Editing.addTask('text', 'new'), 'text\n- [ ] new\n');
    assert.equal(Editing.addTask('```\n- [ ] code\n```\n', 'new'), '```\n- [ ] code\n```\n- [ ] new\n');
    assert.equal(Editing.addTask('a', ' \n '), null);
    assert.equal(Editing.addTask('', ' two\nlines '), '- [ ] two lines\n');
});

test('deletes a task with everything below it', () => {
    const remove = Editing.removeTask;
    assert.equal(remove('- [ ] a\n- [ ] b\n- [ ] c\n', 1, '- [ ] b'), '- [ ] a\n- [ ] c\n');
    assert.equal(remove('- [ ] a\n  - [x] b\n    more\n- [ ] c', 0, '- [ ] a'), '- [ ] c');
    assert.equal(remove('- [ ] a\n  - [ ] b\n- [ ] c', 1, '  - [ ] b'), '- [ ] a\n- [ ] c');
    assert.equal(remove('new\n- [ ] a\r\n\ntext', 0, '- [ ] a'), 'new\n\ntext');
    assert.equal(remove('- [x] a', 0, '- [ ] a'), null);
    assert.equal(remove('text', 0, 'text'), null);
});
