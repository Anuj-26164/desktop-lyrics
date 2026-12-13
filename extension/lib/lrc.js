// Pure lyric parsing: no GNOME imports, so it can be tested on its own.

/** Shown in place of text during a break in the singing. */
export const BREAK = '•  •  •';

const TIMESTAMP = /^\s*\[(\d+):(\d{1,2})(?:[.:](\d{1,3}))?\]/;

/** Parse LRC text into [{time, text}], with time in seconds, sorted. */
export function parseLrc(lrc) {
    const lines = [];
    let offset = 0;

    for (const raw of (lrc ?? '').split(/\r?\n/)) {
        const tag = raw.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i);
        if (tag) {
            // A positive LRC offset means the lyrics should appear sooner.
            offset = parseInt(tag[1], 10) / 1000;
            continue;
        }

        // A repeated line can carry several timestamps: [00:10.00][01:10.00]text
        const times = [];
        let rest = raw;
        let m;
        while ((m = rest.match(TIMESTAMP))) {
            const fraction = m[3] ? parseInt(m[3], 10) / 10 ** m[3].length : 0;
            times.push(parseInt(m[1], 10) * 60 + parseInt(m[2], 10) + fraction);
            rest = rest.slice(m[0].length);
        }
        for (const time of times)
            lines.push({time, text: rest.trim()});
    }

    for (const line of lines)
        line.time = Math.max(0, line.time - offset);
    return lines.sort((a, b) => a.time - b.time);
}

/** Read one YAML value: plain, 'single quoted' or "double quoted". */
function scalar(raw) {
    const value = raw.trim();
    if (value.startsWith("'"))
        return value.slice(1, -1).replaceAll("''", "'");
    if (value.startsWith('"')) {
        // YAML's \xNN and \e are the escapes that JSON does not have.
        return JSON.parse(value.replace(/\\(\\|x[0-9a-fA-F]{2}|e)/g, (all, code) =>
            code === '\\' ? all : code === 'e' ? '\\u001b' : `\\u00${code.slice(1)}`));
    }
    return value;
}

/**
 * Parse an LRCLIB "lyricsfile" into [{time, text, sweep}], or [] if it has no
 * word timings or is not laid out as expected. Only the part of YAML that
 * LRCLIB writes is understood.
 */
export function parseWordTimed(source) {
    const lines = [];
    let line = null;
    let word = null;
    let inLines = false;

    for (const raw of (source ?? '').split(/\r?\n/)) {
        if (/^\S/.test(raw) && !raw.startsWith('- '))
            inLines = raw.startsWith('lines:');
        if (!inLines)
            continue;
        const m = raw.match(/^(- | {2}- | {2}| {4})(text|start_ms|end_ms):\s?(.*)$/);
        if (!m)
            continue;
        const [, indent, key, value] = m;
        try {
            if (indent === '- ')
                lines.push(line = {text: scalar(value), words: []});
            else if (indent === '  - ')
                line.words.push(word = {text: scalar(value)});
            else
                (indent === '  ' ? line : word)[key] = parseInt(value, 10) / 1000;
        } catch {
            return [];
        }
    }

    const timed = lines.filter(l => Number.isFinite(l.start_ms));
    if (!timed.some(l => l.words.length > 1))
        return [];

    const result = [];
    timed.sort((a, b) => a.start_ms - b.start_ms).forEach((l, i) => {
        const next = timed[i + 1]?.start_ms ?? Infinity;
        const words = l.words.filter(w => Number.isFinite(w.start_ms));
        const end = Math.min(l.end_ms ?? words.at(-1)?.end_ms ?? next, next);
        const entry = {time: l.start_ms, text: l.text.trim()};
        if (words.length && Number.isFinite(end)) {
            entry.text = words.map(w => w.text).join('').trimEnd();
            entry.sweep = [];
            let at = 0;
            for (const w of words) {
                entry.sweep.push({time: w.start_ms, at});
                at += [...w.text].length;
            }
            entry.sweep.push({time: Math.max(end, words.at(-1).start_ms + 0.1), at: [...entry.text].length});
        }
        result.push(entry);
        // A long break gets its own line, as it does in LRC files.
        if (end + 5 < next && Number.isFinite(next))
            result.push({time: end, text: ''});
    });
    return result;
}

