import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const DISPLAY_SECONDS = 6;

export class LyricsOverlay {
    constructor() {
        this._actor = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            reactive: false,
            visible: false,
            clip_to_allocation: true,
            style: 'background-color: rgba(20,20,25,0.94); border-radius: 16px; ' +
                'padding: 14px 24px; spacing: 6px;',
        });
        const label = style => {
            const actor = new St.Label({style: `text-align: center; ${style}`});
            actor.clutter_text.set({
                line_wrap: true,
                line_wrap_mode: Pango.WrapMode.WORD_CHAR,
                ellipsize: Pango.EllipsizeMode.NONE,
            });
            this._actor.add_child(actor);
            return actor;
        };
        this._current = label('color: white; font-size: 22px; font-weight: 700;');
        this._next = label('color: #d2d2d8; font-size: 17px;');
        Main.layoutManager.addTopChrome(this._actor);
        this._overviewId = Main.overview.connect('showing', () => this.hide());
        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => this.hide());
    }

    show(lines, index, monitor) {
        this.hide();
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DISPLAY_SECONDS * 1000, () => {
            this._timer = 0;
            this.hide();
            return GLib.SOURCE_REMOVE;
        });
        this.update(lines, index, monitor);
    }

    update(lines, index, monitor) {
        if (!this._timer)
            return;

        const {layoutManager} = Main;
        const target = layoutManager.monitors[monitor] ?? layoutManager.primaryMonitor;
        if (!target)
            return;

        const current = lines[index]?.text ?? '';
        const nextIndex = lines.findIndex(({text}, i) => i > index && text.trim());
        const next = lines[nextIndex]?.text ?? '';
        if (!current && !next) {
            this._actor.hide();
            return;
        }

        this._current.text = current;
        this._current.visible = Boolean(current);
        this._next.text = next;
        this._next.visible = Boolean(next);
        this._actor.show();

        const work = layoutManager.getWorkAreaForMonitor(target.index);
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const margin = Math.min(30 * scale, Math.floor(Math.min(work.width, work.height) / 4));
        const width = Math.min(640 * scale, work.width - margin * 2);
        this._actor.set_width(width);
        this._actor.set_height(-1);
        const [, naturalHeight] = this._actor.get_preferred_height(width);
        const height = Math.min(Math.ceil(naturalHeight), work.height - margin * 2);
        this._actor.set_height(height);
        this._actor.set_position(
            Math.round(work.x + (work.width - width) / 2),
            work.y + work.height - height - margin);
    }

    hide() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
        this._actor.hide();
    }

    destroy() {
        this.hide();
        Main.overview.disconnect(this._overviewId);
        Main.layoutManager.disconnect(this._monitorsId);
        Main.layoutManager.removeChrome(this._actor);
        this._actor.destroy();
    }
}
