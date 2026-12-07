(() => {
  "use strict";

  const MAX_DIMENSION = 8192;
  const MAX_PIXELS = 60000000;
  // 9,000 × 8,000 の原寸復号を Edge で検証。縮小時もデコーダーの原寸展開を見込む。
  const MAX_INPUT_DIMENSION = 9000;
  const MAX_INPUT_PIXELS = 72000000;
  const invalid = () => new Error("画像のデータが不正か、途中で切れています。");

  function rotationSwapsAxes(view,start,end){
    if(end-start < 8) return null;
    const order = view.getUint16(start);
    if(order !== 0x4949 && order !== 0x4d4d) return null;
    const le = order === 0x4949;
    if(view.getUint16(start+2,le) !== 42) return null;
    const directory = start+view.getUint32(start+4,le);
    if(directory < start+8 || directory+2 > end) return null;
    const count = view.getUint16(directory,le);
    if(directory+2+count*12 > end) return null;
    for(let pos=directory+2; pos<directory+2+count*12; pos+=12){
      if(view.getUint16(pos,le) !== 0x0112) continue;
      if(view.getUint16(pos+2,le) !== 3 || view.getUint32(pos+4,le) !== 1) return null;
      const orientation = view.getUint16(pos+8,le);
      return orientation >= 1 && orientation <= 8 ? orientation >= 5 : null;
    }
    return null;
  }

  /*
   * PNGのチャンクを先頭から順に検査する。アニメーション（acTL）を拒否し、
   * 画像データ（IDAT）の後に終端（IEND）があることを求める。向き（eXIf）で縦横が入れ替わるかを返す。
   * 通常の取込みと作業ファイル内のPNGで、同じ検査を使う。
   * 作業ファイル内のPNG（strict）は、アプリが保存する形だけを受け付ける。終端（IEND）が資産の末尾にあり、
   * 向きの指定（eXIf）を含まないことも求める（アプリはeXIfを書かない。ブラウザーが向きを適用して見た目が変わるのを防ぐ）。
   */
  function scanPng(bytes,view,strict=false){
    let swap = null, data = false;
    for(let i=8;i+12<=bytes.length;){
      const length = view.getUint32(i), type = view.getUint32(i+4), end = i+8+length;
      if(end+4 > bytes.length) throw invalid();
      if(type === 0x6163544c) throw new Error("アニメーション画像は読み込めません。"); // acTL
      if(type === 0x65584966){ // eXIf
        if(strict) throw invalid();
        swap ??= rotationSwapsAxes(view,i+8,end);
      }
      if(type === 0x49444154 && length) data = true; // IDAT
      if(type === 0x49454e44){ // IEND
        // 作業ファイルでは、終端は空で、画像データの後、資産の末尾にだけ置ける。
        if(strict && (length !== 0 || !data || end+4 !== bytes.length)) throw invalid();
        if(length === 0 && data) return swap === true;
      }
      i = end+4;
    }
    throw invalid();
  }

  function swapsAxes(bytes,mime){
    const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    let swap = null;
    const exifStart = (start,end) => end-start >= 6 && view.getUint32(start) === 0x45786966 && view.getUint16(start+4) === 0 ? start+6 : start;
    if(mime === "image/jpeg"){
      // SOF supplies dimensions, but APP1 may appear on either side of it.
      for(let i=2;i<bytes.length;){
        if(bytes[i++] !== 0xff) throw invalid();
        while(bytes[i] === 0xff) i++;
        const marker = bytes[i++];
        if(marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
        if(i+2 > bytes.length) throw invalid();
        const length = view.getUint16(i), end = i+length;
        if(length < 2 || end > bytes.length) throw invalid();
        if(marker === 0xda){
          for(let j=bytes.length-2;j>=end;j--){
            if(bytes[j] === 0xff && bytes[j+1] === 0xd9) return swap === true;
          }
          throw invalid();
        }
        const start = exifStart(i+2,end);
        if(marker === 0xe1 && start !== i+2) swap ??= rotationSwapsAxes(view,start,end);
        i = end;
      }
      throw invalid();
    }
    if(mime === "image/png") return scanPng(bytes,view);
    // Simple WebP only had its first chunk checked by the shared guard.
    for(let i=12;i<bytes.length;){
      if(i+8 > bytes.length) throw invalid();
      const length = view.getUint32(i+4,true), start = i+8, end = start+length;
      if(end+(length&1) > bytes.length) throw invalid();
      if(view.getUint32(i) === 0x45584946) swap ??= rotationSwapsAxes(view,exifStart(start,end),end); // EXIF
      i = end+(length&1);
    }
    return swap === true;
  }

  function planDimensions(width,height){
    if(width > MAX_INPUT_DIMENSION || height > MAX_INPUT_DIMENSION || width*height > MAX_INPUT_PIXELS){
      const error = new Error("入力上限（各辺9,000px・7,200万画素）を超える画像は読み込めません。");
      error.inputLimit = true;
      throw error;
    }
    const edge = width > MAX_DIMENSION || height > MAX_DIMENSION;
    const area = width*height > MAX_PIXELS;
    const ratio = Math.min(1,MAX_DIMENSION/width,MAX_DIMENSION/height,Math.sqrt(MAX_PIXELS/(width*height)));
    const targetWidth = Math.max(1,Math.floor(width*ratio));
    const targetHeight = Math.max(1,Math.floor(height*ratio));
    if(targetWidth > MAX_DIMENSION || targetHeight > MAX_DIMENSION || targetWidth*targetHeight > MAX_PIXELS) throw invalid();
    return {sourceWidth:width,sourceHeight:height,width:targetWidth,height:targetHeight,edge,area,reduced:edge || area};
  }

  async function inspect(file){
    const bytes = new Uint8Array(await file.arrayBuffer());
    const {width,height,mime} = safeImage.dimensions(bytes);
    const plan = planDimensions(width,height);
    if(swapsAxes(bytes,mime)){
      [plan.width,plan.height] = [plan.height,plan.width];
      [plan.sourceWidth,plan.sourceHeight] = [plan.sourceHeight,plan.sourceWidth];
    }
    return plan;
  }

  /*
   * 作業ファイル内のPNG資産を検査する。実ヘッダーの寸法に加え、通常の取込みと同じ
   * 静止画・終端の検査を行う。アプリが書き出す資産には向きの指定がないため、
   * 縦横を入れ替える向き（eXIf）を含むものは、宣言した寸法と食い違うので拒否する。
   */
  async function inspectProjectPng(blob){
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const header = safeImage.dimensions(bytes);
    if(header.mime !== "image/png") throw invalid();
    scanPng(bytes,new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),true);
    return header;
  }

  const isModule = typeof module === "object" && module.exports;
  const safeImage = isModule ? require("../../assets/appbox-safe-image.js") : window.AppBoxSafeImage;
  const api = Object.freeze({inspect,inspectProjectPng,MAX_DIMENSION,MAX_PIXELS});
  if(isModule) module.exports = api;
  else window.AppBoxImageInput = api;
})();
