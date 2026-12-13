// Run with: gjs -m tests/unit.js
import System from 'system';
import {Clock} from '../extension/lib/clock.js';
import {parseConfig} from '../extension/lib/config.js';
import {addSweeps, cleanPlain, cleanTitle, lineAt, parseLrc, parseWordTimed, pickBest, spreadPlain, sungAt} from '../extension/lib/lrc.js';

let failed = 0;
function equal(name, actual, expected) {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    print(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
    if (!ok) {
        failed++;
        print(`     got ${JSON.stringify(actual)}\n     expected ${JSON.stringify(expected)}`);
    }
}

equal('parses timestamps', parseLrc('[ar:X]\n[00:01.50] a\n[01:02.005]b\n[00:03] c'),
    [{time: 1.5, text: 'a'}, {time: 3, text: 'c'}, {time: 62.005, text: 'b'}]);
equal('repeated lines', parseLrc('[00:05.00][00:01.00]x'), [{time: 1, text: 'x'}, {time: 5, text: 'x'}]);
equal('offset tag', parseLrc('[offset:500]\n[00:02.00]x'), [{time: 1.5, text: 'x'}]);
equal('no lyrics', [parseLrc(null), spreadPlain(null, 100)], [[], []]);
equal('plain lyrics spread', spreadPlain('\na\nb\n', 100), [{time: 5, text: 'a'}, {time: 50, text: 'b'}]);

equal('fallback lyrics tidied', cleanPlain('Paroles de la chanson Here par Alessia Cara\r\n[Intro]\r\na\r\n\r\n\n[Chorus]\nb\n[Verse 2]\nc\n'),
    'a\n\nb\n\nc');
equal('no fallback lyrics', [cleanPlain(null), cleanPlain('[Instrumental]\n')], ['', '']);

const lines = [{time: 1}, {time: 5}, {time: 9}];
equal('line lookup', [0, 1, 4.9, 5, 100].map(t => lineAt(lines, t)), [-1, 0, 0, 1, 2]);

equal('clean titles', ['Song - Remastered 2011', 'Song (feat. Bob)', 'Song - 2009 Remaster', 'Anti-Hero', 'A - B', '(With You)']
    .map(cleanTitle), ['Song', 'Song', 'Song', 'Anti-Hero', 'A - B', '(With You)']);

equal('search prefers timed lyrics of the right length', pickBest([
    {duration: 200, plainLyrics: 'p'}, {duration: 230, syncedLyrics: 'wrong', plainLyrics: 'q'},
    {duration: 201, syncedLyrics: 's', plainLyrics: 'p'}], 200)?.synced, 's');
equal('search rejects other recordings', pickBest([{duration: 300, syncedLyrics: 's', plainLyrics: 'p'}], 200), null);

const file = `version: '1.0'
metadata:
  title: X
lines:
- text: 'It''s me'
  start_ms: 1000
  end_ms: 3000
  words:
  - text: 'It''s '
    start_ms: 1000
  - text: "me"
    start_ms: 2000
    end_ms: 2500
- text: No
  start_ms: 20000
  end_ms: 21000
plain: |
  It's me
  start_ms: 5
`;
equal('word timings', parseWordTimed(file), [
    {time: 1, text: "It's me", sweep: [{time: 1, at: 0}, {time: 2, at: 5}, {time: 3, at: 7}]},
    {time: 3, text: ''}, {time: 20, text: 'No'}]);
equal('no word timings', [parseWordTimed(null), parseWordTimed('lines:\n- text: a\n  start_ms: 1\n')], [[], []]);
equal('escapes', parseWordTimed('lines:\n- text: "a\\xE9\\"b"\n  start_ms: 0\n  end_ms: 900\n  words:\n  - text: "a\\xE9"\n    start_ms: 0\n  - text: "\\"b"\n    start_ms: 500\n')[0].text, 'aé"b');
const swept = addSweeps([{time: 10, text: 'abcdefgh'}, {time: 12, text: ''}, {time: 20, text: 'x'}], 4);
equal('fixed speed', [9, 10, 11, 12, 99].map(x => sungAt(swept[0].sweep, x)), [0, 0, 4, 8, 8]);
equal('breaks last until the next line', swept[1].sweep.at(-1).time, 20);
equal('search prefers word timings', pickBest([
    {duration: 200, syncedLyrics: 's'},
    {duration: 201, syncedLyrics: 's', hasWordSync: true, lyricsfile: 'w'},
    {duration: 240, syncedLyrics: 's', hasWordSync: true, lyricsfile: 'other'}], 200).words, 'w');

let t = 100;
const clock = new Clock(() => t);
clock.setPlaying(true);
t += 3;
equal('clock counts forward', clock.position, 3);
clock.report(10); t += 5; clock.report(15.2);
equal('clock follows Spotify', [clock.position, clock.trusted], [15.2, true]);
clock.setPlaying(false); t += 60;
equal('clock stops on pause', clock.position, 15.2);

const stuck = new Clock(() => t);
stuck.newTrack(); stuck.setPlaying(true); stuck.report(0);
for (let i = 0; i < 4; i++) { t += 5; stuck.report(0); }
equal('a position stuck at 0 is ignored', [stuck.position, stuck.trusted], [20, false]);
stuck.setPlaying(false); stuck.report(0);
equal('still ignored on pause', stuck.position, 20);

const config = parseConfig('[text]\nsize = 40\nfont = X"; color: red\n[position]\nanchor = nowhere\nmonitor = 1\n[colors]\ncurrent = #ff0000\n[behavior]\noffset_ms = -250\n');
equal('config values and fallbacks',
    [config.size, config.font, config.anchor, config.monitor, config.current, config.offset_ms, config.align],
    [40, 'SF Pro Display, Inter, Adwaita Sans, Sans', 'center', 1, '#ff0000', -250, 'left']);

print(failed ? `${failed} failed` : 'all passed');
System.exit(failed ? 1 : 0);
