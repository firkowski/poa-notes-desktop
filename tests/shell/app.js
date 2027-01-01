/** Uses the app like a person would, with a keyboard and a pointer. Run it with run.sh. */
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {equal, runAll, sleep} from '../check.js';
import {click, key, move, run, screenshot, start, type, until, UUID} from './shell.js';

const ID = 'io.github.firkowski.PoaNotes';
const home = GLib.get_home_dir();
const folder = `${home}/Notes`;
const at = path => `${folder}/${path}`;
const read = path => new TextDecoder().decode(GLib.file_get_contents(at(path))[1]);
const write = (path, text) => GLib.file_set_contents(at(path), text);
const exists = path => GLib.file_test(at(path), GLib.FileTest.EXISTS);
const settings = new Gio.Settings({
    settings_schema: Gio.SettingsSchemaSource
        .new_from_directory(GLib.getenv('POA_SCHEMAS'), Gio.SettingsSchemaSource.get_default(), false)
        .lookup('org.gnome.shell.extensions.poa-notes', false),
});

const data = GLib.getenv('XDG_DATA_HOME');

const title = () => run("return global.display.focus_window?.title ?? '';");
const isOpen = () => run(`return global.get_window_actors().some(it => it.meta_window.get_wm_class() === '${ID}');`);
const frame = () => run('const it = global.display.focus_window.get_frame_rect(); return [it.x, it.y, it.width, it.height];');

async function holding(modifier, symbol) {
    run(`global._keyboard.notify_keyval(Clutter.CURRENT_TIME, Clutter.KEY_${modifier}_L, Clutter.KeyState.PRESSED);`);
    await key(`Clutter.KEY_${symbol}`);
    run(`global._keyboard.notify_keyval(Clutter.CURRENT_TIME, Clutter.KEY_${modifier}_L, Clutter.KeyState.RELEASED);`);
    await sleep(30);
}

const ctrl = symbol => holding('Control', symbol);
const shift = symbol => holding('Shift', symbol);

/** Chooses something from the window's menus, by its name. */
function choose(name) {
    Gio.DBus.session.call_sync(ID, `/${ID.replaceAll('.', '/')}/window/1`, 'org.gtk.Actions', 'Activate',
        new GLib.Variant('(sava{sv})', [name, [], {}]), null, Gio.DBusCallFlags.NONE, 5000, null);
}

async function launch(...files) {
    Gio.Subprocess.new(['gjs', '-m', `${data}/poa-notes-desktop/main.js`, ...files], Gio.SubprocessFlags.NONE);
    await shown();
}

async function shown() {
    await until('the window', isOpen, 20);
    run(`Main.activateWindow(global.get_window_actors().find(it => it.meta_window.get_wm_class() === '${ID}').meta_window);`);
    await until('the focus', () => run(`return global.display.focus_window?.get_wm_class() === '${ID}';`));
    await sleep(700);
}

/** Clicks along a line until [check] holds, because text is not equally wide everywhere. */
async function clickAlong(y, from, to, check) {
    for (let x = from; x < to && !check(); x += 8) {
        await click(x, y);
        await sleep(1000);
    }
}

function install(...options) {
    const [, , , status] = GLib.spawn_sync(null, [`${GLib.getenv('POA_REPOSITORY')}/install.sh`, ...options],
        null, GLib.SpawnFlags.SEARCH_PATH, null);
    equal(status, 0);
}

const holds = (path, text) => until(`${path} to hold ${JSON.stringify(text)}`, () => {
    const now = exists(path) ? read(path) : null;
    if (now !== text)
        throw new Error(JSON.stringify(now));
    return true;
});

const SHOPPING = '# Shopping\n\n- [ ] 🥚 eggs\n- [x] milk\n- [ ] **dark** coffee, see [[Brands]]\n';

