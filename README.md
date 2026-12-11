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

## Settings

Edit `~/.config/desktop-lyrics/config.ini` (created at the first login).
Changes apply when you save. The file explains each setting. Some to try:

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
