"""Pretends to be the Spotify app on D-Bus, controlled by lines on stdin:
  track TITLE|ARTIST|ALBUM|SECONDS|COVER_URL   play   pause   seek SECONDS   stuck   quit
"""
import os, sys, time
from gi.repository import Gio, GLib

XML = """<node><interface name="org.mpris.MediaPlayer2.Player">
<property name="PlaybackStatus" type="s" access="read"/>
<property name="Metadata" type="a{sv}" access="read"/>
<property name="Position" type="x" access="read"/>
<signal name="Seeked"><arg type="x"/></signal></interface></node>"""
PATH, IFACE = "/org/mpris/MediaPlayer2", "org.mpris.MediaPlayer2.Player"
S = dict(playing=False, base=0.0, at=time.monotonic(), meta=GLib.Variant("a{sv}", {}), stuck=False, n=0)

def pos():
    return S["base"] + (time.monotonic() - S["at"] if S["playing"] else 0)
def setpos(p):
    S["base"], S["at"] = p, time.monotonic()
def get(_c, _s, _p, _i, name):
    if name == "PlaybackStatus": return GLib.Variant("s", "Playing" if S["playing"] else "Paused")
    if name == "Metadata": return S["meta"]
    return GLib.Variant("x", 0 if S["stuck"] else int(pos() * 1e6))

bus = Gio.bus_get_sync(Gio.BusType.SESSION)
bus.register_object(PATH, Gio.DBusNodeInfo.new_for_xml(XML).interfaces[0], None, get, None)
Gio.bus_own_name_on_connection(bus, "org.mpris.MediaPlayer2.spotify", 0, None, None)
loop = GLib.MainLoop()

def changed(*names):
    props = {n: get(0, 0, 0, 0, n) for n in names}
    bus.emit_signal(None, PATH, "org.freedesktop.DBus.Properties", "PropertiesChanged",
                    GLib.Variant("(sa{sv}as)", (IFACE, props, [])))
def on_input(fd, _cond):
    # Unbuffered: several commands can arrive at once.
    data = os.read(fd, 65536).decode()
    return all([on_line(line) for line in data.splitlines() or ["quit"]])
def on_line(line):
    cmd, _, arg = line.strip().partition(" ")
    if cmd == "track":
        title, artist, album, secs, cover = (arg + "|").split("|")[:5]; S["n"] += 1; setpos(0)
        S["meta"] = GLib.Variant("a{sv}", {
            "mpris:trackid": GLib.Variant("s", f"/com/spotify/track/{S['n']}"),
            "mpris:artUrl": GLib.Variant("s", cover),
            "mpris:length": GLib.Variant("t", int(float(secs) * 1e6)),
            "xesam:title": GLib.Variant("s", title), "xesam:album": GLib.Variant("s", album),
            "xesam:artist": GLib.Variant("as", [artist])})
        changed("Metadata")
    elif cmd in ("play", "pause"):
        setpos(pos()); S["playing"] = cmd == "play"; changed("PlaybackStatus")
    elif cmd == "seek":
        setpos(float(arg))
        bus.emit_signal(None, PATH, IFACE, "Seeked", GLib.Variant("(x)", (int(float(arg) * 1e6),)))
    elif cmd == "stuck": S["stuck"] = True
    elif cmd == "quit": loop.quit(); return False
    return True
GLib.io_add_watch(sys.stdin.fileno(), GLib.IO_IN | GLib.IO_HUP, on_input)
loop.run()
