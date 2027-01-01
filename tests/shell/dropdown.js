/** Uses the list in the top bar the way a person would. Run it with session.sh. */
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {click, key, run, screenshot, sleep, start, type, until, UUID} from './shell.js';

const folder = GLib.build_filenamev([GLib.get_home_dir(), 'Notes']);
const path = GLib.build_filenamev([folder, 'Lists', 'Shopping.md']);
const settings = new Gio.Settings({
    settings_schema: Gio.SettingsSchemaSource
        .new_from_directory(GLib.getenv('POA_SCHEMAS'), Gio.SettingsSchemaSource.get_default(), false)
        .lookup('org.gnome.shell.extensions.poa-notes', false),
});

const read = () => new TextDecoder().decode(GLib.file_get_contents(path)[1]);
const write = text => GLib.file_set_contents(path, text);

function equal(actual, expected, what) {
    if (actual !== expected)
        throw new Error(`${what}\nexpected: ${JSON.stringify(expected)}\n  actual: ${JSON.stringify(actual)}`);
}

const LIST = `const list = Main.panel.statusArea['${UUID}'];
    const all = (actor, out = []) => { for (const child of actor.get_children()) { out.push(child); all(child, out); } return out; };
    const styled = name => all(list.menu.box).filter(it => it.has_style_class_name?.(name) && it.mapped);
    const center = actor => { const [x, y] = actor.get_transformed_position(); const [w, h] = actor.get_transformed_size(); return [x + w / 2, y + h / 2]; };
    const label = actor => all(actor).filter(it => it instanceof St.Label).map(it => it.text).join('');`;
const inList = code => run(LIST + code);
const tasks = () => inList("return styled('poa-task').map(label);");
const position = what => inList(`return center(${what});`);
const message = () => inList("return styled('poa-message').map(label).join();");

