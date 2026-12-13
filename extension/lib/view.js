import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Shell from 'gi://Shell';
import St from 'gi://St';

import * as Background from 'resource:///org/gnome/shell/ui/background.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {EdgeFadeEffect, GLASS_INSET, GlassEffect, SweepEffect, VibrancyEffect} from './effects.js';
import {BREAK, sungAt} from './lrc.js';

const SCROLL_MS = 700;
const COVER_FADE_MS = 900;
const PIVOT = {left: 0, center: 0.5, right: 1};
const PADDING = 34;
const COVER_SIZE = 60;
const HEADER_GAP = 14;
// Space around each line, so its blur and glow are not cut off at the edges.
const BLEED = 16;
// Brightness of lines, and parts of lines, that are not being sung.
const DIM = 135;
// Often enough to look smooth without redrawing at a gaming screen's full rate.
const FRAME_MS = 16;

/**
 * The lyrics on the desktop.
 *
 * root                 position and overall opacity
 * ├ shadow             soft shadow around the card
 * └ card               rounded by GlassEffect
 *   ├ frost > backdrop wallpaper and album cover, blurred, then VibrancyEffect
 *   ├ shade            darkens the glass so the text stays readable
 *   ├ header           cover, title and artist
 *   └ area > column    the lines, scrolled to the current one
 */
