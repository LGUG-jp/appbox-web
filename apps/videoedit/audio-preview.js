(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.VideoAudioPreview = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  // The video clock is authoritative. The audio is a prepared local AAC mix, not a second source file.
  class Sync {
    constructor(video, audio, onError, timers = {}) {
      this.video = video; this.audio = audio; this.onError = onError;
      this.schedule = timers.schedule || (fn => setInterval(fn, 50));
      this.unschedule = timers.cancel || (handle => clearInterval(handle));
      this.url = null; this.timer = null; this.serial = 0; this.pending = false; this.waiting = false;
      this.originalMuted = video.muted;
      for (const type of ["pause", "ended", "seeking", "waiting"]) video.addEventListener(type, () => {
        if (type === "waiting") this.waiting = true;
        this.stop();
      });
      for (const type of ["play", "playing", "seeked", "ratechange"]) video.addEventListener(type, () => {
        // seeked only guarantees a current frame; future frames may still be buffering.
        if (type === "playing" || ((type === "play" || type === "seeked") && video.readyState >= 3)) this.waiting = false;
        this.tick(true);
      });
      video.addEventListener("timeupdate", () => this.tick());
      audio.addEventListener("error", () => { if (this.url) this.fail(); });
    }
    setSource(url, start = 0, end = 0) {
      this.stop(); this.url = url; this.start = start; this.end = end; this.waiting = false;
      this.audio.removeAttribute("src"); this.audio.load();
      if (url) { this.audio.src = url; this.video.muted = true; }
      else this.video.muted = this.originalMuted;
    }
    stop() {
      this.serial++; this.pending = false; this.audio.pause();
      if (this.timer !== null) { this.unschedule(this.timer); this.timer = null; }
    }
    fail() {
      this.video.pause(); this.stop();
      this.onError("音声付きの試聴を再生できませんでした。もう一度再生するか、音声を読み直してください。");
    }
    tick(force = false) {
      if (!this.url) return;
      const time = this.video.currentTime;
      if (this.video.paused || this.video.seeking || this.waiting || this.video.readyState < 3 || time < this.start || time >= this.end) {
        this.stop();
        if (!this.video.paused && time >= this.end) this.video.pause();
        return;
      }
      const target = time - this.start;
      try {
        this.audio.playbackRate = this.video.playbackRate || 1;
        if (force || Math.abs(this.audio.currentTime - target) > 0.08) this.audio.currentTime = target;
      } catch (_) { this.fail(); return; }
      if (this.timer === null) this.timer = this.schedule(() => this.tick());
      if (!this.audio.paused || this.pending) return;
      const serial = this.serial; this.pending = true;
      Promise.resolve(this.audio.play()).then(() => {
        if (serial !== this.serial) { if (this.video.paused || this.video.seeking || this.waiting || this.video.readyState < 3 || this.timer === null || !this.url) this.audio.pause(); return; }
        this.pending = false;
      }, error => {
        if (serial !== this.serial) return;
        this.pending = false;
        if (error?.name !== "AbortError") this.fail();
      });
    }
  }
  return Object.freeze({ Sync });
});
