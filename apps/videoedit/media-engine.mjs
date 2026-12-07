import { Input, Output, MP4, BlobSource, StreamTarget, Mp4OutputFormat, Conversion,
  canEncodeVideo, canEncodeAudio } from "./vendor/mediabunny-1.66.1.mjs?v=19062c19";
import { planFastTrim, executeFastTrim } from "./fast-trim.mjs?v=fd4a1ee4";
import "./video-core.js?v=92807b21";
import { audioInputFor, inspectAudioInput, executeAudioEdit } from "./audio-mix.mjs?v=60713ac6";
export { inspectAddedAudio } from "./audio-mix.mjs?v=60713ac6";
const core = globalThis.VideoEditCore, audioSettings = globalThis.VideoAudioSettings;

function inputFor(file) {
  core.checkFile(file);
  return new Input({ formats: [MP4], source: new BlobSource(file, { maxCacheSize: 4 * 1024 ** 2 }) });
}
export async function inspectInput(input) {
  let info, video, audio;
  try {
    const [primaryVideo, primaryAudio, videos, audios] = await Promise.all([
      input.getPrimaryVideoTrack(), input.getPrimaryAudioTrack(), input.getVideoTracks(), input.getAudioTracks()]);
    video = primaryVideo; audio = primaryAudio;
    if (video) info = { width: await video.getDisplayWidth(), height: await video.getDisplayHeight(),
      duration: await input.computeDuration(), videoCodec: await video.getCodec(),
      audioCodec: audio ? await audio.getCodec() : null, channels: audio ? await audio.getNumberOfChannels() : 0,
      videoCount: videos.length, audioCount: audios.length, rotation: await video.getRotation() };
  } catch (_) { throw new Error("対応するMP4として読み込めませんでした。H.264映像・AAC音声のMP4を選んでください。"); }
  if (!video) throw new Error("映像を含むMP4を選んでください。");
  core.checkMedia(info);
  return { info, video, audio };
}
export async function inspectVideo(file) {
  const input = inputFor(file);
  try { return (await inspectInput(input)).info; }
  finally { input.dispose(); }
}
export function conversionOptions(input, output, info, edit) {
  const fullFrame = edit.crop.left === 0 && edit.crop.top === 0
    && edit.crop.width === info.width && edit.crop.height === info.height;
  return { input, output, tracks: "primary", trim: { start: edit.start, end: edit.end }, tags: {}, showWarnings: false,
    video: { codec: "avc", bitrate: edit.bitrate, forceTranscode: true, allowRotationMetadata: false,
      ...(fullFrame ? {} : { crop: edit.crop }), width: edit.crop.width, height: edit.crop.height, fit: "fill" },
    audio: info.audioCount ? { codec: "aac", bitrate: 128000, sampleRate: 48000, numberOfChannels: info.channels, forceTranscode: true } : { discard: true } };
}
// dependency injection is limited to the media adapter so tests can verify lifecycle without a browser.
export async function exportVideo(file, values, onProgress, signal, dependencies = {}) {
  const input = (dependencies.inputFor || inputFor)(file), store = new core.ByteStore();
  const started = performance.now();
  let output, conversion, addedInput;
  const checkAbort = () => { if (signal.aborted) throw new DOMException("中止しました。", "AbortError"); };
  let reportedProgress = 0;
  const report = progress => {
    checkAbort();
    const next = Math.max(0, Math.min(0.99, progress));
    // A metadata/copy pass can process thousands of packets per second. Bound Worker messages.
    if (Math.floor(next * 1000) <= Math.floor(reportedProgress * 1000)) return;
    reportedProgress = next; onProgress(next);
  };
  try {
    const { info, video, audio } = await inspectInput(input);
    let added, mix;
    const edit = core.selection(info, values);
    if (values.audio) {
      addedInput = (dependencies.audioInputFor || audioInputFor)(values.audio.file);
      added = await inspectAudioInput(addedInput, checkAbort);
      mix = audioSettings.selection(edit.duration, added.info, values.audio, !!audio);
      if (!info.audioCount) edit.estimatedBytes += Math.ceil(128000 * edit.duration / 8 * 1.25) + 1048576;
    }
    const outputInfo = mix ? { ...info, audioCount: 1, channels: 2 } : info;
    checkAbort();
    let plan = values.cropEnabled ? null : await (dependencies.planFastTrim || planFastTrim)(video, outputInfo, edit, checkAbort,
      progress => report(Math.max(0, Math.min(0.1, progress * 0.1))));
    if (plan?.estimatedBytes > core.LIMITS.outputBytes) plan = null;
    if (!plan && edit.estimatedBytes > core.LIMITS.outputBytes) throw new Error("出力が大きくなる見込みです。128MB以内となる短い時間範囲を指定してください。");
    checkAbort();
    if (!plan && !await video.canDecode()) throw new Error("この端末では元動画のH.264映像を読み取れません。別の対応端末でお試しください。");
    if (audio && (!mix || mix.originalGain) && !await audio.canDecode()) throw new Error("この端末では元動画のAAC音声を読み取れません。別の対応端末でお試しください。");
    if (added && mix.addedGain && !await added.track.canDecode()) throw new Error("この端末では追加した音声を読み取れません。別の形式の音声でお試しください。");
    const encodableVideo = !!plan || await (dependencies.canEncodeVideo || canEncodeVideo)("avc", { width: edit.crop.width, height: edit.crop.height, bitrate: edit.bitrate });
    if (!encodableVideo) throw new Error("現在の出力寸法（" + edit.crop.width + " × " + edit.crop.height + " px）ではH.264を書き出せません。切り抜く範囲を広げるか、別の対応端末でお試しください。");
    const encodableAudio = (!audio && !mix) || await (dependencies.canEncodeAudio || canEncodeAudio)("aac", { sampleRate: 48000, numberOfChannels: outputInfo.channels, bitrate: 128000 });
    if (!encodableAudio) throw new Error("この端末ではAAC音声を書き出せません。別の対応端末でお試しください。");
    checkAbort();
    const target = new StreamTarget(new WritableStream({ write: chunk => { checkAbort(); store.write(chunk); } }), { chunked: true, chunkSize: 1048576 });
    // Use regular MP4 duration/sample tables for desktop-player compatibility.
    // Keep media streaming into the bounded store; finalize patches mdat and appends moov.
    output = (dependencies.createOutput || (options => new Output(options)))({ format: new Mp4OutputFormat({ fastStart: false }), target });
    const analysisMs = performance.now() - started;
    let phases;
    if (mix) {
      phases = await executeAudioEdit(output, video, plan, audio, added.track, edit, mix, checkAbort,
        progress => report(0.1 + progress * 0.89), dependencies);
    } else if (plan) {
      phases = await executeFastTrim(output, plan, audio, info, edit, checkAbort,
        progress => report(0.1 + progress * 0.89), dependencies);
    } else {
      const processingStarted = performance.now();
      conversion = await (dependencies.initConversion || Conversion.init)(conversionOptions(input, output, info, edit));
      checkAbort();
      if (!conversion.isValid || conversion.discardedTracks.some(t => t.reason !== "discarded_by_user"))
        throw new Error("映像または音声を保持して変換できません。対応するMP4か確認してください。");
      conversion.onProgress = report;
      await conversion.execute();
      // Conversion includes MP4 finalization; do not present a guessed phase split.
      phases = { processingMs: performance.now() - processingStarted };
    }
    checkAbort();
    return { blob: store.blob(), width: edit.crop.width, height: edit.crop.height, selectedDuration: edit.duration,
      exportMode: plan ? "video-copy" : "transcode", timings: { analysisMs, ...phases } };
  } finally {
    // Terminating the dedicated Worker also releases codec/temporary memory on cancel or unexpected failure.
    if (conversion && conversion.output?.state !== "finalized") await conversion.cancel().catch(() => {});
    else if (output && output.state !== "finalized") await output.cancel().catch(() => {});
    addedInput?.dispose(); input.dispose(); store.clear();
  }
}

