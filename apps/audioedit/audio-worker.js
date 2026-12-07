import { inspectAudio, exportAudio } from "./media-engine.mjs?v=93f504fc";
self.onmessage = async event => {
  const { type, file, range } = event.data;
  const progress = value => self.postMessage({ type: "progress", progress: value });
  try {
    if (type === "inspect") self.postMessage({ type: "done", info: await inspectAudio(file, progress) });
    else if (type === "export") self.postMessage({ type: "done", result: await exportAudio(file, range, progress) });
    else throw new Error("未対応の処理です。");
  } catch (error) {
    self.postMessage({ type: "error", message: error.message });
  }
};
