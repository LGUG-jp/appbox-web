import { EncodedPacketSink, EncodedVideoPacketSource, AudioSampleSink, AudioSampleSource }
  from "./vendor/mediabunny-1.66.1.mjs?v=19062c19";

// Only floating-point timestamp noise is tolerated; never snap a requested cut to a key frame.
const EPSILON = 1e-7;
const metadataOnly = { metadataOnly: true };
const verified = { verifyKeyPackets: true };

function bytesOf(value) {
  return ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength)
    : value instanceof ArrayBuffer ? new Uint8Array(value) : null;
}
// Recovery-point SEI can also be labelled "key". Require an actual IDR at a copy boundary.
export function isIdr(packet, config) {
  const description = bytesOf(config?.description);
  if (!description || description.length < 7 || description[0] !== 1) return false;
  const lengthBytes = (description[4] & 3) + 1, data = packet.data;
  let idr = false;
  for (let offset = 0; offset < data.length;) {
    if (offset + lengthBytes > data.length) return false;
    let length = 0;
    for (let i = 0; i < lengthBytes; i++) length = length * 256 + data[offset++];
    if (!length || offset + length > data.length) return false;
    const type = data[offset] & 31;
    if (type >= 1 && type <= 4) return false;
    if (type === 5) idr = true;
    offset += length;
  }
  return idr;
}

export async function planFastTrim(video, info, edit, checkAbort, onProgress = () => {}) {
  // Keep the existing pixel transform for rotation, non-square pixels and odd dimensions.
  if (info.rotation !== 0 || edit.crop.width !== info.width || edit.crop.height !== info.height
      || await video.getSquarePixelWidth() !== await video.getCodedWidth()
      || await video.getSquarePixelHeight() !== await video.getCodedHeight()) return null;
  checkAbort();
  const config = await video.getDecoderConfig(), sink = new EncodedPacketSink(video);
  const first = await sink.getKeyPacket(edit.start, verified);
  if (!first || Math.abs(first.timestamp - edit.start) > EPSILON || !isIdr(first, config)) return null;

  // Scan as far as the next independently decodable GOP. Stopping at the first PTS >= end
  // would silently lose B frames that occur later in decode order but belong before end.
  let stop = await sink.getKeyPacket(edit.end, verified);
  while (stop && (stop.timestamp < edit.end - EPSILON || !isIdr(stop, config))) {
    checkAbort();
    stop = await sink.getNextKeyPacket(stop, verified);
  }
  let packetCount = 0, packetBytes = 0, maxEnd = edit.start, previous = -Infinity;
  let excluded = false, reordered = false;
  for await (const packet of sink.packets(first, stop ?? undefined, metadataOnly)) {
    checkAbort();
    if (!Number.isFinite(packet.timestamp) || !Number.isFinite(packet.duration) || packet.duration <= 0
        || !Number.isSafeInteger(packet.byteLength) || packet.byteLength <= 0) return null;
    if (packet.timestamp < edit.start - EPSILON) return null;
    if (packet.timestamp >= edit.end - EPSILON) { excluded = true; continue; }
    if (excluded) return null; // A retained B frame would need an excluded future reference.
    if (packet.timestamp < previous - EPSILON) reordered = true;
    previous = packet.timestamp;
    maxEnd = Math.max(maxEnd, packet.timestamp + packet.duration);
    packetBytes += packet.byteLength; packetCount++;
    onProgress(Math.min(1, (maxEnd - edit.start) / edit.duration));
  }
  // Independently rounded audio/video clocks can differ by up to a millisecond at EOF.
  // Accept that padding only at the file's end, after retaining every remaining packet.
  // Keep the packet durations intact; never extend video to match a longer audio track,
  // relax an interior cut, or shorten a reordered video's last decode sample.
  const roundedFileEnd = !stop && !excluded && Math.abs(edit.end - info.duration) <= EPSILON
    && maxEnd < edit.end && edit.end - maxEnd <= 0.001 + EPSILON;
  if (!packetCount || (!roundedFileEnd
      && (maxEnd < edit.end - EPSILON || (reordered && Math.abs(maxEnd - edit.end) > EPSILON)))) return null;
  return { sink, first, stop, config, packetCount, packetBytes,
    // Allow for all per-sample MP4 tables and AAC re-encoding. ByteStore also enforces the hard limit.
    estimatedBytes: packetBytes + packetCount * 64 + 1048576
      + (info.audioCount ? Math.ceil(128000 * edit.duration / 8 * 1.25) + 1048576 : 0) };
}

