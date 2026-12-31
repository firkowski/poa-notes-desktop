import Adw from 'gi://Adw';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import * as Names from './core/noteNames.js';
import {Vault} from './core/vault.js';

Gio._promisify(Gtk.FileDialog.prototype, 'select_folder', 'select_folder_finish');

export default class PoaNotesPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const settings = this.getSettings();
        window.default_height = 480;

        const page = new Adw.PreferencesPage();
        const notes = new Adw.PreferencesGroup({title: 'Notes'});
        notes.add(folderRow(settings, window));
        page.add(notes);

        const list = new Adw.PreferencesGroup({title: 'Top Bar'});
        list.add(noteRow(settings, 'panel-note', 'List'));
        const hideDone = new Adw.SwitchRow({title: 'Hide completed items'});
        settings.bind('hide-done', hideDone, 'active', Gio.SettingsBindFlags.DEFAULT);
        list.add(hideDone);
        page.add(list);
        window.add(page);
    }
}

function folderRow(settings, window) {
    const row = new Adw.ActionRow({title: 'Folder', subtitle_lines: 2, use_markup: false});
    const button = new Gtk.Button({label: 'Choose…', valign: Gtk.Align.CENTER});
    row.add_suffix(button);
    row.activatable_widget = button;

    const show = () => {
        const folder = settings.get_string('folder');
        row.subtitle = folder.replace(GLib.get_home_dir(), '~') || 'The folder that Syncthing or Obsidian keeps your notes in';
    };
    settings.connect('changed::folder', show);
    show();

    button.connect('clicked', async () => {
        const folder = settings.get_string('folder');
        const dialog = new Gtk.FileDialog({title: 'Choose Notes Folder'});
        if (folder)
            dialog.initial_folder = Gio.File.new_for_path(folder);
        try {
            const chosen = await dialog.select_folder(window, null);
            settings.set_string('folder', chosen.get_path());
        } catch (error) {
            if (!error.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                console.error(error);
        }
    });
    return row;
}

/** Lets one search through all notes in the folder. */
function noteRow(settings, key, title) {
    const row = new Adw.ComboRow({
        title,
        enable_search: true,
        expression: Gtk.PropertyExpression.new(Gtk.StringObject, null, 'string'),
    });
    // GNOME 46 only finds what a name starts with.
    if ('search_match_mode' in row)
        row.search_match_mode = Gtk.StringFilterMatchMode.SUBSTRING;
    let notes = [];
    let filling = false;

    const fill = async () => {
        const folder = settings.get_string('folder');
        let found = [];
        let problem = '';
        try {
            found = folder ? await new Vault(folder).list() : [];
            if (folder && !found.length)
                problem = 'There are no notes in this folder';
        } catch (error) {
            problem = error.message;
        }
        if (folder !== settings.get_string('folder'))
            return;
        filling = true;
        notes = found.filter(path => !Names.isSyncConflict(path)).sort((a, b) => label(a).localeCompare(label(b)));
        row.subtitle = problem;
        row.sensitive = notes.length > 0;
        row.model = Gtk.StringList.new(notes.map(label));
        const index = notes.indexOf(settings.get_string(key));
        row.selected = index < 0 ? Gtk.INVALID_LIST_POSITION : index;
        filling = false;
    };
    row.connect('notify::selected', () => {
        if (!filling && notes[row.selected])
            settings.set_string(key, notes[row.selected]);
    });
    settings.connect('changed::folder', fill);
    fill();
    return row;
}

/** "Shopping (Lists)": the name comes first, so that one can search for it. */
function label(path) {
    const folder = Names.folder(path);
    return folder ? `${Names.title(path)} (${folder})` : Names.title(path);
}
