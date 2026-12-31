/** Tests core/vault.js with real files: gjs -m tests/files.js */
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {addTask, toggleTaskLine} from '../core/editing.js';
import {Vault} from '../core/vault.js';

const root = GLib.dir_make_tmp('poa-XXXXXX');
const vault = new Vault(root);
const at = path => GLib.build_filenamev([root, path]);
const read = path => new TextDecoder().decode(GLib.file_get_contents(at(path))[1]);
const write = (path, text) => {
    GLib.mkdir_with_parents(GLib.path_get_dirname(at(path)), 0o755);
    GLib.file_set_contents(at(path), text);
};
const sleep = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));

function equal(actual, expected) {
    const [a, b] = [actual, expected].map(it => JSON.stringify(it));
    if (a !== b)
        throw new Error(`expected ${b}, got ${a}`);
}

async function problem(path, inVault = vault) {
    try {
        await inVault.load(path);
        return null;
    } catch (error) {
        return error.kind ?? error.message;
    }
}

const tests = {
    async 'a tick keeps what another device wrote in the meantime'() {
        write('race.md', '- [ ] a\n- [ ] b\n');
        let asked = 0;
        await vault.change('race.md', text => {
            if (asked++ === 0)
                write('race.md', '- [ ] new\n- [ ] a\n- [ ] b\n');
            return toggleTaskLine(text, 1, '- [ ] b');
        });
        equal([asked, read('race.md')], [2, '- [ ] new\n- [ ] a\n- [x] b\n']);
    },

    async 'many changes at once all arrive'() {
        write('many.md', '');
        await Promise.all(Array.from({length: 30}, (_, i) => vault.change('many.md', text => addTask(text, `${i}`))));
        equal(read('many.md'), Array.from({length: 30}, (_, i) => `- [ ] ${i}\n`).join(''));
    },

    async 'a failed change does not hold up the next'() {
        write('next.md', '- [ ] a');
        const failed = vault.change('gone.md', text => text).then(() => 'worked', error => error.kind);
        await vault.change('next.md', text => toggleTaskLine(text, 0, '- [ ] a'));
        equal([await failed, read('next.md')], ['missing', '- [x] a']);
    },

    async 'line endings and the byte-order mark stay'() {
        write('windows.md', '\uFEFF- [ ] a\r\n- [ ] b\r\n');
        await vault.change('windows.md', text => addTask(text, 'c'));
        equal(read('windows.md').replace('\uFEFF', ''), '- [ ] a\r\n- [ ] b\r\n- [ ] c\r\n');
        equal([...GLib.file_get_contents(at('windows.md'))[1].slice(0, 3)], [0xEF, 0xBB, 0xBF]);
    },

    async 'permissions and links stay'() {
        write('elsewhere/real.md', '- [ ] a');
        GLib.chmod(at('elsewhere/real.md'), 0o640);
        Gio.File.new_for_path(at('link.md')).make_symbolic_link('elsewhere/real.md', null);
        await vault.change('link.md', text => toggleTaskLine(text, 0, '- [ ] a'));
        await vault.change('elsewhere/real.md', text => addTask(text, 'b'));
        const info = Gio.File.new_for_path(at('elsewhere/real.md')).query_info('unix::mode', Gio.FileQueryInfoFlags.NONE, null);
        equal(read('elsewhere/real.md'), '- [x] a\n- [ ] b');
        equal(info.get_attribute_uint32('unix::mode') & 0o777, 0o640);
        equal(GLib.file_test(at('link.md'), GLib.FileTest.IS_SYMLINK), true);
    },

    async 'nothing is written if nothing changed'() {
        write('same.md', 'a');
        const {etag} = await vault.load('same.md');
        equal([await vault.change('same.md', () => null), await vault.change('same.md', text => text)], [null, 'a']);
        equal((await vault.load('same.md')).etag, etag);
    },

    async 'notes that cannot be shown'() {
        write('large.md', 'x'.repeat(1_000_001));
        GLib.file_set_contents(at('latin1.md'), Uint8Array.of(0x61, 0xE9, 0x62));
        equal(await problem('large.md'), 'tooLarge');
        equal(await problem('latin1.md'), 'notText');
        equal(await problem('nothing.md'), 'missing');
        equal(await problem('elsewhere'), 'missing');
        equal(await problem('a.md', new Vault(at('no-such-folder'))), 'unavailable');
    },

    async 'listing'() {
        for (const path of ['.obsidian/x.md', '.trash/x.md', '.hidden.md', 'pic.png', 'x/y/deep.MD'])
            write(path, '');
        Gio.File.new_for_path(at('x/loop')).make_symbolic_link('..', null);
        const notes = await vault.list();
        equal(notes.filter(it => it.includes('x') && !/next|nothing/.test(it)), ['x/y/deep.MD']);
        equal(notes.includes('link.md') && !notes.some(it => it.startsWith('.')), true);
    },

    async 'watching notices every kind of change once'() {
        write('watched.md', 'a');
        let calls = 0;
        const stop = vault.watch('watched.md', () => calls++);
        const changes = [
            () => write('watched.md', 'b'),
            () => GLib.unlink(at('watched.md')),
            () => write('watched.md', 'c'),
            () => vault.change('watched.md', () => 'd'),
        ];
        await sleep(50);
        for (const [i, change] of changes.entries()) {
            await change();
            await sleep(400);
            equal([i, calls], [i, i + 1]);
        }
        write('watched.md', 'e');
        stop();
        await sleep(300);
        equal(calls, changes.length);
    },
};

const loop = new GLib.MainLoop(null, false);
let failed = 0;
(async () => {
    for (const [name, run] of Object.entries(tests)) {
        try {
            await run();
            print(`ok - ${name}`);
        } catch (error) {
            failed++;
            print(`not ok - ${name}: ${error.message}\n${error.stack}`);
        }
    }
})().finally(() => loop.quit());
loop.run();
GLib.spawn_sync(null, ['rm', '-r', root], null, GLib.SpawnFlags.SEARCH_PATH, null);
System.exit(failed ? 1 : 0);
