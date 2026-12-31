/** Opens the settings window and the note itself. Run it with run.sh. */
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import System from 'system';

import {click, key, run, screenshot, sleep, start, until, UUID} from './shell.js';

const home = GLib.get_home_dir();
const folder = GLib.build_filenamev([home, 'Notes']);
const opened = GLib.build_filenamev([home, 'opened']);
const settings = new Gio.Settings({
    settings_schema: Gio.SettingsSchemaSource
        .new_from_directory(GLib.getenv('POA_SCHEMAS'), Gio.SettingsSchemaSource.get_default(), false)
        .lookup('org.gnome.shell.extensions.poa-notes', false),
});

/** Stands in for the app that opens Markdown files. */
function installReader() {
    const applications = GLib.build_filenamev([GLib.getenv('XDG_DATA_HOME'), 'applications']);
    GLib.mkdir_with_parents(applications, 0o755);
    GLib.file_set_contents(`${applications}/reader.desktop`,
        `[Desktop Entry]\nType=Application\nName=Reader\nExec=sh -c 'echo "$1" > ${opened}' sh %f\nMimeType=text/markdown;text/plain;\n`);
    GLib.file_set_contents(`${applications}/mimeinfo.cache`,
        '[MIME Cache]\ntext/markdown=reader.desktop;\ntext/plain=reader.desktop;\n');
}

async function main() {
    GLib.mkdir_with_parents(`${folder}/Lists`, 0o755);
    for (const name of ['Ideas', 'Lists/Packing', 'Lists/Shopping'])
        GLib.file_set_contents(`${folder}/${name}.md`, `- [ ] ${name}\n`);
    installReader();
    settings.set_string('folder', folder);
    settings.set_string('panel-note', 'Lists/Shopping.md');
    Gio.Settings.sync();
    await start();

    const center = what => run(`const list = Main.panel.statusArea['${UUID}'];
        const all = (actor, out = []) => { for (const child of actor.get_children()) { out.push(child); all(child, out); } return out; };
        const actor = ${what}; const [x, y] = actor.get_transformed_position(); const [w, h] = actor.get_transformed_size();
        return [x + w / 2, y + h / 2];`);
    const styled = name => center(`all(list.menu.box).find(it => it.has_style_class_name?.('${name}'))`);
    const isOpen = () => run(`return Main.panel.statusArea['${UUID}'].menu.isOpen;`);

    await click(...center('list'));
    await until('the menu', isOpen);
    await click(...styled('poa-title'));
    await until('the note to open', () => GLib.file_test(opened, GLib.FileTest.EXISTS) &&
        new TextDecoder().decode(GLib.file_get_contents(opened)[1]).trim() === `${folder}/Lists/Shopping.md`);
    await until('the menu to close', () => !isOpen());
    print('ok - the title opens the note');

    await click(...center('list'));
    await until('the menu', isOpen);
    await click(...styled('poa-settings'));
    const title = await until('the settings window', () => run(`return global.get_window_actors()
        .map(it => it.meta_window.title).find(it => it?.includes('Poa'));`));
    // GNOME doesn't always give a new window the focus, and then the first click only does that.
    run("Main.activateWindow(global.get_window_actors().find(it => it.meta_window.title?.includes('Poa')).meta_window);");
    await until('the focus', () => run("return !!global.display.focus_window?.title.includes('Poa');"));
    await sleep(800);
    await screenshot('6-settings');
    print(`ok - the settings open (${title})`);

    // To the list of notes, and pick another one by typing its name.
    const [x, y, width] = run(`const it = global.get_window_actors().find(it => it.meta_window.title?.includes('Poa')).meta_window.get_frame_rect();
        return [it.x, it.y, it.width];`);
    await click(x + width / 2, y + 255);
    await sleep(500);
    await screenshot('7-notes');
    for (const char of 'pack')
        await key(`Clutter.KEY_${char}`);
    await sleep(500);
    await key('Clutter.KEY_Down');
    await key('Clutter.KEY_Return');
    await until('the other note to be chosen', () => settings.get_string('panel-note') === 'Lists/Packing.md');
    await screenshot('8-chosen');
    print('ok - another note can be found by its name');
}

const loop = new GLib.MainLoop(null, false);
let status = 0;
main().catch(error => {
    printerr(`not ok - ${error.message}\n${error.stack}`);
    status = 1;
}).finally(() => loop.quit());
loop.run();
System.exit(status);
