# Desktop Lyrics

![Lyrics for "Here" by Alessia Cara on a frosted glass card, with the words lit up as far as they have been sung](docs/demo.jpg)

Shows time-synced lyrics for the song playing in the Spotify desktop app, on
your desktop behind your windows. Clicks pass straight through it.

The card is frosted glass, with the album cover blurred behind the lyrics. Words
light up as they are sung, and lines soften the further they are from the
current one.

It is a GNOME Shell extension, because on Wayland only the shell itself can
draw on the desktop layer. Built for GNOME 50 (Ubuntu 26.04).

## Install

    ./install.sh

Then log out and back in once. It starts by itself at every login.
To remove it: `./install.sh --remove`

Run `./install.sh` again after changing the code, and log out and back in.

## Panel menu and shortcut

Open **Desktop Lyrics** from the music icon in the GNOME top bar. The menu shows
whether Spotify is connected and whether lyrics are synced, untimed, or
unavailable. **Lyric timing** shifts lyrics 100 ms earlier or later for all songs,
or resets the shift to zero. **Refresh lyrics** looks up fresh lyrics for the
current track.

Press **Super+Shift+L** to show the current and next lyric lines above your
windows on the configured monitor until the current song ends. It is the same
card as on the desktop, with the same glass, glowing words and scrolling, at
the bottom of the screen. Press it again
to close them. The overlay steps aside when you pause or open the overview and
comes back when the song plays again; pressing the shortcut while paused shows
it anyway. Clicks pass through the overlay.

## Settings

Choose **Preferences** in the panel menu to change the card position, monitor,
font size, background blur, or pause behavior. Changes apply immediately.

For all settings, edit `~/.config/desktop-lyrics/config.ini` (created at the first
login). Changes apply when you save. The file explains each setting. Some to try:

- `anchor`: where the card sits, such as `bottom-right`
- `cover_color`: `100` for the album cover as background, `0` for your wallpaper
- `blur`, `darkness`: the look of the glass
- `enabled = false` under `[glass]`: only the text, without a card
- `glow_speed`: how fast words light up in songs without word timings
- `word_glow = false`: light up whole lines instead of words
- `blur_lines = false`: keep every line sharp

Updating with `./install.sh` keeps your settings if you have edited them.

## How it works

- The song, play/pause and position come from Spotify over D-Bus. No login.
- Lyrics come from [LRCLIB](https://lrclib.net). It is sent the song's title,
  artist, album and length. Answers are kept in `~/.cache/desktop-lyrics`.
- If LRCLIB is down or has nothing for a song, untimed lyrics come from
  [lyrics.ovh](https://lyrics.ovh) instead, which is sent the artist and title.
  The panel menu then says *Untimed lyrics from lyrics.ovh*. LRCLIB is asked
  again after six hours, or when you choose **Refresh lyrics**.
- Some songs have a time for every word, and the light follows those. For the
  rest it moves at a fixed speed from the start of each line.
- Album covers are downloaded from the address Spotify gives, and kept for
  about a month.
- Songs with only untimed lyrics scroll slowly, with no highlighted line.
  Songs without lyrics, ads and podcasts show nothing.

## Troubleshooting

- Is it running? `gnome-extensions info desktop-lyrics@local`
- Errors: `journalctl --user -b -g "Desktop Lyrics"`
- Lyrics early or late everywhere: change `offset_ms`.

## Tests

    gjs -m tests/unit.js

`tests/fake_spotify.py` stands in for Spotify on D-Bus, for trying the
extension without playing music (quit Spotify first).

## License

[MIT](LICENSE). This covers the code. Lyrics, album covers and the music belong to
their owners. Not affiliated with Spotify, Apple or LRCLIB.
