import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

const INDENT = 18;
const DONE_OPACITY = 128;

const ATTRIBUTES = {
    bold: 'weight="bold"',
    italic: 'style="italic"',
    strike: 'strikethrough="true"',
    code: 'font_family="monospace"',
    highlight: 'background="#f5c542" background_alpha="33%"',
    tag: 'alpha="70%"',
    link: 'underline="single"',
    wikilink: 'underline="single"',
};

/** A vertical box. Its `vertical` property is on its way out, and `orientation` is only there since GNOME 48. */
export function column(params) {
    const box = new St.BoxLayout(params);
    box.layout_manager.orientation = Clutter.Orientation.VERTICAL;
    return box;
}

/** Text that wraps, optionally with the styles of a row. */
export function wrappingLabel(params, spans = []) {
    const {text, ...others} = params;
    const label = new St.Label({x_expand: true, y_align: Clutter.ActorAlign.CENTER, ...others});
    label.clutter_text.set({line_wrap: true, line_wrap_mode: Pango.WrapMode.WORD_CHAR, ellipsize: Pango.EllipsizeMode.NONE});
    label.clutter_text.set_markup(toMarkup(text, spans));
    return label;
}

function toMarkup(text, spans) {
    const edges = new Set([0, text.length]);
    for (const {start, end} of spans)
        edges.add(start).add(end);
    const at = [...edges].sort((a, b) => a - b);
    return at.slice(0, -1).map((start, i) => {
        const piece = escape(text.slice(start, at[i + 1]));
        // The same attribute twice, as in a link inside a link, isn't allowed.
        const attributes = new Set(spans.filter(it => it.start <= start && it.end > start).map(it => ATTRIBUTES[it.style]));
        return attributes.size ? `<span ${[...attributes].join(' ')}>${piece}</span>` : piece;
    }).join('');
}

const escape = text => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    // Markup can't hold these at all, and would show nothing.
    .replace(/[\0-\x08\x0B\x0C\x0E-\x1F]/g, '\uFFFD');

/** The rows of a note. [onTick] gets the row of the task that was clicked. */
export const NoteRows = GObject.registerClass(
class PoaNoteRows extends St.BoxLayout {
    #icons;
    #onTick;
    #shown = [];

    constructor(iconFolder, onTick) {
        super({style_class: 'poa-rows', x_expand: true});
        this.layout_manager.orientation = Clutter.Orientation.VERTICAL;
        const icon = name => Gio.icon_new_for_string(iconFolder.get_child(`${name}.svg`).get_path());
        this.#icons = {open: icon('poa-task-open-symbolic'), done: icon('poa-task-done-symbolic')};
        this.#onTick = onTick;
    }

    /** Only touches what changed, so that the scroll position and the keyboard focus stay put. */
    show(rows) {
        rows.forEach((row, i) => {
            const old = this.#shown[i];
            if (old && looksLike(old.row, row)) {
                old.row = row; // It may have moved to another line.
                return;
            }
            const entry = {row};
            entry.actor = this.#build(entry);
            if (old) {
                const focused = old.actor.has_key_focus();
                this.replace_child(old.actor, entry.actor);
                old.actor.destroy();
                if (focused)
                    entry.actor.grab_key_focus();
            } else {
                this.add_child(entry.actor);
            }
            this.#shown[i] = entry;
        });
        this.#shown.splice(rows.length).forEach(({actor}) => actor.destroy());
    }

    #build(entry) {
        const {row} = entry;
        switch (row.type) {
        case 'task': return this.#buildTask(entry);
        case 'rule': return new St.Widget({style_class: 'poa-row poa-rule', x_expand: true});
        case 'bullet':
        case 'ordered': {
            const box = new St.BoxLayout({style_class: 'poa-row poa-item', x_expand: true, style: indent(row)});
            box.add_child(new St.Label({text: row.marker, style_class: 'poa-marker', y_align: Clutter.ActorAlign.START}));
            box.add_child(wrappingLabel({text: row.text}, row.spans));
            return box;
        }
        case 'heading':
            return wrappingLabel({text: row.text, style_class: `poa-row poa-heading poa-heading-${Math.min(row.level, 3)}`}, row.spans);
        default:
            return wrappingLabel({text: row.text, style_class: `poa-row poa-${row.type}`, style: indent(row)}, row.spans);
        }
    }

    #buildTask(entry) {
        const {row} = entry;
        const box = new St.BoxLayout({style_class: 'poa-item', x_expand: true});
        box.add_child(new St.Icon({
            gicon: row.checked ? this.#icons.done : this.#icons.open,
            style_class: 'poa-check',
            y_align: Clutter.ActorAlign.START,
        }));
        box.add_child(wrappingLabel({text: row.text}, row.spans));
        if (row.checked)
            box.opacity = DONE_OPACITY;
        const button = new St.Button({
            child: box,
            style_class: 'poa-row poa-task',
            style: indent(row),
            can_focus: true,
            x_expand: true,
            accessible_name: `${row.text}, ${row.checked ? 'done' : 'not done'}`,
        });
        button.connect('clicked', () => this.#onTick(entry.row));
        return button;
    }
});

const indent = ({level}) => level ? `margin-left: ${level * INDENT}px;` : '';

const looksLike = (a, b) => a.type === b.type && a.text === b.text && a.level === b.level &&
    a.marker === b.marker && a.checked === b.checked && JSON.stringify(a.spans) === JSON.stringify(b.spans);
