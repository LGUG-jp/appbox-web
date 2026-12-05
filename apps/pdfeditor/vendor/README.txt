この vendor フォルダはPDFかんたん編集のローカル実行資産です。

必須:
- pdf-lib.esm.js
- pdf.min.mjs
- pdf.worker.min.mjs
- wasm/openjpeg.wasm
- wasm/openjpeg_nowasm_fallback.js
  JPEG 2000 / JPXDecode画像をローカルで復号するOpenJPEG実行資産です。
- wasm/jbig2.wasm
- wasm/jbig2_nowasm_fallback.js
  JBIG2画像をローカルで復号する実行資産です。
  OpenJPEGとJBIG2は、WASMを使用できない環境ではJS版を使用します。
- wasm/qcms_bg.wasm
  PDF内のICCカラープロファイルをローカルで処理するqcms実行資産です。
- cmaps.bundle.json.gz
  PDF.jsで日本語等のCIDフォントを表示するためのCMap 239種を、
  配布ファイル数削減のため1ファイルへまとめてgzip圧縮したものです。

取得元・監査固定値:
- pdf-lib 1.17.1
  - 上流プロジェクト固定版: https://github.com/Hopding/pdf-lib/tree/v1.17.1
- PDF.js / pdf.worker / デコーダー一式 6.5.438
  - 配布物: https://registry.npmjs.org/pdfjs-dist/-/pdfjs-dist-6.5.438.tgz
  - 本体とWorkerは同梱の legacy/build、画像デコーダーは wasm から取得。
  - 上流タグ: https://github.com/mozilla/pdf.js/tree/v6.5.438
  - 上流コミット: 0a4153349dc473ba950fc17941c5ca7eda43c1de
- OpenJPEG（PDF.js同梱版）
  - https://github.com/mozilla/pdf.js/tree/v6.5.438/external/openjpeg
  - https://github.com/uclouvain/openjpeg/tree/8314119b067c0fc77834731168daaebd379fdb12
- JBIG2（PDF.js同梱版）
  - https://github.com/mozilla/pdf.js/tree/v6.5.438/external/jbig2
- qcms（PDF.js同梱版）
  - https://github.com/mozilla/pdf.js/tree/v6.5.438/external/qcms
- 実行資産のSHA-256はSHA256SUMS.txtを正本とします。
  PDF.jsと同梱資産の差し替え時は取得元・版・SHA-256・対応する
  ライセンス原文を同時に再確認してください。権利表示は ../THIRD_PARTY_LICENSES.txt を参照してください。

アプリ実行時に外部サイトへの通信は行いません。
CMapバンドルとデコーダーも同一オリジンからのみ読み込みます。
