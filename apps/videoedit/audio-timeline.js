(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.VideoAudioTimeline = api;
})(typeof globalThis === "object" ? globalThis : this, function () {
  "use strict";
  const SAMPLE = 1 / 48000;
  const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
  const round = n => Math.round(n * 1e6) / 1e6;
  const floor = n => Math.floor(n * 1e6) / 1e6;
  const ceil = n => Math.ceil(n * 1e6) / 1e6;
  function layout(state) {
    if (!state) return null;
    const { duration, start, end, audioStart, audioEnd, audioDuration, offset } = state;
    if (![duration, start, end, audioStart, audioEnd, audioDuration].every(Number.isFinite)
      || duration <= 0 || start < 0 || end > duration || end <= start
      || audioStart < 0 || audioEnd <= audioStart || audioEnd > audioDuration
      || end - start < SAMPLE || audioEnd - audioStart < SAMPLE) return null;
    const max = Math.max(0, floor(end - start - SAMPLE));
    const position = Number.isFinite(offset) ? clamp(offset, 0, max) : 0;
    const length = Math.min(audioEnd - audioStart, end - start - position);
    return { ...state, max, offset: position, length,
      invalid: !Number.isFinite(offset) || offset < 0 || offset > max,
      // Draw on the source-video clock; keep offset relative to the exported clip.
      x: (start + position) / duration * 1000, width: length / duration * 1000,
      selectionX: start / duration * 1000, selectionWidth: (end - start) / duration * 1000 };
  }
  function position(model, target) { return clamp(round(target), 0, model.max); }
  function pointerTime(model, clientX, box) {
    if (!Number.isFinite(clientX) || !Number.isFinite(box.left) || !Number.isFinite(box.width) || box.width <= 0) return null;
    return (clientX - box.left) / box.width * model.duration - model.start;
  }
  function bounds(model, action) {
    if (action === "start") return { min: Math.max(0, model.offset - model.audioStart), max: model.offset + model.length - SAMPLE };
    if (action === "end") return { min: model.offset + SAMPLE,
      max: Math.min(model.end - model.start, model.offset + model.audioDuration - model.audioStart) };
    return { min: 0, max: model.max };
  }
  function edgeTime(model, action) { return model.offset + (action === "end" ? model.length : 0); }
  function adjust(model, action, target) {
    if (!model || !Number.isFinite(target)) return model;
    if (action === "move") return layout({ ...model, offset: position(model, target) });
    if (model.invalid || !["start", "end"].includes(action)) return model;
    const limit = bounds(model, action);
    // Round inward at boundaries, leaving at least one output sample. The other
    // source endpoint stays exact, including values entered as seconds.
    const min = Math.min(limit.max, ceil(limit.min)), max = Math.max(limit.min, floor(limit.max));
    const time = clamp(round(target), Math.min(min, max), Math.max(min, max));
    // A blocked/rounded no-op must not turn an implicit video-tail crop into
    // a source trim, or invalidate a saved result without moving the clip edge.
    const current = edgeTime(model, action), requested = clamp(target, limit.min, limit.max);
    if (Math.abs(requested - current) < 1e-9 || Math.abs(time - current) < 1e-9) return model;
    if (action === "start") {
      const audioStart = clamp(model.audioStart + time - model.offset, 0, model.audioEnd - SAMPLE);
      const offset = clamp(model.offset + audioStart - model.audioStart, 0, model.max);
      return layout({ ...model, audioStart, offset }) || model;
    }
    const audioEnd = Math.min(model.audioDuration, model.audioStart + time - model.offset);
    return layout({ ...model, audioEnd }) || model;
  }
  const same = (a, b) => a.offset === b.offset && a.audioStart === b.audioStart && a.audioEnd === b.audioEnd && a.invalid === b.invalid;
  class Controls {
    constructor({ track, clip, selection, startHandle, endHandle, readout, format, describe, onStart, onPreview, onCommit, onEnd }) {
      Object.assign(this, { track, clip, selection, startHandle, endHandle, readout, format, describe, onStart, onPreview, onCommit, onEnd });
      this.model = null; this.gesture = null;
      track.addEventListener("pointerdown", event => this.down(event));
      track.addEventListener("pointermove", event => this.move(event));
      for (const type of ["pointerup", "pointercancel", "lostpointercapture"])
        track.addEventListener(type, event => { if (this.gesture?.id === event.pointerId) this.finish(type !== "pointerup"); });
      track.addEventListener("keydown", event => this.key(event));
    }
    action(target) { return target === this.startHandle ? "start" : target === this.endHandle ? "end" : "move"; }
    update(state, enabled) {
      this.finish(true, false);
      this.model = layout(state); this.enabled = Boolean(this.model && enabled);
      this.track.setAttribute("aria-disabled", String(!this.enabled));
      for (const [node, action] of [[this.clip, "move"], [this.startHandle, "start"], [this.endHandle, "end"]]) {
        const available = this.enabled && (action === "move" || !this.model.invalid);
        node.tabIndex = available ? 0 : -1; node.setAttribute("aria-disabled", String(!available));
        node.setAttribute("visibility", this.model ? "visible" : "hidden");
      }
      if (this.model) this.paint(this.model);
      else {
        for (const node of [this.clip, this.startHandle, this.endHandle]) {
          node.removeAttribute("aria-valuenow"); node.removeAttribute("aria-valuemax");
          node.setAttribute("aria-valuetext", "設定欄の秒数入力で動画と音声の使用範囲を確認してください");
        }
        this.readout.textContent = "設定欄の秒数入力で動画と音声の使用範囲を確認してください。";
      }
    }
    refresh() { if (this.model) this.paint(this.gesture?.target || this.model); }
    paint(model) {
      this.selection.setAttribute("x", String(model.selectionX));
      this.selection.setAttribute("width", String(model.selectionWidth));
      this.clip.setAttribute("x", String(model.x)); this.clip.setAttribute("width", String(model.width));
      const pixels = this.track.getBoundingClientRect().width;
      const grip = pixels > 0 ? 24 / pixels * 1000 : 30;
      const compact = model.width < grip * 2;
      for (const [node, action, x] of [[this.startHandle, "start", model.x], [this.endHandle, "end", model.x + model.width]]) {
        node.setAttribute("x", String(x - grip / 2)); node.setAttribute("width", String(grip));
        node.setAttribute("y", String(compact ? action === "start" ? 0 : 28 : 5));
        node.setAttribute("height", String(compact ? 28 : 46));
        const limit = bounds(model, action);
        node.setAttribute("aria-valuemin", String(limit.min)); node.setAttribute("aria-valuemax", String(limit.max));
        node.setAttribute("aria-valuenow", String(edgeTime(model, action)));
        node.setAttribute("aria-valuetext", "切り出し後の " + this.format(edgeTime(model, action))
          + "（元動画の " + this.format(model.start + edgeTime(model, action)) + "） ／ 音声の "
          + this.format(action === "start" ? model.audioStart : model.audioStart + model.length));
      }
      this.clip.setAttribute("aria-valuemin", "0"); this.clip.setAttribute("aria-valuemax", String(model.max));
      this.clip.setAttribute("aria-valuenow", String(model.offset)); this.clip.setAttribute("aria-invalid", String(model.invalid));
      this.clip.setAttribute("aria-valuetext", model.invalid ? "追加位置が範囲外です。バーか秒数で調整してください" : this.describe(model.offset));
      this.readout.textContent = model.invalid ? "追加位置が範囲外です。バーか秒数で調整してください。"
        : "挿入位置 " + this.format(model.offset) + "（切り出し後） ／ 元動画 "
          + this.format(model.start + model.offset) + " 〜 " + this.format(model.start + model.offset + model.length)
          + " ／ 長さ " + this.format(model.length)
          + " ／ 音声 " + this.format(model.audioStart) + " 〜 " + this.format(model.audioStart + model.length)
          + (model.length < model.audioEnd - model.audioStart - 1e-6 ? "（動画末尾を超える部分は省略）" : "");
    }
    down(event) {
      if (!this.enabled || this.gesture || event.button !== 0 || event.isPrimary === false) return;
      const at = pointerTime(this.model, event.clientX, this.track.getBoundingClientRect());
      if (at === null) return;
      const action = this.action(event.target);
      if (action !== "move" && this.model.invalid) return;
      event.preventDefault();
      const node = action === "start" ? this.startHandle : action === "end" ? this.endHandle : this.clip;
      node.focus(); this.onStart();
      if (action === "move" && (at < this.model.offset || at > this.model.offset + this.model.length)) {
        this.onPreview(at); this.onEnd(false); return; // Empty track space seeks; it never moves a clip.
      }
      const grip = at - edgeTime(this.model, action);
      this.gesture = { id: event.pointerId, x: event.clientX, action, grip, target: this.model, active: false };
      this.track.setPointerCapture(event.pointerId); this.track.setAttribute("data-action", action);
      this.onPreview(edgeTime(this.model, action));
    }
    move(event) {
      if (!this.gesture || this.gesture.id !== event.pointerId || !this.enabled) return;
      if (!this.gesture.active && Math.abs(event.clientX - this.gesture.x) < 3) return;
      const at = pointerTime(this.model, event.clientX, this.track.getBoundingClientRect());
      if (at === null) return;
      event.preventDefault();
      const next = adjust(this.model, this.gesture.action, at - this.gesture.grip);
      this.gesture.target = next; this.gesture.active = true;
      this.paint(next); this.onPreview(edgeTime(next, this.gesture.action));
    }
    finish(cancel = false, restore = true) {
      const gesture = this.gesture;
      if (!gesture) return;
      this.gesture = null; this.track.removeAttribute("data-action");
      if (this.track.hasPointerCapture(gesture.id)) this.track.releasePointerCapture(gesture.id);
      if (this.model) this.paint(this.model);
      if (!cancel && gesture.active && !same(this.model, gesture.target)) this.onCommit(gesture.target);
      this.onEnd(cancel && restore);
    }
    key(event) {
      if (!this.enabled || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Escape" && this.gesture) { event.preventDefault(); this.finish(true); return; }
      if (this.gesture) return;
      const action = this.action(event.target);
      if (action !== "move" && this.model.invalid) return;
      let target = edgeTime(this.model, action);
      if (["ArrowLeft", "ArrowDown"].includes(event.key)) target -= event.shiftKey ? 1 : 0.1;
      else if (["ArrowRight", "ArrowUp"].includes(event.key)) target += event.shiftKey ? 1 : 0.1;
      else if (event.key === "Home") target = bounds(this.model, action).min;
      else if (event.key === "End") target = bounds(this.model, action).max;
      else return;
      event.preventDefault();
      const next = adjust(this.model, action, target);
      if (same(this.model, next)) return;
      this.onStart(); this.onPreview(edgeTime(next, action)); this.onCommit(next); this.onEnd(false);
    }
  }
  return Object.freeze({ layout, position, pointerTime, bounds, adjust, Controls });
});
