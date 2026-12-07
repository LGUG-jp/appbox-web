(function (root, factory) {
  "use strict";
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.AudioEditWorker = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";
  class Runner {
    constructor(createWorker) { this.createWorker = createWorker; this.active = null; }
    run(type, payload, onProgress = () => {}) {
      if (this.active) return Promise.reject(new Error("処理中です。完了または中止してから操作してください。"));
      return new Promise((resolve, reject) => {
        let worker;
        try { worker = this.createWorker(); } catch (_) { reject(new Error("音声処理を起動できません。利用環境と配置を確認してください。")); return; }
        const job = { worker, reject: error => finish(false, error) };
        const finish = (ok, value) => {
          if (this.active !== job) return;
          clearTimeout(job.timeout); this.active = null;
          worker.onmessage = worker.onerror = worker.onmessageerror = null;
          worker.terminate();
          (ok ? resolve : reject)(value);
        };
        this.active = job;
        job.timeout = setTimeout(() => finish(false, new Error("処理が長時間完了しませんでした。短い音声・時間範囲でお試しください。")), type === "inspect" ? 10 * 60 * 1000 : 20 * 60 * 1000);
        worker.onmessage = event => {
          if (this.active !== job) return;
          const data = event.data || {};
          if (data.type === "done") finish(true, data);
          else if (data.type === "error") finish(false, new Error(String(data.message || "音声を処理できませんでした。").slice(0, 400)));
          else if (data.type === "progress" && Number.isFinite(data.progress)) onProgress(data.progress);
        };
        worker.onerror = () => finish(false, new Error("音声処理に失敗しました。ブラウザの対応状況やメモリ、処理用ファイルの配置を確認してください。"));
        worker.onmessageerror = () => finish(false, new Error("音声処理の結果を受け取れませんでした。"));
        try { worker.postMessage({ type, ...payload }); } catch (error) { finish(false, error); }
      });
    }
    cancel() {
      if (!this.active) return;
      this.active.reject(new DOMException("中止しました。", "AbortError"));
    }
  }
  return Object.freeze({ Runner });
});
