/** Remote control for the GNOME Shell that session.sh starts: a real pointer and keyboard, but virtual. */
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const UUID = 'poa-notes@firkowski.github.io';

export const sleep = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));

/** Runs code inside GNOME Shell and returns its result. `Main` is there already. */
export function run(code) {
    const [ok, result] = Gio.DBus.session.call_sync('org.gnome.Shell', '/org/gnome/Shell', 'org.gnome.Shell', 'Eval',
        new GLib.Variant('(s)', [`(() => { const {Clutter, Gio, Shell, St} = imports.gi; ${code} })()`]),
        null, Gio.DBusCallFlags.NONE, 5000, null).deepUnpack();
    if (!ok)
        throw new Error(`In GNOME Shell: ${result}\n${code}`);
    return result ? JSON.parse(result) : undefined;
}

/** Waits until [check] returns something truthy. */
export async function until(what, check, seconds = 5) {
    let last;
    for (let i = 0; i < seconds * 20; i++) {
        try {
            const result = check();
            if (result)
                return result;
            last = result;
        } catch (error) {
            last = error;
        }
        await sleep(50);
    }
    throw new Error(`Waited in vain: ${what} (${last})`);
}

export async function start() {
    await until('GNOME Shell to start', () => run('return !Main.layoutManager._startingUp && Main.panel.visible;'), 60);
    run(`Main.overview.hide();
        const backend = Clutter.get_default_backend?.() ?? global.stage.get_context().get_backend();
        const seat = backend.get_default_seat();
        global._pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        global._keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);`);
    await until('the overview to close', () => run('return !Main.overview.visible;'));

    // The other icons in the top bar load one by one and push ours aside.
    let before = '';
    let same = 0;
    await until('the top bar to settle', () => {
        const now = run(`const list = Main.panel.statusArea['${UUID}']; return list?.width ? list.get_transformed_position().join() : '';`);
        same = now && now === before ? same + 1 : 0;
        before = now;
        return same >= 10;
    });

    // Since GNOME 49, windows don't get the very first click of a virtual pointer. This one is for the desktop.
    await click(5, run('return global.stage.height;') - 5);
}

export async function move(x, y) {
    // The first movement after the start can arrive only in part.
    await until(`the pointer to be at ${x}, ${y}`, () => {
        const [atX, atY] = run('return global.get_pointer();');
        if (Math.abs(atX - x) < 2 && Math.abs(atY - y) < 2)
            return true;
        run(`global._pointer.notify_absolute_motion(Clutter.CURRENT_TIME, ${x}, ${y});`);
        return false;
    });
    await sleep(30);
}

export async function click(x, y, button = 'PRIMARY') {
    await move(x, y);
    for (const state of ['PRESSED', 'RELEASED']) {
        run(`global._pointer.notify_button(Clutter.CURRENT_TIME, Clutter.BUTTON_${button}, Clutter.ButtonState.${state});`);
        await sleep(30);
    }
}

export async function type(text) {
    for (const char of text)
        await key(char === '\n' ? 'Clutter.KEY_Return' : `Clutter.unicode_to_keysym(${char.codePointAt(0)})`);
}

export async function key(symbol) {
    for (const state of ['PRESSED', 'RELEASED'])
        run(`global._keyboard.notify_keyval(Clutter.CURRENT_TIME, ${symbol}, Clutter.KeyState.${state});`);
    await sleep(15);
}

/** Saves a picture of the screen if POA_SHOTS says where. */
export async function screenshot(name) {
    const folder = GLib.getenv('POA_SHOTS');
    if (!folder)
        return;
    GLib.mkdir_with_parents(folder, 0o755);
    const path = GLib.build_filenamev([folder, `${name}.png`]);
    GLib.unlink(path);
    run(`const shot = new Shell.Screenshot();
        const stream = Gio.File.new_for_path(${JSON.stringify(path)}).replace(null, false, Gio.FileCreateFlags.NONE, null);
        shot.screenshot(false, stream, (_, result) => { shot.screenshot_finish(result); stream.close(null); global._shot = true; });`);
    await until('the screenshot', () => run('const done = global._shot; delete global._shot; return !!done;'));
}
