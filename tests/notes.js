/** Tests the parts of the app that need no window: gjs -m tests/notes.js */
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {findMarker} from '../app/highlighter.js';
import {Notes} from '../app/notes.js';
import {fromPoints, toPoints} from '../app/offsets.js';
import {equal, runAll, temporaryFolder} from './check.js';

const {root, at, read, write, remove} = temporaryFolder();
const notes = new Notes(root);
const exists = path => GLib.file_test(at(path), GLib.FileTest.EXISTS);
const names = async folder => [...Gio.File.new_for_path(at(folder)).enumerate_children('standard::name', 0, null)].map(it => it.get_name()).sort();

runAll({
    async 'saving writes, merges and picks up changes'() {
        write('a.md', 'one\ntwo\n');
        equal(await notes.sync('a.md', 'one\ntwo\n', 'one\nTWO\n'), {text: 'one\nTWO\n'});
        write('a.md', 'zero\none\nTWO\n');
        equal(await notes.sync('a.md', 'one\nTWO\n', 'one\nTWO\nthree\n'), {text: 'zero\none\nTWO\nthree\n'});
        equal(read('a.md'), 'zero\none\nTWO\nthree\n');
        write('a.md', 'new');
        equal(await notes.sync('a.md', 'old', 'old'), {text: 'new'});
    },

    async 'both versions are kept if the same line changed'() {
        write('Lists/b.md', 'theirs');
        const {text, conflictCopy} = await notes.sync('Lists/b.md', 'base', 'mine');
        equal([text, read('Lists/b.md'), read(conflictCopy)], ['mine', 'mine', 'theirs']);
        equal(/^Lists\/b \(conflict \d{4}-\d\d-\d\d \d{4}\)\.md$/.test(conflictCopy), true);
    },

    async 'a deleted note stays deleted unless something is unsaved'() {
        equal(await notes.sync('c.md', 'x', 'x'), {text: 'x', gone: true});
        equal(exists('c.md'), false);
        equal(await notes.sync('c.md', 'x', 'xy'), {text: 'xy'});
        equal(read('c.md'), 'xy');
    },

    async 'nothing is created if the folder is away'() {
        const away = new Notes(at('usb'));
        equal(await away.sync('d.md', 'x', 'xy').catch(error => error.kind), 'unavailable');
        equal(exists('usb'), false);
    },

    async 'new notes never replace others'() {
        equal(await notes.create('', 'New: list?'), 'New list.md');
        write('New list.md', 'full');
        equal(await notes.create('', 'new LIST'), 'new LIST 2.md');
        equal([await notes.create('', '???'), read('New list.md')], ['Untitled.md', 'full']);
    },

    async 'renaming'() {
        write('Lists/old.md', 'text');
        write('Lists/taken.md', '');
        equal(await notes.rename('Lists/old.md', 'Taken'), null);
        equal(await notes.rename('Lists/old.md', 'old'), 'Lists/old.md');
        equal(await notes.rename('Lists/old.md', 'Old'), 'Lists/Old.md');
        equal([read('Lists/Old.md'), exists('Lists/old.md')], ['text', false]);
    },

    async 'deleting and undoing it'() {
        write('Lists/e.md', '1');
        const first = await notes.trash('Lists/e.md');
        write('Lists/e.md', '2');
        const second = await notes.trash('Lists/e.md');
        equal([first, second, read(first), read(second)], ['.trash/e.md', '.trash/e 2.md', '1', '2']);
        equal(await notes.restore(first, 'Lists/e.md'), 'Lists/e.md');
        equal(await notes.restore(second, 'Lists/e.md'), 'Lists/e 2.md');
        equal([await names('.trash'), read('Lists/e.md')], [[], '1']);
    },

    async 'searching'() {
        write('s/Milk.md', 'nothing here');
        write('s/Shop.md', `${'x '.repeat(50)}\n- [ ] oat milk\n`);
        write('s/Other.md', 'bread');
        const entries = (await notes.entries()).filter(it => it.path.startsWith('s/'));
        const find = async query => (await notes.search(query, entries, new Gio.Cancellable())).map(it => it.path);
        equal(await find('MILK'), ['s/Milk.md', 's/Shop.md']);
        equal(await find('shop oat'), ['s/Shop.md']);
        equal(await find('zzz'), []);
        const [, shop] = await notes.search('milk', entries, new Gio.Cancellable());
        equal([shop.snippet.startsWith('…'), shop.snippet.endsWith('- [ ] oat milk')], [true, true]);
        const cancelled = new Gio.Cancellable();
        cancelled.cancel();
        equal(await notes.search('milk', entries, cancelled), null);
    },

    async 'positions count an emoji once in GTK and twice in JavaScript'() {
        const text = 'a🥚b🥛';
        equal([0, 1, 3, 4, 6].map(it => toPoints(text, it)), [0, 1, 2, 3, 4]);
        equal([0, 1, 2, 3, 4].map(it => fromPoints(text, it)), [0, 1, 3, 4, 6]);
    },

    async 'finding boxes and bullets'() {
        equal(findMarker('- [ ] a'), {start: 0, end: 6, type: 'box', checked: false});
        equal(findMarker('  1. [x] a'), {start: 5, end: 9, type: 'numberedBox', checked: true});
        equal(findMarker('\t* a'), {start: 1, end: 3, type: 'dot', checked: false});
        equal(findMarker('- a [ ] b'), {start: 0, end: 2, type: 'dot', checked: false});
        equal(['[ ] a', '- - -', '1. a', '-', 'a'].map(findMarker), [null, null, null, null, null]);
    },
}, remove);
