(function (window, document) {
  "use strict";
  const core = window.AudioEditCore, WorkerClient = window.AudioEditWorker;
  const $ = id => document.getElementById(id);
  if (!core || !WorkerClient || !$("audio-file") || !window.AppBox?.utilities) return;
  const runner = new WorkerClient.Runner(() => new window.Worker("./audio-worker.js?v=1c3ebc9f", { type: "module" }));
  const input = $("source-audio"), preview = $("result-audio");
  let file = null, info = null, history = null, result = null, sourceURL = null, resultURL = null;
  let busy = false, generation = 0, saved = "", dragging = false, lastAnnounced = -1, lastTimeSide = "start";
  let rangePlayback = false, rangeTimer = null, playbackGeneration = 0;
  const key = range => range.start.toFixed(6) + ":" + range.end.toFixed(6);
  const pristine = range => range.start === 0 && range.end === info.duration;
  const dirty = () => Boolean(file && (busy || (result && !result.saved)
    || ["start", "end"].some(side => $(side + "-time").value !== core.time(history.current[side]))
    || (!pristine(history.current) && saved !== key(history.current))));
  function readRange() {
    const current = history.current;
    const value = side => $(side + "-time").value === core.time(current[side]) ? current[side] : core.parseTime($(side + "-time").value);
    return core.selection(info.duration, value("start"), value("end"));
  }
  function canDownload() {
    if (busy || !result || !info) return false;
    try { return key(readRange()) === result.key; } catch (_) { return false; }
  }
  function updateDownload() {
    const ready = canDownload();
    $("download").disabled = !ready;
    $("result-stale").hidden = busy || !result || ready;
    $("result-placeholder").textContent = result ? "保存前に試聴してください。" : "切り出すと試聴できます。";
    $("make-result").disabled = busy || !info || Boolean(result && ready);
    preview.inert = busy || !result;
    preview.setAttribute("aria-disabled", String(preview.inert));
  }
  function rangeError(error, preferred = lastTimeSide) {
    const fields = error.fields || ["start", "end"];
    for (const side of ["start", "end"]) {
      $(side + "-time").removeAttribute("aria-invalid");
      if (fields.includes(side)) $(side + "-time").setAttribute("aria-invalid", "true");
    }
    updateDownload(); status(error.message, true);
    $(fields.includes(preferred) ? preferred + "-time" : fields[0] + "-time").focus();
  }
  function finishDrag() {
    if (!dragging) return;
    const range = history.current, base = dragging;
    history.values = base.values; history.index = base.index; dragging = false; history.push(range);
  }
  function status(message, error = false, target = info ? "edit" : "file") {
    const node = target === "file" ? $("status") : $("edit-status");
    node.textContent = message; node.hidden = !message;
    node.className = "appbox-status" + (error ? " appbox-status--error" : "");
  }
  function discardResult() {
    preview.pause(); preview.removeAttribute("src"); preview.load();
    if (resultURL) window.URL.revokeObjectURL(resultURL);
    resultURL = null; result = null;
    $("result-info").textContent = "区間：—\n長さ：—\n容量：—";
    $("result-name").textContent = "";
  }
  function releaseSource() {
    finishDrag();
    stopRangePlayback();
    input.pause(); input.removeAttribute("src"); input.load();
    if (sourceURL) window.URL.revokeObjectURL(sourceURL);
    sourceURL = null;
  }
  function sync() {
    $("editor").hidden = !info;
    $("empty-state").hidden = Boolean(info || busy);
    $("file-info").hidden = !file;
    $("audio-file").disabled = busy;
    $("clear-file").disabled = busy || !file;
    document.querySelectorAll("[data-edit]").forEach(node => { node.disabled = busy || !info; });
    $("undo").disabled = busy || !history || history.index === 0;
    $("redo").disabled = busy || !history || history.index === history.values.length - 1;
    updateDownload();
    $("processing").hidden = !busy;
    $("workspace").setAttribute("aria-busy", String(busy));
    input.controls = !busy;
    updateRangePlayback();
    if (!info) return;
    const range = history.current;
    for (const side of ["start", "end"]) {
      $(side + "-time").value = core.time(range[side]);
      $(side + "-time").removeAttribute("aria-invalid");
      $(side + "-range").max = String(info.duration);
      $(side + "-range").value = String(range[side]);
      $(side + "-range").setAttribute("aria-valuetext", core.time(range[side]));
    }
    $("selection-summary").textContent = "選択範囲 " + core.time(range.start) + " 〜 " + core.time(range.end) + "（" + core.time(range.end - range.start) + "）";
    $("selection-duration").textContent = core.time(range.end - range.start);
    $("export-range").textContent = core.time(range.start) + " 〜 " + core.time(range.end);
    $("playhead").max = String(info.duration);
    for (let i = 0; i <= 4; i++) {
      const seconds = Math.floor(info.duration * i / 4), hours = Math.floor(seconds / 3600);
      $("time-tick-" + i).textContent = (hours ? hours + ":" + String(Math.floor(seconds / 60) % 60).padStart(2, "0") : Math.floor(seconds / 60)) + ":" + String(seconds % 60).padStart(2, "0");
    }
    updateDownload();
    drawTimeline();
  }
  function drawTimeline() {
    if (!info) return;
    const range = history.current, current = Math.min(info.duration, Math.max(0, input.currentTime || 0));
    // SVG attributes work under the existing CSP and retain the time scale in forced colors.
    $("trim-selection").setAttribute("x", String(range.start / info.duration * 1000));
    $("trim-selection").setAttribute("width", String((range.end - range.start) / info.duration * 1000));
    for (const side of ["x1", "x2"]) $("trim-playhead").setAttribute(side, String(current / info.duration * 1000));
    $("play-time").textContent = core.time(current);
    $("playhead").value = String(current);
    $("playhead").setAttribute("aria-valuetext", core.time(current));
  }
  function choose(range, commit = true) {
    if (busy || !info) return;
    stopRangePlayback();
    finishDrag();
    core.selection(info.duration, range.start, range.end);
    if (key(range) === key(history.current)) { status(""); sync(); return; }
    if (commit) history.push(range);
    const hadResult = Boolean(result);
    discardResult(); status(hadResult ? "範囲を変更しました。音声を切り出し直してください。" : ""); sync();
  }
  function updateRangePlayback() {
    $("preview-selection").textContent = rangePlayback ? "範囲再生を停止" : "選択範囲を再生";
    $("preview-selection").setAttribute("aria-pressed", String(rangePlayback));
  }
  function stopRangePlayback(pause = true) {
    const wasPlaying = rangePlayback;
    rangePlayback = false; playbackGeneration++;
    window.clearTimeout(rangeTimer); rangeTimer = null;
    if (wasPlaying && pause) input.pause();
    updateRangePlayback();
  }
  function scheduleRangeStop() {
    window.clearTimeout(rangeTimer); rangeTimer = null;
    if (!rangePlayback || busy || !info || input.paused) return;
    const range = history.current;
    if (input.currentTime >= range.end) {
      stopRangePlayback(); input.currentTime = range.end; drawTimeline(); return;
    }
    // timeupdate alone may be infrequent. Recheck the media clock after buffering, seeks and rate changes.
    const remaining = (range.end - input.currentTime) / (input.playbackRate || 1);
    rangeTimer = window.setTimeout(scheduleRangeStop, Math.min(1000, Math.max(10, remaining * 1000)));
  }
  function moveBoundary(side, value) {
    if (busy || !info || !Number.isFinite(value)) return;
    stopRangePlayback();
    if (dragging && dragging.side !== side) finishDrag();
    const range = history.current, before = key(range);
    const gap = Math.min(0.001, (side === "start" ? range.end : info.duration - range.start) / 2);
    range[side] = side === "start" ? Math.max(0, Math.min(value, range.end - gap)) : Math.min(info.duration, Math.max(value, range.start + gap));
    if (key(range) === before) { sync(); return; }
    if (!dragging) dragging = { values: history.values, index: history.index, side };
    history.values = dragging.values.slice(0, dragging.index + 1).concat([{ ...range }]); history.index = dragging.index + 1;
    const hadResult = Boolean(result);
    discardResult(); status(hadResult ? "範囲を変更しました。音声を切り出し直してください。" : ""); sync();
  }
  function keyboardTime(event, current) {
    if (event.altKey || event.ctrlKey || event.metaKey) return null;
    const step = event.shiftKey ? 1 : 0.1;
    const changes = { ArrowLeft: -step, ArrowDown: -step, ArrowRight: step, ArrowUp: step, PageDown: -10, PageUp: 10 };
    if (event.key === "Home") return 0;
    if (event.key === "End") return info.duration;
    return Object.hasOwn(changes, event.key) ? Math.round((current + changes[event.key]) * 1e6) / 1e6 : null;
  }
  function seek(value) {
    if (busy || !info || !Number.isFinite(value)) return;
    stopRangePlayback();
    input.currentTime = Math.min(info.duration, Math.max(0, value)); drawTimeline();
  }
  function setBusy(value, label) {
    finishDrag();
    busy = value;
    if (value) {
      stopRangePlayback();
      input.pause(); preview.pause(); $("progress").value = 0; lastAnnounced = -1;
      $("processing-label").textContent = label;
      $("progress").removeAttribute("value"); $("progress-text").textContent = "時間情報を確認しています。";
      $("progress-live").textContent = label; sync(); $("cancel").focus();
    } else sync();
  }
  function progress(value) {
    if (value < 0 || $("processing-label").textContent.startsWith("読み込み")) {
      $("progress").removeAttribute("value"); $("progress-text").textContent = "音声の時間情報を確認しています。"; return;
    }
    const percent = Math.min(100, Math.max(0, Math.floor(value * 100)));
    $("progress").value = percent;
    // MP3 inspection scans frames: this is a bound-relative indicator, not percent of bytes read.
    $("progress-text").textContent = $("processing-label").textContent.startsWith("読み込み") ? "音声の時間情報を確認しています。" : percent + "%";
    const step = Math.floor(percent / 20);
    if (step !== lastAnnounced) { lastAnnounced = step; $("progress-live").textContent = "処理を続けています。"; }
  }
  $("audio-file").addEventListener("change", async () => {
    const next = $("audio-file").files[0]; $("audio-file").value = "";
    if (!next || busy) return;
    stopRangePlayback();
    if (dirty() && !window.confirm("保存していない編集内容を破棄して、別の音声を開きますか？")) return;
    try { core.checkFile(next); } catch (error) { status(error.message, true, "file"); $("audio-file").focus(); return; }
    let opened = false;
    const token = ++generation; setBusy(true, "読み込み中"); status(""); status("", false, "file");
    try {
      const data = await runner.run("inspect", { file: next }, progress);
      if (token !== generation) return;
      releaseSource(); discardResult();
      file = next; info = data.info; history = new core.History({ start: 0, end: info.duration }); saved = "";
      sourceURL = window.URL.createObjectURL(file); input.src = sourceURL; input.load();
      $("file-info").textContent = file.name + " / " + core.bytes(file.size) + " / " + core.time(info.duration) + " / " + info.sampleRate + " Hz / " + (info.channels === 1 ? "モノラル" : "ステレオ");
      $("mp3-warning").hidden = info.kind !== "mp3";
      $("split-choice").hidden = true;
      $("status").hidden = true;
      opened = true;
    } catch (error) { if (token === generation) status(error.name === "AbortError" ? "読み込みを中止しました。" : error.message, error.name !== "AbortError", "file"); }
    finally { if (token === generation) { setBusy(false); (opened ? $("start-time") : $("audio-file")).focus(); } }
  });
  for (const side of ["start", "end"]) {
    $(side + "-time").addEventListener("input", () => {
      if (busy || !info) return;
      stopRangePlayback();
      lastTimeSide = side; updateDownload();
    });
    $(side + "-time").addEventListener("change", () => {
      if (busy || !info) return;
      lastTimeSide = side;
      try { choose(readRange()); }
      catch (error) { rangeError(error, side); }
    });
    const slider = $(side + "-range");
    slider.addEventListener("input", () => moveBoundary(side, Number(slider.value)));
    slider.addEventListener("keydown", event => {
      if (busy || !info) return;
      const value = keyboardTime(event, history.current[side]);
      if (value === null) return;
      event.preventDefault(); moveBoundary(side, value);
    });
    const endGesture = () => { if (dragging) { finishDrag(); sync(); } };
    for (const event of ["change", "blur"]) slider.addEventListener(event, endGesture);
    slider.addEventListener("keyup", event => {
      if (["ArrowLeft", "ArrowDown", "ArrowRight", "ArrowUp", "PageDown", "PageUp", "Home", "End"].includes(event.key)) endGesture();
    });
    $("current-" + side).addEventListener("click", () => {
      if (busy || !info) return;
      const range = { ...history.current, [side]: Math.min(info.duration, Math.max(0, input.currentTime)) };
      try { choose(range); } catch (error) { status(error.message, true); }
    });
  }
  for (const action of ["undo", "redo"]) $(action).addEventListener("click", () => {
    if (busy || !history) return;
    stopRangePlayback();
    finishDrag();
    history[action](); discardResult(); status(""); sync();
  });
  $("reset").addEventListener("click", () => { if (!busy && info) choose({ start: 0, end: info.duration }); });
  $("jump-start").addEventListener("click", () => { if (info && !busy) seek(history.current.start); });
  $("playhead").addEventListener("input", () => seek(Number($("playhead").value)));
  $("playhead").addEventListener("keydown", event => {
    if (busy || !info) return;
    const value = keyboardTime(event, input.currentTime);
    if (value !== null) { event.preventDefault(); seek(value); }
  });
  $("preview-selection").addEventListener("click", async () => {
    if (busy || !info) return;
    if (rangePlayback) { stopRangePlayback(); return; }
    try { choose(readRange()); } catch (error) { rangeError(error); return; }
    preview.pause();
    input.currentTime = history.current.start; rangePlayback = true;
    const token = ++playbackGeneration; updateRangePlayback(); drawTimeline();
    try {
      await input.play();
      if (token === playbackGeneration && rangePlayback) scheduleRangeStop();
    } catch (_) {
      if (token !== playbackGeneration) return;
      stopRangePlayback(); status("元の音声を再生できません。ブラウザの再生ボタンで確認してください。", true);
    }
  });
  $("split-apply").addEventListener("click", () => {
    if (busy || !info) return;
    try {
      const segments = core.parts(info.duration, Number($("split-minutes").value)), select = $("split-part");
      select.replaceChildren();
      segments.forEach((range, i) => {
        const option = document.createElement("option"); option.value = String(i);
        option.textContent = (i + 1) + ". " + core.time(range.start) + " 〜 " + core.time(range.end); select.appendChild(option);
      });
      select.dataset.minutes = $("split-minutes").value; $("split-choice").hidden = false; choose(segments[0]);
    } catch (error) { status(error.message, true); $("split-minutes").focus(); }
  });
  $("split-part").addEventListener("change", () => {
    if (!busy && info) choose(core.parts(info.duration, Number($("split-part").dataset.minutes))[Number($("split-part").value)]);
  });
  $("make-result").addEventListener("click", async () => {
    if (busy || !info) return;
    // Validate text again: clicking the button must never silently export an older valid pair after a text error.
    let range;
    try { range = readRange(); }
    catch (error) { rangeError(error); return; }
    history.push(range); discardResult(); status(""); const token = ++generation;
    setBusy(true, "音声を作成中");
    try {
      const data = await runner.run("export", { file, range }, progress);
      if (token !== generation) return;
      result = { ...data.result, saved: false, key: key(range) };
      resultURL = window.URL.createObjectURL(result.blob); preview.src = resultURL; preview.load();
      $("result-name").textContent = core.filename(file.name, result, result.kind);
      $("result-info").textContent = "区間：" + core.time(result.start) + " 〜 " + core.time(result.end)
        + "\n長さ：" + core.time(result.duration) + "\n容量：" + core.bytes(result.blob.size);
      status("");
    } catch (error) { if (token === generation) status(error.name === "AbortError" ? "作成を中止しました。範囲を保ったまま再試行できます。" : error.message, error.name !== "AbortError"); }
    finally { if (token === generation) { setBusy(false); (result ? $("result-title") : $("make-result")).focus(); } }
  });
  $("download").addEventListener("click", () => {
    if (!canDownload()) return;
    const anchor = document.createElement("a"); anchor.href = resultURL; anchor.download = core.filename(file.name, result, result.kind);
    document.body.appendChild(anchor); anchor.click(); anchor.remove();
    result.saved = true; saved = result.key;
    status("保存を開始しました。ブラウザのダウンロード欄で保存結果を確認してください。");
  });
  $("cancel").addEventListener("click", () => runner.cancel());
  $("clear-file").addEventListener("click", () => {
    if (busy || !file) return;
    stopRangePlayback();
    if (dirty() && !window.confirm("保存していない編集内容を破棄して、音声を閉じますか？")) return;
    generation++; releaseSource(); discardResult(); file = info = history = null; saved = "";
    $("file-info").textContent = ""; $("split-choice").hidden = true;
    status("", false, "file"); status("", false, "edit"); sync(); $("audio-file").focus();
  });
  input.addEventListener("timeupdate", () => { scheduleRangeStop(); drawTimeline(); });
  for (const event of ["playing", "seeked", "ratechange"]) input.addEventListener(event, scheduleRangeStop);
  input.addEventListener("seeking", () => {
    if (rangePlayback && info && (input.currentTime < history.current.start || input.currentTime >= history.current.end)) stopRangePlayback();
  });
  input.addEventListener("waiting", () => { window.clearTimeout(rangeTimer); rangeTimer = null; });
  for (const event of ["pause", "ended"]) input.addEventListener(event, () => stopRangePlayback(false));
  input.addEventListener("play", () => preview.pause());
  preview.addEventListener("play", () => { stopRangePlayback(); input.pause(); });
  for (const audio of [input, preview]) audio.addEventListener("error", () => {
    if (audio === input) stopRangePlayback();
    if (audio.getAttribute("src")) status(audio === input ? "この音声はブラウザで試聴できません。切り出し後の試聴も確認してください。" : "作成した音声をブラウザで再生できません。保存後、Windowsの再生ソフトで確認してください。", true);
  });
  window.addEventListener("beforeunload", event => { if (dirty()) { event.preventDefault(); event.returnValue = ""; } });
  window.addEventListener("blur", () => { if (dragging) { finishDrag(); sync(); } });
  window.addEventListener("pagehide", () => { generation++; runner.cancel(); releaseSource(); discardResult(); });
  window.addEventListener("pageshow", event => {
    if (event.persisted) { busy = false; file = info = history = null; saved = ""; sync(); status("音声を開き直してください。"); }
  });
  if (!window.Worker) { $("audio-file").disabled = true; status("このブラウザでは音声処理を起動できません。現行のMicrosoft Edgeをご利用ください。", true); }
  else sync();
})(window, document);