export class LyricsView {
    /**
     * `getPosition` returns the current song position in seconds. With
     * `aboveWindows` the card goes above the windows instead of on the desktop.
     */
    constructor(config, getPosition, {aboveWindows = false} = {}) {
        this._config = config;
        this._getPosition = getPosition;
        this._playing = false;
        this._track = null;
        this._cover = null;
        this._lines = [];
        this._labels = [];
        this._synced = true;
        this._index = null;

        // Nothing here is reactive, so clicks go through to the desktop.
        this._root = new Clutter.Actor({
            reactive: false,
            opacity: 0,
            // Fade as one picture instead of each layer showing the one below.
            offscreen_redirect: Clutter.OffscreenRedirect.AUTOMATIC_FOR_OPACITY,
        });
        this._aboveWindows = aboveWindows;
        if (aboveWindows)
            Main.layoutManager.addTopChrome(this._root);
        else // This group holds the wallpaper, below every window.
            Main.layoutManager._backgroundGroup.add_child(this._root);

        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => this._rebuild());
        this._workAreaId = global.display.connect('workareas-changed', () => this._rebuild());
        this._scaleId = St.ThemeContext.get_for_stage(global.stage)
            .connect('notify::scale-factor', () => this._rebuild());
    }

    setConfig(config) {
        this._config = config;
        this._rebuild();
    }

    /** Show a song. With `synced` false no line is highlighted. */
    setSong(track, lines, synced) {
        this._track = track;
        this._lines = lines;
        this._synced = synced;
        this._index = null;
        this._rebuild();
    }

    /** The album cover's file URI, or null. */
    get cover() {
        return this._cover;
    }

    /** Set the album cover from a file URI, or null for none. */
    setCover(uri) {
        if (uri === this._cover)
            return;
        this._cover = uri;
        this._showCover(true);
    }

    /** Fade everything to an opacity from 0 to 255, then call `onComplete` if given. */
    fadeTo(opacity, onComplete) {
        if (opacity === this._targetOpacity && !onComplete)
            return;
        this._targetOpacity = opacity;
        this._root.remove_transition('opacity');
        this._root.ease({opacity, duration: 500, mode: Clutter.AnimationMode.EASE_OUT_QUAD, onComplete});
    }

    setIndex(index) {
        if (index === this._index)
            return;
        const animate = this._index !== null;
        this._index = index;
        this._arrange(animate);
    }

    /** Light up the current line, and keep going while the music plays. */
    setPlaying(playing) {
        this._playing = playing;
        this._startLighting();
    }

    _stopLighting() {
        if (this._frameTimer)
            GLib.source_remove(this._frameTimer);
        this._frameTimer = 0;
    }

    _startLighting() {
        this._stopLighting();
        // Draw once even when paused, so a seek shows up.
        if (this._light()) {
            this._frameTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, FRAME_MS, () => {
                if (this._light())
                    return GLib.SOURCE_CONTINUE;
                this._frameTimer = 0;
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    /** Draw the light where the singer is. Returns whether to draw again soon. */
    _light() {
        const label = this._labels[this._index];
        const sweep = this._lines[this._index]?.sweep;
        if (!this._synced || !this._config.word_glow || !label || !sweep)
            return false;
        const effect = label.actor.get_effect('sweep');
        if (!effect?.enabled)
            return false;

        // A new line has no letter positions until it has been laid out.
        if (!label.actor.clutter_text.has_allocation())
            return true;
        label.places ??= this._measure(label.actor);
        const {places} = label;
        const last = places.length - 1;
        const position = this._getPosition();
        const done = position >= sweep.at(-1).time;
        const sung = done ? last : Math.min(sungAt(sweep, position), last);
        const from = places[Math.floor(sung)];
        const to = places[Math.min(Math.floor(sung) + 1, last)];
        const sameRow = from.y === to.y;
        const head = sameRow ? from.x + (to.x - from.x) * (sung % 1) : from.x;
        // Right-to-left scripts are lit from the right.
        const before = places[Math.max(Math.floor(sung) - 1, 0)];
        const direction = (sameRow ? to.x - from.x : 0) < 0 ||
            (before.y === from.y && before.x > from.x) ? -1 : 1;
        const extra = done ? this._softness : 0;
        effect.light(from.y, from.y + from.height, head + direction * extra, direction);
        return !done && this._playing;
    }

    /** Where each character of a line starts, plus where the last one ends. */
    _measure(actor) {
        const text = actor.clutter_text;
        const count = [...text.text].length;
        const places = [];
        for (let i = 0; i <= count; i++) {
            const [, x, y, height] = text.position_to_coords(i);
            places.push({x: x + this._bleed, y: y + this._bleed, height});
        }
        return places;
    }

    _clear() {
        this._stopLighting();
        this._wallpaper?.destroy();
        this._wallpaper = null;
        this._root.destroy_all_children();
        this._labels = [];
        this._coverSlots = [];
        this._column = null;
    }

    _rebuild() {
        this._clear();

        const {layoutManager} = Main;
        const config = this._config;
        const monitor = layoutManager.monitors[config.monitor] ?? layoutManager.primaryMonitor;
        if (!monitor || !this._lines.length)
            return; // No screen or no lyrics right now; this runs again when that changes.

        const scale = St.ThemeContext.get_for_stage(global.stage).scale_factor;
        const work = layoutManager.getWorkAreaForMonitor(monitor.index);
        const padding = config.enabled ? PADDING * scale : 0;
        const header = config.show_song ? (COVER_SIZE + 18) * scale : 0;
        const row = Math.round(config.size * 1.75) * scale;

        const width = Math.min(config.width * scale, work.width);
        // Half a row extra lets the last line fade out instead of being cut off.
        const height = Math.min(work.height, Math.round(
            padding * 2 + header + (config.lines_before + config.lines_after + 1.5) * row));
        const {x, y} = this._place(work, width, height, scale);
        this._root.set_position(x, y);
        this._root.set_size(width, height);

        if (config.enabled)
            this._buildGlass(monitor, {x, y, width, height}, scale);
        else
            this._card = this._root;

        const inner = width - padding * 2;
        if (config.show_song)
            this._buildHeader(padding, inner, scale);
        this._buildLines(padding, padding + header, inner, height - padding - header, row, scale);

        this._showCover(false);
        this._arrange(false);
    }

    _place(work, width, height, scale) {
        const {anchor, margin_x: marginX, margin_y: marginY} = this._config;
        const along = (low, high, start, length, size, margin) => {
            const last = start + length - size;
            let at = start + (length - size) / 2;
            if (anchor.includes(low))
                at = start + margin * scale;
            else if (anchor.includes(high))
                at = last - margin * scale;
            return Math.round(Math.max(start, Math.min(at, last)));
        };
        return {
            x: along('left', 'right', work.x, work.width, width, marginX),
            y: along('top', 'bottom', work.y, work.height, height, marginY),
        };
    }

    _buildGlass(monitor, {x, y, width, height}, scale) {
        const {blur, darkness, corner_radius: radius} = this._config;

        // Slightly smaller than the card, so only its shadow shows.
        const inset = (GLASS_INSET + 2) * scale;
        this._root.add_child(new St.Widget({
            x: inset, y: inset, width: width - inset * 2, height: height - inset * 2,
            style: `background-color: rgba(0,0,0,0.5); border-radius: ${radius}px; ` +
                'box-shadow: 0 14px 44px 0 rgba(0,0,0,0.42);',
        }));

        this._card = new Clutter.Actor({width, height, clip_to_allocation: true});
        const glass = new GlassEffect();
        this._card.add_effect(glass);
        glass.update(width, height, radius * scale, scale);
        this._root.add_child(this._card);

        // A copy of the wallpaper, lined up with the real one. Blurring a copy
        // is what makes rounded corners possible, and it is only redrawn when
        // the wallpaper or the cover changes.
        const backdrop = new Clutter.Actor({width, height, clip_to_allocation: true});
        const wallpaper = new Clutter.Actor({x: monitor.x - x, y: monitor.y - y});
        backdrop.add_child(wallpaper);
        this._wallpaper = new Background.BackgroundManager({
            container: wallpaper, monitorIndex: monitor.index, controlPosition: false,
        });
        const tint = new Clutter.Actor({
            width, height, opacity: Math.round(this._config.cover_color * 2.55),
            offscreen_redirect: Clutter.OffscreenRedirect.AUTOMATIC_FOR_OPACITY,
        });
        backdrop.add_child(tint);
        this._coverSlots.push({parent: tint, width, height, radius: 0});
        if (blur > 0) {
            backdrop.add_effect(new Shell.BlurEffect({
                mode: Shell.BlurMode.ACTOR, radius: blur * scale, brightness: 1,
            }));
        }
        const frost = new Clutter.Actor({width, height});
        frost.add_effect(new VibrancyEffect());
        frost.add_child(backdrop);
        this._card.add_child(frost);

        const shade = darkness / 100;
        this._card.add_child(new St.Widget({
            width, height,
            style: 'background-gradient-direction: vertical; ' +
                `background-gradient-start: rgba(12,12,18,${(shade * 0.8).toFixed(3)}); ` +
                `background-gradient-end: rgba(12,12,18,${Math.min(1, shade * 1.25).toFixed(3)});`,
        }));
    }

    _buildHeader(padding, inner, scale) {
        const size = COVER_SIZE * scale;
        const slot = new St.Widget({
            x: padding, y: padding, width: size, height: size,
            style: 'background-color: rgba(255,255,255,0.12); border-radius: 10px; ' +
                'box-shadow: 0 4px 14px 0 rgba(0,0,0,0.35);',
        });
        this._card.add_child(slot);
        this._coverSlots.push({parent: slot, width: size, height: size, radius: 10});

        const beside = size + HEADER_GAP * scale;
        const text = new St.BoxLayout({orientation: Clutter.Orientation.VERTICAL});
        const line = (string, style) => {
            const label = new St.Label({text: string, style: `${this._fontStyle()} ${style}`});
            label.clutter_text.ellipsize = Pango.EllipsizeMode.END;
            text.add_child(label);
        };
        line(this._track.title, 'font-size: 19px; font-weight: 700; color: #ffffff;');
        line(this._track.artist, 'font-size: 16px; font-weight: 500; color: rgba(255,255,255,0.66);');
        this._card.add_child(text);
        const [, natural] = text.get_preferred_width(-1);
        const width = Math.min(Math.ceil(natural), inner - beside);
        const [, height] = text.get_preferred_height(width);
        // Line the cover and text up with the lyrics below.
        slot.x = Math.round(padding + (inner - beside - width) * PIVOT[this._config.align]);
        text.set_width(width);
        text.set_position(slot.x + beside, Math.round(padding + (size - height) / 2));
    }

    _fontStyle() {
        const shadow = this._config.enabled ? '' : `text-shadow: 0 1px 6px ${this._config.shadow};`;
        // The whole list goes in one pair of quotes: GNOME ignores it otherwise.
        return `font-family: "${this._config.font}"; ${shadow}`;
    }

    _lineStyle(current) {
        const {size, bold, align, enabled, word_glow: glow, current: currentColor, other} = this._config;
        // Without the glass, the shadow is needed to keep the text readable.
        const halo = current && enabled && glow ? ` text-shadow: 0 0 14px ${currentColor};` : '';
        return `${this._fontStyle()} font-size: ${size}px; font-weight: ${bold ? 700 : 500}; ` +
            `color: ${current ? currentColor : other}; text-align: ${align}; padding: ${BLEED}px;${halo}`;
    }

    _buildLines(x, y, inner, height, row, scale) {
        const bleed = this._bleed = BLEED * scale;
        this._softness = this._config.size * 0.9 * scale;
        const width = inner + bleed * 2;
        const pivot = PIVOT[this._config.align];

        const area = new Clutter.Actor({x: x - bleed, y, width, height, clip_to_allocation: true});
        const fade = new EdgeFadeEffect();
        area.add_effect(fade);
        // With no earlier lines, the fade stays above the current one.
        const fadeTop = this._config.lines_before > 0 ? 0.35 : 0.15;
        fade.update(row * fadeTop / height, row * 1.3 / height);
        this._column = new Clutter.Actor();
        area.add_child(this._column);
        this._card.add_child(area);
        this._topMargin = Math.round(row * 0.2);

        const gap = Math.round(this._config.size * 0.5) * scale;
        let top = 0;
        for (const {text} of this._lines) {
            const actor = new St.Label({
                text: text || BREAK, style: this._lineStyle(false), opacity: 0,
                // The glow makes GNOME treat the drawing area as unlimited, and
                // the sweep needs to know exactly which area it covers.
                clip_to_allocation: true,
            });
            actor.clutter_text.set({
                line_wrap: true,
                line_wrap_mode: Pango.WrapMode.WORD_CHAR,
                ellipsize: Pango.EllipsizeMode.NONE,
            });
            this._column.add_child(actor);
            actor.ensure_style();
            // text-align only affects wrapped text, so place short lines by hand.
            const [, natural] = actor.get_preferred_width(-1);
            const lineWidth = Math.min(Math.ceil(natural), width);
            actor.set_width(lineWidth);
            const [, lineHeight] = actor.get_preferred_height(lineWidth);
            actor.set_position(Math.round((width - lineWidth) * pivot), top - bleed);
            actor.set_pivot_point(pivot, 0.5);
            if (this._config.blur_lines) {
                actor.add_effect_with_name('soften', new Shell.BlurEffect({
                    mode: Shell.BlurMode.ACTOR, radius: 0, brightness: 1, enabled: false,
                }));
            }
            if (this._config.word_glow && this._synced) {
                const sweep = new SweepEffect({enabled: false});
                sweep.setup(lineWidth, lineHeight, this._softness, this._config.enabled);
                actor.add_effect_with_name('sweep', sweep);
            }
            this._labels.push({actor, top});
            top += lineHeight - bleed * 2 + gap;
        }
    }

    _showCover(animate) {
        for (const slot of this._coverSlots ?? []) {
            const old = slot.parent.get_children();
            const duration = animate ? COVER_FADE_MS : 0;
            const mode = Clutter.AnimationMode.EASE_IN_OUT_QUAD;
            if (this._cover) {
                const picture = new St.Widget({
                    width: slot.width, height: slot.height, opacity: 0,
                    style: `background-image: url("${this._cover}"); background-size: cover; ` +
                        `border-radius: ${slot.radius}px;`,
                });
                slot.parent.add_child(picture);
                picture.ease({opacity: 255, duration, mode});
            }
            for (const actor of old)
                actor.ease({opacity: 0, duration, mode, onComplete: () => actor.destroy()});
        }
    }

    _arrange(animate) {
        if (!this._labels.length)
            return;
        const index = this._index ?? -1;
        const {lines_before: before, lines_after: after} = this._config;
        const duration = animate ? SCROLL_MS : 0;
        const mode = Clutter.AnimationMode.EASE_OUT_QUINT;

        // Start at the first earlier line to show, so a wrapped one is never cut.
        const first = this._labels[Math.max(index - before, 0)];
        this._column.ease({
            translation_y: this._topMargin - first.top,
            duration, mode,
        });

        this._labels.forEach(({actor}, i) => {
            const distance = i - index;
            const steps = Math.abs(distance);
            const current = this._synced && distance === 0;
            const visible = steps <= (distance < 0 ? before : after + 1);

            let opacity = 0;
            if (current)
                opacity = 255;
            else if (visible)
                opacity = this._synced ? Math.max(70, DIM - 16 * (steps - 1)) : 215;
            const scale = current || !this._synced ? 1 : 0.95;

            const sweep = actor.get_effect('sweep');
            const changed = (actor._current ?? false) !== current;
            if (changed) {
                actor._current = current;
                actor.set_style(this._lineStyle(current));
            }
            if (sweep && changed) {
                actor.remove_transition('@effects.sweep.dim');
                if (current) {
                    // Same brightness as before, but now held back by the
                    // effect, which lets the light through as it moves along.
                    sweep.enabled = true;
                    sweep.dim = DIM / 255;
                    actor.remove_transition('opacity');
                    actor.opacity = 255;
                } else {
                    // Let any part that was not reached even out with the rest.
                    actor.ease_property('@effects.sweep.dim', 1, {
                        duration, mode, onComplete: () => (sweep.enabled = false),
                    });
                }
            }
            actor.ease({opacity, scale_x: scale, scale_y: scale, duration, mode});

            const soften = actor.get_effect('soften');
            if (soften) {
                // Lines out of view are skipped: blurring them would be wasted work.
                const radius = this._synced && visible && !current ? Math.min(1 + steps, 6) : 0;
                soften.enabled = radius > 0;
                soften.radius = radius;
            }
        });
        this._startLighting();
    }

    destroy() {
        Main.layoutManager.disconnect(this._monitorsId);
        global.display.disconnect(this._workAreaId);
        St.ThemeContext.get_for_stage(global.stage).disconnect(this._scaleId);
        this._clear();
        if (this._aboveWindows)
            Main.layoutManager.removeChrome(this._root);
        this._root.destroy();
    }
}
