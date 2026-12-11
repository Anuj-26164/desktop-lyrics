import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const DISPLAY_SECONDS = 6;
const FADE_MS = 220;
const COVER_SIZE = 52;
const MAX_WIDTH = 640;

/**
 * The current and next line, shown above the windows for a few seconds.
 * Styled like the card on the desktop. Clicks go through it.
 */
export class LyricsOverlay {
    /** `getConfig` returns the settings, `getCover` the album cover's file URI or null. */
    constructor(getConfig, getCover) {
        this._getConfig = getConfig;
        this._getCover = getCover;

        this._actor = new St.BoxLayout({
            reactive: false,
            visible: false,
            opacity: 0,
            style: 'background-color: rgba(24,24,32,0.86); border-radius: 22px; ' +
                'border: 1px solid rgba(255,255,255,0.12); padding: 16px 22px; spacing: 16px; ' +
                'box-shadow: 0 12px 36px 0 rgba(0,0,0,0.45);',
        });
        this._cover = new St.Widget({y_align: Clutter.ActorAlign.CENTER});
        this._actor.add_child(this._cover);

        const text = new St.BoxLayout({
            orientation: Clutter.Orientation.VERTICAL,
            y_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        this._actor.add_child(text);
        const label = () => {
            const actor = new St.Label();
            actor.clutter_text.set({
                line_wrap: true,
                line_wrap_mode: Pango.WrapMode.WORD_CHAR,
                ellipsize: Pango.EllipsizeMode.NONE,
            });
            text.add_child(actor);
            return actor;
        };
        this._current = label();
        this._next = label();

        Main.layoutManager.addTopChrome(this._actor);
        this._overviewId = Main.overview.connect('showing', () => this.hide());
        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => this.hide());
    }

    show(lines, index) {
        this._clearTimer();
        this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, DISPLAY_SECONDS * 1000, () => {
            this._timer = 0;
            this.hide();
            return GLib.SOURCE_REMOVE;
        });
        this._styleText();
        this._showCover();
        this.update(lines, index);
        if (this._actor.visible)
            this._fade(255);
    }

    update(lines, index) {
        if (!this._timer)
            return;

        const {layoutManager} = Main;
        const target = layoutManager.monitors[this._getConfig().monitor] ?? layoutManager.primaryMonitor;
        if (!target)
            return;

        const current = lines[index]?.text ?? '';
        const nextIndex = lines.findIndex(({text}, i) => i > index && text.trim());
        const next = lines[nextIndex]?.text ?? '';
        if (!current && !next) {
            this.hide();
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
        // As wide as the text needs, up to a limit.
        this._actor.set_size(-1, -1);
        const [, natural] = this._actor.get_preferred_width(-1);
        const width = Math.min(Math.ceil(natural), MAX_WIDTH * scale, work.width - margin * 2);
        const [, naturalHeight] = this._actor.get_preferred_height(width);
        const height = Math.min(Math.ceil(naturalHeight), work.height - margin * 2);
        this._actor.set_size(width, height);
        this._actor.set_position(
            Math.round(work.x + (work.width - width) / 2),
            work.y + work.height - height - margin);
    }

    _styleText() {
        const {font, current} = this._getConfig();
        // The whole list goes in one pair of quotes: GNOME ignores it otherwise.
        const family = `font-family: "${font}";`;
        this._current.set_style(`${family} font-size: 22px; font-weight: 700; color: ${current};`);
        this._next.set_style(`${family} font-size: 17px; font-weight: 600; ` +
            'color: rgba(255,255,255,0.55); padding-top: 3px;');
    }

    _showCover() {
        const uri = this._getCover();
        this._cover.visible = Boolean(uri);
        if (uri) {
            this._cover.set_style(`width: ${COVER_SIZE}px; height: ${COVER_SIZE}px; ` +
                `border-radius: 10px; background-image: url("${uri}"); background-size: cover;`);
        }
    }

    _fade(opacity, onComplete) {
        this._actor.remove_transition('opacity');
        this._actor.ease({
            opacity, duration: FADE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD, onComplete,
        });
    }

    _clearTimer() {
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
    }

    hide() {
        this._clearTimer();
        if (this._actor.visible)
            this._fade(0, () => this._actor.hide());
    }

    destroy() {
        this._clearTimer();
        Main.overview.disconnect(this._overviewId);
        Main.layoutManager.disconnect(this._monitorsId);
        Main.layoutManager.removeChrome(this._actor);
        this._actor.destroy();
    }
}
