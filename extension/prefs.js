import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {ANCHORS, ConfigFile} from './lib/config.js';

export default class DesktopLyricsPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        const bindings = [];
        let updating = false;
        const sync = () => {
            updating = true;
            for (const update of bindings)
                update();
            updating = false;
        };
        const config = new ConfigFile(`${this.path}/config.ini`, sync);
        window.connect('close-request', () => {
            config.destroy();
            return false;
        });

        const bind = (row, property, key, read, write) => {
            const update = () => { row[property] = write(config.values[key]); };
            bindings.push(update);
            row.connect(`notify::${property}`, () => {
                if (updating)
                    return;
                try {
                    config.set(key, read(row[property]));
                } catch (e) {
                    console.warn(`Desktop Lyrics: could not save ${key}: ${e.message}`);
                    window.add_toast(new Adw.Toast({title: 'Could not save Desktop Lyrics settings'}));
                    sync();
                }
            });
        };
        const choice = (group, key, title, values, labels) => {
            const row = new Adw.ComboRow({title, model: Gtk.StringList.new(labels)});
            group.add(row);
            bind(row, 'selected', key, index => values[index], value => values.indexOf(value));
        };
        const number = (group, key, title, min, max) => {
            const row = Adw.SpinRow.new_with_range(min, max, 1);
            row.title = title;
            group.add(row);
            bind(row, 'value', key, Math.round, value => value);
        };

        const page = new Adw.PreferencesPage({title: 'Desktop Lyrics'});
        window.add(page);

        const placement = new Adw.PreferencesGroup({title: 'Placement'});
        page.add(placement);
        choice(placement, 'anchor', 'Card position', ANCHORS,
            ['Top left', 'Top center', 'Top right', 'Center left', 'Center', 'Center right',
                'Bottom left', 'Bottom center', 'Bottom right']);
        // The monitors connected now, plus the saved one if it is not.
        const saved = config.values.monitor;
        const count = Math.max(Gdk.Display.get_default()?.get_monitors().get_n_items() ?? 1,
            Number.isInteger(saved) ? saved + 1 : 0);
        const monitors = Array.from({length: count}, (_, i) => i);
        choice(placement, 'monitor', 'Monitor', ['primary', ...monitors],
            ['Primary monitor', ...monitors.map(i => `Monitor ${i}`)]);

        const appearance = new Adw.PreferencesGroup({title: 'Appearance'});
        page.add(appearance);
        number(appearance, 'size', 'Font size (px)', 6, 200);
        number(appearance, 'blur', 'Background blur', 0, 200);

        const playback = new Adw.PreferencesGroup({title: 'Playback'});
        page.add(playback);
        choice(playback, 'when_paused', 'When playback is paused', ['dim', 'hide', 'show'],
            ['Dim lyrics', 'Hide lyrics', 'Keep lyrics visible']);
        sync();
    }
}
