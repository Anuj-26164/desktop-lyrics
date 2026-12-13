import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {cleanPlain, cleanTitle, pickBest} from './lrc.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');
Gio._promisify(Gio.File.prototype, 'load_contents_async', 'load_contents_finish');
Gio._promisify(Gio.File.prototype, 'replace_contents_bytes_async', 'replace_contents_finish');

const API = 'https://lrclib.net/api';
// Untimed lyrics only, for when LRCLIB is down or has nothing.
const FALLBACK_API = 'https://api.lyrics.ovh/v1';
const FALLBACK = 'lyrics.ovh';
// Raise when the saved format changes, so that old entries are looked up again.
const CACHE_VERSION = 2;
const NOT_FOUND_TTL = 7 * 24 * 3600; // Look again after a week: lyrics get added.
const FALLBACK_TTL = 6 * 3600; // Ask LRCLIB again soon: it may have timed lyrics.

/** Finds lyrics on LRCLIB, or else lyrics.ovh, and keeps every answer on disk. */
export class LyricsSource {
    constructor() {
        this._session = new Soup.Session({timeout: 15, user_agent: 'desktop-lyrics/1.0'});
        this._dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'desktop-lyrics']);
        GLib.mkdir_with_parents(this._dir, 0o755);
    }

    /**
     * Resolves to {words, synced, plain, instrumental, source}, or null if there are none.
     * `words` is an LRCLIB lyricsfile, `synced` is LRC text. `source` is 'lyrics.ovh'
     * for lyrics from the fallback, otherwise absent.
     * Throws on network errors, which are not cached, unless the fallback had lyrics.
     */
    async find(track, cancellable, refresh = false) {
        if (!refresh) {
            const cached = await this._readCache(track, cancellable);
            if (cached)
                return cached.lyrics;
        }

        const lyrics = await this._lookup(track, cancellable);
        if (!cancellable.is_cancelled())
            await this._writeCache(track, lyrics, cancellable);
        return lyrics;
    }

    async _lookup(track, cancellable) {
        let lyrics = null;
        let failure = null;
        try {
            lyrics = await this._lookupLrclib(track, cancellable);
        } catch (e) {
            if (cancellable.is_cancelled())
                throw e;
            failure = e;
        }
        if (lyrics)
            return lyrics;

        let plain = null;
        try {
            plain = await this._lookupFallback(track, cancellable);
        } catch (e) {
            if (cancellable.is_cancelled())
                throw e;
            console.warn(`Desktop Lyrics: ${FALLBACK} lookup failed: ${e.message}`);
        }
        if (plain)
            return {words: null, synced: null, plain, instrumental: false, source: FALLBACK};
        // Only LRCLIB's own "none" is worth remembering; a failure is tried again.
        if (failure)
            throw failure;
        return null;
    }

    async _lookupFallback({title, artist}, cancellable) {
        const path = [artist, cleanTitle(title)].map(encodeURIComponent).join('/');
        const answer = await this._getJson(`${FALLBACK_API}/${path}`, cancellable);
        return cleanPlain(answer?.lyrics) || null;
    }

    async _lookupLrclib({title, artist, album, duration}, cancellable) {
        const exact = await this._get('get', {
            track_name: title,
            artist_name: artist,
            album_name: album,
            duration: `${Math.round(duration)}`,
        }, cancellable);
        if (exact?.instrumental)
            return {words: null, synced: null, plain: null, instrumental: true};
        const found = exact && {
            words: exact.hasWordSync ? exact.lyricsfile : null,
            synced: exact.syncedLyrics,
            plain: exact.plainLyrics,
            instrumental: false,
        };
        if (found?.words)
            return found;

        // Another entry for the same song may have word timings.
        let best = null;
        try {
            const results = await this._get('search', {
                track_name: cleanTitle(title),
                artist_name: artist,
            }, cancellable);
            best = pickBest(Array.isArray(results) ? results : [], duration);
        } catch (e) {
            if (!found?.synced || cancellable.is_cancelled())
                throw e;
        }
        if (best?.words)
            return best;
        if (found?.synced)
            return found;
        if (best?.synced)
            return best;
        return found?.plain ? found : best;
    }

    async _get(endpoint, params, cancellable) {
        const query = Object.entries(params)
            .filter(([, value]) => value)
            .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
            .join('&');
        return this._getJson(`${API}/${endpoint}?${query}`, cancellable);
    }

    /** The JSON at `url`, or null for a 404. */
    async _getJson(url, cancellable) {
        const message = Soup.Message.new('GET', url);
        const bytes = await this._session.send_and_read_async(
            message, GLib.PRIORITY_DEFAULT, cancellable);
        if (message.status_code === 404)
            return null;
        if (message.status_code !== 200)
            throw new Error(`${message.get_uri().get_host()} answered HTTP ${message.status_code}`);
        return JSON.parse(new TextDecoder().decode(bytes.get_data()));
    }

    _cacheFile({title, artist, album, duration}) {
        const key = JSON.stringify([title, artist, album, Math.round(duration)]);
        const name = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, key, -1);
        return Gio.File.new_for_path(GLib.build_filenamev([this._dir, `${name}.json`]));
    }

    async _readCache(track, cancellable) {
        try {
            const [bytes] = await this._cacheFile(track).load_contents_async(cancellable);
            const entry = JSON.parse(new TextDecoder().decode(bytes));
            if (entry.version !== CACHE_VERSION)
                return null;
            const age = Date.now() / 1000 - entry.savedAt;
            if (entry.lyrics?.source === FALLBACK)
                return age < FALLBACK_TTL ? entry : null;
            return entry.lyrics || age < NOT_FOUND_TTL ? entry : null;
        } catch (e) {
            if (e instanceof GLib.Error && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                throw e;
            return null; // Not cached yet, or the file is damaged.
        }
    }

    async _writeCache(track, lyrics, cancellable) {
        const entry = JSON.stringify({
            version: CACHE_VERSION, title: track.title, artist: track.artist, savedAt: Date.now() / 1000, lyrics,
        });
        try {
            await this._cacheFile(track).replace_contents_bytes_async(
                new GLib.Bytes(new TextEncoder().encode(entry)), null, false,
                Gio.FileCreateFlags.REPLACE_DESTINATION, cancellable);
        } catch (e) {
            if (!cancellable.is_cancelled())
                console.warn(`Desktop Lyrics: cannot save lyrics: ${e.message}`);
        }
    }

    destroy() {
        this._session.abort();
    }
}
