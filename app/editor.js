import Adw from 'gi://Adw?version=1';
import Gdk from 'gi://Gdk?version=4.0';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gtk from 'gi://Gtk?version=4.0';

import * as Editing from './core/editing.js';
import {merge} from './core/merge.js';
import {NoteView} from './noteView.js';
import {fromPoints, toPoints} from './offsets.js';

const SAVE_DELAY_MS = 800;
const RETRY_DELAY_MS = 5000;

/**
 * The text of one note, kept in step with its file. [events] are functions:
 * - `gone(isGone)`: the note was deleted or renamed elsewhere, or came back. While it is gone, the
 *   text can be read but not changed, because there is no file to save it to.
 * - `conflict(path)`: another device changed the same lines, and its version is now at [path].
 * - `link(url)`: a web address was clicked.
 * - `problem(error)`: saving failed. It is tried again by itself.
 */
export class Editor {
    #notes = null;
    #events;
    #view;
    #buffer;
    #highlighter;

    #path = '';
    #text = '';
    /** The text that the file and the editor last agreed on. */
    #base = '';
    #gone = false;
    #failing = false;

    #loading = false;
    #saveTimer = 0;
    #restyleTimer = 0;
    #stopWatching = null;
    /** Saving, renaming and the like happen one after the other. */
    #queue = Promise.resolve();

