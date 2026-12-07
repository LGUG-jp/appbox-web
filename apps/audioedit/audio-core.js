(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AudioEditCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const LIMITS = Object.freeze({ inputBytes: 512 * 1024 ** 2, outputBytes: 384 * 1024 ** 2, seconds: 4 * 3600 });
  function checkFile(file) {
    if (!file || !Number.isSafeInteger(file.size) || file.size <= 0) throw new Error("空でない音声ファイルを選んでください。");
    if (file.size > LIMITS.inputBytes) throw new Error("512MiB以下の音声を選んでください。");
  }
  function selection(duration, start, end) {
    const fields = [];
    if (!Number.isFinite(start) || start < 0 || start >= duration) fields.push("start");
    if (!Number.isFinite(end) || end <= 0 || end > duration + 1e-7) fields.push("end");
    if (!fields.length && start >= end) fields.push("start", "end");
    if (!Number.isFinite(duration) || duration <= 0 || fields.length) {
      const error = new Error("開始と終了を音声の時間内で指定し、終了を開始より後にしてください。");
      error.fields = fields.length ? fields : ["start", "end"]; throw error;
    }
    return { start, end: Math.min(end, duration) };
  }
  function bytes(size) {
    if (size < 1024) return size + " B";
    if (size < 1024 ** 2) return (size / 1024).toFixed(1) + " KiB";
    return (size / 1024 ** 2).toFixed(1) + " MiB";
  }
  function parseTime(value) {
    if (typeof value === "number") return Number.isFinite(value) ? value : NaN;
    const text = String(value).trim();
    if (!/^\d+(?::[0-5]?\d){0,2}(?:\.\d{1,6})?$/.test(text)) return NaN;
    return text.split(":").reduce((total, part) => total * 60 + Number(part), 0);
  }
  function time(seconds) {
    if (!Number.isFinite(seconds)) return "--:--:--.---";
    const ms = Math.max(0, Math.round(seconds * 1000));
    return [Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60]
      .map(v => String(v).padStart(2, "0")).join(":") + "." + String(ms % 1000).padStart(3, "0");
  }
  function filename(name, range, extension) {
    const base = String(name || "音声").normalize("NFC").replace(/\.[^.]*$/, "")
      .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_").replace(/[. ]+$/g, "").slice(0, 75) || "音声";
    const stamp = seconds => time(seconds).replace(/[:.]/g, "");
    return base + "_" + stamp(range.start) + "-" + stamp(range.end) + "." + extension;
  }
  function parts(duration, minutes) {
    if (!Number.isFinite(duration) || duration <= 0 || !Number.isInteger(minutes) || minutes < 1 || minutes > 240)
      throw new Error("分割時間は1〜240分の整数で指定してください。");
    return Array.from({ length: Math.ceil(duration / (minutes * 60)) }, (_, i) => ({ start: i * minutes * 60, end: Math.min(duration, (i + 1) * minutes * 60) }));
  }
  class History {
    constructor(initial) { this.values = [{ ...initial }]; this.index = 0; }
    get current() { return { ...this.values[this.index] }; }
    push(value) {
      if (value.start === this.current.start && value.end === this.current.end) return false;
      this.values.splice(this.index + 1); this.values.push({ ...value });
      if (this.values.length > 100) this.values.shift();
      this.index = this.values.length - 1; return true;
    }
    undo() { if (this.index > 0) this.index--; return this.current; }
    redo() { if (this.index < this.values.length - 1) this.index++; return this.current; }
  }
  // Fixed-size pages support header rewrites without growing/copying the complete output buffer.
  class ByteStore {
    constructor(maximum = LIMITS.outputBytes, pageSize = 1024 ** 2) {
      this.maximum = maximum; this.pageSize = pageSize; this.pages = []; this.size = 0;
    }
    write({ position, data }) {
      const end = position + data.byteLength;
      if (!Number.isSafeInteger(position) || position < 0 || !Number.isSafeInteger(end) || end > this.maximum)
        throw new Error("出力が384MiBを超えます。短い範囲を選び、分けて保存してください。");
      let offset = 0;
      while (offset < data.byteLength) {
        const index = Math.floor((position + offset) / this.pageSize), within = (position + offset) % this.pageSize;
        if (!this.pages[index]) this.pages[index] = new Uint8Array(Math.min(this.pageSize, this.maximum - index * this.pageSize));
        const count = Math.min(data.byteLength - offset, this.pages[index].length - within);
        this.pages[index].set(data.subarray(offset, offset + count), within); offset += count;
      }
      this.size = Math.max(this.size, end);
    }
    blob(type) {
      const pieces = Array.from({ length: Math.ceil(this.size / this.pageSize) }, (_, index) => {
        const length = Math.min(this.pageSize, this.size - index * this.pageSize);
        return (this.pages[index] || new Uint8Array(length)).subarray(0, length);
      });
      return new Blob(pieces, { type });
    }
    clear() { this.pages = []; this.size = 0; }
  }
  return Object.freeze({ LIMITS, checkFile, selection, bytes, parseTime, time, filename, parts, History, ByteStore });
});
