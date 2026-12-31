/** A few helpers for tests that run in gjs. */
import GLib from 'gi://GLib';
import System from 'system';

export const sleep = ms => new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
    resolve();
    return GLib.SOURCE_REMOVE;
}));

export function equal(actual, expected) {
    const [a, b] = [actual, expected].map(it => JSON.stringify(it));
    if (a !== b)
        throw new Error(`expected ${b}, got ${a}`);
}

/** A temporary folder with `at`, `read` and `write` for paths in it. */
export function temporaryFolder() {
    const root = GLib.dir_make_tmp('poa-XXXXXX');
    const at = path => GLib.build_filenamev([root, path]);
    return {
        root, at,
        read: path => new TextDecoder().decode(GLib.file_get_contents(at(path))[1]),
        write(path, text) {
            GLib.mkdir_with_parents(GLib.path_get_dirname(at(path)), 0o755);
            GLib.file_set_contents(at(path), text);
        },
        remove: () => GLib.spawn_sync(null, ['rm', '-r', root], null, GLib.SpawnFlags.SEARCH_PATH, null),
    };
}

/** Runs all [tests] one after the other, then [finish], and ends the program. */
export function runAll(tests, finish = () => {}) {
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
    finish();
    System.exit(failed ? 1 : 0);
}