// Prepare only the mixed audio for preview; the original video remains the picture source.
// The same PCM generator and AAC settings are used by the final MP4 export.
export async function previewAudio(file, values, onProgress, signal, dependencies = {}) {
  const input = (dependencies.inputFor || inputFor)(file), store = new core.ByteStore();
  let addedInput, output;
  const checkAbort = () => { if (signal.aborted) throw new DOMException("中止しました。", "AbortError"); };
  try {
    const { info, audio } = await inspectInput(input), edit = core.selection(info, { ...values, cropEnabled: false });
    if (!values.audio) throw new Error("追加する音声を選んでください。");
    addedInput = (dependencies.audioInputFor || audioInputFor)(values.audio.file);
    const added = await inspectAudioInput(addedInput, checkAbort);
    const mix = audioSettings.selection(edit.duration, added.info, values.audio, !!audio);
    if (Math.ceil(128000 * edit.duration / 8 * 1.25) + 1048576 > core.LIMITS.outputBytes)
      throw new Error("試聴用の音声が大きくなります。動画の時間範囲を短くしてください。");
    if ((audio && mix.originalGain && !await audio.canDecode()) || (mix.addedGain && !await added.track.canDecode()))
      throw new Error("この端末では音声を読み取れません。別の形式の音声でお試しください。");
    if (!await (dependencies.canEncodeAudio || canEncodeAudio)("aac", { sampleRate: 48000, numberOfChannels: 2, bitrate: 128000 }))
      throw new Error("この端末ではAAC音声を書き出せません。別の対応端末でお試しください。");
    checkAbort();
    const target = new StreamTarget(new WritableStream({ write: chunk => { checkAbort(); store.write(chunk); } }), { chunked: true, chunkSize: 1048576 });
    output = (dependencies.createOutput || (options => new Output(options)))({ format: new Mp4OutputFormat({ fastStart: false }), target });
    await executeAudioEdit(output, null, null, audio, added.track, edit, mix, checkAbort, onProgress, dependencies);
    checkAbort();
    return { blob: store.blob().slice(0, store.size, "audio/mp4"), selectedDuration: edit.duration };
  } finally {
    if (output && output.state !== "finalized") await output.cancel().catch(() => {});
    addedInput?.dispose(); input.dispose(); store.clear();
  }
}
