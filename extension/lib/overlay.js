import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {LyricsView} from './view.js';

// Distance from the bottom of the screen, before scaling.
const MARGIN = 30;

/** The desktop card's settings, changed to show the current and next line at the bottom. */
function overlayConfig(config) {
    return {...config, lines_before: 0, lines_after: 1, anchor: 'bottom', margin_y: MARGIN};
}

/**
 * The lyrics card again, above the windows, until the song ends: the current
 * and next line, with the same glass, glow and motion as the card on the
 * desktop. Clicks go through it.
 */
export class LyricsOverlay {
    /**
     * `getPosition` returns the song position in seconds. `onChange` is called
     * when the overlay should be drawn again: after the overview closes.
     */
    constructor(config, getPosition, onChange) {
        this._view = new LyricsView(overlayConfig(config), getPosition, {aboveWindows: true});
        this._song = null;
        this._active = false;
        this._shown = false;
        // Out of the way in the overview, and back after it.
        this._overviewIds = [
            Main.overview.connect('showing', () => this.suspend()),
            Main.overview.connect('hidden', () => onChange()),
        ];
    }

    /** Whether it is on, even if out of sight for now. */
    get active() {
        return this._active;
    }

    /** Whether it is on screen, or fading in. */
    get visible() {
        return this._shown;
    }

    setConfig(config) {
        this._view.setConfig(overlayConfig(config));
    }

    /** The song to show when it is turned on. */
    setSong(track, lines, synced) {
        this._song = [track, lines, synced];
        if (this._active)
            this._view.setSong(...this._song);
    }

    setCover(uri) {
        this._view.setCover(uri);
    }

    /** Turns it on and shows it. */
    show(index, playing) {
        if (!this._active && this._song) {
            this._active = true;
            this._view.setSong(...this._song);
        }
        this.update(index, playing);
    }

    /** If it is on, moves to the given line, fading back in if it was out of sight. */
    update(index, playing) {
        if (!this._active || Main.overview.visible)
            return;
        this._view.setIndex(index);
        this._view.setPlaying(playing);
        if (!this._shown) {
            this._shown = true;
            this._view.fadeTo(255);
        }
    }

    /** Takes it out of sight but leaves it on, so that update() brings it back. */
    suspend(onFaded) {
        if (!this._shown) {
            onFaded?.();
            return;
        }
        this._shown = false;
        this._view.setPlaying(false);
        this._view.fadeTo(0, onFaded);
    }

    /** Turns it off, and lets go of the song once it has faded out. */
    hide() {
        this._active = false;
        this.suspend(() => {
            if (!this._active)
                this._view.setSong(null, [], true);
        });
    }

    destroy() {
        for (const id of this._overviewIds)
            Main.overview.disconnect(id);
        this._view.destroy();
    }
}
