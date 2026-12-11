import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

export const ANCHORS = ['top-left', 'top', 'top-right', 'left', 'center', 'right',
    'bottom-left', 'bottom', 'bottom-right'];

// [section, key, default, validator]. A bad or missing value falls back to the default.
const int = (min, max) => v => /^[+-]?\d+$/.test(v) ? Math.min(max, Math.max(min, parseInt(v, 10))) : undefined;
const oneOf = (...options) => v => options.includes(v.toLowerCase()) ? v.toLowerCase() : undefined;
const bool = v => ({true: true, yes: true, 1: true, false: false, no: false, 0: false})[v.toLowerCase()];
// These end up inside a CSS string, so keep them to harmless characters.
const color = v => /^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d\s.,%]+\))$/i.test(v) ? v : undefined;
const font = v => /^[\p{L}\p{N} _.,-]+$/u.test(v) ? v : undefined;
const monitor = v => v === 'primary' ? v : int(0, 16)(v);

const FIELDS = [
    ['position', 'anchor', 'center', oneOf(...ANCHORS)],
    ['position', 'margin_x', 60, int(0, 10000)],
    ['position', 'margin_y', 60, int(0, 10000)],
    ['position', 'width', 660, int(200, 10000)],
    ['position', 'monitor', 'primary', monitor],
    ['glass', 'enabled', true, bool],
    ['glass', 'blur', 70, int(0, 200)],
    ['glass', 'darkness', 20, int(0, 100)],
    ['glass', 'cover_color', 100, int(0, 100)],
    ['glass', 'corner_radius', 32, int(0, 200)],
    ['text', 'font', 'SF Pro Display, Inter, Adwaita Sans, Sans', font],
    ['text', 'size', 32, int(6, 200)],
    ['text', 'bold', true, bool],
    ['text', 'align', 'left', oneOf('left', 'center', 'right')],
    ['text', 'lines_before', 1, int(0, 20)],
    ['text', 'lines_after', 4, int(0, 20)],
    ['text', 'blur_lines', true, bool],
    ['text', 'word_glow', true, bool],
    ['text', 'glow_speed', 16, int(1, 100)],
    ['text', 'show_song', true, bool],
    ['colors', 'current', '#ffffff', color],
    ['colors', 'other', '#ffffff', color],
    ['colors', 'shadow', 'rgba(0,0,0,0.75)', color],
    ['behavior', 'when_paused', 'dim', oneOf('dim', 'hide', 'show')],
    ['behavior', 'offset_ms', 0, int(-60000, 60000)],
];

export function parseConfig(text) {
    const file = new GLib.KeyFile();
    try {
        file.load_from_bytes(new GLib.Bytes(new TextEncoder().encode(text)), GLib.KeyFileFlags.NONE);
    } catch (e) {
        console.warn(`Desktop Lyrics: config.ini is not valid, using defaults: ${e.message}`);
    }

    const config = {};
    for (const [section, key, fallback, validate] of FIELDS) {
        let value;
        try {
            const raw = file.get_value(section, key).trim();
            value = validate(raw);
            if (value === undefined)
                console.warn(`Desktop Lyrics: ignoring ${key} = ${raw} in config.ini`);
        } catch {
            // Not set.
        }
        config[key] = value ?? fallback;
    }
    return config;
}

/** Loads the config file, creating it on first run, and watches it for edits. */
export class ConfigFile {
    constructor(templatePath, onChange) {
        const dir = GLib.build_filenamev([GLib.get_user_config_dir(), 'desktop-lyrics']);
        GLib.mkdir_with_parents(dir, 0o755);
        this._file = Gio.File.new_for_path(GLib.build_filenamev([dir, 'config.ini']));
        this._onChange = onChange;
        if (!this._file.query_exists(null)) {
            try {
                Gio.File.new_for_path(templatePath)
                    .copy(this._file, Gio.FileCopyFlags.TARGET_DEFAULT_PERMS, null, null);
            } catch (e) {
                if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS))
                    throw e;
            }
        }

        this.values = this._load();
        this._monitor = this._file.monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
        this._monitor.connect('changed', () => {
            // Editors fire several events per save, so wait for them to settle.
            if (this._timer)
                GLib.source_remove(this._timer);
            this._timer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                this._timer = 0;
                this._update(this._load());
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    /** Edit one setting against the latest file, preserving comments and other settings. */
    set(key, change) {
        const [section, , , validate] = FIELDS.find(([, name]) => name === key);
        for (let attempt = 0; attempt < 3; attempt++) {
            const [, bytes, etag] = this._file.load_contents(null);
            const file = new GLib.KeyFile();
            file.load_from_bytes(new GLib.Bytes(bytes),
                GLib.KeyFileFlags.KEEP_COMMENTS | GLib.KeyFileFlags.KEEP_TRANSLATIONS);
            const current = parseConfig(new TextDecoder().decode(bytes));
            const value = validate(String(typeof change === 'function' ? change(current[key]) : change));
            if (value === undefined)
                throw new Error(`Invalid value for ${key}`);
            if (value === current[key]) {
                this._update(current);
                return;
            }

            file.set_value(section, key, String(value));
            const [data] = file.to_data();
            try {
                this._file.replace_contents(new TextEncoder().encode(data), etag, false,
                    Gio.FileCreateFlags.NONE, null);
            } catch (e) {
                if (attempt < 2 && e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.WRONG_ETAG))
                    continue;
                throw e;
            }
            this._update({...current, [key]: value});
            return;
        }
    }

    _update(values) {
        if (Object.keys(values).some(key => this.values[key] !== values[key])) {
            this.values = values;
            this._onChange();
        }
    }

    _load() {
        try {
            const [, bytes] = this._file.load_contents(null);
            return parseConfig(new TextDecoder().decode(bytes));
        } catch (e) {
            console.warn(`Desktop Lyrics: cannot read config.ini: ${e.message}`);
            return this.values ?? parseConfig('');
        }
    }

    destroy() {
        this._monitor.cancel();
        if (this._timer)
            GLib.source_remove(this._timer);
        this._timer = 0;
    }
}
