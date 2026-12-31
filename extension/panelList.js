import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import St from 'gi://St';

import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';

import {column, NoteRows, wrappingLabel} from './noteRows.js';
import {openNote} from './openNote.js';
import {ShownNote} from './shownNote.js';

/** The icon in the top bar and the list that drops down from it. */
export const PanelList = GObject.registerClass(
class PoaPanelList extends PanelMenu.Button {
    #note;
    #title;
    #rows;
    #scroll;
    #message;
    #setup;
    #entry;
    #notice;

    constructor(extension) {
        super(0.5, 'Poa Notes');
        const icons = extension.dir.get_child('icons');
        const icon = Gio.icon_new_for_string(icons.get_child('poa-notes-symbolic.svg').get_path());
        this.add_child(new St.Icon({gicon: icon, style_class: 'system-status-icon'}));
        this.menu.box.add_style_class_name('poa-menu');

        this.#addHeader(extension);
        this.#addNote(icons, extension);
        this.#addEntry();
        this.menu.connect('open-state-changed', (_menu, open) => {
            this.#say('');
            if (open && this.#entry.visible)
                this.#entry.grab_key_focus();
        });

        this.#note = new ShownNote(extension.getSettings(), 'panel-note', note => this.#show(note));
        this.connect('destroy', () => this.#note.destroy());
    }

    #addHeader(extension) {
        const header = new St.BoxLayout({style_class: 'poa-header'});
        this.#title = new St.Button({style_class: 'poa-title', can_focus: true, x_expand: true, x_align: Clutter.ActorAlign.START});
        this.#title.connect('clicked', () => {
            this.menu.close();
            openNote(this.#note.file);
        });
        const settings = new St.Button({
            child: new St.Icon({icon_name: 'emblem-system-symbolic', style_class: 'popup-menu-icon'}),
            style_class: 'poa-settings',
            can_focus: true,
            accessible_name: 'Settings',
        });
        settings.connect('clicked', () => this.#openSettings(extension));
        header.add_child(this.#title);
        header.add_child(settings);
        this.menu.box.add_child(header);
    }

    #addNote(icons, extension) {
        this.#rows = new NoteRows(icons, row => this.#tick(row));
        this.#scroll = new St.ScrollView({
            child: this.#rows,
            style_class: 'poa-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
            overlay_scrollbars: true,
        });
        this.menu.box.add_child(this.#scroll);

        this.#message = column({style_class: 'poa-message'});
        this.#setup = new St.Button({label: 'Open Settings', style_class: 'button', can_focus: true, x_align: Clutter.ActorAlign.START});
        this.#setup.connect('clicked', () => this.#openSettings(extension));
        this.menu.box.add_child(this.#message);
        this.menu.box.add_child(this.#setup);
    }

    #addEntry() {
        this.#notice = new St.Label({style_class: 'poa-notice', visible: false});
        this.#entry = new St.Entry({hint_text: 'Add item', style_class: 'poa-entry', can_focus: true, x_expand: true});
        this.#entry.clutter_text.connect('activate', () => this.#add());
        this.menu.box.add_child(this.#notice);
        this.menu.box.add_child(this.#entry);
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
        this.#entry.visible = !note.needsSetup;
    }

    #say(text) {
        this.#notice.text = text;
        this.#notice.visible = !!text;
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
