import { Input, Output, MP3, MP4, WAVE, BlobSource, StreamTarget, Mp3OutputFormat,
  Mp4OutputFormat, WavOutputFormat, EncodedPacketSink, EncodedAudioPacketSource, EncodedPacket } from "./vendor/mediabunny-1.66.1.mjs?v=19062c19";
import "./audio-core.js?v=6936f91e";
const core = globalThis.AudioEditCore;
const pcmBytes = Object.freeze({ "pcm-u8": 1, "pcm-s16": 2, "pcm-s24": 3, "pcm-s32": 4, "pcm-f32": 4 });
const abortIfNeeded = signal => { if (signal?.aborted) throw new DOMException("中止しました。", "AbortError"); };
const inputFor = file => { core.checkFile(file); return new Input({ formats: [MP3, MP4, WAVE], source: new BlobSource(file, { maxCacheSize: 4 * 1024 ** 2 }) }); };

export async function inspectInput(input, onProgress = () => {}, signal) {
  abortIfNeeded(signal);
  let tracks, videos, track, codec, sampleRate, channels, config, format;
  try {
    [tracks, videos, format] = await Promise.all([input.getAudioTracks(), input.getVideoTracks(), input.getFormat()]);
    if (tracks.length !== 1 || videos.length) throw new Error("音声1本のMP3・M4A・WAVを選んでください。映像・複数音声には対応していません。");
    track = tracks[0];
    [codec, sampleRate, channels, config] = await Promise.all([track.getCodec(), track.getSampleRate(), track.getNumberOfChannels(), track.getDecoderConfig()]);
  } catch (error) {
    if (error.message.startsWith("音声1本")) throw error;
    throw new Error("音声を読み込めませんでした。MP3・AACのM4A・非圧縮PCMのWAVを選んでください。");
  }
  const kind = format === MP3 && codec === "mp3" ? "mp3" : format === MP4 && codec === "aac" ? "m4a" : format === WAVE && pcmBytes[codec] ? "wav" : null;
  if (!kind || !config || !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000 || channels < 1 || channels > 2)
    throw new Error("8〜192kHz・モノラル／ステレオのMP3、AACのM4A、PCM WAVを選んでください。");
  let duration;
  if (kind === "mp3") {
    // Frame scanning gives exact CBR/VBR timing without trusting Xing/Info duration or decoding PCM.
    const sink = new EncodedPacketSink(track);
    let count = 0; duration = 0;
    for await (const packet of sink.packets(undefined, undefined, { metadataOnly: true })) {
      abortIfNeeded(signal); duration = packet.timestamp + packet.duration;
      if (duration > core.LIMITS.seconds + 0.001) throw new Error("4時間以内の音声を選んでください。");
      if (++count % 4096 === 0) onProgress(Math.min(0.99, duration / core.LIMITS.seconds));
    }
  } else duration = await track.computeDuration();
  abortIfNeeded(signal);
  const firstTimestamp = await track.getFirstTimestamp();
  if (!Number.isFinite(duration) || duration <= 0 || duration > core.LIMITS.seconds + 0.001 || Math.abs(firstTimestamp) > 1)
    throw new Error("4時間以内で、時刻情報を読み取れる音声を選んでください。");
  return { track, config, info: { kind, codec, duration, sampleRate, channels } };
}
export async function inspectAudio(file, onProgress, signal) {
  const input = inputFor(file);
  try { return (await inspectInput(input, onProgress, signal)).info; }
  finally { input.dispose(); }
}

export function trimPcm(packet, range, info) {
  const rate = info.sampleRate, block = pcmBytes[info.codec] * info.channels;
  const first = Math.max(0, Math.ceil((range.start - packet.timestamp) * rate - 1e-6));
  const last = Math.min(packet.data.byteLength / block, Math.floor((range.end - packet.timestamp) * rate + 1e-6));
  if (last <= first) return null;
  return new EncodedPacket(packet.data.subarray(first * block, last * block), "key", packet.timestamp + first / rate, (last - first) / rate);
}

export async function exportAudio(file, values, onProgress = () => {}, signal, options = {}) {
  const input = inputFor(file), store = new core.ByteStore(options.maximumBytes);
  let output;
  try {
    // MP3 indexing can take time, including when exporting; leave the cancellation route active throughout.
    const { track, config, info } = await inspectInput(input, p => onProgress(-Math.max(p, 0.001)), signal);
    const range = core.selection(info.duration, values.start, values.end);
    abortIfNeeded(signal);
    const sink = new EncodedPacketSink(track), source = new EncodedAudioPacketSource(info.codec);
    const type = { mp3: "audio/mpeg", m4a: "audio/mp4", wav: "audio/wav" }[info.kind];
    const format = info.kind === "mp3" ? new Mp3OutputFormat() : info.kind === "m4a" ? new Mp4OutputFormat({ fastStart: false }) : new WavOutputFormat();
    const target = new StreamTarget(new WritableStream({ write(chunk) { abortIfNeeded(signal); store.write(chunk); } }), { chunked: true, chunkSize: 1024 ** 2 });
    output = new Output({ format, target }); output.addAudioTrack(source);
    await output.start();
    let first = null, end = null, count = 0;
    const beginning = await sink.getPacket(range.start) || await sink.getFirstPacket();
    if (!beginning) throw new Error("指定範囲に保存できる音声がありません。");
    for await (const packet of sink.packets(beginning)) {
      abortIfNeeded(signal);
      if (packet.timestamp >= range.end - 1e-8) break;
      let kept = packet;
      if (info.kind === "wav") kept = trimPcm(packet, range, info);
      // Only whole compressed frames inside the selection; never include earlier reservoir/preroll frames.
      else if (packet.timestamp < range.start - 1e-8 || packet.timestamp + packet.duration > range.end + 1e-8) continue;
      if (!kept) continue;
      first ??= kept.timestamp; end = kept.timestamp + kept.duration;
      await source.add(kept.clone({ timestamp: kept.timestamp - first }), count++ === 0 ? { decoderConfig: config } : undefined);
      if (count % 32 === 0) onProgress(0.2 + 0.75 * (end - range.start) / (range.end - range.start));
    }
    if (!count) throw new Error("範囲が短すぎます。少し長い範囲を指定してください。");
    source.close(); await output.finalize(); abortIfNeeded(signal);
    const result = { blob: store.blob(type), kind: info.kind, start: first, end, duration: end - first, packets: count };
    onProgress(1); return result;
  } catch (error) {
    if (error.name === "AbortError" || /[ぁ-んァ-ヶ一-龯]/.test(error.message)) throw error;
    throw new Error("音声の作成に失敗しました。対応形式・空きメモリを確認し、短い範囲で再試行してください。");
  } finally {
    if (output && output.state !== "finalized") await output.cancel().catch(() => {});
    input.dispose(); store.clear();
  }
}
