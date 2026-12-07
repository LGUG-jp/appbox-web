import { Input, MP3, MP4, WAVE, BlobSource, EncodedPacketSink, AudioSampleSink, AudioSample,
  AudioSampleSource, VideoSampleSink, VideoSampleSource, EncodedVideoPacketSource }
  from "./vendor/mediabunny-1.66.1.mjs?v=19062c19";
import { videoPackets, executeTracks } from "./fast-trim.mjs?v=fd4a1ee4";
import "./audio-settings.js?v=3c01fb1c";
import { DownsampleFilter, FILTER_CONTEXT } from "./audio-filter.mjs?v=8b0f68d3";
const settings = globalThis.VideoAudioSettings;
const pcm = new Set(["pcm-u8", "pcm-s16", "pcm-s24", "pcm-s32", "pcm-f32"]);
export function audioInputFor(file) {
  settings.checkFile(file);
  return new Input({ formats: [MP3, MP4, WAVE], source: new BlobSource(file, { maxCacheSize: 4 * 1024 ** 2 }) });
}
export async function inspectAudioInput(input, checkAbort = () => {}, onProgress = () => {}) {
  let tracks, videos, format, track, codec, sampleRate, channels, duration;
  try {
    [tracks, videos, format] = await Promise.all([input.getAudioTracks(), input.getVideoTracks(), input.getFormat()]);
    if (tracks.length !== 1 || videos.length) throw new Error("音声1本のMP3・M4A・WAVを選んでください。映像や複数の音声には対応していません。");
    track = tracks[0];
    [codec, sampleRate, channels] = await Promise.all([track.getCodec(), track.getSampleRate(), track.getNumberOfChannels()]);
  } catch (error) {
    if (error.message.startsWith("音声1本")) throw error;
    throw new Error("音声を読み込めませんでした。MP3・AACのM4A・非圧縮PCMのWAVを選んでください。");
  }
  checkAbort();
  const kind = format === MP3 && codec === "mp3" ? "MP3" : format === MP4 && codec === "aac" ? "M4A" : format === WAVE && pcm.has(codec) ? "WAV" : null;
  if (!kind || !Number.isInteger(sampleRate) || sampleRate < 8000 || sampleRate > 192000 || ![1, 2].includes(channels))
    throw new Error("8〜192kHz・モノラル／ステレオのMP3、AACのM4A、PCM WAVに対応します。");
  if (kind === "MP3") {
    // Do not trust approximate MP3 headers; scan frame metadata without expanding the recording to PCM.
    duration = 0; let count = 0;
    for await (const packet of new EncodedPacketSink(track).packets(undefined, undefined, { metadataOnly: true })) {
      checkAbort(); duration = Math.max(duration, packet.timestamp + packet.duration);
      if (!Number.isFinite(duration) || duration > 14400 + 1e-6) throw new Error("追加する音声は4時間以内を選んでください。");
      if (++count % 4096 === 0) onProgress(Math.min(0.99, duration / 14400));
    }
  } else duration = await track.computeDuration();
  checkAbort();
  if (!Number.isFinite(duration) || duration <= 0 || duration > 14400 + 1e-6 || Math.abs(await track.getFirstTimestamp()) > 1)
    throw new Error("4時間以内で、時刻情報を読み取れる音声を選んでください。");
  return { track, info: { kind, codec, sampleRate, channels, duration } };
}
export async function inspectAddedAudio(file, onProgress = () => {}) {
  const input = audioInputFor(file);
  try { return (await inspectAudioInput(input, () => {}, onProgress)).info; }
  finally { input.dispose(); }
}

