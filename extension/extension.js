import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {ConfigFile} from './lib/config.js';
import {CoverSource} from './lib/covers.js';
import {addSweeps, lineAt, parseLrc, parseWordTimed, spreadPlain} from './lib/lrc.js';
import {LyricsSource} from './lib/lyrics.js';
import {LyricsOverlay} from './lib/overlay.js';
import {LyricsPanel} from './lib/panel.js';
import {Spotify} from './lib/spotify.js';
import {LyricsView} from './lib/view.js';

const RETRY_SECONDS = 30;
const OVERLAY_SHORTCUT = 'show-lyrics';

export default class DesktopLyrics extends Extension {
    enable() {
        const shortcuts = this.getSettings();
        this._lines = [];
        this._config = new ConfigFile(`${this.path}/config.ini`, () => this._updateConfig());
        this._displayConfig = this._config.values;
        this._view = new LyricsView(this._displayConfig, () => this._position);
        this._overlay = new LyricsOverlay(this._displayConfig, () => this._position,
            () => this._refresh());
        this._panel = new LyricsPanel(this.uuid, {
            adjustTiming: change => {
                try {
                    this._config.set('offset_ms', change);
                } catch (e) {
                    Main.notifyError('Could not save lyric timing', e.message);
                }
            },
            refresh: () => {
                const track = this._spotify.track;
                if (track)
                    this._load(track, true);
            },
            openPreferences: () => this.openPreferences(),
        });
        this._panel.setOffset(this._displayConfig.offset_ms);
        this._source = new LyricsSource();
        this._covers = new CoverSource();
        this._spotify = new Spotify({
            onTrack: track => this._load(track),
            onCover: url => this._loadCover(url),
            onClock: () => this._refresh(),
            onConnection: connected => this._panel.setConnected(connected),
        });
        Main.wm.addKeybinding(OVERLAY_SHORTCUT, shortcuts, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT,
            Shell.ActionMode.NORMAL, () => this._toggleOverlay());
    }

    disable() {
        Main.wm.removeKeybinding(OVERLAY_SHORTCUT);
        this._cancelLoad();
        this._loadingCover?.cancel();
        this._loadingCover = null;
        this._clearLineTimer();
        this._spotify.destroy();
        this._source.destroy();
        this._covers.destroy();
        this._view.destroy();
        this._overlay.destroy();
        this._panel.destroy();
        this._config.destroy();
        this._overlay = this._panel = this._displayConfig = null;
        this._spotify = this._source = this._covers = this._view = this._config = null;
        this._lines = [];
        this._current = null;
    }

    _updateConfig() {
        const previous = this._displayConfig;
        const config = this._displayConfig = this._config.values;
        this._panel.setOffset(config.offset_ms);
        // Timing and pause changes do not require laying out the card again.
        if (Object.keys(config).some(key =>
            key !== 'offset_ms' && key !== 'when_paused' && config[key] !== previous[key])) {
            this._view.setConfig(config);
            this._overlay.setConfig(config);
        }
        if (this._current && config.glow_speed !== previous.glow_speed)
            this._show(...this._current);
        this._refresh();
    }

    _cancelLoad() {
        this._loading?.cancel();
        this._loading = null;
        if (this._retryTimer)
            GLib.source_remove(this._retryTimer);
        this._retryTimer = 0;
    }

    async _load(track, refresh = false) {
        this._cancelLoad();
        this._overlay.hide();
        // Fade out; the old song stays in place until the new one is ready.
        this._lines = [];
        this._current = null;
        this._panel.setLyricsStatus(track ? 'Looking up lyrics…' : 'Lyrics unavailable', false);
        this._refresh();
        if (!track)
            return;

        const cancellable = this._loading = new Gio.Cancellable();
        let lyrics;
        try {
            lyrics = await this._source.find(track, cancellable, refresh);
        } catch (e) {
            if (cancellable.is_cancelled())
                return;
            console.warn(`Desktop Lyrics: lookup failed, trying again soon: ${e.message}`);
            this._panel.setLyricsStatus('Lyrics lookup failed. Retrying…', true);
            this._retryTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, RETRY_SECONDS, () => {
                this._retryTimer = 0;
                this._load(track, refresh);
                return GLib.SOURCE_REMOVE;
            });
            return;
        }
        // The song may have changed, or the extension been turned off, meanwhile.
        if (cancellable.is_cancelled())
            return;

        const words = parseWordTimed(lyrics?.words);
        const timed = words.length ? words : parseLrc(lyrics?.synced);
        const synced = timed.length > 0;
        const lines = synced ? timed : spreadPlain(lyrics?.plain, track.duration);
        let status = lines.length ? (synced ? 'Synced lyrics' : 'Untimed lyrics') : 'Lyrics unavailable';
        if (lines.length && lyrics.source)
            status += ` from ${lyrics.source}`;
        this._panel.setLyricsStatus(status, true);
        this._show(track, lines, synced);
    }

    _show(track, lines, synced) {
        if (!lines.length)
            return;
        this._current = [track, lines, synced];
        this._lines = synced ? addSweeps(lines, this._config.values.glow_speed) : lines;
        this._view.setSong(track, this._lines, synced);
        this._overlay.setSong(track, this._lines, synced);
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
        if (!cancellable.is_cancelled()) {
            this._view.setCover(uri);
            this._overlay.setCover(uri);
        }
    }

    /** The shortcut: shows the overlay, or closes it if it is on screen. */
    _toggleOverlay() {
        if (this._overlay.visible)
            this._overlay.hide();
        else
            this._refresh(true);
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
    _refresh(showOverlay = false) {
        this._clearLineTimer();
        // D-Bus can call back before the constructor in enable() has returned.
        if (!this._spotify)
            return;

        const {clock, track, stopped} = this._spotify;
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
        const duration = track?.duration ?? 0;
        const remaining = duration > 0 ? duration - clock.position : Infinity;
        // Out of sight when the song is paused, back when it plays again, but
        // the shortcut shows it while paused too.
        const justPaused = this._wasPlaying && !clock.playing;
        this._wasPlaying = clock.playing;
        if (stopped || remaining <= 0)
            this._overlay.hide();
        else if (showOverlay)
            this._overlay.show(index, clock.playing);
        else if (justPaused)
            this._overlay.suspend();
        else if (clock.playing || this._overlay.visible)
            this._overlay.update(index, clock.playing);

        const next = this._lines[index + 1];
        const nextUpdate = Math.min(next ? next.time - position : Infinity,
            this._overlay.active ? remaining : Infinity);
        if (clock.playing && Number.isFinite(nextUpdate)) {
            const wait = Math.max(10, Math.ceil(nextUpdate * 1000));
            this._lineTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, wait, () => {
                this._lineTimer = 0;
                this._refresh();
                return GLib.SOURCE_REMOVE;
            });
        }
    }
}
