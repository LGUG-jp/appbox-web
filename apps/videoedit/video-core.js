(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.VideoEditCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const LIMITS = Object.freeze({ inputBytes: 1024 ** 3, outputBytes: 128 * 1024 ** 2,
    edge: 4096, pixels: 8847360, duration: 4 * 3600 });
  function checkFile(file) {
    if (!file || !Number.isFinite(file.size) || file.size <= 0) throw new Error("空の動画は読み込めません。");
    if (file.size > LIMITS.inputBytes) throw new Error("1GB以下の動画を選んでください。");
  }
  function checkMedia(info) {
    if (!info || !Number.isFinite(info.duration) || info.duration <= 0 || info.duration > LIMITS.duration)
      throw new Error("再生時間を確認できない動画、または4時間を超える動画は扱えません。");
    if (![info.width, info.height].every(n => Number.isInteger(n) && n >= 2 && n <= LIMITS.edge)
        || info.width * info.height > LIMITS.pixels) throw new Error("映像サイズが上限を超えています（最大4096px・約880万画素）。");
    if (info.videoCount !== 1 || ![0, 1].includes(info.audioCount))
      throw new Error("映像1本・音声0～1本のMP4を選んでください。");
    if (info.videoCodec !== "avc" || (info.audioCount && info.audioCodec !== "aac"))
      throw new Error("H.264映像とAAC音声（または音声なし）のMP4を選んでください。");
    if (info.audioCount && ![1, 2].includes(info.channels)) throw new Error("音声はモノラルまたはステレオに対応します。");
    return info;
  }
  function fullCrop(info) { return { left: 0, top: 0, width: info.width, height: info.height }; }
  function selectionError(message, fields) { return Object.assign(new Error(message), { fields }); }
  function selection(info, values) {
    checkMedia(info);
    if (!values || typeof values.start !== "number" || typeof values.end !== "number")
      throw selectionError("時間範囲を数値で指定してください。", ["start", "end"]);
    const start = Number(values.start), end = Number(values.end);
    const timeFields = [];
    if (!Number.isFinite(start) || start < 0 || start >= info.duration) timeFields.push("start");
    if (!Number.isFinite(end) || end <= 0 || end > info.duration + 0.00001) timeFields.push("end");
    if (end <= start) timeFields.push("start", "end");
    if (timeFields.length)
      throw selectionError("開始と終了を「0 ≦ 開始 ＜ 終了 ≦ 動画の長さ」で指定してください。", [...new Set(timeFields)]);
    const r = values.cropEnabled ? values.crop : fullCrop(info);
    const cropFields = [];
    for (const key of ["left", "top", "width", "height"])
      if (!r || !Number.isInteger(r[key]) || r[key] < (["width", "height"].includes(key) ? 2 : 0)) cropFields.push("crop." + key);
    if (r?.left + r?.width > info.width) cropFields.push("crop.left", "crop.width");
    if (r?.top + r?.height > info.height) cropFields.push("crop.top", "crop.height");
    if (cropFields.length)
      throw selectionError("切り抜く範囲を動画内に指定してください。横幅・高さは2px以上が必要です。", [...new Set(cropFields)]);
    // 4:2:0のH.264で扱える偶数寸法へ、選択範囲を広げずに揃える。
    const crop = { left: r.left, top: r.top, width: Math.floor(r.width / 2) * 2, height: Math.floor(r.height / 2) * 2 };
    const bitrate = Math.round(Math.max(500000, Math.min(12000000, crop.width * crop.height * 3)));
    return { start, end: Math.min(end, info.duration), crop, bitrate,
      duration: end - start, estimatedBytes: Math.ceil((bitrate + (info.audioCount ? 128000 : 0)) * (end - start) / 8 * 1.25 + 1048576) };
  }
  function containRect(boxW, boxH, mediaW, mediaH) {
    const scale = Math.min(boxW / mediaW, boxH / mediaH);
    return { left: (boxW - mediaW * scale) / 2, top: (boxH - mediaH * scale) / 2,
      width: mediaW * scale, height: mediaH * scale, scale };
  }
  function mediaPoint(x, y, boxW, boxH, info) {
    const r = containRect(boxW, boxH, info.width, info.height);
    return { x: Math.max(0, Math.min(info.width, (x - r.left) / r.scale)),
      y: Math.max(0, Math.min(info.height, (y - r.top) / r.scale)) };
  }
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  function trimRange(info, values, edge, target) {
    const gap = Math.min(0.01, info.duration);
    let start = Number.isFinite(values.start) ? clamp(values.start, 0, info.duration - gap) : 0;
    let end = Number.isFinite(values.end) ? clamp(values.end, gap, info.duration) : info.duration;
    if (end - start < gap - 1e-9) { start = 0; end = info.duration; }
    if (Number.isFinite(target)) {
      if (edge === "start") start = clamp(target, 0, end - gap);
      if (edge === "end") end = clamp(target, start + gap, info.duration);
    }
    return { start, end };
  }
  function cropRatio(value, info) {
    if (value === "original") return info.width / info.height;
    return ({ "1": 1, "4:3": 4 / 3, "16:9": 16 / 9, "3:4": 3 / 4, "35:45": 35 / 45 })[value] || null;
  }
  function fitCrop(info, crop, ratio = null, axis = "width") {
    const left = clamp(Math.round(crop.left), 0, info.width - 2), top = clamp(Math.round(crop.top), 0, info.height - 2);
    const maxWidth = info.width - left, maxHeight = info.height - top;
    let width = Math.max(2, crop.width), height = Math.max(2, crop.height);
    if (ratio) {
      if (axis === "height") width = height * ratio; else height = width / ratio;
      const scale = Math.min(1, maxWidth / width, maxHeight / height);
      width *= scale; height *= scale;
    }
    return { left, top, width: clamp(Math.round(width), 2, maxWidth), height: clamp(Math.round(height), 2, maxHeight) };
  }
  function cropHandles(crop) {
    return { nw: { x: crop.left, y: crop.top }, ne: { x: crop.left + crop.width, y: crop.top },
      se: { x: crop.left + crop.width, y: crop.top + crop.height }, sw: { x: crop.left, y: crop.top + crop.height } };
  }
  function cropHit(crop, point, tolerance) {
    if (!crop) return "new";
    const handles = Object.entries(cropHandles(crop)).map(([key, handle]) => [key, Math.max(Math.abs(point.x - handle.x), Math.abs(point.y - handle.y))]);
    handles.sort((a, b) => a[1] - b[1]);
    if (handles[0][1] <= tolerance) return handles[0][0];
    return point.x >= crop.left && point.x <= crop.left + crop.width && point.y >= crop.top && point.y <= crop.top + crop.height ? "move" : "new";
  }
  function moveCrop(crop, start, point, info) {
    return { ...crop, left: clamp(Math.round(crop.left + point.x - start.x), 0, info.width - crop.width),
      top: clamp(Math.round(crop.top + point.y - start.y), 0, info.height - crop.height) };
  }
  function centerCrop(crop, info) {
    return { ...crop, left: Math.floor((info.width - crop.width) / 2), top: Math.floor((info.height - crop.height) / 2) };
  }
  function resizeCrop(crop, handle, point, info, ratio) {
    const opposite = { nw: "se", ne: "sw", se: "nw", sw: "ne" }[handle];
    return dragCrop(cropHandles(crop)[opposite], point, info, ratio);
  }
  function dragCrop(a, b, info, ratio = null) {
    if (ratio) {
      const signX = b.x >= a.x ? 1 : -1, signY = b.y >= a.y ? 1 : -1;
      const x = clamp(Math.round(a.x), signX > 0 ? 0 : 2, signX > 0 ? info.width - 2 : info.width);
      const y = clamp(Math.round(a.y), signY > 0 ? 0 : 2, signY > 0 ? info.height - 2 : info.height);
      const maxWidth = signX > 0 ? info.width - x : x, maxHeight = signY > 0 ? info.height - y : y;
      const width = Math.max(2, Math.abs(b.x - x), Math.abs(b.y - y) * ratio);
      const size = fitCrop({ width: maxWidth, height: maxHeight }, { left: 0, top: 0, width, height: width / ratio }, ratio);
      return { left: signX > 0 ? x : x - size.width, top: signY > 0 ? y : y - size.height, width: size.width, height: size.height };
    }
    const left = Math.min(info.width - 2, Math.max(0, Math.floor(Math.min(a.x, b.x))));
    const top = Math.min(info.height - 2, Math.max(0, Math.floor(Math.min(a.y, b.y))));
    return { left, top, width: Math.max(2, Math.min(info.width - left, Math.ceil(Math.abs(a.x - b.x)))),
      height: Math.max(2, Math.min(info.height - top, Math.ceil(Math.abs(a.y - b.y)))) };
  }
  function filename(name) {
    const base = String(name || "動画").replace(/\.[^.]+$/, "").normalize("NFC")
      .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "_").replace(/[. ]+$/g, "").slice(0, 100) || "動画";
    return base + "_編集済.mp4";
  }
  function time(seconds) {
    if (!Number.isFinite(seconds)) return "--:--";
    const t = Math.round(Math.max(0, seconds) * 10) / 10, h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60;
    return (h ? h + ":" : "") + String(m).padStart(2, "0") + ":" + (t % 60).toFixed(1).padStart(4, "0");
  }
  class ByteStore {
    constructor(maximum = LIMITS.outputBytes) { this.maximum = maximum; this.data = new Uint8Array(0); this.size = 0; }
    write(chunk) {
      const end = chunk.position + chunk.data.byteLength;
      if (!Number.isSafeInteger(chunk.position) || chunk.position < 0 || !Number.isSafeInteger(end) || end > this.maximum)
        throw new Error("出力が128MBを超えました。時間範囲または画面領域を小さくしてください。");
      if (end > this.data.length) {
        const next = new Uint8Array(Math.min(this.maximum, Math.max(end, this.data.length * 2, 1048576)));
        next.set(this.data); this.data = next;
      }
      this.data.set(chunk.data, chunk.position); this.size = Math.max(this.size, end);
    }
    blob() { return new Blob([this.data.subarray(0, this.size)], { type: "video/mp4" }); }
    clear() { this.data = new Uint8Array(0); this.size = 0; }
  }
  return Object.freeze({ LIMITS, checkFile, checkMedia, fullCrop, selection, containRect, mediaPoint,
    trimRange, cropRatio, fitCrop, cropHandles, cropHit, moveCrop, centerCrop, resizeCrop, dragCrop, filename, time, ByteStore });
});
