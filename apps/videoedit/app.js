(function (window, document) {
  "use strict";
  const core = window.VideoEditCore, audioSettings = window.VideoAudioSettings, utilities = window.AppBox && window.AppBox.utilities;
  const $ = id => document.getElementById(id);
  if (!core || !utilities || !window.VideoEditWorker || !$("source-video")) return;
  const player = $("source-video"), overlay = $("crop-overlay"), controls = $("edit-controls");
  const runner = new window.VideoEditWorker.Runner(() => new Worker(new URL("./video-worker.js?v=c1adbab0", window.location.href), { type: "module" }));
  const canExport = window.isSecureContext && typeof window.VideoEncoder === "function"
    && typeof window.VideoDecoder === "function" && typeof window.Worker === "function";
  let file = null, info = null, inputUrl = null, resultUrl = null, busy = false, baseline = "";
  let prepared = null, loadController = null, selectionEnd = null, drag = null;
  let audioFile = null, audioInfo = null, audioRevision = 0, previewUrl = null, previewSignature = "";
  const audioFields = { start: "audio-start", end: "audio-end", offset: "audio-offset", originalVolume: "original-volume", addedVolume: "added-volume", mode: "audio-mode" };
  const previewSync = new window.VideoAudioPreview.Sync(player, $("preview-audio"), message => status(message, "error"));
  let resultInvalidated = false;
  let cropOrigin = { left: 0, top: 0 };
  const dirtyKey = "videoedit";
  const cropFields = ["crop-width", "crop-height"];
  const numberText = n => String(Number(n.toFixed(6)));
  const sizeText = n => n < 1024 ? n + " B" : n < 1024 ** 2 ? (n / 1024).toFixed(1) + " KB" : (n / 1024 ** 2).toFixed(1) + " MB";
  let audioTrackTime = null;
  const audioTrack = new window.VideoAudioTimeline.Controls({
    track: $("audio-track"), clip: $("audio-track-clip"), selection: $("audio-track-selection"),
    startHandle: $("audio-track-start"), endHandle: $("audio-track-end"), readout: $("audio-track-readout"), format: core.time,
    describe: offset => "切り出し後の先頭から" + spokenTime(offset) + "に挿入",
    onStart() {
      stopDrag(false); player.pause(); $("result-video").pause(); previewSync.stop();
      audioTrackTime = player.currentTime;
    },
    onPreview(offset) {
      const start = $("start-time").valueAsNumber, end = $("end-time").valueAsNumber;
      if (info && [start, end, offset].every(Number.isFinite)) {
        player.currentTime = Math.max(start, Math.min(end, start + offset));
        syncPlayback();
      }
    },
    onCommit(model) {
      $("audio-offset").value = String(model.offset);
      $("audio-start").value = String(model.audioStart); $("audio-end").value = String(model.audioEnd); changed();
    },
    onEnd(restore) {
      if (restore && audioTrackTime !== null && info) { player.currentTime = audioTrackTime; syncPlayback(); }
      audioTrackTime = null;
    }
  });
  function spokenTime(seconds) {
    const t = Math.round(Math.max(0, seconds) * 10), h = Math.floor(t / 36000), m = Math.floor(t / 600) % 60;
    return (h ? h + "時間" : "") + (m ? m + "分" : "") + (t % 600) / 10 + "秒";
  }
  function status(message, kind = "") {
    const active = file && !$("editor").hidden ? "edit-status" : "status";
    for (const id of ["status", "edit-status"]) {
      $(id).hidden = id !== active || !message;
      $(id).textContent = id === active ? message : "";
      $(id).className = "appbox-status" + (kind && id === active ? " appbox-status--" + kind : "");
    }
  }
  function values() {
    return { start: $("start-time").valueAsNumber, end: $("end-time").valueAsNumber,
      cropEnabled: $("crop-enabled").checked,
      crop: { ...cropOrigin,
        width: $("crop-width").valueAsNumber, height: $("crop-height").valueAsNumber },
      ...(audioFile ? { audio: { file: audioFile, ...audioValues() } } : {}) };
  }
  function audioValues() {
    return { start: $("audio-start").valueAsNumber, end: $("audio-end").valueAsNumber, offset: $("audio-offset").valueAsNumber,
      mode: $("audio-mode").value, addedVolume: $("added-volume").valueAsNumber,
      originalVolume: $("audio-mode").value === "replace" || !info?.audioCount ? 0 : $("original-volume").valueAsNumber };
  }
  function audioSignature() { return JSON.stringify([$("start-time").value, $("end-time").value, audioFile ? audioRevision : null,
    ...(audioFile ? Object.values(audioFields).map(id => $(id).value) : [])]); }
  function signature() { return JSON.stringify([audioSignature(), $("crop-enabled").checked, cropOrigin.left, cropOrigin.top, ...cropFields.map(id => $(id).value)]); }
  function clearPreview() {
    if (previewUrl) player.pause();
    previewSync.setSource(null);
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null; previewSignature = "";
  }
  function clearAudio() {
    audioTrack.finish(true, false);
    clearPreview(); audioFile = audioInfo = null; $("audio-input").value = "";
    $("audio-controls").hidden = true; $("remove-audio").hidden = true;
    $("audio-meta").textContent = "MP3・M4A（AAC）・WAVに対応";
    $("choose-audio").textContent = "音声を選ぶ";
  }
  function audioSummary() {
    const originalDisabled = !info?.audioCount || $("audio-mode").value === "replace";
    $("original-volume").disabled = $("original-volume-range").disabled = originalDisabled;
    for (const id of ["original-volume", "added-volume"]) {
      const input = $(id), range = $(id + "-range"), value = input.valueAsNumber;
      const valid = Number.isFinite(value) && value >= 0 && value <= 100;
      if (valid) range.value = input.value;
      range.setAttribute("aria-invalid", String(!valid));
      range.setAttribute("aria-valuetext", valid ? value + "%" : "数値入力を確認してください");
    }
    $("audio-state").textContent = "追加音声なし";
    $("audio-state").setAttribute("data-state", "neutral");
    if (!audioFile || !info) return;
    try {
      const duration = $("end-time").valueAsNumber - $("start-time").valueAsNumber;
      const mix = audioSettings.selection(duration, audioInfo, audioValues(), !!info.audioCount);
      $("audio-summary").textContent = "追加音声：切り出し後の " + core.time(mix.offset) + " 〜 " + core.time(mix.offset + mix.end - mix.start)
        + (mix.normalized ? " ／ 音割れを抑えるため、音量の合計を100%に収めます（比率は維持）。" : "");
      $("audio-state").textContent = $("audio-mode").value === "replace" ? "追加音声に置き換える" : "追加音声を重ねる";
      $("audio-state").setAttribute("data-state", "active");
    } catch (error) {
      $("audio-summary").textContent = error.message;
      const start = $("start-time").valueAsNumber, end = $("end-time").valueAsNumber;
      const invalidVideoTime = !Number.isFinite(start) || !Number.isFinite(end)
        || start < 0 || end > info.duration || end <= start;
      $("audio-state").textContent = invalidVideoTime ? "動画の時間範囲を確認" : "追加音声の設定を確認";
      $("audio-state").setAttribute("data-state", "attention");
    }
  }
  function syncAudioTrack() {
    const visible = Boolean(audioFile && info);
    $("audio-timeline").hidden = !visible;
    $("audio-track-name").textContent = visible ? audioFile.name : "";
    audioTrack.update(visible ? { duration: info.duration, start: $("start-time").valueAsNumber, end: $("end-time").valueAsNumber,
      audioStart: $("audio-start").valueAsNumber, audioEnd: $("audio-end").valueAsNumber,
      audioDuration: audioInfo.duration, offset: $("audio-offset").valueAsNumber } : null, visible && !busy);
  }
  function syncExportHint() {
    $("view-result").hidden = !prepared;
    $("export-hint").textContent = prepared ? "書き出した動画を下で確認し、「MP4を保存」を選んでください。"
      : resultInvalidated ? "設定を変更したため、前の結果を破棄しました。もう一度書き出してください。"
      : "書き出した後、動画を確認して保存します。";
  }
  function dirty() {
    if (file && (signature() !== baseline || (prepared && !prepared.saved))) utilities.markDirty(dirtyKey);
    else utilities.markClean(dirtyKey);
  }
  function setCrop(crop) {
    const r = crop || { left: 0, top: 0, width: "", height: "" };
    cropOrigin = { left: r.left, top: r.top };
    [r.width, r.height].forEach((n, i) => { $(cropFields[i]).value = String(n); });
  }
  function cropRect() {
    if (!info) return null;
    const r = values().crop;
    try { core.selection(info, { start: 0, end: info.duration, cropEnabled: true, crop: r }); return r; }
    catch (_) { return null; }
  }
  function cropPosition(crop) {
    return "選択枠：左から" + crop.left + "ピクセル、上から" + crop.top + "ピクセル、横幅" + crop.width + "ピクセル、高さ" + crop.height + "ピクセル。";
  }
  function syncCropAccess() {
    const crop = file && info && $("crop-enabled").checked ? cropRect() : null;
    const available = Boolean(crop) && !busy && !$("editor").hidden;
    overlay.tabIndex = available ? 0 : -1;
    overlay.setAttribute("aria-disabled", String(!available));
    $("crop-position").textContent = crop ? cropPosition(crop) : "";
    if (!available) $("crop-announcement").textContent = "";
  }
  function ratio() { return info ? core.cropRatio($("crop-ratio").value, info) : null; }
  function updateExport() {
    $("export-button").disabled = busy || !file || !canExport
      || ($("crop-enabled").checked && (!$("crop-width").value || !$("crop-height").value));
  }
  function clearResult() {
    $("result-video").pause(); $("result-video").removeAttribute("src"); $("result-video").load();
    $("download-link").removeAttribute("href"); $("result").hidden = true;
    if (resultUrl) URL.revokeObjectURL(resultUrl);
    resultUrl = null; prepared = null;
  }
  function setBusy(value, label = "準備しています。") {
    if (value) { audioTrack.finish(true, false); stopDrag(false); }
    busy = value;
    for (const id of ["choose-button", "choose-start", "close-button", "play-button", "playhead", "start-range", "end-range"]) $(id).disabled = value;
    controls.disabled = value || !file;
    $("choose-audio").disabled = value || !file;
    if (value) previewSync.stop();
    updateExport();
    $("processing").hidden = !value;
    $("editor").setAttribute("aria-busy", String(value));
    $("processing-label").textContent = label;
    $("processing-announcement").textContent = value ? label : "";
    $("progress").removeAttribute("value");
    $("preview-frame").classList.toggle("is-cropping", !value && Boolean(file) && $("crop-enabled").checked);
    syncCropAccess();
    syncExportHint(); syncAudioTrack(); syncPreviewLayout();
    if (value) { player.pause(); $("result-video").pause(); selectionEnd = null; $("cancel-button").focus(); }
  }
  function drawOverlay() {
    const ctx = overlay.getContext("2d");
    if (!ctx || !info || $("editor").hidden) return;
    const box = player.getBoundingClientRect();
    if (!box.width || !box.height) return;
    overlay.width = Math.round(box.width); overlay.height = Math.round(box.height);
    ctx.clearRect(0, 0, overlay.width, overlay.height);
    if (!$("crop-enabled").checked) return;
    const r = core.containRect(overlay.width, overlay.height, info.width, info.height);
    const crop = cropRect();
    ctx.fillStyle = crop ? "rgba(0,0,0,0.5)" : "rgba(0,0,0,0.28)";
    ctx.fillRect(r.left, r.top, r.width, r.height);
    if (!crop) return;
    const x = r.left + crop.left * r.scale, y = r.top + crop.top * r.scale;
    const w = crop.width * r.scale, h = crop.height * r.scale;
    ctx.clearRect(x, y, w, h);
    ctx.strokeStyle = "#ffffff"; ctx.lineWidth = 2; ctx.strokeRect(x, y, w, h);
    ctx.strokeStyle = "#111827"; ctx.lineWidth = 1; ctx.strokeRect(x + 2, y + 2, Math.max(0, w - 4), Math.max(0, h - 4));
    for (const handle of Object.values(core.cropHandles(crop))) {
      const hx = r.left + handle.x * r.scale, hy = r.top + handle.y * r.scale;
      ctx.fillStyle = "#ffffff"; ctx.fillRect(hx - 6, hy - 6, 12, 12);
      ctx.strokeStyle = "#111827"; ctx.strokeRect(hx - 6, hy - 6, 12, 12);
    }
  }
  function syncTimeline() {
    if (!info) return;
    for (let tick = 0; tick < 5; tick++) {
      $("time-tick-" + tick).textContent = core.time(info.duration * tick / 4);
    }
    const v = values(), bound = n => Number.isFinite(n) ? Math.max(0, Math.min(info.duration, n)) : 0;
    const start = bound(v.start), end = bound(v.end);
    for (const [key, range] of [["start", "start-range"], ["end", "end-range"]]) {
      $(range).value = String(bound(v[key]));
      $(range).setAttribute("aria-valuetext", Number.isFinite(v[key]) ? spokenTime(v[key]) : "未指定");
    }
    $("trim-selection").setAttribute("x", String(start / info.duration * 1000));
    $("trim-selection").setAttribute("width", String(Math.max(0, end - start) / info.duration * 1000));
    $("trim-time").textContent = "開始 " + core.time(v.start) + " 〜 終了 " + core.time(v.end);
    $("trim-duration").textContent = Number.isFinite(v.end - v.start) && v.end > v.start ? "残す長さ " + core.time(v.end - v.start) : "時間範囲を確認してください";
  }
  function syncPlayback(time = player.currentTime) {
    if (!info) return;
    $("playhead").value = String(time);
    $("play-time").textContent = core.time(time) + " / " + core.time(info.duration);
    $("playhead").setAttribute("aria-valuetext", spokenTime(time));
    const position = Math.max(0, Math.min(1, time / info.duration)) * 1000;
    $("trim-playhead").setAttribute("x1", String(position)); $("trim-playhead").setAttribute("x2", String(position));
    $("audio-track-playhead").setAttribute("x1", String(position)); $("audio-track-playhead").setAttribute("x2", String(position));
  }
  function summary() {
    if (!info) return;
    $("crop-controls").disabled = !$("crop-enabled").checked;
    $("crop-controls").hidden = !$("crop-enabled").checked;
    $("crop-help").hidden = !$("crop-enabled").checked;
    $("preview-frame").classList.toggle("is-cropping", !busy && $("crop-enabled").checked);
    const crop = $("crop-enabled").checked ? cropRect() : null;
    $("center-crop").disabled = busy || !crop;
    $("crop-state").textContent = $("crop-enabled").checked ? crop ? "枠の内側を残す" : "画面上で残す範囲を選択" : "画面全体を残す";
    $("crop-state").setAttribute("data-state", $("crop-enabled").checked ? crop ? "active" : "attention" : "neutral");
    $("playback-help").hidden = !audioFile;
    if (audioFile) $("playback-help").textContent = "再生と範囲再生には、追加音声・挿入位置・音量を反映します。切り抜き後の映像は書き出して確認します。";
    syncExportHint();
    updateExport(); syncTimeline(); audioSummary(); syncAudioTrack();
    try {
      const edit = core.selection(info, values());
      if (audioFile && !info.audioCount) edit.estimatedBytes += Math.ceil(128000 * edit.duration / 8 * 1.25) + 1048576;
      $("selection-meta").textContent = "出力：" + core.time(edit.duration) + " ／ " + edit.crop.width + " × " + edit.crop.height + " px ／ 再圧縮時の推定 " + sizeText(edit.estimatedBytes)
        + (edit.estimatedBytes > core.LIMITS.outputBytes ? "（再圧縮では128MBを超える見込みです）" : "（上限128MB）");
    } catch (error) {
      $("selection-meta").textContent = $("crop-enabled").checked && !$("crop-width").value && !$("crop-height").value
        ? "映像上でトリミング範囲を指定してください。" : error.message;
    }
    drawOverlay();
    syncCropAccess();
    syncPreviewLayout();
  }
  function changed() {
    if (busy || !file) return;
    audioTrack.finish(true, false);
    selectionEnd = null;
    if (previewUrl && previewSignature !== audioSignature()) clearPreview();
    if (prepared) status("設定を変更しました。もう一度「MP4を書き出す」を選んでください。");
    resultInvalidated ||= Boolean(prepared);
    clearResult(); summary(); dirty();
    for (const id of ["start-time", "end-time", ...cropFields, ...Object.values(audioFields)]) $(id).removeAttribute("aria-invalid");
  }
  function resetSettings() {
    clearAudio();
    $("start-time").value = "0"; $("end-time").value = String(info.duration);
    $("crop-enabled").checked = false; $("crop-ratio").value = "free"; setCrop(null); summary();
  }
  function probe(url, signal, kind = "video") {
    return new Promise((resolve, reject) => {
      const video = document.createElement(kind); video.preload = "metadata";
      const done = error => {
        clearTimeout(timer); signal.removeEventListener("abort", cancel);
        video.onloadedmetadata = video.onerror = null;
        video.removeAttribute("src"); video.load();
        error ? reject(error) : resolve();
      };
      const cancel = () => done(new DOMException("中止しました。", "AbortError"));
      const timer = setTimeout(() => done(new Error(kind === "audio" ? "試聴用の音声を読み込めませんでした。もう一度お試しください。" : "プレビューを読み込めませんでした。別のMP4でお試しください。")), 20000);
      video.onloadedmetadata = () => done((kind === "audio" ? Number.isFinite(video.duration) && video.duration > 0 : video.videoWidth > 0) ? null : new Error("再生データを確認できません。"));
      video.onerror = () => done(new Error(kind === "audio" ? "この端末で音声を試聴できません。" : "この端末でプレビューできない動画です。H.264のMP4を選んでください。"));
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel(); else video.src = url;
    });
  }
  async function openFile(nextFile) {
    if (busy || !nextFile) return;
    if (utilities.isDirty() && !window.confirm("保存していない編集があります。別の動画を開きますか？")) return;
    let nextUrl = null;
    loadController = new AbortController();
    const signal = loadController.signal;
    try {
      core.checkFile(nextFile); setBusy(true, "動画を確認しています。");
      const response = await runner.run("inspect", { file: nextFile });
      core.checkMedia(response.result);
      if (signal.aborted) throw new DOMException("中止しました。", "AbortError");
      nextUrl = URL.createObjectURL(nextFile); await probe(nextUrl, signal);
      clearResult(); resultInvalidated = false;
      player.pause(); player.removeAttribute("src"); player.load();
      if (inputUrl) URL.revokeObjectURL(inputUrl);
      file = nextFile; info = response.result; inputUrl = nextUrl; nextUrl = null;
      player.src = inputUrl; $("empty-panel").hidden = true; $("editor").hidden = false; $("close-button").hidden = false;
      for (const id of ["start-time", "end-time", "start-range", "end-range", "playhead"]) $(id).max = String(info.duration);
      resetSettings(); baseline = signature(); utilities.markClean(dirtyKey);
      $("file-meta").textContent = file.name + " ／ " + sizeText(file.size) + " ／ " + core.time(info.duration) + " ／ " + info.width + " × " + info.height + " px ／ " + (info.audioCount ? "音声あり" : "音声なし");
      syncPlayback(0); status("");
    } catch (error) { status(error.name === "AbortError" ? "読込みを中止しました。" : error.message, error.name === "AbortError" ? "" : "error"); }
    finally {
      if (nextUrl) URL.revokeObjectURL(nextUrl);
      loadController = null; $("file-input").value = ""; setBusy(false); $("choose-button").focus();
    }
  }
  async function openAudio(nextFile) {
    if (busy || !file || !nextFile) return;
    try {
      audioSettings.checkFile(nextFile); setBusy(true, "音声を確認しています。");
      const response = await runner.run("inspect-audio", { file: nextFile });
      const nextInfo = response.result;
      audioSettings.selection(info.duration, nextInfo, { start: 0, end: nextInfo.duration, offset: 0, mode: "mix", originalVolume: 100, addedVolume: 30 }, !!info.audioCount);
      clearPreview(); audioFile = nextFile; audioInfo = nextInfo; audioRevision++;
      $("audio-start").value = "0"; $("audio-end").value = String(audioInfo.duration); $("audio-offset").value = "0";
      $("audio-start").max = $("audio-end").max = String(audioInfo.duration);
      $("audio-mode").value = info.audioCount ? "mix" : "replace";
      $("original-volume").value = "100"; $("added-volume").value = info.audioCount ? "30" : "100";
      $("audio-controls").hidden = false; $("remove-audio").hidden = false; $("choose-audio").textContent = "音声を替える";
      $("audio-meta").textContent = nextFile.name + " ／ " + core.time(audioInfo.duration) + " ／ " + sizeText(nextFile.size);
      resultInvalidated ||= Boolean(prepared);
      clearResult(); summary(); dirty(); status("");
    } catch (error) { status(error.name === "AbortError" ? "音声の読込みを中止しました。" : error.message, error.name === "AbortError" ? "" : "error"); }
    finally { $("audio-input").value = ""; setBusy(false); $("choose-audio").focus(); }
  }
  function focusInput(input) {
    if (["start-time", "end-time"].includes(input.id)) $("video-precision").open = true;
    if (["audio-start", "audio-end", "audio-offset"].includes(input.id)) $("audio-precision").open = true;
    input.focus();
  }
  function validatedValues() {
    const fields = ["start-time", "end-time", ...($("crop-enabled").checked ? cropFields : [])];
    for (const id of ["start-time", "end-time", ...cropFields, ...Object.values(audioFields)]) $(id).removeAttribute("aria-invalid");
    const invalid = fields.map($).find(input => !Number.isFinite(input.valueAsNumber) || !input.checkValidity());
    if (invalid) { invalid.setAttribute("aria-invalid", "true"); focusInput(invalid); throw new Error("編集範囲を正しい数値で入力してください。"); }
    const v = values();
    try { core.selection(info, v); } catch (error) {
      const cropIds = { left: "crop-width", top: "crop-height", width: "crop-width", height: "crop-height" };
      const ids = [...new Set((error.fields || []).map(key => key.startsWith("crop.") ? cropIds[key.slice(5)] : key + "-time").filter(id => fields.includes(id)))];
      for (const id of ids) $(id).setAttribute("aria-invalid", "true");
      if (ids.length) focusInput($(ids[0]));
      throw error;
    }
    if (audioFile) {
      try { audioSettings.selection(v.end - v.start, audioInfo, v.audio, !!info.audioCount); }
      catch (error) {
        const ids = (error.fields || []).map(key => audioFields[key]).filter(Boolean);
        for (const id of ids) $(id).setAttribute("aria-invalid", "true");
        if (ids.length) focusInput($(ids[0]));
        throw error;
      }
    }
    return v;
  }
  async function prepareAudioPreview(v) {
    if (!audioFile || (previewUrl && previewSignature === audioSignature())) return true;
    const captured = audioSignature(); let nextUrl = null, ready = false;
    if (!canExport) { status("音声付きの試聴にはHTTPS等と対応するMicrosoft Edgeが必要です。", "error"); return false; }
    clearPreview(); setBusy(true, "試聴用の音声を準備しています。");
    loadController = new AbortController();
    try {
      const response = await runner.run("preview-audio", { file, values: v }, progress => {
        $("progress").value = Math.floor(progress * 100);
      });
      const blob = response.result.blob;
      if (!(blob instanceof Blob) || !blob.size || blob.size > core.LIMITS.outputBytes) throw new Error("試聴用の音声を生成できませんでした。");
      nextUrl = URL.createObjectURL(blob); await probe(nextUrl, loadController.signal, "audio");
      previewUrl = nextUrl; nextUrl = null; previewSignature = captured;
      previewSync.setSource(previewUrl, v.start, v.end); ready = true; status("");
    } catch (error) { status(error.name === "AbortError" ? "試聴の準備を中止しました。" : error.message, error.name === "AbortError" ? "" : "error"); }
    finally {
      if (nextUrl) URL.revokeObjectURL(nextUrl);
      loadController = null; setBusy(false); $("preview-audio-button").focus();
    }
    return ready;
  }
  async function playCurrent(fromStart = false) {
    if (busy || !file) return;
    audioTrack.finish();
    if (!fromStart && !player.paused) { player.pause(); return; }
    try {
      const v = fromStart || audioFile ? validatedValues() : values();
      const target = fromStart || (audioFile && (player.currentTime < v.start || player.currentTime >= v.end)) ? v.start : player.currentTime;
      if (!await prepareAudioPreview(v)) return;
      $("result-video").pause(); player.currentTime = target;
      selectionEnd = fromStart || audioFile ? v.end : null;
      await player.play();
    } catch (error) { status(error.message || "動画を再生できませんでした。", "error"); }
  }
  async function exportCurrent() {
    if (busy || !file || !canExport) return;
    audioTrack.finish();
    stopDrag(false);
    let v;
    try { v = validatedValues(); } catch (error) { status(error.message, "error"); return; }
    const capturedSignature = signature(), started = performance.now();
    let displayedProgress = -1, announcedProgress = 0, succeeded = false;
    clearResult(); setBusy(true, "MP4を書き出しています。"); utilities.markDirty(dirtyKey);
    try {
      const response = await runner.run("export", { file, values: v }, progress => {
        const percent = Math.floor(Math.max(0, Math.min(0.99, progress)) * 100);
        if (percent === displayedProgress) return;
        displayedProgress = percent;
        $("progress").value = percent; $("processing-label").textContent = "動画を処理しています… " + percent + "%";
        const milestone = Math.floor(percent / 20) * 20;
        if (milestone > announcedProgress) {
          announcedProgress = milestone;
          $("processing-announcement").textContent = "動画の処理が" + milestone + "%進みました。";
        }
      });
      const result = response.result;
      if (!(result.blob instanceof Blob) || result.blob.size === 0 || result.blob.size > core.LIMITS.outputBytes) throw new Error("保存用の動画を正しく生成できませんでした。");
      resultUrl = URL.createObjectURL(result.blob);
      prepared = { saved: false, signature: capturedSignature };
      resultInvalidated = false;
      $("result-video").src = resultUrl; $("download-link").href = resultUrl; $("download-link").download = core.filename(file.name);
      $("result-name").textContent = $("download-link").download;
      $("result-meta").textContent = "指定範囲の長さ：" + core.time(result.selectedDuration) + " ／ " + result.width + " × " + result.height + " px ／ " + sizeText(result.blob.size);
      const elapsed = ((performance.now() - started) / 1000).toFixed(1);
      const metrics = { "処理時間": elapsed + " 秒（初回の処理資源読込みを含む）", "入力": sizeText(file.size) + " ／ " + core.time(info.duration),
        ...(audioFile ? { "追加音声": sizeText(audioFile.size) + " ／ " + core.time(audioInfo.duration) } : {}),
        "出力容量": sizeText(result.blob.size), "指定範囲の長さ": core.time(result.selectedDuration), "処理内容": (v.cropEnabled ? "トリム＋画面の切り抜き" : "トリム") + (v.audio ? "＋音声追加" : ""),
        "処理方式": result.exportMode === "video-copy" ? "高速保存（映像を再圧縮せず保存）" : "通常保存（映像を再圧縮）",
        "メモリ使用量": "未計測（実機検証時に確認）" };
      if (result.timings && Number.isFinite(result.timings.analysisMs) && Number.isFinite(result.timings.processingMs)) {
        metrics["解析・事前確認"] = (result.timings.analysisMs / 1000).toFixed(2) + " 秒";
        metrics["変換・仕上げ"] = ((result.timings.processingMs + (result.timings.finalizeMs || 0)) / 1000).toFixed(2) + " 秒";
      }
      $("measurements").replaceChildren();
      for (const [label, value] of Object.entries(metrics)) {
        const dt = document.createElement("dt"), dd = document.createElement("dd"); dt.textContent = label; dd.textContent = value; $("measurements").append(dt, dd);
      }
      $("result").hidden = false; status("書き出しが完了しました（約" + elapsed + "秒）。動画を確認して「MP4を保存」を選んでください。", "success");
      succeeded = true;
    } catch (error) { clearResult(); status(error.name === "AbortError" ? "処理を中止しました。編集設定はそのまま残っています。" : error.message, error.name === "AbortError" ? "" : "error"); }
    finally { setBusy(false); dirty(); $(succeeded ? "view-result" : "export-button").focus(); }
  }
  function closeFile() {
    if (busy || (utilities.isDirty() && !window.confirm("保存していない編集があります。動画を閉じますか？"))) return;
    audioTrack.finish(true, false); stopDrag(true);
    runner.cancel(); clearAudio(); clearResult(); player.pause(); player.removeAttribute("src"); player.load();
    if (inputUrl) URL.revokeObjectURL(inputUrl);
    inputUrl = null; file = info = null; drag = null; selectionEnd = null;
    $("editor").hidden = true; $("empty-panel").hidden = false; $("close-button").hidden = true; utilities.markClean(dirtyKey);
    syncCropAccess(); syncExportHint(); syncAudioTrack();
    status(""); $("choose-start").focus();
  }
  for (const id of ["choose-button", "choose-start"]) $(id).addEventListener("click", () => { if (!busy) $("file-input").click(); });
  $("file-input").addEventListener("change", () => {
    const nextFile = $("file-input").files[0];
    // Clear before confirmation so declining a replacement still permits selecting it again.
    $("file-input").value = "";
    void openFile(nextFile);
  });
  $("choose-audio").addEventListener("click", () => { if (!busy && file) $("audio-input").click(); });
  $("audio-input").addEventListener("change", () => {
    const nextFile = $("audio-input").files[0]; $("audio-input").value = ""; void openAudio(nextFile);
  });
  $("remove-audio").addEventListener("click", () => { if (!busy) { clearAudio(); changed(); $("choose-audio").focus(); } });
  for (const id of Object.values(audioFields)) $(id).addEventListener(id === "audio-mode" ? "change" : "input", changed);
  for (const id of ["original-volume", "added-volume"]) {
    $(id + "-range").addEventListener("input", () => {
      if (busy || !audioFile || $(id).disabled) return;
      const range = $(id + "-range"), raw = range.valueAsNumber;
      if (!Number.isFinite(raw) || raw < 0 || raw > 100 || raw === $(id).valueAsNumber) return;
      // A dragged slider is easy to read at two decimal places; direct input retains full precision.
      const value = Math.round(raw * 100) / 100;
      if (value === $(id).valueAsNumber) { range.value = $(id).value; return; }
      range.value = String(value); $(id).value = range.value; changed();
    });
  }
  $("preview-audio-button").addEventListener("click", () => { void playCurrent(true); });
  $("result-video").addEventListener("play", () => {
    audioTrack.finish(true, false);
    player.pause(); previewSync.stop();
  });
  $("close-button").addEventListener("click", closeFile);
  $("export-button").addEventListener("click", () => { void exportCurrent(); });
  $("cancel-button").addEventListener("click", () => { loadController?.abort(); runner.cancel(); });
  $("download-link").addEventListener("click", () => { if (prepared) { prepared.saved = true; baseline = prepared.signature; dirty(); } });
  $("reset-button").addEventListener("click", () => { if (!busy && info) { resetSettings(); changed(); } });
  $("center-crop").addEventListener("click", () => {
    if (busy || !file) return;
    stopDrag(false); const crop = cropRect();
    if (crop) { setCrop(core.centerCrop(crop, info)); changed(); }
  });
  $("cancel-crop").addEventListener("click", () => {
    if (busy || !file) return;
    stopDrag(true); $("crop-enabled").checked = false; changed(); $("crop-enabled").focus();
  });
  for (const id of ["start-time", "end-time", ...cropFields]) $(id).addEventListener("input", changed);
  $("crop-enabled").addEventListener("change", () => { stopDrag(true); changed(); });
  $("crop-ratio").addEventListener("change", () => {
    if (busy || !file) return;
    stopDrag(false); const crop = cropRect();
    if (crop && ratio()) setCrop(core.fitCrop(info, crop, ratio()));
    changed();
  });
  for (const id of ["crop-width", "crop-height"]) {
    $(id).addEventListener("change", () => {
      if (busy || !file || !ratio()) return;
      const crop = values().crop;
      if (![crop.left, crop.top, $(id).valueAsNumber].every(Number.isInteger) || crop.left < 0 || crop.top < 0 || $(id).valueAsNumber < 2) return;
      if (!Number.isFinite(crop.width)) crop.width = 2;
      if (!Number.isFinite(crop.height)) crop.height = 2;
      stopDrag(false); setCrop(core.fitCrop(info, crop, ratio(), id === "crop-height" ? "height" : "width")); changed();
    });
  }
  function setTrimEdge(edge, target) {
    if (busy || !file) { syncTimeline(); return; }
    stopDrag(false);
    const range = core.trimRange(info, values(), edge, target);
    $("start-time").value = numberText(Math.min(info.duration, range.start));
    $("end-time").value = String(Math.min(info.duration, Number(numberText(range.end))));
    player.pause(); player.currentTime = range[edge]; changed(); syncPlayback();
  }
  for (const [range, edge] of [["start-range", "start"], ["end-range", "end"]]) {
    $(range).addEventListener("input", () => setTrimEdge(edge, $(range).valueAsNumber));
  }
  for (const [id, edge] of [["set-start", "start"], ["set-end", "end"]]) {
    $(id).addEventListener("click", () => setTrimEdge(edge, Math.min(info.duration, player.currentTime)));
  }
  $("play-button").addEventListener("click", () => { void playCurrent(); });
  $("preview-selection").addEventListener("click", () => { void playCurrent(true); });
  $("playhead").addEventListener("input", () => {
    if (info && !busy) {
      const target = $("playhead").valueAsNumber;
      try {
        if (!Number.isFinite(target)) throw new Error("再生位置を正しい数値で指定してください。");
        const v = values();
        if (audioFile) {
          // Seeking needs valid video times, independently of unfinished crop/audio settings.
          try { core.selection(info, { ...v, cropEnabled: false }); }
          catch (error) {
            const ids = (error.fields || []).map(key => ({ start: "start-time", end: "end-time" })[key]).filter(Boolean);
            for (const id of ids) $(id).setAttribute("aria-invalid", "true");
            if (ids.length) focusInput($(ids[0]));
            throw error;
          }
        }
        selectionEnd = audioFile ? v.end : null;
        player.currentTime = audioFile ? Math.max(v.start, Math.min(v.end, target)) : target;
        previewSync.tick(true);
      } catch (error) { status(error.message, "error"); }
      syncPlayback();
    }
  });
  player.addEventListener("timeupdate", () => {
    if (!info) return;
    if (selectionEnd !== null && player.currentTime >= selectionEnd) { player.pause(); selectionEnd = null; }
    syncPlayback();
  });
  for (const type of ["play", "pause", "ended"]) player.addEventListener(type, () => {
    $("play-button").textContent = player.paused ? "再生" : "一時停止";
  });
  player.addEventListener("loadedmetadata", drawOverlay);
  function point(event) { const r = overlay.getBoundingClientRect(); return core.mediaPoint(event.clientX - r.left, event.clientY - r.top, r.width, r.height, info); }
  function cropScale() {
    const r = overlay.getBoundingClientRect(); return core.containRect(r.width, r.height, info.width, info.height).scale;
  }
  overlay.addEventListener("keydown", event => {
    if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey
      || busy || !file || drag || !$("crop-enabled").checked || document.activeElement !== overlay) return;
    if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) return;
    const crop = cropRect();
    if (!crop) return;
    event.preventDefault();
    const step = event.shiftKey ? 10 : 1;
    const x = event.key === "ArrowLeft" ? -step : event.key === "ArrowRight" ? step : 0;
    const y = event.key === "ArrowUp" ? -step : event.key === "ArrowDown" ? step : 0;
    const next = core.moveCrop(crop, { x: 0, y: 0 }, { x, y }, info);
    if (next.left !== crop.left || next.top !== crop.top) { setCrop(next); changed(); }
    $("crop-announcement").textContent = cropPosition(next);
  });
  overlay.addEventListener("pointerdown", event => {
    if (!file || busy || drag || !$("crop-enabled").checked || event.button !== 0) return;
    const start = point(event), base = cropRect(), action = core.cropHit(base, start, 14 / cropScale());
    event.preventDefault(); drag = { id: event.pointerId, start, base, action,
      previous: { ...cropOrigin, width: $("crop-width").value, height: $("crop-height").value }, active: false };
    overlay.setAttribute("data-crop-action", action);
    overlay.setPointerCapture(event.pointerId);
  });
  overlay.addEventListener("pointermove", event => {
    if (busy || !file || !$("crop-enabled").checked) return;
    const p = point(event);
    if (!drag) { overlay.setAttribute("data-crop-action", core.cropHit(cropRect(), p, 14 / cropScale())); return; }
    if (drag.id !== event.pointerId) return;
    if (!drag.active && Math.hypot(p.x - drag.start.x, p.y - drag.start.y) * cropScale() < 3) return;
    drag.active = true;
    if (drag.action === "move") setCrop(core.moveCrop(drag.base, drag.start, p, info));
    else if (drag.action === "new") setCrop(core.dragCrop(drag.start, p, info, ratio()));
    else setCrop(core.resizeCrop(drag.base, drag.action, p, info, ratio()));
    changed();
  });
  function stopDrag(cancel) {
    if (!drag) return;
    if (cancel) setCrop(drag.previous);
    const { id, active } = drag; drag = null;
    if (overlay.hasPointerCapture(id)) overlay.releasePointerCapture(id);
    overlay.removeAttribute("data-crop-action");
    if (active) changed();
  }
  for (const type of ["pointerup", "pointercancel", "lostpointercapture"]) {
    overlay.addEventListener(type, event => { if (drag?.id === event.pointerId) stopDrag(type !== "pointerup"); });
  }
  document.addEventListener("keydown", event => {
    if (event.key === "Escape" && audioTrack.gesture) { event.preventDefault(); audioTrack.finish(true); }
    if (event.key === "Escape" && drag) { event.preventDefault(); stopDrag(true); }
  });
  function syncPreviewLayout() {
    const panel = $("preview-panel"), height = panel.getBoundingClientRect().height;
    // Keep every control reachable when expanded help or zoom makes the panel taller than the viewport.
    panel.setAttribute("data-fits-viewport", String(!$("editor").hidden && height > 0 && height <= window.innerHeight - 32));
  }
  function resizeView() { drawOverlay(); audioTrack.refresh(); syncPreviewLayout(); }
  const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(resizeView) : null;
  if (resizeObserver) { resizeObserver.observe(player); resizeObserver.observe($("audio-track")); resizeObserver.observe($("preview-panel")); }
  window.addEventListener("resize", resizeView);
  window.addEventListener("pagehide", event => {
    audioTrack.finish(true, false);
    stopDrag(true);
    player.pause(); previewSync.stop(); loadController?.abort(); runner.cancel();
    if (!event.persisted) {
      clearPreview();
      if (inputUrl) URL.revokeObjectURL(inputUrl);
      if (resultUrl) URL.revokeObjectURL(resultUrl);
      resizeObserver?.disconnect();
    }
  });
  if (!canExport) {
    $("environment-status").hidden = false;
    $("environment-status").textContent = "MP4の書き出しには、HTTPS等の環境とWebCodecs対応のMicrosoft Edgeが必要です。利用環境を管理者に確認してください。";
  }
  setBusy(false);
})(window, document);