const steps = {
    async 'without a folder, it asks for one'() {
        await click(...position('list'));
        await until('the message', () => message() === 'Choose your notes folder to get started');
        await screenshot('1-setup');
        await key('Clutter.KEY_Escape');
        await until('the menu to close', () => inList('return !list.menu.isOpen;'));
    },

    async 'it shows the chosen note'() {
        GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
        write('# Groceries\n- [ ] Milk & **honey**\n- [ ] Eggs 🥚\n  - [ ] Free range <3\n- [x] Bread\n\n' +
            '- A bullet with a [link](https://example.org) and a much longer text that has to wrap\n1. One\n\n---\n> A quote\n\n`code` and ==marked== #tag\n');
        settings.set_string('folder', folder);
        settings.set_string('panel-note', 'Lists/Shopping.md');
        Gio.Settings.sync();
        await click(...position('list'));
        await until('the tasks', () => tasks().join() === 'Milk & honey,Eggs 🥚,Free range <3,Bread');
        equal(inList("return styled('poa-title')[0].label;"), 'Shopping', 'the title');
        await screenshot('2-list');
    },

    async 'a click ticks, and the menu stays open'() {
        await click(...position("styled('poa-task')[1]"));
        await until('the tick', () => read().includes('- [x] Eggs 🥚'));
        await until('the open menu', () => inList('return list.menu.isOpen;'));
        await click(...position("styled('poa-task')[1]"));
        await until('the tick to go away', () => read().includes('- [ ] Eggs 🥚'));
    },

    async 'quick clicks on different tasks all count'() {
        const [first, second] = [position("styled('poa-task')[0]"), position("styled('poa-task')[2]")];
        await click(...first);
        await click(...second);
        await until('both ticks', () => read().includes('[x] Milk') && read().includes('[x] Free'));
        await click(...first);
        await click(...second);
        await until('no ticks', () => read().includes('[ ] Milk') && read().includes('[ ] Free'));
    },

    async 'several items can be typed in a row'() {
        await click(...position("styled('poa-entry')[0]"));
        await type('Tea\nJam\n');
        await until('the items', () => read().includes('  - [ ] Free range <3\n- [ ] Tea\n- [ ] Jam\n- [x] Bread'));
        await until('the new rows', () => tasks().join().includes('Free range <3,Tea,Jam,Bread'));
        equal(inList("return styled('poa-entry')[0].text;"), '', 'the text field');
        await screenshot('3-added');
    },

    async 'a task can be deleted, and brought back'() {
        const before = read();
        const remove = i => position(`styled('poa-delete')[${i}]`);
        await click(...remove(1));
        await until('two tasks to go', () => !read().includes('Eggs') && !read().includes('Free range'));
        await until('the rows to go', () => tasks().join() === 'Milk & honey,Tea,Jam,Bread');
        await screenshot('3b-deleted');
        // Something else happens to the note before it is undone.
        write(`${read()}- [ ] Later\n`);
        await until('the other row', () => tasks().length === 5);
        await sleep(300); // Until the rows below have made room for it.
        await click(...position("styled('poa-undo')[0]"));
        await until('the tasks', () => read() === `${before}- [ ] Later\n`);
        await until('the notice to go', () => inList("return !styled('poa-undo').length;"));
        equal(inList('return list.menu.isOpen;'), true, 'the open menu');
    },

    async 'the only task can be deleted'() {
        const before = read();
        write('- [ ] Only');
        await until('the row', () => tasks().join() === 'Only');
        await sleep(300);
        await click(...position("styled('poa-delete')[0]"));
        await until('the message', () => message() === 'Nothing written yet');
        equal(read(), '', 'the note');
        await click(...position("styled('poa-undo')[0]"));
        await until('the task', () => read() === '- [ ] Only');
        write(before);
        await until('the rows', () => tasks().length > 3);
    },

    async 'changes from another device appear by themselves'() {
        // Syncthing writes a hidden file first and then moves it into place.
        const temporary = GLib.build_filenamev([folder, 'Lists', '.syncthing.Shopping.md.tmp']);
        GLib.file_set_contents(temporary, '- [ ] From the phone\n- [x] Old\n');
        GLib.rename(temporary, path);
        await until('the new text', () => tasks().join() === 'From the phone,Old');
        write('- [ ] Once more\n- [x] Old\n');
        await until('the newer text', () => tasks().join() === 'Once more,Old');
    },

    async 'completed items can be hidden'() {
        settings.set_boolean('hide-done', true);
        await until('fewer rows', () => tasks().join() === 'Once more');
        await click(...position("styled('poa-task')[0]"));
        await until('the message', () => message() === 'All done');
        settings.set_boolean('hide-done', false);
        await until('all rows', () => tasks().join() === 'Once more,Old');
    },

    async 'another note can be chosen in the menu'() {
        const choices = () => inList("return styled('poa-choice').map(it => it.accessible_name);");
        GLib.file_set_contents(GLib.build_filenamev([folder, 'Ideas.md']), '- [ ] Bamboo\n');
        GLib.file_set_contents(GLib.build_filenamev([folder, 'Trip.md']), '- [ ] Tent\n');
        await click(...position("styled('poa-choose')[0]"));
        await until('the notes', () => choices().toSorted().join() === 'Ideas,Shopping,Trip');
        equal(tasks().length, 0, 'the tasks behind it');
        await screenshot('3c-choose');
        await type('sho');
        await until('the match', () => choices().join() === 'Shopping');
        await type('x');
        await until('no match', () => choices().length === 0);
        await key('Clutter.KEY_BackSpace');
        for (let i = 0; i < 3; i++)
            await key('Clutter.KEY_BackSpace');
        await until('all notes', () => choices().length === 3);
        await click(...position("styled('poa-choice').find(it => it.accessible_name === 'Trip')"));
        await until('the other note', () => tasks().join() === 'Tent');
        equal(settings.get_string('panel-note'), 'Trip.md', 'the setting');
        await click(...position("styled('poa-choose')[0]"));
        await until('the notes', () => choices().length === 3);
        await type('shopping\n');
        await until('the first note again', () => tasks().join() === 'Once more,Old');
        equal(inList('return list.menu.isOpen;'), true, 'the open menu');
    },

    async 'a deleted note is noticed, and its return too'() {
        GLib.unlink(path);
        await until('the message', () => message() === 'This note was moved, renamed or deleted');
        await screenshot('4-missing');
        write('- [ ] Back\n');
        await until('the row', () => tasks().join() === 'Back');
    },

    async 'a long note can be scrolled'() {
        write(Array.from({length: 400}, (_, i) => `- [ ] Item ${i}\n`).join(''));
        await until('the rows', () => tasks().length === 250);
        equal(inList("return styled('poa-rows')[0].get_last_child().text;"), 'Open the note to see the rest…', 'the last row');
        const [bottom, height] = inList("const box = list.menu.actor; return [box.get_transformed_position()[1] + box.height, global.stage.height];");
        if (bottom > height)
            throw new Error(`The menu ends at ${bottom}, below the screen`);
        await screenshot('5-long');
    },

    async 'turning it off and on leaves nothing behind'() {
        for (let i = 0; i < 3; i++) {
            run(`Main.extensionManager.disableExtension('${UUID}');`);
            await until('it to be off', () => run(`return !Main.panel.statusArea['${UUID}'];`));
            run(`Main.extensionManager.enableExtension('${UUID}');`);
            await until('it to be on', () => run(`return !!Main.panel.statusArea['${UUID}'];`));
        }
        // While it is still reading the file.
        run(`Main.extensionManager.disableExtension('${UUID}');`);
        write('- [ ] Nobody is looking\n');
        await sleep(400);
    },
};

async function main() {
    await start();
    for (const [name, step] of Object.entries(steps)) {
        await step();
        print(`ok - ${name}`);
    }
}

const loop = new GLib.MainLoop(null, false);
let status = 0;
main().catch(error => {
    printerr(`not ok - ${error.message}\n${error.stack}`);
    status = 1;
}).finally(() => loop.quit());
loop.run();
System.exit(status);
