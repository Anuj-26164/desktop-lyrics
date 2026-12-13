import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {Clock} from './clock.js';

const NAME = 'org.mpris.MediaPlayer2.spotify';
const PATH = '/org/mpris/MediaPlayer2';
const PLAYER = 'org.mpris.MediaPlayer2.Player';
const PROPERTIES = 'org.freedesktop.DBus.Properties';
const SYNC_SECONDS = 5;

/**
 * Follows the Spotify desktop app over D-Bus.
 * Calls onTrack(track | null) when the song changes, onCover(url | null) when
 * its album cover does, and onClock() whenever play/pause or the position changes.
 * Calls onConnection(connected) when Spotify appears or disappears.
 */
export class Spotify {
    constructor({onTrack, onCover, onClock, onConnection}) {
        this._onTrack = onTrack;
        this._onCover = onCover;
        this._onClock = onClock;
        this._bus = Gio.DBus.session;
        this._timers = new Set();
        this._reset();

        this._signals = [
            this._bus.signal_subscribe(NAME, PROPERTIES, 'PropertiesChanged', PATH, PLAYER,
                Gio.DBusSignalFlags.NONE, (...args) => {
                    const [, changed] = args[5].deepUnpack();
                    this._update(changed);
                }),
            this._bus.signal_subscribe(NAME, PLAYER, 'Seeked', PATH, null,
                Gio.DBusSignalFlags.NONE, (...args) => {
                    const [position] = args[5].deepUnpack();
                    this.clock.seeked(Number(position) / 1e6);
                    this._onClock();
                }),
        ];
        this._watch = Gio.bus_watch_name(Gio.BusType.SESSION, NAME, Gio.BusNameWatcherFlags.NONE,
            () => {
                this._attach();
                onConnection(true);
            }, () => {
                this._detach();
                onConnection(false);
            });
    }

    _reset() {
        this.track = null;
        this.stopped = false;
        this._cover = null;
        this.clock = new Clock(() => GLib.get_monotonic_time() / 1e6);
    }

    _call(method, args, done) {
        this._bus.call(NAME, PATH, PROPERTIES, method, args, null,
            Gio.DBusCallFlags.NO_AUTO_START, 2000, this._cancellable, (bus, result) => {
                let reply;
                try {
                    reply = bus.call_finish(result);
                } catch (e) {
                    if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.debug(`Desktop Lyrics: ${method} failed: ${e.message}`);
                    return;
                }
                done(reply.deepUnpack()[0]);
            });
    }

    _attach() {
        this._cancellable = new Gio.Cancellable();
        this._call('GetAll', new GLib.Variant('(s)', [PLAYER]), all => this._update(all));
        this._every(SYNC_SECONDS, () => {
            if (this.clock.playing)
                this._sync();
        });
    }

    _detach() {
        this._cancellable?.cancel();
        this._cancellable = null;
        for (const id of this._timers)
            GLib.source_remove(id);
        this._timers.clear();
        const hadTrack = this.track !== null;
        this._reset();
        if (hadTrack)
            this._onTrack(null);
    }

    _every(seconds, callback) {
        this._timers.add(GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            callback();
            return GLib.SOURCE_CONTINUE;
        }));
    }

    _after(milliseconds, callback) {
        const id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, milliseconds, () => {
            this._timers.delete(id);
            callback();
            return GLib.SOURCE_REMOVE;
        });
        this._timers.add(id);
    }

    _update(properties) {
        const {Metadata, PlaybackStatus} = properties;
        if (PlaybackStatus) {
            const status = PlaybackStatus.deepUnpack();
            this.stopped = status === 'Stopped';
            this.clock.setPlaying(status === 'Playing');
        }

        if (Metadata) {
            const metadata = Metadata.recursiveUnpack();
            const track = readTrack(metadata);
            // Spotify repeats the metadata signal, so compare before reacting.
            if (track?.key !== this.track?.key) {
                this.track = track;
                this.clock.newTrack();
                this._onTrack(track);
            }
            // The cover can arrive a moment after the rest.
            const cover = readCover(metadata);
            if (track && cover !== this._cover) {
                this._cover = cover;
                this._onCover(cover);
            }
        }

        if (Metadata || PlaybackStatus) {
            this._sync();
            // Right after a change Spotify can still report the old position.
            this._after(700, () => this._sync());
            this._onClock();
        }
    }

    _sync() {
        this._call('Get', new GLib.Variant('(ss)', [PLAYER, 'Position']), value => {
            this.clock.report(Number(value.deepUnpack()) / 1e6);
            this._onClock();
        });
    }

    destroy() {
        Gio.bus_unwatch_name(this._watch);
        for (const id of this._signals)
            this._bus.signal_unsubscribe(id);
        this._onTrack = () => {};
        this._detach();
    }
}

function readTrack(metadata) {
    const id = `${metadata['mpris:trackid'] ?? ''}`;
    const title = metadata['xesam:title'];
    const artists = metadata['xesam:artist'] ?? [];
    // Ads and podcast episodes have no lyrics.
    if (!title || !artists[0] || /[/:](ad|episode)[/:]/.test(id))
        return null;
    const duration = Number(metadata['mpris:length'] ?? 0) / 1e6;
    const artist = artists[0];
    const album = metadata['xesam:album'] ?? '';
    return {key: JSON.stringify([id, title, artist, album]), title, artist, album, duration};
}

function readCover(metadata) {
    // Older Spotify versions give a web page address instead of the picture's.
    return metadata['mpris:artUrl']
        ?.replace('https://open.spotify.com/image/', 'https://i.scdn.co/image/') || null;
}