// Keep only the packets around the current time, with a short FIR context for
// downsampling. Timestamps determine placement and gaps across packet boundaries.
class PcmCursor {
  constructor(sink, start, end, checkAbort, rate) {
    const padding = rate > settings.RATE ? FILTER_CONTEXT : 0;
    this.iterator = sink.samples(Math.max(0, start - padding), end + padding); this.checkAbort = checkAbort;
    this.blocks = []; this.filter = null; this.lastEnd = -Infinity; this.finished = false; this.used = false;
  }
  async read() {
    this.checkAbort();
    const item = await this.iterator.next();
    if (item.done) { this.finished = true; return null; }
    const sample = item.value;
    try {
      const { timestamp, sampleRate: rate, numberOfFrames: frames, numberOfChannels: channels } = sample;
      if (!Number.isFinite(timestamp) || !Number.isInteger(rate) || rate < 8000 || rate > 192000
          || ![1, 2].includes(channels) || !Number.isInteger(frames) || frames <= 0 || frames > rate * 2
          || timestamp < this.lastEnd - 2 / rate)
        throw new Error("音声の時刻情報または音声データを処理できません。別の音声でお試しください。");
      const planes = Array.from({ length: channels }, (_, planeIndex) => {
        const data = new Float32Array(frames); sample.copyTo(data, { planeIndex, format: "f32-planar" });
        for (let i = 0; i < frames; i++) {
          if (!Number.isFinite(data[i])) throw new Error("音声に処理できない値が含まれています。");
          data[i] = Math.max(-1, Math.min(1, data[i]));
        }
        return data;
      });
      this.lastEnd = timestamp + frames / rate;
      return { timestamp, end: this.lastEnd, rate, frames, planes };
    } finally { sample.close(); }
  }
  async fill(data, frame, count, sourceStart, offset, sourceEnd, gain) {
    if (!gain) return;
    for (let i = 0; i < count; i++) {
      const elapsed = (frame + i) / settings.RATE - offset;
      const time = sourceStart + elapsed;
      if (elapsed < -1e-9 || time >= sourceEnd - 1e-9) continue;
      while (this.blocks[0]?.end <= time - FILTER_CONTEXT) this.blocks.shift();
      while (!this.finished && (!this.blocks.length || this.blocks.at(-1).end <= time + FILTER_CONTEXT)) {
        const block = await this.read();
        if (!block) break;
        this.blocks.push(block);
        while (this.blocks[0]?.end <= time - FILTER_CONTEXT) this.blocks.shift();
        if (this.blocks.length > 1024) throw new Error("音声の時刻情報を処理できません。");
      }
      const blockIndex = this.blocks.findIndex(block => time >= block.timestamp - 1e-9 && time < block.end - 1e-9);
      if (blockIndex < 0) continue;
      const sample = this.blocks[blockIndex];
      this.used = true;
      const position = Math.max(0, (time - sample.timestamp) * sample.rate);
      if (sample.rate > settings.RATE) {
        if (this.filter?.rate !== sample.rate) this.filter = new DownsampleFilter(sample.rate);
        this.filter.add(data, 2 * i, this.blocks, sample, position, gain);
        continue;
      }
      const index = Math.min(sample.frames - 1, Math.floor(position)), fraction = position - index;
      const next = this.blocks[blockIndex + 1];
      for (let channel = 0; channel < 2; channel++) {
        const plane = sample.planes[Math.min(channel, sample.planes.length - 1)];
        const a = plane[index];
        const adjacent = next && Math.abs(next.timestamp - sample.end) < 2 / sample.rate;
        const b = index + 1 < sample.frames ? plane[index + 1]
          : adjacent ? next.planes[Math.min(channel, next.planes.length - 1)][0] : a;
        data[2 * i + channel] += (a + (b - a) * fraction) * gain;
      }
    }
  }
  async close() { this.blocks = []; this.filter = null; await this.iterator.return?.(); }
}
export async function* mixedAudio(original, added, edit, mix, checkAbort, dependencies = {}) {
  const sinkFor = dependencies.audioSinkFor || (track => new AudioSampleSink(track));
  const cursors = [];
  try {
    if (original && mix.originalGain) cursors.push({ cursor: new PcmCursor(sinkFor(original), edit.start, edit.end, checkAbort, await original.getSampleRate()),
      start: edit.start, end: edit.end, offset: 0, gain: mix.originalGain });
    if (mix.addedGain) cursors.push({ cursor: new PcmCursor(sinkFor(added), mix.start, mix.end, checkAbort, await added.getSampleRate()),
      start: mix.start, end: mix.end, offset: mix.offset, gain: mix.addedGain, required: true });
    for (let frame = 0; frame < mix.frames; frame += settings.BLOCK) {
      checkAbort(); const count = Math.min(settings.BLOCK, mix.frames - frame), data = new Float32Array(count * 2);
      for (const source of cursors) await source.cursor.fill(data, frame, count, source.start, source.offset, source.end, source.gain);
      const sample = new AudioSample({ data, format: "f32", sampleRate: settings.RATE, numberOfChannels: 2, timestamp: frame / settings.RATE });
      try { yield sample; } finally { sample.close(); }
    }
    if (cursors.some(source => source.required && !source.cursor.used)) throw new Error("指定範囲の音声を読み取れませんでした。音声の使用範囲を確認してください。");
  } finally { await Promise.allSettled(cursors.map(source => source.cursor.close())); }
}

export async function* trimmedVideo(sink, edit, checkAbort) {
  for await (const sample of sink.samples(edit.start, edit.end)) {
    try {
      checkAbort();
      const start = Math.max(edit.start, sample.timestamp), end = Math.min(edit.end, sample.timestamp + sample.duration);
      if (end <= start) continue;
      sample.setTimestamp(start - edit.start); sample.setDuration(end - start);
      yield sample;
    } finally { sample.close(); }
  }
}
export function overlayVideoOptions(edit) {
  // Bake the sample's own rotation and square-pixel display size into the new frame.
  return { codec: "avc", bitrate: edit.bitrate, sizeChangeBehavior: "passThrough",
    transform: { width: edit.crop.width, height: edit.crop.height, crop: edit.crop, rotate: 0, fit: "fill", force: true } };
}
export async function executeAudioEdit(output, video, plan, original, added, edit, mix, checkAbort, onProgress, dependencies = {}) {
  const tracks = [];
  if (video) {
    const source = plan ? new EncodedVideoPacketSource("avc")
      : (dependencies.createVideoSource || (options => new VideoSampleSource(options)))(overlayVideoOptions(edit));
    const iterator = plan ? videoPackets(plan, edit, checkAbort)
      : trimmedVideo((dependencies.videoSinkFor || (track => new VideoSampleSink(track)))(video), edit, checkAbort);
    output.addVideoTrack(source, { rotation: 0 });
    tracks.push({ source, iterator, meta: plan ? { decoderConfig: plan.config } : undefined, position: 0, count: 0 });
  }
  const source = (dependencies.createAudioSource || (options => new AudioSampleSource(options)))({ codec: "aac", bitrate: 128000 });
  output.addAudioTrack(source);
  tracks.push({ source, iterator: mixedAudio(original, added, edit, mix, checkAbort, dependencies), position: 0, count: 0 });
  return executeTracks(output, tracks, edit, checkAbort, onProgress);
}