/**
 * Give every line without word timings a sweep at a fixed speed, in characters
 * per second. Breaks fill up until the next line starts.
 */
export function addSweeps(lines, speed) {
    return lines.map((line, i) => {
        if (line.sweep)
            return line;
        const next = lines[i + 1]?.time;
        const length = [...(line.text || BREAK)].length;
        const end = line.text || next === undefined ? line.time + length / speed : next;
        return {...line, sweep: [{time: line.time, at: 0}, {time: end, at: length}]};
    });
}

/** How many characters of a line are lit at `position` seconds. */
export function sungAt(sweep, position) {
    const i = lineAt(sweep, position);
    if (i < 0)
        return 0;
    const from = sweep[i];
    const to = sweep[i + 1];
    if (!to || to.time <= from.time)
        return from.at;
    return from.at + (to.at - from.at) * (position - from.time) / (to.time - from.time);
}

/** Spread untimed lyrics evenly over the song so they scroll slowly. */
/**
 * Tidies plain lyrics from lyrics.ovh: drops credits and section headers such as
 * [Chorus], and its French title line, and leaves one blank line between verses.
 */
export function cleanPlain(text) {
    return (text ?? '').split(/\r?\n/)
        .map(line => line.trim())
        .filter(line => !/^Paroles de la chanson .+ par .+$/i.test(line))
        .map(line => /^\[[^\]]*\]$/.test(line) ? '' : line)
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

export function spreadPlain(plain, duration) {
    const texts = (plain ?? '').split(/\r?\n/).map(t => t.trim());
    while (texts.length && !texts[0])
        texts.shift();
    while (texts.length && !texts.at(-1))
        texts.pop();
    if (!texts.length)
        return [];

    // Songs usually have an intro and an outro without singing.
    const total = duration > 0 ? duration : texts.length * 4;
    const start = total * 0.05;
    const step = total * 0.9 / texts.length;
    return texts.map((text, i) => ({time: start + i * step, text}));
}

/** Index of the line being sung at `position` seconds; -1 before the first. */
export function lineAt(lines, position) {
    let low = 0;
    let high = lines.length;
    while (low < high) {
        const mid = (low + high) >> 1;
        if (lines[mid].time <= position)
            low = mid + 1;
        else
            high = mid;
    }
    return low - 1;
}

/** Drop suffixes Spotify adds that lyric databases usually leave out. */
export function cleanTitle(title) {
    return title
        .replace(/\s*[([](?:feat\.?|ft\.?|with)\s[^)\]]*[)\]]/gi, '')
        .replace(/\s+-\s+(?=.*\b(?:remaster(?:ed)?|version|edit|mix|mono|stereo|live|bonus track|from)\b).*$/i, '')
        .trim() || title;
}

/** Choose the best LRCLIB search result for a song, or null. */
export function pickBest(results, duration) {
    let best = null;
    let bestScore = -Infinity;
    for (const r of results) {
        const gap = duration > 0 && r.duration > 0 ? Math.abs(r.duration - duration) : 0;
        // A different length means a different recording, so its timing is wrong.
        const timed = r.syncedLyrics && gap <= 3;
        if (!timed && !(r.plainLyrics && gap <= 15))
            continue;
        const words = timed && r.hasWordSync && r.lyricsfile;
        const score = (timed ? 100 : 0) + (words ? 100 : 0) - gap;
        if (score > bestScore) {
            bestScore = score;
            best = {
                words: words ? r.lyricsfile : null,
                synced: timed ? r.syncedLyrics : null,
                plain: r.plainLyrics ?? null,
                instrumental: false,
            };
        }
    }
    return best;
}
