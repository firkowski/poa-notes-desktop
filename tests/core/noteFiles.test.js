import assert from 'node:assert/strict';
import {test} from 'node:test';
import * as Names from '../../core/noteNames.js';
import {decode, encode} from '../../core/noteText.js';

const bytes = text => new TextEncoder().encode(text);

test('every file round-trips byte for byte', () => {
    for (const text of ['', 'a', 'a\n', 'a\r\nb\r\n', 'a\r\nb\nc', '\uFEFFa\r\n', '\uFEFF', 'é 🌊\n', 'a\rb']) {
        const note = decode(bytes(text));
        assert.deepEqual(encode(note.text, note), bytes(text), JSON.stringify(text));
    }
});

test('windows line endings are hidden from the editor and restored', () => {
    const note = decode(bytes('a\r\nb\r\n'));
    assert.equal(note.text, 'a\nb\n');
    assert.deepEqual(encode('a\nb\nc\n', note), bytes('a\r\nb\r\nc\r\n'));
});

test('non utf-8 is refused', () => assert.equal(decode(Uint8Array.of(0x61, 0xE9, 0x62)), null));

test('titles become safe file names', () => {
    assert.equal(Names.sanitize('AC/DC: live?'), 'AC DC live');
    assert.equal(Names.sanitize('..hidden. '), 'hidden');
    assert.equal(Names.sanitize('a\n[[b]]#^|'), 'a b');
    assert.equal(Names.sanitize(' /?* '), null);
    assert.equal(Names.sanitize('🌊'.repeat(200)), '🌊'.repeat(45));
});

test('names are made unique ignoring case', () => {
    assert.equal(Names.unique('Todo', ['x.md']), 'Todo');
    assert.equal(Names.unique('Todo', ['todo.md', 'TODO 2.md']), 'Todo 3');
});

test('syncthing and obsidian files are recognised', () => {
    assert.ok(Names.isNote('a.MD'));
    assert.ok(!Names.isNote('.syncthing.a.md.tmp'));
    assert.ok(!Names.isNote('a.png'));
    assert.ok(Names.isSyncConflict('a.sync-conflict-20260102-030405-ABCDEF7.md'));
    assert.equal(Names.title('x/a.sync-conflict-20260102-030405-ABCDEF7.md'), 'a');
});

test('paths', () => {
    assert.deepEqual([Names.folder('a.md'), Names.folder('x/y/a.md')], ['', 'x/y']);
    assert.deepEqual([Names.join('', 'a.md'), Names.join('x', 'a.md')], ['a.md', 'x/a.md']);
});
