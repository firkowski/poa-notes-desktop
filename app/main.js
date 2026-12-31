#!/usr/bin/env -S gjs -m
import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';
import System from 'system';

import {Window} from './window.js';

const ID = 'io.github.firkowski.PoaNotes';
const SCHEMA = 'org.gnome.shell.extensions.poa-notes';
const here = Gio.File.new_for_uri(import.meta.url).get_parent();

/** The same settings as those of the list in the top bar, so the folder is only chosen once. */
function openSettings() {
    const source = Gio.SettingsSchemaSource.new_from_directory(
        here.get_child('schemas').get_path(), Gio.SettingsSchemaSource.get_default(), false);
    return new Gio.Settings({settings_schema: source.lookup(SCHEMA, false)});
}

const Application = GObject.registerClass(
class PoaApplication extends Adw.Application {
    #settings;

    constructor() {
        super({application_id: ID, flags: Gio.ApplicationFlags.HANDLES_OPEN});
        GLib.set_application_name('Poa Notes');
    }

    vfunc_startup() {
        super.vfunc_startup();
        this.#settings = openSettings();
        const css = new Gtk.CssProvider();
        css.load_from_string(`
            .poa-content { background-color: @view_bg_color; color: @view_fg_color; }
            .poa-editor { font-size: 1.1em; background: none; }
        `);
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);

        const about = new Gio.SimpleAction({name: 'about'});
        about.connect('activate', () => new Adw.AboutDialog({
            application_name: 'Poa Notes',
            application_icon: ID,
            version: this.#version(),
            website: 'https://github.com/firkowski/poa-notes-desktop',
            license_type: Gtk.License.GPL_3_0_ONLY,
        }).present(this.active_window));
        this.add_action(about);
        const quit = new Gio.SimpleAction({name: 'quit'});
        quit.connect('activate', () => this.active_window?.close());
        this.add_action(quit);
        this.set_accels_for_action('app.quit', ['<Control>q']);
    }

    #version() {
        try {
            return new TextDecoder().decode(here.get_child('VERSION').load_contents(null)[1]).trim();
        } catch {
            return '';
        }
    }

    #window() {
        const window = this.active_window ?? new Window(this, this.#settings);
        window.present();
        return window;
    }

    vfunc_activate() {
        this.#window();
    }

    vfunc_open(files) {
        this.#window().openFile(files[0]);
    }
});

System.exit(await new Application().runAsync([System.programInvocationName, ...ARGV]));
