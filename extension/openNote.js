import Gio from 'gi://Gio';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const APP = 'io.github.firkowski.PoaNotes.desktop';

/** Opens a note in the Poa app, or in the usual app for Markdown files if Poa isn't installed. */
export function openNote(file) {
    try {
        const context = global.create_app_launch_context(global.get_current_time(), -1);
        const poa = Shell.AppSystem.get_default().lookup_app(APP);
        if (poa)
            poa.get_app_info().launch([file], context);
        else
            Gio.AppInfo.launch_default_for_uri(file.get_uri(), context);
    } catch (error) {
        Main.notifyError('Couldn’t open the note', error.message);
    }
}
