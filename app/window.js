import Adw from 'gi://Adw?version=1';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import * as Names from './core/noteNames.js';
import {Editor} from './editor.js';
import {Notes} from './notes.js';

Gio._promisify(Gtk.FileDialog.prototype, 'select_folder', 'select_folder_finish');
Gio._promisify(Gtk.UriLauncher.prototype, 'launch', 'launch_finish');
Gio._promisify(Adw.AlertDialog.prototype, 'choose', 'choose_finish');

/** More rows than this would take a moment to build, and search finds the others. */
const MAX_ROWS = 500;

/** After that, one can close the window without waiting for the last changes to be saved. */
const CLOSE_TIMEOUT_MS = 5000;

/** Fails if [promise] takes longer than [ms]. */
function inTime(promise, ms) {
    return new Promise((resolve, reject) => {
        let timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            timer = 0;
            reject(new Error('it takes too long'));
            return GLib.SOURCE_REMOVE;
        });
        promise.then(resolve, reject).finally(() => timer && GLib.source_remove(timer));
    });
}

export const Window = GObject.registerClass(
class PoaWindow extends Adw.ApplicationWindow {
    #settings;
    #handlers;
    #notes = null;
    #entries = [];
    #shown = '';
    #searching = null;
    #closing = false;

    #editor;
    #split;
    #sidebar;
    #search;
    #list;
    #listPages;
    #title;
    #contentPages;
    #noteMenu;
    #banner;
    #toasts;
    #topBarAction;

    constructor(application, settings) {
        super({application, title: 'Poa Notes', default_width: 900, default_height: 640, width_request: 360, height_request: 300});
        this.#settings = settings;
        this.#editor = new Editor({
            gone: isGone => (this.#banner.revealed = isGone),
            conflict: path => this.#toast(`The other device’s version is now in “${Names.title(path)}”`, 'Open', () => this.openNote(path)),
            link: url => this.#openLink(url),
            problem: error => this.#toast(`Couldn’t save, trying again: ${error.message}`),
        });
        this.#build();
        this.#addActions();

        this.#handlers = [
            settings.connect('changed::folder', () => this.#changeFolder()),
            settings.connect('changed::panel-note', () => this.#updateTopBarAction()),
        ];
        this.connect('notify::is-active', () => this.is_active && this.refresh());
        this.connect('close-request', () => this.#onClose());
        this.#useFolder();
    }

    // --- Building

    #build() {
        this.#split = new Adw.NavigationSplitView({min_sidebar_width: 220, max_sidebar_width: 300, sidebar_width_fraction: 0.3});
        this.#split.sidebar = new Adw.NavigationPage({title: 'Notes', child: this.#buildSidebar()});
        this.#split.content = new Adw.NavigationPage({title: 'Note', child: this.#buildContent()});
        this.#toasts = new Adw.ToastOverlay({child: this.#split});
        this.content = this.#toasts;

        const narrow = new Adw.Breakpoint({condition: Adw.BreakpointCondition.parse('max-width: 560sp')});
        narrow.add_setter(this.#split, 'collapsed', true);
        this.add_breakpoint(narrow);
    }

    #buildSidebar() {
        const menu = new Gio.Menu();
        menu.append('Choose Folder…', 'win.choose-folder');
        menu.append('About Poa Notes', 'app.about');

        const header = new Adw.HeaderBar();
        header.pack_start(new Gtk.Button({icon_name: 'list-add-symbolic', tooltip_text: 'New Note (Ctrl+N)', action_name: 'win.new'}));
        header.pack_end(new Gtk.MenuButton({icon_name: 'open-menu-symbolic', tooltip_text: 'Main Menu', menu_model: menu, primary: true}));

        this.#search = new Gtk.SearchEntry({placeholder_text: 'Search notes', margin_start: 12, margin_end: 12, margin_bottom: 6});
        this.#search.connect('search-changed', () => this.#showList());
        this.#search.connect('activate', () => this.#list.get_row_at_index(0)?.activate());
        this.#search.connect('stop-search', () => (this.#search.text = ''));

        this.#list = new Gtk.ListBox({css_classes: ['navigation-sidebar']});
        this.#list.connect('row-activated', (_list, row) => row.path && this.openNote(row.path));

        this.#listPages = new Gtk.Stack();
        this.#listPages.add_named(new Gtk.ScrolledWindow({child: this.#list, hscrollbar_policy: Gtk.PolicyType.NEVER, vexpand: true}), 'list');
        this.#listPages.add_named(new Adw.StatusPage({title: 'No Results', icon_name: 'system-search-symbolic', css_classes: ['compact']}), 'nothing');
        this.#listPages.add_named(new Adw.StatusPage({title: 'No Notes Yet', css_classes: ['compact']}), 'empty');

        this.#sidebar = new Adw.ToolbarView({content: this.#listPages});
        this.#sidebar.add_top_bar(header);
        this.#sidebar.add_top_bar(this.#search);
        return this.#sidebar;
    }

    #buildContent() {
        const menu = new Gio.Menu();
        const topBar = new Gio.Menu();
        topBar.append('Show in Top Bar', 'win.show-in-top-bar');
        menu.append_section(null, topBar);
        const manage = new Gio.Menu();
        manage.append('Rename…', 'win.rename');
        manage.append('Delete', 'win.delete');
        menu.append_section(null, manage);

        this.#title = new Adw.WindowTitle();
        this.#noteMenu = new Gtk.MenuButton({icon_name: 'view-more-symbolic', tooltip_text: 'Note Menu', menu_model: menu});
        const header = new Adw.HeaderBar({title_widget: this.#title});
        header.pack_end(this.#noteMenu);

        this.#banner = new Adw.Banner({title: 'This note was renamed or deleted on another device', button_label: 'Keep It Here'});
        this.#banner.connect('button-clicked', () => this.#try(async () => {
            await this.#editor.keep();
            this.#noteOpened();
            await this.refresh();
        }));

        const choose = new Gtk.Button({
            label: 'Choose Folder…', action_name: 'win.choose-folder', halign: Gtk.Align.CENTER, css_classes: ['pill', 'suggested-action'],
        });
        this.#contentPages = new Gtk.Stack({vexpand: true});
        this.#contentPages.add_named(new Adw.StatusPage({
            title: 'Where Are Your Notes?',
            description: 'Choose the folder that Syncthing or Obsidian keeps them in',
            icon_name: 'folder-symbolic', child: choose,
        }), 'setup');
        this.#contentPages.add_named(new Adw.StatusPage({title: 'No Note Open', icon_name: 'document-edit-symbolic'}), 'none');
        this.#contentPages.add_named(this.#editor.widget, 'editor');

        const content = new Adw.ToolbarView({content: this.#contentPages, css_classes: ['poa-content']});
        content.add_top_bar(header);
        content.add_top_bar(this.#banner);
        return content;
    }

    #addActions() {
        const add = (name, run, ...accelerators) => {
            const action = new Gio.SimpleAction({name});
            action.connect('activate', run);
            this.add_action(action);
            this.application.set_accels_for_action(`win.${name}`, accelerators);
        };
        add('choose-folder', () => this.#chooseFolder());
        add('new', () => this.#newNote(), '<Control>n');
        add('search', () => {
            this.#split.show_content = false;
            this.#search.grab_focus();
        }, '<Control>f');
        add('rename', () => this.#rename(), 'F2');
        add('delete', () => this.#delete());
        add('bold', () => this.#editor.toggleWrap('**'), '<Control>b');
        add('italic', () => this.#editor.toggleWrap('*'), '<Control>i');
        add('task', () => this.#editor.toggleTasks(), '<Control>Return');
        add('close', () => this.close(), '<Control>w');

        this.#topBarAction = Gio.SimpleAction.new_stateful('show-in-top-bar', null, GLib.Variant.new_boolean(false));
        this.#topBarAction.connect('activate', () =>
            this.#settings.set_string('panel-note', this.#isInTopBar() ? '' : this.#editor.path));
        this.add_action(this.#topBarAction);
        this.#updateNoteActions();
    }

    #isInTopBar() {
        return !!this.#editor.path && this.#settings.get_string('panel-note') === this.#editor.path;
    }

    #updateTopBarAction() {
        this.#topBarAction.set_state(GLib.Variant.new_boolean(this.#isInTopBar()));
    }

    #updateNoteActions() {
        for (const name of ['rename', 'delete', 'bold', 'italic', 'task', 'show-in-top-bar'])
            this.lookup_action(name).enabled = !!this.#editor.path;
        this.lookup_action('new').enabled = !!this.#notes;
        this.#noteMenu.visible = !!this.#editor.path;
        this.#updateTopBarAction();
    }

    // --- The folder and its notes

    async #changeFolder() {
        await this.#try(() => this.#editor.save());
        await this.#editor.close();
        this.#useFolder();
    }

    #useFolder() {
        const folder = this.#settings.get_string('folder');
        this.#notes = folder ? new Notes(folder) : null;
        this.#entries = [];
        this.#noteClosed();
        this.refresh();
    }

    async #chooseFolder() {
        const dialog = new Gtk.FileDialog({title: 'Choose Notes Folder'});
        const folder = this.#settings.get_string('folder');
        if (folder)
            dialog.initial_folder = Gio.File.new_for_path(folder);
        let chosen;
        try {
            chosen = await dialog.select_folder(this, null);
        } catch (error) {
            if (!error.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                this.#toast(error.message);
            return;
        }
        if (chosen.get_path())
            this.#settings.set_string('folder', chosen.get_path());
        else
            this.#toast('Please choose a folder on this computer');
    }

    /** Looks for notes that were added, changed or removed. */
    async refresh() {
        const notes = this.#notes;
        let entries = [];
        try {
            entries = await notes?.entries() ?? [];
        } catch (error) {
            this.#toast(error.message);
        }
        if (notes !== this.#notes)
            return;
        this.#entries = entries.sort((a, b) => b.modified - a.modified || a.path.localeCompare(b.path));
        await this.#showList();
    }

    async #showList() {
        this.#searching?.cancel();
        const query = this.#search.text.trim();
        let entries = this.#entries;
        if (query && this.#notes) {
            const searching = this.#searching = new Gio.Cancellable();
            entries = await this.#notes.search(query, entries, searching);
            if (!entries)
                return;
        }
        const key = JSON.stringify(entries.map(({path, snippet}) => [path, snippet]));
        if (key !== this.#shown) {
            this.#shown = key;
            this.#list.remove_all();
            for (const entry of entries.slice(0, MAX_ROWS))
                this.#list.append(new NoteRow(entry));
            if (entries.length > MAX_ROWS)
                this.#list.append(new Gtk.ListBoxRow({activatable: false, selectable: false, child: new Gtk.Label({label: 'Search to find older notes', css_classes: ['dim-label']})}));
        }
        this.#listPages.visible_child_name = entries.length ? 'list' : query ? 'nothing' : 'empty';
        this.#listPages.visible = !!this.#notes;
        this.#search.visible = !!this.#notes;
        this.#selectRow();
    }

    #selectRow() {
        let row = null;
        for (let i = 0; (row = this.#list.get_row_at_index(i)); i++) {
            if (row.path && row.path === this.#editor.path)
                break;
        }
        this.#list.select_row(row);
    }

    // --- One note

    /** Opens a file that another program, such as the list in the top bar, asked for. */
    async openFile(file) {
        const folder = this.#settings.get_string('folder');
        const path = folder ? Gio.File.new_for_path(folder).get_relative_path(file) : null;
        if (path)
            await this.openNote(path);
        else
            this.#toast('That file isn’t in your notes folder');
    }

    async openNote(path) {
        if (path !== this.#editor.path) {
            await this.#try(() => this.#editor.open(this.#notes, path));
            this.#selectRow();
            if (this.#editor.path !== path)
                return;
        }
        this.#noteOpened();
        this.#editor.focus();
    }

    #noteOpened() {
        const {path} = this.#editor;
        this.#title.title = Names.title(path);
        this.#title.subtitle = Names.folder(path);
        this.title = Names.title(path);
        this.#contentPages.visible_child_name = 'editor';
        this.#split.show_content = true;
        this.#updateNoteActions();
        this.#selectRow();
    }

    #noteClosed() {
        this.#title.title = '';
        this.#title.subtitle = '';
        this.title = 'Poa Notes';
        this.#contentPages.visible_child_name = this.#notes ? 'none' : 'setup';
        this.#split.show_content = !this.#notes;
        this.#updateNoteActions();
        this.#selectRow();
    }

    async #openLink(url) {
        try {
            await new Gtk.UriLauncher({uri: url}).launch(this, null);
        } catch (error) {
            if (!error.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                this.#toast(`Couldn’t open the link: ${error.message}`);
        }
    }

    async #newNote() {
        const title = await this.#askForTitle('New Note', 'Create', '');
        if (title === null)
            return;
        await this.#try(async () => {
            const path = await this.#notes.create('', title);
            this.#search.text = '';
            await this.openNote(path);
            await this.refresh();
        });
    }

    async #rename() {
        const old = this.#editor.path;
        const title = await this.#askForTitle('Rename Note', 'Rename', Names.title(old));
        if (title === null || this.#editor.path !== old)
            return;
        await this.#try(async () => {
            const inTopBar = this.#isInTopBar();
            const path = await this.#editor.rename(title);
            if (!path) {
                this.#toast('Another note already has that name');
                return;
            }
            if (inTopBar)
                this.#settings.set_string('panel-note', path);
            this.#noteOpened();
            await this.refresh();
        });
    }

    async #delete() {
        const {path} = this.#editor;
        const notes = this.#notes;
        await this.#try(async () => {
            const trashed = await this.#editor.trash();
            this.#noteClosed();
            await this.refresh();
            this.#toast(`“${Names.title(path)}” deleted`, 'Undo', () => this.#try(async () => {
                const restored = await notes.restore(trashed, path);
                await this.refresh();
                await this.openNote(restored);
            }));
        });
    }

    async #askForTitle(heading, action, title) {
        const entry = new Gtk.Entry({text: title, placeholder_text: 'Title', activates_default: true});
        const dialog = new Adw.AlertDialog({heading, extra_child: entry, default_response: 'ok', close_response: 'cancel', focus_widget: entry});
        dialog.add_response('cancel', 'Cancel');
        dialog.add_response('ok', action);
        dialog.set_response_appearance('ok', Adw.ResponseAppearance.SUGGESTED);
        const check = () => dialog.set_response_enabled('ok', Names.sanitize(entry.text) !== null);
        entry.connect('changed', check);
        check();
        return await dialog.choose(this, null) === 'ok' ? entry.text : null;
    }

    // --- Everything else

    #toast(title, button, run) {
        const toast = new Adw.Toast({title, use_markup: false});
        if (button) {
            toast.button_label = button;
            toast.connect('button-clicked', run);
            toast.timeout = 10;
            // Shown right away, because it answers what was just done.
            toast.priority = Adw.ToastPriority.HIGH;
        }
        this.#toasts.add_toast(toast);
    }

    async #try(task) {
        try {
            await task();
            return true;
        } catch (error) {
            console.error(error);
            this.#toast(error.message);
            return false;
        }
    }

    /** The window stays until everything is saved. */
    #onClose() {
        if (this.#closing)
            return false;
        inTime(this.#editor.save(), CLOSE_TIMEOUT_MS).catch(async error => {
            const dialog = new Adw.AlertDialog({heading: 'Close Without Saving?', body: `Your last changes couldn’t be saved: ${error.message}`});
            dialog.add_response('cancel', 'Cancel');
            dialog.add_response('close', 'Close Anyway');
            dialog.set_response_appearance('close', Adw.ResponseAppearance.DESTRUCTIVE);
            if (await dialog.choose(this, null) !== 'close')
                throw error;
        }).then(() => {
            this.#closing = true;
            this.#handlers.forEach(id => this.#settings.disconnect(id));
            this.#searching?.cancel();
            this.#editor.destroy();
            this.close();
        }, () => {});
        return true;
    }
});

const NoteRow = GObject.registerClass(
class PoaNoteRow extends Gtk.ListBoxRow {
    constructor({path, snippet}) {
        super();
        this.path = path;
        const label = (text, css_classes) => new Gtk.Label({label: text, xalign: 0, ellipsize: Pango.EllipsizeMode.END, css_classes});
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 2, margin_top: 6, margin_bottom: 6});
        const conflict = Names.isSyncConflict(path) ? ' (sync conflict)' : '';
        box.append(label(Names.title(path) + conflict, []));
        if (snippet || Names.folder(path))
            box.append(label(snippet || Names.folder(path), ['dim-label', 'caption']));
        this.child = box;
    }
});
