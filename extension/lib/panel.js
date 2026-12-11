import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

export class LyricsPanel {
    constructor(uuid, {adjustTiming, refresh, openPreferences}) {
        this._indicator = new PanelMenu.Button(0.5, 'Desktop Lyrics');
        this._indicator.add_child(new St.Icon({
            icon_name: 'audio-x-generic-symbolic',
            style_class: 'system-status-icon',
        }));
        const {menu} = this._indicator;
        this._connection = new PopupMenu.PopupMenuItem('Spotify disconnected', {reactive: false});
        this._lyrics = new PopupMenu.PopupMenuItem('Lyrics unavailable', {reactive: false});
        menu.addMenuItem(this._connection);
        menu.addMenuItem(this._lyrics);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        this._timing = new PopupMenu.PopupSubMenuMenuItem('Lyric timing');
        this._timing.menu.addAction('Show lyrics 100 ms earlier', () => adjustTiming(offset => offset + 100));
        this._timing.menu.addAction('Show lyrics 100 ms later', () => adjustTiming(offset => offset - 100));
        this._reset = this._timing.menu.addAction('Reset lyric timing', () => adjustTiming(0));
        menu.addMenuItem(this._timing);
        this._refresh = menu.addAction('Refresh lyrics', refresh);
        this._refresh.setSensitive(false);
        menu.addAction('Preferences', openPreferences);

        Main.panel.addToStatusArea(uuid, this._indicator);
    }

    setConnected(connected) {
        this._connection.label.text = connected ? 'Spotify connected' : 'Spotify disconnected';
    }

    setLyricsStatus(status, canRefresh) {
        this._lyrics.label.text = status;
        this._refresh.setSensitive(canRefresh);
    }

    setOffset(offset) {
        const timing = offset === 0 ? '0 ms' : `${Math.abs(offset)} ms ${offset > 0 ? 'earlier' : 'later'}`;
        this._timing.label.text = `Lyric timing · ${timing}`;
        this._reset.setSensitive(offset !== 0);
    }

    destroy() {
        this._indicator.destroy();
    }
}