    constructor(events) {
        this.#events = events;
        this.#view = new NoteView({
            wrap_mode: Gtk.WrapMode.WORD_CHAR,
            top_margin: 12, bottom_margin: 48, left_margin: 18, right_margin: 18,
            pixels_below_lines: 4,
            css_classes: ['poa-editor'],
        });
        this.#buffer = this.#view.buffer;
        this.#highlighter = this.#view.highlighter;
        this.widget = new Gtk.ScrolledWindow({
            child: new Adw.ClampScrollable({child: this.#view, maximum_size: 760}),
            hscrollbar_policy: Gtk.PolicyType.NEVER,
            vexpand: true,
        });

        this.#buffer.connect_after('insert-text', (_buffer, iter, text) => {
            const end = iter.get_offset();
            this.#changed(end - toPoints(text), end);
        });
        this.#buffer.connect_after('delete-range', (_buffer, start) => this.#changed(start.get_offset(), start.get_offset()));
        this.#listenToKeys();
        this.#keepOutOfMarkers();
        this.#listenToClicks();
        this.#followTheme();
    }

    get path() {
        return this.#path;
    }

    /** Shows another note, after saving the current one. */
    async open(notes, path) {
        await this.save();
        await this.#inQueue(async () => {
            const {text} = await notes.load(path);
            this.#close();
            this.#notes = notes;
            this.#attach(path);
            this.#base = text;
            this.#loading = true;
            this.#buffer.begin_irreversible_action();
            this.#buffer.set_text(text, -1);
            this.#buffer.end_irreversible_action();
            this.#loading = false;
            this.#text = text;
            this.#highlighter.highlight(text);
            this.#buffer.place_cursor(this.#buffer.get_start_iter());
            this.widget.vadjustment.value = 0;
        });
    }

    focusEnd() {
        this.#buffer.place_cursor(this.#buffer.get_end_iter());
        this.#view.grab_focus();
    }

    focus() {
        this.#view.grab_focus();
    }

    /** Saves what isn't yet. Throws if that isn't possible. */
    async save() {
        while (this.#notes && this.#text !== this.#base)
            await this.#sync();
    }

    /** Null if another note already has that name. */
    async rename(title) {
        await this.save();
        return this.#inQueue(async () => {
            const path = await this.#notes.rename(this.#path, title);
            if (path)
                this.#attach(path);
            return path;
        });
    }

    /** Deletes the note and returns where it is in the trash. */
    async trash() {
        await this.save();
        return this.#inQueue(async () => {
            const trashed = await this.#notes.trash(this.#path);
            this.#close();
            return trashed;
        });
    }

    /** Writes a note again that was deleted elsewhere. */
    async keep() {
        await this.#inQueue(async () => {
            const slash = this.#path.lastIndexOf('/');
            const text = this.#text;
            const path = await this.#notes.create(this.#path.slice(0, Math.max(0, slash)),
                this.#path.slice(slash + 1).replace(/\.md$/i, ''), text);
            this.#base = text;
            this.#attach(path);
            this.#setGone(false);
        });
    }

    /** Forgets the note, without saving. */
    close() {
        return this.#inQueue(() => this.#close());
    }

    destroy() {
        this.#close();
        this.#stopFollowing();
    }

    #close() {
        this.#stopWatching?.();
        this.#stopWatching = null;
        this.#cancelTimers();
        this.#notes = null;
        this.#path = '';
        this.#text = this.#base = '';
        this.#setGone(false);
        this.#failing = false;
    }

    #setGone(gone) {
        if (gone === this.#gone)
            return;
        this.#gone = gone;
        this.#view.editable = !gone;
        this.#events.gone(gone);
    }

    #attach(path) {
        this.#stopWatching?.();
        this.#path = path;
        this.#stopWatching = this.#notes.watch(path, () => this.#syncQuietly());
    }

    #inQueue(task) {
        const result = this.#queue.then(task);
        this.#queue = result.catch(() => {});
        return result;
    }

    // --- Keeping the file and the editor in step

    /** Saves local changes and picks up those from other devices. */
    #sync() {
        return this.#inQueue(async () => {
            if (!this.#notes)
                return;
            const sent = this.#text;
            const saved = await this.#notes.sync(this.#path, this.#base, sent);
            this.#failing = false;
            if (saved.gone) {
                // Whatever was typed in the meantime brings the note back with the next save.
                if (this.#text === sent)
                    this.#setGone(true);
                return;
            }
            this.#setGone(false);
            // Typing may have continued while saving; fold what the file gained into that.
            const merged = merge(sent, this.#text, saved.text);
            // If that fails, the base stays as it is. The next save then sees both versions and keeps a copy.
            if (merged !== null) {
                this.#base = saved.text;
                const edit = Editing.diff(this.#text, merged, this.#selection()[1]);
                if (edit)
                    this.#apply(edit);
            }
            if (saved.conflictCopy)
                this.#events.conflict(saved.conflictCopy);
        });
    }

    async #syncQuietly() {
        try {
            await this.#sync();
        } catch (error) {
            if (!this.#failing)
                this.#events.problem(error);
            this.#failing = true;
            this.#saveIn(RETRY_DELAY_MS);
        }
    }

    #saveIn(ms) {
        if (this.#saveTimer)
            GLib.source_remove(this.#saveTimer);
        this.#saveTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this.#saveTimer = 0;
            this.#syncQuietly();
            return GLib.SOURCE_REMOVE;
        });
    }

    #cancelTimers() {
        for (const timer of [this.#saveTimer, this.#restyleTimer]) {
            if (timer)
                GLib.source_remove(timer);
        }
        this.#saveTimer = this.#restyleTimer = 0;
    }

    // --- Editing

    /** [from] and [to] are where the new text is, as GTK counts. */
    #changed(from, to) {
        if (this.#loading)
            return;
        const [start, end] = this.#buffer.get_bounds();
        const text = this.#text = this.#buffer.get_text(start, end, true);
        this.#highlighter.highlight(text, fromPoints(text, from), fromPoints(text, to));
        this.#saveIn(SAVE_DELAY_MS);
        // Opening or closing a code block restyles lines that weren't touched.
        if (this.#restyleTimer)
            GLib.source_remove(this.#restyleTimer);
        this.#restyleTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SAVE_DELAY_MS, () => {
            this.#restyleTimer = 0;
            this.#highlighter.highlight(this.#text);
            return GLib.SOURCE_REMOVE;
        });
    }

    #selection() {
        // Both are where the cursor is if nothing is selected.
        const [, start, end] = this.#buffer.get_selection_bounds();
        return [start, end].map(it => fromPoints(this.#text, it.get_offset()));
    }

    /** Unlike the buffer's own `has_selection`, this is up to date while a selection is being made. */
    #hasSelection() {
        return this.#buffer.get_selection_bounds()[0];
    }

    /** One step to undo, whatever it consists of. */
    #apply(edit) {
        if (!edit || !this.#view.editable)
            return;
        const at = index => this.#buffer.get_iter_at_offset(toPoints(this.#text, index));
        this.#buffer.begin_user_action();
        if (edit.end > edit.start)
            this.#buffer.delete(at(edit.start), at(edit.end));
        if (edit.replacement)
            this.#buffer.insert(at(edit.start), edit.replacement, -1);
        this.#buffer.select_range(at(edit.selectionEnd), at(edit.selectionStart));
        this.#buffer.end_user_action();
    }

    toggleWrap(mark) {
        this.#apply(Editing.toggleWrap(this.#text, ...this.#selection(), mark));
        this.#showCursor();
    }

    toggleTasks() {
        this.#apply(Editing.toggleTasks(this.#text, ...this.#selection()));
        this.#showCursor();
    }

    /** Makes list items subitems, or the other way round. Elsewhere this returns false. */
    #moveItems(change) {
        if (!Editing.isInList(this.#text, ...this.#selection()))
            return false;
        this.#apply(change(this.#text, ...this.#selection()));
        this.#showCursor();
        return true;
    }

    #showCursor() {
        this.#view.scroll_mark_onscreen(this.#buffer.get_insert());
    }

    #breakLine() {
        if (!this.#view.editable)
            return;
        const [start, end] = this.#selection();
        const marker = this.#markerBeforeCursor();
        if (marker && !marker.endIter.ends_line()) {
            // At the beginning of an item, that makes room for another one above it.
            const from = marker.endIter.copy();
            from.set_line_offset(0);
            const item = this.#buffer.get_text(from, marker.endIter, true).replace(/\[.\]/u, '[ ]');
            const at = fromPoints(this.#text, from.get_offset());
            const cursor = start + item.length + 1;
            this.#apply({start: at, end: at, replacement: `${item}\n`, selectionStart: cursor, selectionEnd: cursor});
            this.#showCursor();
            return;
        }
        this.#buffer.begin_user_action();
        this.#apply({start, end, replacement: '\n', selectionStart: start + 1, selectionEnd: start + 1});
        this.#apply(Editing.continueList(this.#text, start + 1));
        this.#buffer.end_user_action();
        this.#showCursor();
    }

    #listenToKeys() {
        const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        keys.connect('key-pressed', (_keys, key, _code, state) => {
            const modifiers = state & Gtk.accelerator_get_default_mod_mask();
            const isEnter = [Gdk.KEY_Return, Gdk.KEY_KP_Enter].includes(key) && !modifiers;
            // Together with Shift, Tab usually has a name of its own.
            const isTab = [Gdk.KEY_Tab, Gdk.KEY_KP_Tab, Gdk.KEY_ISO_Left_Tab].includes(key) &&
                !(modifiers & ~Gdk.ModifierType.SHIFT_MASK);
            if (!isEnter && !isTab)
                return Gdk.EVENT_PROPAGATE;
            // They may belong to an input method, for example to confirm a word in Japanese.
            if (this.#view.im_context_filter_keypress(keys.get_current_event()))
                return Gdk.EVENT_STOP;
            if (isTab)
                return this.#moveItems(modifiers ? Editing.outdent : Editing.indent);
            this.#breakLine();
            return Gdk.EVENT_STOP;
        });
        this.#view.add_controller(keys);
    }

    // --- Boxes and bullets

    #cursor() {
        return this.#buffer.get_iter_at_mark(this.#buffer.get_insert());
    }

    /** The marker that ends right where the cursor is, or null. */
    #markerBeforeCursor() {
        const marker = this.#hasSelection() ? null : this.#view.markerAt(this.#cursor());
        return marker?.endIter.equal(this.#cursor()) ? marker : null;
    }

    /** What is drawn as one thing also behaves like one: the cursor is never inside or before it. */
    #keepOutOfMarkers() {
        this.#buffer.connect('mark-set', (_buffer, iter, mark) => {
            if (this.#loading || mark !== this.#buffer.get_insert() || this.#hasSelection())
                return;
            const marker = this.#view.markerAt(iter);
            if (marker && iter.compare(marker.endIter) < 0)
                this.#buffer.place_cursor(marker.endIter);
        });

        // Going left from there leads to the line above.
        const {LOGICAL_POSITIONS, VISUAL_POSITIONS, WORDS} = Gtk.MovementStep;
        this.#view.connect('move-cursor', (view, step, count, extend) => {
            if (extend || count >= 0 || ![LOGICAL_POSITIONS, VISUAL_POSITIONS, WORDS].includes(step) || !this.#markerBeforeCursor())
                return;
            GObject.signal_stop_emission_by_name(view, 'move-cursor');
            const to = this.#cursor();
            to.set_line_offset(0);
            if (to.backward_char())
                this.#buffer.place_cursor(to);
            this.#showCursor();
        });

        const removeMarker = signal => {
            const marker = this.#view.editable ? this.#markerBeforeCursor() : null;
            if (!marker)
                return;
            GObject.signal_stop_emission_by_name(this.#view, signal);
            this.#buffer.begin_user_action();
            this.#buffer.delete(marker.startIter, marker.endIter);
            this.#buffer.end_user_action();
        };
        this.#view.connect('backspace', () => removeMarker('backspace'));
        this.#view.connect('delete-from-cursor', (_view, _type, count) => count < 0 && removeMarker('delete-from-cursor'));
    }

    #listenToClicks() {
        // Before the text field, which would move the cursor.
        const click = new Gtk.GestureClick({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        click.connect('pressed', (_click, _presses, x, y) =>
            click.set_state(this.#view.boxAt(x, y) ? Gtk.EventSequenceState.CLAIMED : Gtk.EventSequenceState.DENIED));
        click.connect('released', (_click, _presses, x, y) => {
            const box = this.#view.boxAt(x, y);
            if (!box)
                return;
            // `x] ` or ` ] ` is what the box ends with.
            const end = fromPoints(this.#text, box.endIter.get_offset());
            const at = this.#text.lastIndexOf(']', end) - 1;
            const [selectionStart, selectionEnd] = this.#selection();
            this.#apply({start: at, end: at + 1, replacement: box.checked ? ' ' : 'x', selectionStart, selectionEnd});
        });
        this.#view.add_controller(click);

        // The text field still gets these clicks, so that text in a link can be selected. That rules out
        // a gesture: the one of the text field would end it.
        let pressed = null;
        let pointer = [0, 0];
        const buttons = new Gtk.EventControllerLegacy({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        buttons.connect('event', (_buttons, event) => {
            const type = event.get_event_type();
            if (type === Gdk.EventType.BUTTON_PRESS) {
                const plain = event.get_button() === Gdk.BUTTON_PRIMARY && !(event.get_modifier_state() & Gdk.ModifierType.SHIFT_MASK);
                const url = plain ? this.#view.urlAt(...pointer) : null;
                pressed = url ? {url, at: pointer} : null;
            } else if (type === Gdk.EventType.BUTTON_RELEASE && pressed) {
                const {url, at} = pressed;
                pressed = null;
                if (!this.#view.drag_check_threshold(...[...at, ...pointer].map(Math.round)))
                    this.#events.link(url);
            }
            return Gdk.EVENT_PROPAGATE;
        });
        this.#view.add_controller(buttons);

        const motion = new Gtk.EventControllerMotion({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        const follow = (_motion, x, y) => {
            pointer = [x, y];
            this.#view.set_cursor_from_name(this.#view.boxAt(x, y) || this.#view.urlAt(x, y) ? 'pointer' : 'text');
        };
        motion.connect('enter', follow);
        motion.connect('motion', follow);
        this.#view.add_controller(motion);
    }

    // --- Looks

    #stopFollowing = () => {};

    #followTheme() {
        const style = Adw.StyleManager.get_default();
        const update = () => this.#view.updateColors();
        // The new colors only arrive after the signal.
        const later = () => GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            update();
            return GLib.SOURCE_REMOVE;
        });
        // Accent colors came with GNOME 47.
        const handlers = ['dark', ...'accent_color' in style ? ['accent-color'] : []]
            .map(property => style.connect(`notify::${property}`, later));
        this.#view.connect('realize', update);
        this.#stopFollowing = () => handlers.forEach(id => style.disconnect(id));
    }
}