export async function* videoPackets(plan, edit, checkAbort) {
  let count = 0;
  for await (const packet of plan.sink.packets(plan.first, plan.stop ?? undefined, verified)) {
    if (count === plan.packetCount) break;
    checkAbort(); count++;
    yield packet.clone({ type: packet.type === "key" && !isIdr(packet, plan.config) ? "delta" : packet.type,
      timestamp: Math.max(0, packet.timestamp - edit.start),
      duration: Math.min(packet.duration, edit.end - packet.timestamp), sideData: {} });
  }
  if (count !== plan.packetCount) throw new Error("映像の切り出し範囲を確認できませんでした。別の動画でお試しください。");
}

// Audio is still decoded and encoded, independently of the video copy decision. Trimming
// decoded samples avoids rounding the requested start to an AAC packet boundary.
export async function* trimmedAudio(sink, edit, checkAbort) {
  for await (let sample of sink.samples(edit.start, edit.end)) {
    try {
      checkAbort();
      const from = Math.max(0, Math.min(sample.numberOfFrames, Math.round((edit.start - sample.timestamp) * sample.sampleRate)));
      const to = Math.max(from, Math.min(sample.numberOfFrames, Math.round((edit.end - sample.timestamp) * sample.sampleRate)));
      if (from !== 0 || to !== sample.numberOfFrames) {
        const trimmed = sample.trim(from, to); sample.close(); sample = trimmed;
      }
      if (!sample.numberOfFrames) continue;
      sample.setTimestamp(Math.max(0, sample.timestamp - edit.start));
      yield sample;
    } finally { sample.close(); }
  }
}

export async function executeFastTrim(output, plan, audio, info, edit, checkAbort, onProgress, dependencies = {}) {
  const videoSource = new EncodedVideoPacketSource("avc");
  output.addVideoTrack(videoSource, { rotation: 0 });
  const tracks = [{ source: videoSource, iterator: videoPackets(plan, edit, checkAbort),
    meta: { decoderConfig: plan.config }, position: 0, count: 0 }];
  if (audio) {
    const source = (dependencies.createAudioSource || (options => new AudioSampleSource(options)))({ codec: "aac", bitrate: 128000,
      transform: { sampleRate: 48000, numberOfChannels: info.channels } });
    output.addAudioTrack(source);
    const sink = (dependencies.audioSinkFor || (track => new AudioSampleSink(track)))(audio);
    tracks.push({ source, iterator: trimmedAudio(sink, edit, checkAbort), position: 0, count: 0 });
  }
  return executeTracks(output, tracks, edit, checkAbort, onProgress);
}

export async function executeTracks(output, tracks, edit, checkAbort, onProgress) {
  let processingMs, finalizeMs;
  const started = performance.now();
  try {
    await output.start();
    for (const track of tracks) track.next = await track.iterator.next();
    while (tracks.some(track => !track.next.done)) {
      checkAbort();
      // Interleave the two tracks so a fast copy cannot queue the entire video behind audio encoding.
      const track = tracks.filter(track => !track.next.done)
        .reduce((a, b) => a.next.value.timestamp <= b.next.value.timestamp ? a : b);
      const sample = track.next.value;
      await track.source.add(sample, track.meta);
      track.count++;
      track.position = Math.max(track.position, sample.timestamp + sample.duration);
      onProgress(Math.min(...tracks.map(t => t.next.done ? edit.duration : t.position)) / edit.duration);
      track.next = await track.iterator.next();
    }
    if (tracks.some(track => !track.count)) throw new Error("映像または音声を保持して変換できません。対応するMP4か確認してください。");
    for (const track of tracks) track.source.close();
    processingMs = performance.now() - started;
    checkAbort();
    const finalizeStarted = performance.now();
    await output.finalize();
    finalizeMs = performance.now() - finalizeStarted;
    return { processingMs, finalizeMs };
  } finally {
    // return() also closes the currently yielded decoded audio sample on failures and abort.
    await Promise.allSettled(tracks.map(track => track.iterator.return?.()));
  }
}
