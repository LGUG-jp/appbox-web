import { inspectVideo, exportVideo, inspectAddedAudio, previewAudio } from "./media-engine.mjs?v=c522e9f3";
let occupied = false;
self.onmessage = async ({ data }) => {
  if (occupied || !data || !["inspect", "inspect-audio", "preview-audio", "export"].includes(data.type)) return;
  occupied = true;
  const started = performance.now();
  try {
    const progress = progress => self.postMessage({ type: "progress", progress });
    const signal = new AbortController().signal;
    const result = data.type === "inspect" ? await inspectVideo(data.file)
      : data.type === "inspect-audio" ? await inspectAddedAudio(data.file, progress)
      : data.type === "preview-audio" ? await previewAudio(data.file, data.values, progress, signal)
      : await exportVideo(data.file, data.values, progress, signal);
    self.postMessage({ type: "done", result, elapsedMs: performance.now() - started });
  } catch (error) {
    self.postMessage({ type: "error", message: error instanceof Error ? error.message : "動画を処理できませんでした。" });
  }
};
