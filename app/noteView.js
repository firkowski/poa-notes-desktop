import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk?version=4.0';
import Gtk from 'gi://Gtk?version=4.0';
import Pango from 'gi://Pango';

import {webLinks} from './core/markdown.js';
import {findMarker, Highlighter} from './highlighter.js';
import {fromPoints, toPoints} from './offsets.js';

const point = (x, y) => new Graphene.Point({x, y});

/** A text field that draws tasks and bullets as what they stand for. The text underneath stays Markdown. */
export const NoteView = GObject.registerClass(
class PoaNoteView extends Gtk.TextView {
    #colors = null;

    constructor(params) {
        super(params);
        this.highlighter = new Highlighter(this.buffer);
    }

    /** Takes the colors of the current theme. */
    updateColors() {
        const color = name => this.get_style_context().lookup_color(name)[1];
        const text = this.get_color();
        const outline = text.copy();
        outline.alpha *= 0.6;
        this.#colors = {text, outline, box: color('accent_bg_color'), tick: color('accent_fg_color')};
        this.highlighter.setColors(text, color('accent_color'));
        this.queue_draw();
    }

    /**
     * The marker on the line of [iter], as in [findMarker], with `startIter` and `endIter`. Null if
     * the line has none.
     */
    markerAt(iter) {
        const {start, line} = this.#lineAt(iter);
        const marker = findMarker(line);
        if (!marker)
            return null;
        const at = index => this.buffer.get_iter_at_offset(start.get_offset() + toPoints(line, index));
        const startIter = at(marker.start);
        return this.highlighter.hasMarker(startIter) ? {...marker, startIter, endIter: at(marker.end)} : null;
    }

    #lineAt(iter) {
        const [, start] = this.buffer.get_iter_at_line(iter.get_line());
        const end = start.copy();
        if (!end.ends_line())
            end.forward_to_line_end();
        return {start, line: this.buffer.get_text(start, end, true)};
    }

    /** The web address at a place in the view, or null. */
    urlAt(x, y) {
        const [isText, iter] = this.get_iter_at_location(...this.window_to_buffer_coords(Gtk.TextWindowType.WIDGET, x, y));
        if (!isText || !this.highlighter.hasLink(iter))
            return null;
        const {line} = this.#lineAt(iter);
        const at = fromPoints(line, iter.get_line_offset());
        return webLinks(line).find(({start, end}) => start <= at && at < end)?.url ?? null;
    }

    /** The box at a place in the view, as in [markerAt]. The space to its left counts too. */
    boxAt(x, y) {
        const [bufferX, bufferY] = this.window_to_buffer_coords(Gtk.TextWindowType.WIDGET, x, y);
        const [iter] = this.get_line_at_y(bufferY);
        const marker = this.markerAt(iter);
        if (!marker || marker.type === 'dot')
            return null;
        const place = this.#place(marker);
        const inside = bufferX >= 0 && bufferX < place.x + place.width && bufferY >= place.y && bufferY < place.y + place.height;
        return inside ? marker : null;
    }

    /** Where a marker is, in the coordinates of the text. */
    #place({startIter, endIter}) {
        // The space before the text has the height of the text, unlike the characters before it.
        const last = endIter.copy();
        last.backward_char();
        const {x} = this.get_iter_location(startIter);
        const space = this.get_iter_location(last);
        return {x, y: space.y, width: space.x + space.width - x, height: space.height};
    }

    vfunc_snapshot_layer(layer, snapshot) {
        if (layer !== Gtk.TextViewLayer.ABOVE_TEXT || !this.#colors)
            return;
        const visible = this.get_visible_rect();
        const metrics = this.get_pango_context().get_metrics(null, null);
        const size = (metrics.get_ascent() + metrics.get_descent()) / Pango.SCALE * 0.85;
        const [iter] = this.get_line_at_y(visible.y);
        do {
            const marker = this.markerAt(iter);
            if (marker) {
                const place = this.#place(marker);
                if (place.y > visible.y + visible.height)
                    break;
                const middle = place.y + place.height / 2;
                if (marker.type === 'dot')
                    this.#drawDot(snapshot, place.x + size * 0.32, middle, size * 0.16);
                else
                    this.#drawBox(snapshot, place.x, middle - size / 2, size, marker.checked);
            }
        } while (iter.forward_line() && this.get_iter_location(iter).y <= visible.y + visible.height);
    }

    #drawDot(snapshot, x, y, radius) {
        const path = new Gsk.PathBuilder();
        path.add_circle(point(x, y), radius);
        snapshot.append_fill(path.to_path(), Gsk.FillRule.WINDING, this.#colors.text);
    }

    #drawBox(snapshot, x, y, size, checked) {
        const line = size * 0.1;
        // Whole pixels, or the edges get blurry.
        const [left, top, side] = [Math.round(x) + line / 2, Math.round(y) + line / 2, Math.round(size) - line];
        const rect = new Graphene.Rect();
        rect.init(left, top, side, side);
        const outline = new Gsk.RoundedRect();
        outline.init_from_rect(rect, size * 0.2);
        const box = new Gsk.PathBuilder();
        box.add_rounded_rect(outline);
        const path = box.to_path();
        if (!checked) {
            snapshot.append_stroke(path, new Gsk.Stroke(line), this.#colors.outline);
            return;
        }
        snapshot.append_fill(path, Gsk.FillRule.WINDING, this.#colors.box);
        const tick = new Gsk.PathBuilder();
        tick.move_to(left + side * 0.24, top + side * 0.52);
        tick.line_to(left + side * 0.43, top + side * 0.71);
        tick.line_to(left + side * 0.77, top + side * 0.31);
        const stroke = new Gsk.Stroke(size * 0.13);
        stroke.set_line_cap(Gsk.LineCap.ROUND);
        stroke.set_line_join(Gsk.LineJoin.ROUND);
        snapshot.append_stroke(tick.to_path(), stroke, this.#colors.tick);
    }
});
