import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {ConfigFile} from './lib/config.js';
import {CoverSource} from './lib/covers.js';
import {addSweeps, lineAt, parseLrc, parseWordTimed, spreadPlain} from './lib/lrc.js';
import {LyricsSource} from './lib/lyrics.js';
import {Spotify} from './lib/spotify.js';
import {LyricsView} from './lib/view.js';

const RETRY_SECONDS = 30;

export default class DesktopLyrics extends Extension {
    enable() {
        this._lines = [];
        this._config = new ConfigFile(`${this.path}/config.ini`, () => {
            this._view.setConfig(this._config.values);
            // The glow speed may have changed.
            if (this._current)
                this._show(...this._current);
            this._refresh();
        });
        this._view = new LyricsView(this._config.values, () => this._position);
        this._source = new LyricsSource();
        this._covers = new CoverSource();
        this._spotify = new Spotify({
            onTrack: track => this._load(track),
            onCover: url => this._loadCover(url),
            onClock: () => this._refresh(),
        });
    }

    disable() {
        this._cancelLoad();
        this._loadingCover?.cancel();
        this._loadingCover = null;
        this._clearLineTimer();
        this._spotify.destroy();
        this._source.destroy();
        this._covers.destroy();
        this._view.destroy();
        this._config.destroy();
        this._spotify = this._source = this._covers = this._view = this._config = null;
        this._lines = [];
        this._current = null;
    }

    _cancelLoad() {
        this._loading?.cancel();
        this._loading = null;
        if (this._retryTimer)
            GLib.source_remove(this._retryTimer);
        this._retryTimer = 0;
    }

    async _load(track) {
        this._cancelLoad();
        // Fade out; the old song stays in place until the new one is ready.
        this._lines = [];
        this._current = null;
        this._refresh();
        if (!track)
            return;

        const cancellable = this._loading = new Gio.Cancellable();
        let lyrics;
        try {
            lyrics = await this._source.find(track, cancellable);
        } catch (e) {
            if (cancellable.is_cancelled())
                return;
            console.warn(`Desktop Lyrics: lookup failed, trying again soon: ${e.message}`);
            this._retryTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, RETRY_SECONDS, () => {
                this._retryTimer = 0;
                this._load(track);
                return GLib.SOURCE_REMOVE;
            });
            return;
        }
        // The song may have changed, or the extension been turned off, meanwhile.
        if (cancellable.is_cancelled())
            return;

        const words = parseWordTimed(lyrics?.words);
        const timed = words.length ? words : parseLrc(lyrics?.synced);
        if (timed.length)
            this._show(track, timed, true);
        else
            this._show(track, spreadPlain(lyrics?.plain, track.duration), false);
    }

    _show(track, lines, synced) {
        if (!lines.length)
            return;
        this._current = [track, lines, synced];
        this._lines = synced ? addSweeps(lines, this._config.values.glow_speed) : lines;
        this._view.setSong(track, this._lines, synced);
        this._refresh();
    }

    async _loadCover(url) {
        this._loadingCover?.cancel();
        const cancellable = this._loadingCover = new Gio.Cancellable();
        let uri = null;
        try {
            uri = await this._covers.find(url, cancellable);
        } catch (e) {
            if (!cancellable.is_cancelled())
                console.warn(`Desktop Lyrics: no album cover: ${e.message}`);
        }
        if (!cancellable.is_cancelled())
            this._view.setCover(uri);
    }

    /** Song position in seconds, shifted by the user's offset. */
    get _position() {
        return (this._spotify?.clock.position ?? 0) + this._config.values.offset_ms / 1000;
    }

    _clearLineTimer() {
        if (this._lineTimer)
            GLib.source_remove(this._lineTimer);
        this._lineTimer = 0;
    }

    /** Show the right line now, then sleep until the next one is due. */
    _refresh() {
        this._clearLineTimer();
        // D-Bus can call back before the constructor in enable() has returned.
        if (!this._spotify)
            return;

        const {clock} = this._spotify;
        const {when_paused: whenPaused} = this._config.values;
        const pausedOpacity = {dim: 140, hide: 0, show: 255}[whenPaused];
        this._view.fadeTo(!this._lines.length ? 0 : clock.playing ? 255 : pausedOpacity);
        if (!this._lines.length) {
            this._view.setPlaying(false);
            return;
        }

        const position = this._position;
        const index = lineAt(this._lines, position);
        this._view.setIndex(index);
        this._view.setPlaying(clock.playing);

        const next = this._lines[index + 1];
        if (clock.playing && next) {
            const wait = Math.max(10, Math.ceil((next.time - position) * 1000));
            this._lineTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, wait, () => {
                this._lineTimer = 0;
                this._refresh();
                return GLib.SOURCE_REMOVE;
            });
        }
    }
}
