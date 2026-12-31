import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {NoteChooser} from './noteChooser.js';
import {column, NoteRows, wrappingLabel} from './noteRows.js';
import {openNote} from './openNote.js';
import {ShownNote} from './shownNote.js';

/** The icon in the top bar and the list that drops down from it. */
export const PanelList = GObject.registerClass(
class PoaPanelList extends PanelMenu.Button {
    #settings;
    #note;
    #title;
    #choose;
    #chooser;
    #list;
    #rows;
    #scroll;
    #message;
    #setup;
    #entry;
    #notice;
    #undo;
    #undoDelete = null;

    constructor(extension) {
        super(0.5, 'Poa Notes');
        this.#settings = extension.getSettings();
        const icons = extension.dir.get_child('icons');
        const icon = Gio.icon_new_for_string(icons.get_child('poa-notes-symbolic.svg').get_path());
        this.add_child(new St.Icon({gicon: icon, style_class: 'system-status-icon'}));
        this.menu.box.add_style_class_name('poa-menu');

        this.#addHeader(extension);
        // Either the note or the choice of notes is visible.
        this.#list = column({x_expand: true});
        this.#chooser = new NoteChooser(path => {
            this.#settings.set_string('panel-note', path);
            this.#showChooser(false);
        });
        this.menu.box.add_child(this.#list);
        this.menu.box.add_child(this.#chooser);
        this.#addNote(icons, extension);
        this.#addEntry();
        this.menu.connect('open-state-changed', (_menu, open) => {
            this.#say('');
            this.#showChooser(false);
            if (open && this.#entry.visible)
                this.#entry.grab_key_focus();
        });

        this.#note = new ShownNote(this.#settings, 'panel-note', note => this.#show(note));
        this.connect('destroy', () => this.#note.destroy());
    }

    #addHeader(extension) {
        const header = new St.BoxLayout({style_class: 'poa-header'});
        this.#title = new St.Button({style_class: 'poa-title', can_focus: true, x_expand: true, x_align: Clutter.ActorAlign.START});
        this.#title.connect('clicked', () => {
            this.menu.close();
            openNote(this.#note.file);
        });
        const button = (icon_name, accessible_name, onClick) => {
            const it = new St.Button({
                child: new St.Icon({icon_name, style_class: 'popup-menu-icon'}),
                style_class: 'poa-button',
                can_focus: true,
                accessible_name,
            });
            it.connect('clicked', onClick);
            return it;
        };
        this.#choose = button('view-list-symbolic', 'Choose Note', () => this.#showChooser(!this.#chooser.visible));
        this.#choose.add_style_class_name('poa-choose');
        const settings = button('emblem-system-symbolic', 'Settings', () => this.#openSettings(extension));
        settings.add_style_class_name('poa-settings');
        header.add_child(this.#title);
        header.add_child(this.#choose);
        header.add_child(settings);
        this.menu.box.add_child(header);
    }

    #addNote(icons, extension) {
        this.#rows = new NoteRows(icons, {onTick: row => this.#tick(row), onDelete: row => this.#delete(row)});
        this.#scroll = new St.ScrollView({
            child: this.#rows,
            style_class: 'poa-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
        });
        this.#list.add_child(this.#scroll);

        this.#message = column({style_class: 'poa-message'});
        this.#setup = new St.Button({label: 'Open Settings', style_class: 'button', can_focus: true, x_align: Clutter.ActorAlign.START});
        this.#setup.connect('clicked', () => this.#openSettings(extension));
        this.#list.add_child(this.#message);
        this.#list.add_child(this.#setup);
    }

    #addEntry() {
        this.#notice = new St.Label({style_class: 'poa-notice', x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        this.#undo = new St.Button({label: 'Undo', style_class: 'poa-undo', can_focus: true});
        this.#undo.connect('clicked', () => this.#undoLast());
        const notice = new St.BoxLayout({visible: false});
        notice.add_child(this.#notice);
        notice.add_child(this.#undo);
        this.#entry = new St.Entry({hint_text: 'Add item', style_class: 'poa-entry', can_focus: true, x_expand: true});
        this.#entry.clutter_text.connect('activate', () => this.#add());
        this.#list.add_child(notice);
        this.#list.add_child(this.#entry);
    }

    #showChooser(show) {
        const wasOpen = this.#chooser.visible;
        this.#list.visible = !show;
        this.#choose.checked = show;
        if (show) {
            this.#say('');
            this.#chooser.open(this.#settings.get_string('folder'), this.#settings.get_string('panel-note'));
        } else {
            this.#chooser.close();
            if (wasOpen && this.#entry.visible)
                this.#entry.grab_key_focus();
        }
    }

    #openSettings(extension) {
        this.menu.close();
        extension.openPreferences();
    }

    #show(note) {
        this.#title.label = note.title;
        this.#title.reactive = note.file !== null;
        this.#rows.show(note.rows);
        this.#scroll.visible = !note.message;
        this.#message.visible = !!note.message;
        this.#message.destroy_all_children();
        if (note.message)
            this.#message.add_child(wrappingLabel({text: note.message}));
        this.#setup.visible = note.needsSetup;
        this.#choose.visible = !!this.#settings.get_string('folder');
        this.#entry.visible = !note.needsSetup;
    }

    /** With [undo], a button beside the text calls that. */
    #say(text, undo = null) {
        this.#notice.text = text;
        this.#notice.get_parent().visible = !!text;
        this.#undo.visible = !!undo;
        this.#undoDelete = undo;
    }

    async #tick(row) {
        this.#say('');
        try {
            if (!await this.#note.tick(row))
                this.#say('That item has changed since');
        } catch (error) {
            this.#failed(error);
        }
    }

    async #delete(row) {
        this.#say('');
        try {
            const undo = await this.#note.remove(row);
            this.#say(undo ? `Deleted “${row.text}”` : 'That item has changed since', undo);
        } catch (error) {
            this.#failed(error);
        }
    }

    async #undoLast() {
        const undo = this.#undoDelete;
        this.#say('');
        this.#entry.grab_key_focus();
        try {
            if (!await undo())
                this.#say('The list has changed too much to undo that');
        } catch (error) {
            this.#failed(error);
        }
    }

    async #add() {
        const title = this.#entry.text;
        if (!title.trim())
            return;
        this.#say('');
        this.#entry.text = '';
        try {
            await this.#note.add(title);
        } catch (error) {
            this.#entry.text ||= title;
            this.#failed(error);
        }
    }

    #failed(error) {
        console.error(error);
        this.#say('Couldn’t save the change');
    }
});
