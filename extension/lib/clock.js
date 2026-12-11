// Song position clock: counts forward locally and corrects itself from Spotify.
// No GNOME imports; `now` is a function returning seconds.

export class Clock {
    constructor(now) {
        this._now = now;
        this.playing = false;
        this._base = 0;
        this._baseAt = now();
        this._lastReport = null;
        this._lastReportAt = 0;
        // Some Spotify versions always report the same position (usually 0).
        // null = not known yet, false = stuck, so ignore it.
        this.trusted = null;
    }

    get position() {
        return this._base + (this.playing ? this._now() - this._baseAt : 0);
    }

    _set(position) {
        this._base = position;
        this._baseAt = this._now();
    }

    setPlaying(playing) {
        if (playing === this.playing)
            return;
        this._set(this.position);
        this.playing = playing;
        this._lastReport = null;
    }

    newTrack() {
        this._set(0);
        this._lastReport = null;
    }

    seeked(position) {
        if (this.trusted === false && position === 0)
            return;
        this._set(position);
        this._lastReport = null;
    }

    /** Feed in the position Spotify reports. */
    report(position) {
        const now = this._now();
        if (this.playing && this._lastReport !== null && now - this._lastReportAt >= 1)
            this.trusted = position !== this._lastReport;
        this._lastReport = position;
        this._lastReportAt = now;

        if (this.trusted === false)
            return;
        // Until proven reliable, a 0 in the middle of a song is suspicious.
        if (this.trusted === null && position === 0 && this.position > 2)
            return;
        this._set(position);
    }
}
