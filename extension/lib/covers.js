import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async', 'send_and_read_finish');
Gio._promisify(Gio.File.prototype, 'replace_contents_bytes_async', 'replace_contents_finish');

const KEEP_DAYS = 30;

/** Downloads album covers and keeps them on disk for a month. */
export class CoverSource {
    constructor() {
        this._session = new Soup.Session({timeout: 15, user_agent: 'desktop-lyrics/1.0'});
        this._dir = GLib.build_filenamev([GLib.get_user_cache_dir(), 'desktop-lyrics', 'covers']);
        GLib.mkdir_with_parents(this._dir, 0o755);
        this._removeOld();
    }

    /** Resolves to a file URI for the cover, or null. */
    async find(url, cancellable) {
        if (url?.startsWith('file://')) {
            const local = Gio.File.new_for_uri(url);
            return local.query_exists(null) ? local.get_uri() : null;
        }
        if (!url?.startsWith('https://'))
            return null;

        const name = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, url, -1);
        const file = Gio.File.new_for_path(GLib.build_filenamev([this._dir, name]));
        if (file.query_exists(null))
            return file.get_uri();

        const message = Soup.Message.new('GET', url);
        if (!message)
            return null;
        const bytes = await this._session.send_and_read_async(
            message, GLib.PRIORITY_DEFAULT, cancellable);
        if (message.status_code !== 200)
            throw new Error(`cover download answered HTTP ${message.status_code}`);
        await file.replace_contents_bytes_async(
            bytes, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, cancellable);
        return file.get_uri();
    }

    _removeOld() {
        const oldest = Date.now() / 1000 - KEEP_DAYS * 24 * 3600;
        try {
            const files = Gio.File.new_for_path(this._dir).enumerate_children(
                'standard::name,time::modified', Gio.FileQueryInfoFlags.NONE, null);
            for (const info of files) {
                if (info.get_attribute_uint64('time::modified') < oldest)
                    files.get_child(info).delete(null);
            }
        } catch (e) {
            console.warn(`Desktop Lyrics: cannot clean up covers: ${e.message}`);
        }
    }

    destroy() {
        this._session.abort();
    }
}
