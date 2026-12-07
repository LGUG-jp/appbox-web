(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.VideoAudioSettings = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  const RATE = 48000, BLOCK = 2048;
  const fail = (message, fields) => { throw Object.assign(new Error(message), { fields }); };
  function checkFile(file) {
    if (!file || !Number.isFinite(file.size) || file.size <= 0) throw new Error("空の音声は読み込めません。");
    if (file.size > 1024 ** 3) throw new Error("追加する音声は1GB以下を選んでください。");
  }
  function selection(duration, audioInfo, values, hasOriginal) {
    if (!audioInfo || !Number.isFinite(audioInfo.duration) || audioInfo.duration <= 0 || audioInfo.duration > 14400)
      fail("4時間以内で再生時間を確認できる音声を選んでください。", []);
    const fields = [];
    for (const key of ["start", "end", "offset", "originalVolume", "addedVolume"])
      if (typeof values?.[key] !== "number" || !Number.isFinite(values[key])) fields.push(key);
    if (fields.length) fail("音声の範囲・追加位置・音量を数値で入力してください。", fields);
    if (values.start < 0 || values.end > audioInfo.duration + 1e-6 || values.end <= values.start)
      fail("音声の範囲を「0 ≦ 開始 ＜ 終了 ≦ 音声の長さ」で指定してください。", ["start", "end"]);
    if (!Number.isFinite(duration) || duration <= 0 || values.offset < 0 || values.offset >= duration)
      fail("音声の追加位置を、切り出し後の動画の長さより前に指定してください。", ["offset"]);
    for (const key of ["originalVolume", "addedVolume"])
      if (values[key] < 0 || values[key] > 100) fail("音量は0〜100%で指定してください。", [key]);
    if (!["mix", "replace"].includes(values.mode)) fail("元の音声に重ねるか、置き換えるかを選んでください。", ["mode"]);
    const original = hasOriginal && values.mode === "mix" ? values.originalVolume / 100 : 0;
    const added = values.addedVolume / 100, divisor = Math.max(1, original + added);
    const length = Math.min(values.end - values.start, duration - values.offset);
    if (length < 1 / RATE) fail("音声の使用範囲をもう少し長くしてください。", ["start", "end", "offset"]);
    return { start: values.start, end: values.start + length, offset: values.offset,
      duration, originalGain: original / divisor, addedGain: added / divisor, normalized: divisor > 1,
      channels: 2, sampleRate: RATE, frames: Math.ceil(duration * RATE - 1e-6) };
  }
  return Object.freeze({ RATE, BLOCK, checkFile, selection });
});