runAll({
    async 'the first start asks for a folder'() {
        GLib.mkdir_with_parents(at('Lists'), 0o755);
        write('Lists/Shopping.md', SHOPPING);
        write('Ideas.md', 'A garden with bamboo 🎋\n');
        write('Brands.md', '> Oat milk: *the grey one*\n\n```\n- [ ] code\n```\n');
        await start();
        install();
        await launch();
        equal(title(), 'Poa Notes');
        await screenshot('a1-setup');
        settings.set_string('folder', folder);
        Gio.Settings.sync();
        await sleep(500);
        await screenshot('a2-notes');
        await ctrl('q');
        await until('the app to end', () => !isOpen());
    },

    async 'opens the note it was asked for'() {
        await launch(at('Lists/Shopping.md'));
        await until('the note', () => title() === 'Shopping');
        await screenshot('a3-note');
    },

    async 'saves by itself and continues lists'() {
        await ctrl('End');
        await key('Clutter.KEY_BackSpace');
        await type('\nbread\ntea');
        await holds('Lists/Shopping.md', `${SHOPPING}- [ ] bread\n- [ ] tea`);
        await type('\n\n');
        await holds('Lists/Shopping.md', `${SHOPPING}- [ ] bread\n- [ ] tea\n`);
    },

    async 'shortcuts and undo, behind an emoji'() {
        write('Lists/Shopping.md', '- [ ] 🥚🥚 eggs');
        await sleep(400);
        await ctrl('End');
        await ctrl('b');
        await type('six');
        await holds('Lists/Shopping.md', '- [ ] 🥚🥚 eggs**six**');
        await ctrl('Return');
        await holds('Lists/Shopping.md', '- [x] 🥚🥚 eggs**six**');
        await ctrl('z');
        await holds('Lists/Shopping.md', '- [ ] 🥚🥚 eggs**six**');
    },

    async 'boxes and bullets behave like one character'() {
        const path = 'Lists/Shopping.md';
        const start = async text => {
            write(path, text);
            await sleep(400);
            await ctrl('End');
        };
        await start('- [ ] a\n- [ ] 🥚');
        await key('Clutter.KEY_Home');
        await type('1');
        await holds(path, '- [ ] a\n- [ ] 1🥚');
        // Left of the text comes the end of the line above.
        await key('Clutter.KEY_Home');
        await key('Clutter.KEY_Left');
        await type('2');
        await holds(path, '- [ ] a2\n- [ ] 1🥚');
        await key('Clutter.KEY_Home');
        await type('\n');
        await holds(path, '- [ ] \n- [ ] a2\n- [ ] 1🥚');
        await key('Clutter.KEY_Up');
        await type('new');
        await holds(path, '- [ ] new\n- [ ] a2\n- [ ] 1🥚');
        await key('Clutter.KEY_Home');
        await key('Clutter.KEY_BackSpace');
        await holds(path, 'new\n- [ ] a2\n- [ ] 1🥚');
        await ctrl('z');
        await holds(path, '- [ ] new\n- [ ] a2\n- [ ] 1🥚');

        await start('1. [ ] a\n  * b');
        await key('Clutter.KEY_Home');
        await ctrl('BackSpace');
        await key('Clutter.KEY_Up');
        await key('Clutter.KEY_Home');
        await key('Clutter.KEY_BackSpace');
        await holds(path, '1. a\n  b');
        await start('');
        await type('- one\n- [ ] two');
        await holds(path, '- one\n- - [ ] two');
    },

    async 'Tab makes subtasks, and Shift+Tab takes them out again'() {
        const path = 'Lists/Shopping.md';
        write(path, 'Food\n- [ ] 🥚 cake');
        await sleep(400);
        await ctrl('End');
        // Nothing above that it could belong to.
        await key('Clutter.KEY_Tab');
        await type('\n');
        await key('Clutter.KEY_Tab');
        await type('eggs\nflour');
        await holds(path, 'Food\n- [ ] 🥚 cake\n\t- [ ] eggs\n\t- [ ] flour');
        await screenshot('a3b-subtasks');
        await shift('Tab');
        await type('!');
        await holds(path, 'Food\n- [ ] 🥚 cake\n\t- [ ] eggs\n- [ ] flour!');
        await key('Clutter.KEY_Tab');
        await ctrl('z');
        await holds(path, 'Food\n- [ ] 🥚 cake\n\t- [ ] eggs\n- [ ] flour!');
        // Several at once, with the cursor at the upper end of the selection.
        await shift('Up');
        await shift('Tab');
        await holds(path, 'Food\n- [ ] 🥚 cake\n- [ ] eggs\n- [ ] flour!');
        await key('Clutter.KEY_Tab');
        await holds(path, 'Food\n- [ ] 🥚 cake\n\t- [ ] eggs\n\t- [ ] flour!');
        // In other text it is still just a tab.
        await ctrl('Home');
        await key('Clutter.KEY_Tab');
        await holds(path, '\tFood\n- [ ] 🥚 cake\n\t- [ ] eggs\n\t- [ ] flour!');
    },

    async 'an emptied note is saved, and others can still be opened'() {
        write('Lists/Shopping.md', '- [ ] a');
        await sleep(400);
        await ctrl('a');
        await key('Clutter.KEY_BackSpace');
        await holds('Lists/Shopping.md', '');
        await type('- b');
        await holds('Lists/Shopping.md', '- b');
        await ctrl('a');
        await key('Clutter.KEY_BackSpace');
        await ctrl('f');
        await type('bamboo');
        await sleep(600);
        await type('\n');
        await until('the other note', () => title() === 'Ideas');
        equal(read('Lists/Shopping.md'), '');
        await ctrl('f');
        await ctrl('a');
        await type('shopping');
        await sleep(600);
        await type('\n');
        await until('the first note', () => title() === 'Shopping');
        await ctrl('f');
        await key('Clutter.KEY_Escape');
        await sleep(300);
        // Back to the text, which is where the next step types.
        const [x, y, width] = frame();
        await click(x + width * 0.7, y + 200);
    },

    async 'a click ticks'() {
        write('Lists/Shopping.md', '- [ ] a\n- [ ] 🥚 b\n- [ ] c\n');
        await sleep(400);
        const [x, y, width] = frame();
        await clickAlong(y + 68, x + width * 0.3 + 42, x + width * 0.3 + 90, () => read('Lists/Shopping.md').includes('[x]'));
        await screenshot('a4-ticked');
        equal(read('Lists/Shopping.md'), '- [x] a\n- [ ] 🥚 b\n- [ ] c\n');
    },

    async 'a click on a web link opens the browser'() {
        const opened = `${home}/opened`;
        const urls = () => GLib.file_test(opened, GLib.FileTest.EXISTS) ? new TextDecoder().decode(GLib.file_get_contents(opened)[1]).trim().split('\n') : [];
        GLib.file_set_contents(`${data}/applications/browser.desktop`,
            `[Desktop Entry]\nType=Application\nName=Browser\nExec=sh -c 'echo "$1" >> ${opened}' sh %u\nMimeType=x-scheme-handler/https;\n`);
        GLib.file_set_contents(`${data}/applications/mimeinfo.cache`, '[MIME Cache]\nx-scheme-handler/https=browser.desktop;\n');
        const path = 'Lists/Shopping.md';
        const note = '- [ ] 🥚 https://example.org/a?b=1&c=(d).\n[a long enough name](https://example.org/b)\n`https://example.org/code`\n[[Brands and more brands]]\nhttps://example.org/last';
        write(path, note);
        await sleep(600);
        await screenshot('a4b-links');
        const [x, y, width] = frame();
        const [left, top, line] = [x + width * 0.3 + 42, y + 68, 22];
        await click(left + 120, top);
        await until('the first link', () => urls().length === 1);
        await click(left + 60, top + line);
        await until('the second link', () => urls().length === 2);
        await click(left + 60, top + 2 * line);
        await click(left + 60, top + 3 * line);
        await click(left + 400, top + 4 * line);
        await sleep(700);
        equal(urls(), ['https://example.org/a?b=1&c=(d)', 'https://example.org/b']);

        // Dragging selects, as anywhere else in the text.
        await move(left + 20, top + line);
        run('global._pointer.notify_button(Clutter.CURRENT_TIME, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);');
        await move(left + 50, top + line);
        await move(left + 90, top + line);
        run('global._pointer.notify_button(Clutter.CURRENT_TIME, Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);');
        await sleep(500);
        equal(urls().length, 2);
        await type('X');
        await until('the selection to be replaced', () => /^\[.*X.*\]\(https/m.test(read(path)) && read(path).length < note.length);
    },

    async 'typing and a change from another device both stay'() {
        write('Lists/Shopping.md', '- [ ] a\n- [ ] b\n- [ ] c');
        await sleep(400);
        await ctrl('End');
        await type('d');
        write('Lists/Shopping.md', '- [ ] 🥛 new\n- [x] a\n- [ ] b\n- [ ] c');
        await type('ef');
        await holds('Lists/Shopping.md', '- [ ] 🥛 new\n- [x] a\n- [ ] b\n- [ ] cdef');
        await type('g');
        await holds('Lists/Shopping.md', '- [ ] 🥛 new\n- [x] a\n- [ ] b\n- [ ] cdefg');
    },

    async 'both versions of the same line are kept'() {
        await type('mine');
        write('Lists/Shopping.md', '- [ ] theirs');
        await holds('Lists/Shopping.md', '- [ ] 🥛 new\n- [x] a\n- [ ] b\n- [ ] cdefgmine');
        const copies = [...Gio.File.new_for_path(at('Lists')).enumerate_children('standard::name', 0, null)]
            .map(it => it.get_name()).filter(it => it.includes('conflict'));
        equal(copies.map(it => read(`Lists/${it}`)), ['- [ ] theirs']);
        await sleep(300);
        await screenshot('a5-conflict');
        GLib.unlink(at(`Lists/${copies[0]}`));
    },

    async 'a note deleted elsewhere can be kept'() {
        write('Lists/Shopping.md', '- [ ] a');
        await sleep(400);
        GLib.unlink(at('Lists/Shopping.md'));
        await sleep(600);
        await type('lost');
        await sleep(1200);
        equal(exists('Lists/Shopping.md'), false);
        await screenshot('a6-gone');
        write('Lists/Shopping.md', '- [ ] back');
        await sleep(600);
        await ctrl('End');
        await type('!');
        await holds('Lists/Shopping.md', '- [ ] back!');

        GLib.unlink(at('Lists/Shopping.md'));
        await sleep(600);
        const [x, y, width] = frame();
        await click(x + width - 50, y + 66);
        await holds('Lists/Shopping.md', '- [ ] back!');
    },

    async 'shows a list in the top bar, and renaming keeps it there'() {
        choose('show-in-top-bar');
        await until('the list', () => settings.get_string('panel-note') === 'Lists/Shopping.md');
        await key('Clutter.KEY_F2');
        await sleep(500);
        await screenshot('a7-rename');
        await type('Food\n');
        await until('the new name', () => title() === 'Food');
        await until('the list', () => settings.get_string('panel-note') === 'Lists/Food.md');
        equal([exists('Lists/Shopping.md'), read('Lists/Food.md')], [false, '- [ ] back!']);
    },

    async 'deletes to the trash'() {
        choose('delete');
        await until('the note to go', () => title() === 'Poa Notes');
        equal([exists('Lists/Food.md'), read('.trash/Food.md')], [false, '- [ ] back!']);
        await sleep(300);
        await screenshot('a8-deleted');
        const [x, y, width, height] = frame();
        await clickAlong(y + height - 38, x + width / 2, x + width / 2 + 180, () => exists('Lists/Food.md'));
        await until('the note', () => title() === 'Food');
    },

    async 'finds notes by their text'() {
        await ctrl('f');
        await type('bamboo');
        await sleep(600);
        await screenshot('a9-search');
        await type('\n');
        await until('the note', () => title() === 'Ideas');
    },

    async 'new notes, saved even when closing right away'() {
        await ctrl('n');
        await sleep(500);
        await type('Trip\n');
        await until('the note', () => title() === 'Trip');
        await type('- [ ] tent\nmap');
        await ctrl('w');
        await until('the app to end', () => !isOpen());
        equal(read('Trip.md'), '- [ ] tent\n- [ ] map');
    },

    async 'dark and narrow'() {
        write('Lists/Shopping.md', SHOPPING);
        GLib.setenv('ADW_DEBUG_COLOR_SCHEME', 'prefer-dark', true);
        await launch(at('Lists/Shopping.md'));
        await until('the note', () => title() === 'Shopping');
        await screenshot('b1-dark');
        run('global.display.focus_window.move_resize_frame(true, 100, 60, 400, 600);');
        await sleep(600);
        await screenshot('b2-narrow');
        await ctrl('q');
        await until('the app to end', () => !isOpen());
    },

    async 'the title in the top bar opens the app'() {
        settings.set_string('panel-note', 'Lists/Shopping.md');
        Gio.Settings.sync();
        const center = what => run(`const list = Main.panel.statusArea['${UUID}'];
            const all = actor => actor.get_children().flatMap(it => [it, ...all(it)]);
            const actor = ${what}; const [x, y] = actor.get_transformed_position(); const [w, h] = actor.get_transformed_size();
            return [x + w / 2, y + h / 2];`);
        await click(...center('list'));
        await until('the menu', () => run(`return Main.panel.statusArea['${UUID}'].menu.isOpen;`));
        await sleep(300);
        await click(...center("all(list.menu.box).find(it => it.has_style_class_name?.('poa-title'))"));
        await shown();
        await until('the note', () => title() === 'Shopping');
        run(`global._app = imports.gi.Shell.WindowTracker.get_default().focus_app;`);
        equal(run('return [global._app.get_name(), global._app.get_id()];'), ['Poa Notes', `${ID}.desktop`]);
        await screenshot('b3-from-top-bar');
        await ctrl('q');
        await until('the app to end', () => !isOpen());
    },

    async 'removing leaves only the notes'() {
        install('--remove');
        const left = GLib.spawn_sync(null, ['find', data, '-ipath', '*poa*notes*'], null, GLib.SpawnFlags.SEARCH_PATH, null)[1];
        equal([new TextDecoder().decode(left), exists('Lists/Shopping.md')], ['', true]);
    },
});
