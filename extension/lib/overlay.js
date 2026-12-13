import Clutter from 'gi://Clutter';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const FADE_MS = 220;
const COVER_SIZE = 52;
const MAX_WIDTH = 640;

/**
 * The current and next line, shown above the windows until the song ends.
 * Styled like the card on the desktop. Clicks go through it.
 */
export class LyricsOverlay {
    /**
     * `getConfig` returns the settings, `getCover` the album cover's file URI or null.
     * `onChange` is called when the overlay should be drawn again: after the
     * overview closes or the monitors change.
     */
    constructor(getConfig, getCover, onChange) {
        this._getConfig = getConfig;
        this._getCover = getCover;
        this._active = false;
        this._shown = false;
        this._sizedFor = null; // [lines, monitor index] the card's size was worked out for.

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
        // Out of the way in the overview, and back after it.
        this._overviewIds = [
            Main.overview.connect('showing', () => this.suspend()),
            Main.overview.connect('hidden', () => onChange()),
        ];
        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => {
            this._sizedFor = null;
            onChange();
        });
    }

    /** Whether it is on, even if out of sight for now. */
    get active() {
        return this._active;
    }

    /** Whether it is on screen, or fading in. */
    get visible() {
        return this._shown;
    }

    /** Turns it on and shows it. */
    show(lines, index) {
        this._active = true;
        this._sizedFor = null;
        this._styleText();
        this._showCover();
        this.update(lines, index);
    }

    /** If it is on, shows the given line, fading back in if it was out of sight. */
    update(lines, index) {
        if (!this._active || Main.overview.visible)
            return;

        const {layoutManager} = Main;
        const target = layoutManager.monitors[this._getConfig().monitor] ?? layoutManager.primaryMonitor;
        if (!target)
            return;

        this._actor.show();
        if (this._sizedFor?.[0] !== lines || this._sizedFor[1] !== target.index)
            this._fit(lines, target.index);
        this._setTexts(...textsAt(lines, index));
        if (!this._shown) {
            this._shown = true;
            this._fade(255);
        }
    }

    /**
     * Sizes the card for the longest lines of the whole song, so it keeps still
     * from line to line, and puts it at the bottom of the work area.
     */
    _fit(lines, monitor) {
        const work = Main.layoutManager.getWorkAreaForMonitor(monitor);
        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const margin = Math.min(30 * scale, Math.floor(Math.min(work.width, work.height) / 4));
        this._actor.set_size(-1, -1);

        const pairs = [-1, ...lines.keys()].map(index => textsAt(lines, index));
        let width = 0;
        for (const pair of pairs) {
            this._setTexts(...pair);
            width = Math.max(width, this._actor.get_preferred_width(-1)[1]);
        }
        width = Math.min(Math.ceil(width), MAX_WIDTH * scale, work.width - margin * 2);
        let height = 0;
        for (const pair of pairs) {
            this._setTexts(...pair);
            height = Math.max(height, this._actor.get_preferred_height(width)[1]);
        }
        height = Math.min(Math.ceil(height), work.height - margin * 2);

        this._actor.set_size(width, height);
        this._actor.set_position(
            Math.round(work.x + (work.width - width) / 2),
            work.y + work.height - height - margin);
        this._sizedFor = [lines, monitor];
    }

    _setTexts(current, next) {
        this._current.text = current;
        this._current.visible = Boolean(current);
        this._next.text = next;
        this._next.visible = Boolean(next);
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
        this._actor.ease({
            opacity, duration: FADE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD, onComplete,
        });
    }

    /** Turns it off. */
    hide() {
        this._active = false;
        this.suspend();
    }

    /** Takes it out of sight but leaves it on, so that update() brings it back. */
    suspend() {
        if (!this._shown)
            return;
        this._shown = false;
        this._fade(0, () => {
            if (!this._shown)
                this._actor.hide();
        });
    }

    destroy() {
        for (const id of this._overviewIds)
            Main.overview.disconnect(id);
        Main.layoutManager.disconnect(this._monitorsId);
        Main.layoutManager.removeChrome(this._actor);
        this._actor.destroy();
    }
}

/** The line at `index` and the next line with words. */
function textsAt(lines, index) {
    let current = lines[index]?.text ?? '';
    const next = lines.find(({text}, i) => i > index && text.trim())?.text ?? '';
    // After the last line, keep showing it rather than an empty card.
    if (!current.trim() && !next)
        current = lines.findLast(({text}) => text.trim())?.text ?? '';
    return [current, next];
}
