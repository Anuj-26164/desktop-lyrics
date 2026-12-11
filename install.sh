#!/bin/sh
# Installs Desktop Lyrics for the current user. No root needed.
#   ./install.sh            install or update
#   ./install.sh --remove   uninstall (keeps your settings)
set -eu

uuid=desktop-lyrics@local
src=$(cd "$(dirname "$0")" && pwd)/extension
dest=${XDG_DATA_HOME:-$HOME/.local/share}/gnome-shell/extensions/$uuid

if [ "${1:-}" = --remove ]; then
    gnome-extensions disable "$uuid" 2>/dev/null || true
    rm -rf "$dest"
    echo "Removed. Settings are still in ${XDG_CONFIG_HOME:-$HOME/.config}/desktop-lyrics"
    exit 0
fi

command -v gnome-shell >/dev/null || { echo "This needs the GNOME desktop." >&2; exit 1; }
glib-compile-schemas --strict --dry-run "$src/schemas"

# If the settings were never edited, replace them with the new defaults.
config=${XDG_CONFIG_HOME:-$HOME/.config}/desktop-lyrics/config.ini
if [ -f "$config" ] && [ -f "$dest/config.ini" ]; then
    if cmp -s "$config" "$dest/config.ini"; then
        cp "$src/config.ini" "$config"
    elif ! cmp -s "$src/config.ini" "$dest/config.ini"; then
        echo "Kept your edited settings. New options are listed in $src/config.ini"
    fi
fi

rm -rf "$dest"
mkdir -p "$dest"
cp -r "$src/." "$dest/"
glib-compile-schemas --strict "$dest/schemas"

# `gnome-extensions enable` refuses extensions the running shell has not seen
# yet, so add it to the enabled list directly. GNOME then starts it at login.
python3 - "$uuid" <<'PY'
import sys
from gi.repository import Gio
settings = Gio.Settings.new("org.gnome.shell")
enabled = settings.get_strv("enabled-extensions")
if sys.argv[1] not in enabled:
    settings.set_strv("enabled-extensions", enabled + [sys.argv[1]])
disabled = settings.get_strv("disabled-extensions")
if sys.argv[1] in disabled:
    settings.set_strv("disabled-extensions", [u for u in disabled if u != sys.argv[1]])
Gio.Settings.sync()
PY

echo "Installed. Log out and back in once, then play something in Spotify."
echo "Settings: $config (created at first login)"
