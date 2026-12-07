(function(root,factory){
  const api = factory();
  if(typeof module === "object" && module.exports) module.exports = api;
  else root.AppBoxImageAnnotation = api;
})(typeof globalThis === "object" ? globalThis : this,function(){
  "use strict";

  const TEXT_OUTLINE_WIDTH = 6;
  const SHAPE_OUTLINE_EXTRA = 8;
  const DEFAULT_LINE_SPACING = 1.32;
  const safeLineSpacing = value => Number.isFinite(value) && value >= 1 && value <= 3 ? value : DEFAULT_LINE_SPACING;
  const TEXT_ALIGNS = Object.freeze(["left","center","right"]);
  const safeTextAlign = value => TEXT_ALIGNS.includes(value) ? value : "left";
  const textLineOffset = (width,lineWidth,align) => (width-lineWidth)*(align === "center" ? .5 : align === "right" ? 1 : 0);
  const WRITING_MODES = Object.freeze(["horizontal","vertical"]);
  const safeWritingMode = value => WRITING_MODES.includes(value) ? value : "horizontal";
  const isVerticalWriting = layer => safeWritingMode(layer?.writingMode) === "vertical";

  // PDFかんたん編集と同じ端末内フォントを使用する。Webフォント通信は行わない。
  const FONT_STACKS = Object.freeze({
    "biz-udgothic":'"BIZ UDGothic","BIZ UDゴシック","Yu Gothic UI","Meiryo",sans-serif',
    "biz-udpgothic":'"BIZ UDPGothic","BIZ UDPゴシック","Yu Gothic UI","Meiryo",sans-serif',
    "yu-gothic":'"Yu Gothic","游ゴシック","Yu Gothic UI","Meiryo",sans-serif',
    "yu-gothic-ui":'"Yu Gothic UI","游ゴシック UI","Yu Gothic","Meiryo",sans-serif',
    meiryo:'"Meiryo","メイリオ","Yu Gothic UI",sans-serif',
    "ms-gothic":'"MS Gothic","ＭＳ ゴシック","Meiryo",monospace',
    "ms-pgothic":'"MS PGothic","ＭＳ Ｐゴシック","Meiryo",sans-serif',
    "ms-mincho":'"MS Mincho","ＭＳ 明朝","Yu Mincho",serif',
    "ms-pmincho":'"MS PMincho","ＭＳ Ｐ明朝","Yu Mincho",serif',
    "segoe-ui":'"Segoe UI","Yu Gothic UI","Meiryo",sans-serif',
    arial:'"Arial","Yu Gothic UI","Meiryo",sans-serif',
    "times-new-roman":'"Times New Roman","Yu Mincho","MS PMincho",serif'
  });
  const DEFAULT_FONT_FAMILY = "yu-gothic-ui";
  const safeFontFamily = key => Object.hasOwn(FONT_STACKS,key) ? key : DEFAULT_FONT_FAMILY;
  const fontStackFor = key => FONT_STACKS[safeFontFamily(key)];
  const fontFor = layer => `${layer.bold === false ? "400" : "700"} ${layer.fontSize}px ${layer.fontFamily ? fontStackFor(layer.fontFamily) : "sans-serif"}`;

  function textSegments(text){
    if(typeof Intl !== "undefined" && typeof Intl.Segmenter === "function"){
      return [...new Intl.Segmenter("ja",{granularity:"grapheme"}).segment(text)].map(part => part.segment);
    }
    return Array.from(text);
  }

  const TOP_RIGHT_PUNCTUATION = new Set(["、","。","，","．"]);
  const ROTATED_CJK_SYMBOLS = new Set([
    "ー","〜","～","—","―","‐","‑","‒","–","−","－","＝","─","━","│","┃",
    "…","‥","「","」","『","』","（","）","［","］","｛","｝","【","】",
    "〈","〉","《","》","〔","〕","〖","〗","〘","〙","〚","〛","≪","≫","＜","＞"
  ]);
  const UPRIGHT_LATIN_SYMBOLS = new Set(["×","÷","±","°","§","¶"]);

  function verticalGlyphSpec(context,character,fontSize){
    if(character === " " || character === "\u00A0"){
      return {type:"space",rotated:true,dx:0,dy:0,advance:Math.max(0,context.measureText(character).width)};
    }
    if(character === "\u3000"){
      return {type:"space",rotated:false,dx:0,dy:0,advance:fontSize};
    }
    if(TOP_RIGHT_PUNCTUATION.has(character)){
      return {type:"punctuation",rotated:false,dx:fontSize*.48,dy:-fontSize*.48,advance:fontSize};
    }
    if(ROTATED_CJK_SYMBOLS.has(character)){
      return {type:"glyph",rotated:true,dx:0,dy:0,advance:fontSize};
    }
    if(!UPRIGHT_LATIN_SYMBOLS.has(character) && /^[\u0021-\u007E\u00A1-\u024F\uFF61-\uFF9F]/.test(character)){
      return {type:"glyph",rotated:true,dx:0,dy:0,advance:Math.max(0,context.measureText(character).width)};
    }
    return {type:"glyph",rotated:false,dx:0,dy:0,advance:fontSize};
  }

  function verticalFontMetrics(context,fontSize){
    const metrics = context.measureText("Ｍgj");
    const ascent = Number.isFinite(metrics.fontBoundingBoxAscent) && metrics.fontBoundingBoxAscent > 0
      ? metrics.fontBoundingBoxAscent : fontSize*.8;
    const descent = Number.isFinite(metrics.fontBoundingBoxDescent) && metrics.fontBoundingBoxDescent >= 0
      ? metrics.fontBoundingBoxDescent : fontSize*.2;
    return {ascent,descent};
  }

  function tabbedTextRuns(context,text){
    const parts = text.split("\t");
    const tabWidth = Math.max(1,context.measureText(" ").width)*8;
    const minimumAdvance = Math.max(0,context.measureText("0").width)/2;
    const runs = [];
    let width = 0;
    parts.forEach((part,index) => {
      if(part){
        runs.push({text:part,x:width});
        width += context.measureText(part).width;
      }
      if(index < parts.length-1){
        let stop = (Math.floor(width/tabWidth)+1)*tabWidth;
        // CSS preserved tabs advance at least 0.5ch to the next tab stop.
        if(stop-width < minimumAdvance) stop += tabWidth;
        width = stop;
      }
    });
    return {runs,width};
  }

  function textAdvance(context,text){
    return text.includes("\t") ? tabbedTextRuns(context,text).width : context.measureText(text).width;
  }

  function effectiveWrapWidth(context,layer){
    if(!Number.isFinite(layer.textWidth) || layer.textWidth <= 0) return undefined;
    let width = layer.textWidth;
    for(const paragraph of String(layer.text ?? "").replace(/\r\n?/g,"\n").split("\n")){
      for(const character of textSegments(paragraph)) width = Math.max(width,textAdvance(context,character));
    }
    return width;
  }

  // 行頭からこの文字数までは、従来どおり1文字ずつ測る（折り返し・キャレットの位置を従来と完全に一致させる）。
  const SEQUENTIAL_TEXT_SEGMENTS = 32;

  /*
   * 横書きの1行に収まる文字の終わり（segments の添字、from より後）を返す。
   * 従来どおり「次の文字を足すと幅を超える位置」で折り返し、行頭の1文字は必ず置く。
   * 1文字足すたびに行頭から測り直すと、長い行では計測量が文字数の2乗に比例する。
   * そこで、行頭から SEQUENTIAL_TEXT_SEGMENTS 文字までは従来どおり1文字ずつ測り、
   * それより長い行だけ、文字ごとの幅（同じ文字は1回だけ計測）の合計で候補を見積もり、
   * 実際の計測で前後へ寄せる（指数探索と二分探索）。後半は文字を足しても幅が減らないことを前提にするため、
   * アラビア文字など、つなぐと幅が変わる文字を含む長い行では、従来と異なる位置で折り返す場合がある。
   */
  function wrappedLineEnd(context,segments,from,width){
    const count = segments.length;
    const fits = end => end-from <= 1 || textAdvance(context,segments.slice(from,end).join("")) <= width;
    // 行が SEQUENTIAL_TEXT_SEGMENTS 文字に達したかどうか（次の1文字を足すと超えるか）までを、従来どおり逐次に確かめる。
    const sequentialEnd = Math.min(count,from+SEQUENTIAL_TEXT_SEGMENTS);
    for(let end=from+1; end<=sequentialEnd && end<count; end++){
      if(!fits(end+1)) return end;
    }
    if(sequentialEnd === count) return count;

    // ここまでで fits(sequentialEnd+1) は確かめてある。
    const advances = new Map();
    const advance = segment => {
      if(!advances.has(segment)) advances.set(segment,textAdvance(context,segment));
      return advances.get(segment);
    };
    let hint = from+1, estimate = advance(segments[from]);
    while(hint < count && estimate+advance(segments[hint]) <= width){
      estimate += advance(segments[hint]);
      hint++;
    }
    const known = sequentialEnd+1;
    hint = Math.max(hint,known);
    let low, high;
    if(hint === known || fits(hint)){
      low = hint;
      high = count+1;
      for(let step=1; low<count; step*=2){
        const probe = Math.min(count,low+step);
        if(fits(probe)) low = probe;
        else{high = probe;break;}
      }
    }else{
      high = hint;
      for(let step=1;; step*=2){
        const probe = Math.max(known,high-step);
        if(probe === known || fits(probe)){low = probe;break;}
        high = probe;
      }
    }
    while(high-low > 1){
      const middle = Math.floor((low+high)/2);
      if(fits(middle)) low = middle;
      else high = middle;
    }
    return low;
  }

  function wrappedTextRanges(context,text,width){
    const lines = [];
    let paragraphStart = 0;
    for(const paragraph of String(text ?? "").replace(/\r\n?/g,"\n").split("\n")){
      if(!Number.isFinite(width) || width <= 0){
        lines.push({text:paragraph,start:paragraphStart,end:paragraphStart+paragraph.length});
        paragraphStart += paragraph.length+1;
        continue;
      }
      const segments = textSegments(paragraph);
      if(!segments.length){
        lines.push({text:"",start:paragraphStart,end:paragraphStart});
        paragraphStart += 1;
        continue;
      }
      const offsets = [0];
      for(const segment of segments) offsets.push(offsets[offsets.length-1]+segment.length);
      for(let from=0; from<segments.length;){
        const to = wrappedLineEnd(context,segments,from,width);
        lines.push({
          text:segments.slice(from,to).join(""),
          start:paragraphStart+offsets[from],
          end:paragraphStart+offsets[to]
        });
        from = to;
      }
      paragraphStart += paragraph.length+1;
    }
    return lines;
  }

  function wrappedVerticalRanges(context,text,height,fontSize){
    const tabWidth = Math.max(1,context.measureText(" ").width)*8;
    const minimumAdvance = Math.max(0,context.measureText("0").width)/2;
    const tabStop = advance => {
      let stop = (Math.floor(advance/tabWidth)+1)*tabWidth;
      if(stop-advance < minimumAdvance) stop += tabWidth;
      return stop;
    };
    // Segment and measure each grapheme once; retain its UTF-16 index for caret lookup.
    const paragraphs = String(text ?? "").replace(/\r\n?/g,"\n").split("\n").map(paragraph =>
      textSegments(paragraph).map(character => ({
        character,spec:character === "\t" ? null : verticalGlyphSpec(context,character,fontSize)
      })));
    const wraps = Number.isFinite(height) && height > 0;
    if(wraps){
      for(const paragraph of paragraphs) for(const item of paragraph){
        height = Math.max(height,item.spec ? item.spec.advance : tabStop(0));
      }
    }
    const lines = [];
    let index = 0;
    for(const paragraph of paragraphs){
      let line = {text:"",start:index,end:index,items:[],advance:0};
      for(const item of paragraph){
        let next = item.spec ? line.advance+item.spec.advance : tabStop(line.advance);
        if(wraps && line.items.length && next > height){
          lines.push(line);
          line = {text:"",start:index,end:index,items:[],advance:0};
          next = item.spec ? item.spec.advance : tabStop(0);
        }
        line.items.push({...item,index,y:line.advance,endY:next});
        line.text += item.character;
        index += item.character.length;
        line.end = index;
        line.advance = next;
      }
      lines.push(line);
      index++;
    }
    return {columns:lines,height:wraps ? height : Math.max(1,...lines.map(line => line.advance))};
  }

  function wrapText(context,text,width){
    return wrappedTextRanges(context,text,width).map(line => line.text);
  }

  // Quarter-turn orientation stays separate from editable text layout and wrapping.
  function textTransform(layer){
    const angle = ((Number(layer.rotation) || 0)%360+360)%360;
    const index = Math.round(angle/90)%4;
    const cos = [1,0,-1,0][index],sin = [0,1,0,-1][index];
    const flip = layer.textFlipX ? -1 : 1;
    return {a:cos*flip || 0,b:sin*flip || 0,c:-sin || 0,d:cos || 0};
  }

  function transformTextPoint(layer,point,inverse=false){
    const {a,b,c,d} = textTransform(layer);
    const x = point.x-layer.x,y = point.y-layer.y;
    return inverse ? {x:layer.x+a*x+b*y,y:layer.y+c*x+d*y}
      : {x:layer.x+a*x+c*y,y:layer.y+b*x+d*y};
  }

  function transformedTextBounds(layer,box){
    const {a,b,c,d} = textTransform(layer);
    if(a === 1 && !b && !c && d === 1) return box;
    const corners = [
      {x:box.x,y:box.y},{x:box.x+box.w,y:box.y},
      {x:box.x,y:box.y+box.h},{x:box.x+box.w,y:box.y+box.h}
    ].map(point => transformTextPoint(layer,point));
    const x = Math.min(...corners.map(point => point.x)),y = Math.min(...corners.map(point => point.y));
    return {x,y,w:Math.max(...corners.map(point => point.x))-x,h:Math.max(...corners.map(point => point.y))-y};
  }

  function layoutText(context,layer){
    const fontSize = Number.isFinite(layer.fontSize) && layer.fontSize > 0 ? layer.fontSize : 42;
    const lineHeight = fontSize*safeLineSpacing(layer.lineSpacing);
    const align = safeTextAlign(layer.textAlign);
    const pad = Math.max(layer.bgTransparent === false ? 4 : 0,layer.outline ? TEXT_OUTLINE_WIDTH/2 : 0);
    context.save();
    context.font = fontFor({...layer,fontSize});
    if(isVerticalWriting(layer)){
      const {columns,height} = wrappedVerticalRanges(context,layer.text,layer.textWidth,fontSize);
      const lines = columns.map(line => line.text);
      const offsets = columns.map(line => textLineOffset(height,line.advance,align));
      const {ascent,descent} = verticalFontMetrics(context,fontSize);
      const topEdge = layer.y-ascent;
      const bounds = {
        x:layer.x-(lines.length-1)*lineHeight-pad,y:topEdge-pad,
        w:Math.max(1,(lines.length-1)*lineHeight+fontSize+pad*2),h:Math.max(1,height+pad*2)
      };
      context.restore();
      return {lines,columns,height,offsets,lineHeight,ascent,descent,localBounds:bounds,bounds:transformedTextBounds(layer,bounds)};
    }
    // A whole grapheme must fit both Canvas and the native caret, even when a
    // numeric width is smaller than the glyph. Preserve that requested value.
    const wrapWidth = effectiveWrapWidth(context,layer);
    const lines = wrapText(context,layer.text,wrapWidth);
    const metrics = lines.map(line => context.measureText(line || "Ｍ"));
    const ascent = Math.max(1,...metrics.map(item => Number.isFinite(item.actualBoundingBoxAscent) && item.actualBoundingBoxAscent > 0 ? item.actualBoundingBoxAscent : fontSize));
    const descent = Math.max(0,...metrics.map(item => Number.isFinite(item.actualBoundingBoxDescent) ? item.actualBoundingBoxDescent : fontSize*.25));
    const width = wrapWidth ?? Math.max(1,...lines.map(line => textAdvance(context,line)));
    const offsets = lines.map(line => align === "left" ? 0 : textLineOffset(width,textAdvance(context,line),align));
    const bounds = {
      x:layer.x-pad,y:layer.y-ascent-pad,
      w:Math.max(1,width+pad*2),h:Math.max(1,(lines.length-1)*lineHeight+ascent+descent+pad*2)
    };
    context.restore();
    return {lines,offsets,lineHeight,ascent,descent,localBounds:bounds,bounds:transformedTextBounds(layer,bounds)};
  }

  function editingTextBox(context,layer){
    const fontSize = Number.isFinite(layer.fontSize) && layer.fontSize > 0 ? layer.fontSize : 42;
    const lineHeight = fontSize*safeLineSpacing(layer.lineSpacing);
    context.save();
    context.font = fontFor({...layer,fontSize});
    // Font-wide metrics keep the input baseline still while its glyphs change.
    // Older Canvas implementations use a fixed font-size ratio instead.
    const {ascent,descent} = verticalFontMetrics(context,fontSize);
    if(isVerticalWriting(layer)){
      const layout = layoutText(context,layer);
      const height = !String(layer.text ?? "") && !(layer.textWidth > 0)
        ? (safeTextAlign(layer.textAlign) === "left" ? 300 : fontSize) : layout.height;
      context.restore();
      const topEdge = layer.y-ascent;
      const colPad = (lineHeight-fontSize)/2;
      const origin = transformTextPoint(layer,{x:layer.x-(layout.lines.length-1)*lineHeight-colPad,y:topEdge});
      return {
        left:origin.x,
        top:origin.y,
        width:layout.lines.length*lineHeight,
        height,
        lineHeight
      };
    }
    const wrapWidth = effectiveWrapWidth(context,layer);
    const lines = wrapText(context,layer.text,wrapWidth);
    // 旧来の左揃えの入力幅は維持し、中央・右揃えではCanvasと同じ枠幅を使う。
    const width = wrapWidth ?? Math.max(safeTextAlign(layer.textAlign) === "left" ? 300 : 1,
      ...lines.map(line => textAdvance(context,line)));
    context.restore();
    const origin = transformTextPoint(layer,{x:layer.x,y:layer.y-((lineHeight-ascent-descent)/2+ascent)});
    return {
      left:origin.x,
      top:origin.y,
      width,
      height:Math.max(1,lines.length)*lineHeight,
      lineHeight
    };
  }

  function textCaretIndex(context,layer,point){
    point = transformTextPoint(layer,point,true);
    const box = editingTextBox(context,{...layer,rotation:0,textFlipX:false});
    const fontSize = Number.isFinite(layer.fontSize) && layer.fontSize > 0 ? layer.fontSize : 42;
    context.save();
    context.font = fontFor({...layer,fontSize});
    if(isVerticalWriting(layer)){
      const layout = layoutText(context,layer);
      const col = Math.max(0,Math.min(layout.columns.length-1,
        (layout.columns.length-1)-Math.floor((point.x-box.left)/box.lineHeight)));
      const line = layout.columns[col];
      const y = point.y-box.top-layout.offsets[col];
      for(const item of line.items){
        if(y <= (item.y+item.endY)/2){
          context.restore();
          return item.index;
        }
      }
      context.restore();
      return line.end;
    }
    const width = effectiveWrapWidth(context,layer);
    const lines = wrappedTextRanges(context,layer.text,width);
    const row = Math.max(0,Math.min(lines.length-1,Math.floor((point.y-box.top)/box.lineHeight)));
    const line = lines[row];
    const x = point.x-layer.x-textLineOffset(box.width,textAdvance(context,line.text),safeTextAlign(layer.textAlign));
    const index = textCaretInLine(context,line,x);
    context.restore();
    return index;
  }

  /*
   * 1行の中で、x に最も近い文字の境目（元の文字列での位置）を返す。文字の中央より左なら手前に置く。
   * 行頭から SEQUENTIAL_TEXT_SEGMENTS 文字までは従来どおり1文字ずつ測り、それより先は
   * 行頭からの幅が文字を足しても減らないことを前提に二分探索する（長い行のクリックで応答しなくならないように）。
   */
  function textCaretInLine(context,line,x){
    const segments = textSegments(line.text);
    const offsets = [line.start];
    for(const segment of segments) offsets.push(offsets[offsets.length-1]+segment.length);
    const prefixWidth = count => count ? textAdvance(context,segments.slice(0,count).join("")) : 0;
    const sequentialEnd = Math.min(segments.length,SEQUENTIAL_TEXT_SEGMENTS);
    let previousWidth = 0;
    for(let index=0; index<sequentialEnd; index++){
      const nextWidth = prefixWidth(index+1);
      if(x <= (previousWidth+nextWidth)/2) return offsets[index];
      previousWidth = nextWidth;
    }
    if(sequentialEnd === segments.length) return line.end;
    // 境目 index（sequentialEnd 以上）のうち、x <= (幅(index)+幅(index+1))/2 となる最初のもの。
    const before = index => x <= (prefixWidth(index)+prefixWidth(index+1))/2;
    let low = sequentialEnd, high = segments.length;
    if(!before(high-1)) return line.end;
    high--;
    while(low < high){
      const middle = Math.floor((low+high)/2);
      if(before(middle)) high = middle;
      else low = middle+1;
    }
    return offsets[low];
  }

  function drawText(context,layer){
    const layout = layoutText(context,layer);
    context.save();
    const {a,b,c,d} = textTransform(layer);
    if(a !== 1 || b || c || d !== 1){
      context.transform(a,b,c,d,layer.x-a*layer.x-c*layer.y,layer.y-b*layer.x-d*layer.y);
    }
    context.font = fontFor(layer);
    if(layer.bgTransparent === false){
      context.fillStyle = layer.bgColor || "#ffffff";
      const box = layout.localBounds;
      context.fillRect(box.x,box.y,box.w,box.h);
    }
    context.fillStyle = layer.color;
    context.strokeStyle = "#ffffff";
    context.lineWidth = TEXT_OUTLINE_WIDTH;
    context.lineJoin = "round";
    if(isVerticalWriting(layer)){
      const fontSize = Number.isFinite(layer.fontSize) && layer.fontSize > 0 ? layer.fontSize : 42;
      const topEdge = layer.y-layout.ascent;
      context.textAlign = "center";
      context.textBaseline = "middle";
      const runs = layout.columns.map((line,index) => ({
        colCx:layer.x-index*layout.lineHeight+fontSize/2,
        startY:topEdge+layout.offsets[index],
        items:line.items
      }));
      // 各文字の白縁が前の文字の塗りを覆わないよう、縁取りを先に描いてから塗りを重ねる。
      for(const method of layer.outline ? ["strokeText","fillText"] : ["fillText"]){
        for(const run of runs){
          for(const item of run.items){
            if(!item.spec || item.spec.type === "space") continue;
            const cx = run.colCx+item.spec.dx;
            const cy = run.startY+item.y+item.spec.advance/2+item.spec.dy;
            if(item.spec.rotated){
              context.save();
              context.transform(0,1,-1,0,cx,cy);
              context[method](item.character,0,0);
              context.restore();
            }else{
              context[method](item.character,cx,cy);
            }
          }
        }
      }
      context.restore();
      return layout;
    }
    context.textAlign = "left";
    context.textBaseline = "alphabetic";
    layout.lines.forEach((line,index) => {
      const x = layer.x+layout.offsets[index];
      const y = layer.y+index*layout.lineHeight;
      if(!line.includes("\t")){
        if(layer.outline) context.strokeText(line,x,y);
        context.fillText(line,x,y);
        return;
      }
      const {runs} = tabbedTextRuns(context,line);
      if(layer.outline) runs.forEach(run => context.strokeText(run.text,x+run.x,y));
      runs.forEach(run => context.fillText(run.text,x+run.x,y));
    });
    context.restore();
    return layout;
  }

  const ARROW_HEAD_SCALES = Object.freeze({small:.5,medium:.75,large:1});
  function safeArrowHeadSize(value){
    return typeof value === "string" && Object.hasOwn(ARROW_HEAD_SCALES,value) ? value : "large";
  }

  function arrowGeometry(layer){
    if(![layer.x1,layer.y1,layer.x2,layer.y2,layer.lineWidth].every(Number.isFinite) || layer.lineWidth <= 0) return null;
    const dx = layer.x2-layer.x1,dy = layer.y2-layer.y1;
    const length = Math.hypot(dx,dy);
    if(!Number.isFinite(length) || !length) return null;
    const ux = dx/length,uy = dy/length,nx = -uy,ny = ux;
    const angle = Math.atan2(dy,dx);
    const headLength = Math.min(length,Math.max(12,layer.lineWidth*4)*ARROW_HEAD_SCALES[safeArrowHeadSize(layer.arrowHeadSize)]*Math.cos(Math.PI/6));
    const headHalfWidth = headLength*Math.tan(Math.PI/6);
    const neckX = layer.x2-ux*headLength,neckY = layer.y2-uy*headLength;
    const hasShaft = length > headLength;
    const shaftHalfWidth = layer.lineWidth/2;
    const head = [{x:neckX+nx*headHalfWidth,y:neckY+ny*headHalfWidth},
      {x:layer.x2,y:layer.y2},{x:neckX-nx*headHalfWidth,y:neckY-ny*headHalfWidth}];
    const points = hasShaft ? [...head,{x:layer.x1-shaftHalfWidth,y:layer.y1-shaftHalfWidth},
      {x:layer.x1+shaftHalfWidth,y:layer.y1+shaftHalfWidth}] : head;
    // 白縁のmiterは先端で線幅全体まで延びるため、その余裕も含める。
    const pad = layer.outline ? SHAPE_OUTLINE_EXTRA : 0;
    const x = Math.min(...points.map(p => p.x))-pad,y = Math.min(...points.map(p => p.y))-pad;
    const bounds = {x,y,w:Math.max(...points.map(p => p.x))+pad-x,h:Math.max(...points.map(p => p.y))+pad-y};
    if(!Object.values(bounds).every(Number.isFinite)) return null;
    return {length,ux,uy,nx,ny,angle,headLength,headHalfWidth,neckX,neckY,hasShaft,shaftHalfWidth,head,bounds};
  }

  function drawArrow(context,layer){
    const geometry = arrowGeometry(layer);
    if(!geometry) return false;
    const {nx,ny,angle,headHalfWidth,neckX,neckY,hasShaft,shaftHalfWidth} = geometry;
    // One filled silhouette prevents a round shaft cap from protruding beyond
    // the tip. Short arrows use a head that fits between their two endpoints.
    context.save();
    context.beginPath();
    if(hasShaft) context.moveTo(neckX+nx*shaftHalfWidth,neckY+ny*shaftHalfWidth);
    else context.moveTo(neckX+nx*headHalfWidth,neckY+ny*headHalfWidth);
    if(hasShaft) context.lineTo(neckX+nx*headHalfWidth,neckY+ny*headHalfWidth);
    context.lineTo(layer.x2,layer.y2);
    context.lineTo(neckX-nx*headHalfWidth,neckY-ny*headHalfWidth);
    if(hasShaft){
      context.lineTo(neckX-nx*shaftHalfWidth,neckY-ny*shaftHalfWidth);
      context.lineTo(layer.x1-nx*shaftHalfWidth,layer.y1-ny*shaftHalfWidth);
      context.arc(layer.x1,layer.y1,shaftHalfWidth,angle-Math.PI/2,angle+Math.PI/2,true);
    }
    context.closePath();
    if(layer.outline){
      context.strokeStyle = "#ffffff";
      context.lineWidth = SHAPE_OUTLINE_EXTRA;
      context.lineJoin = "miter";
      context.miterLimit = 4;
      context.stroke();
    }
    context.fillStyle = layer.color;
    context.fill();
    context.restore();
    return true;
  }

  function drawShape(context,layer){
    if(!["line","rect","ellipse"].includes(layer.type)) return false;
    context.save();
    if(layer.type === "line"){
      context.lineCap = "round";
      context.beginPath();
      context.moveTo(layer.x1,layer.y1);
      context.lineTo(layer.x2,layer.y2);
    }else if(layer.type === "ellipse"){
      context.beginPath();
      context.ellipse(layer.x+layer.w/2,layer.y+layer.h/2,Math.abs(layer.w/2),Math.abs(layer.h/2),0,0,Math.PI*2);
    }
    if(layer.type !== "line" && layer.fillNone === false){
      context.fillStyle = layer.fill || "#ffffff";
      if(layer.type === "rect") context.fillRect(layer.x,layer.y,layer.w,layer.h);
      else context.fill();
    }
    for(const outline of layer.outline ? [true,false] : [false]){
      context.strokeStyle = outline ? "#ffffff" : layer.color;
      context.lineWidth = layer.lineWidth+(outline ? SHAPE_OUTLINE_EXTRA : 0);
      if(layer.type === "rect") context.strokeRect(layer.x,layer.y,layer.w,layer.h);
      else context.stroke();
    }
    context.restore();
    return true;
  }

  function eligibleForField(layer,property){
    if(property === "arrowHeadSize") return layer.type === "arrow";
    if(property === "opacity") return layer.type === "image";
    if(["text","fontSize","fontFamily","bold","textWidth","textAlign","lineSpacing","writingMode","bgColor","bgTransparent"].includes(property)) return layer.type === "text";
    if(property === "outline") return ["text","arrow","line","rect","ellipse"].includes(layer.type);
    if(["fill","fillNone"].includes(property)) return ["rect","ellipse"].includes(layer.type);
    if(property === "color") return ["text","rect","ellipse","arrow","line","ink"].includes(layer.type);
    if(property === "lineWidth") return ["rect","ellipse","arrow","line"].includes(layer.type);
    if(property === "brushSize") return ["ink","blackoutBrush","mosaicBrush"].includes(layer.type);
    if(property === "mosaicSize") return ["mosaicRect","mosaicBrush"].includes(layer.type);
    return false;
  }

  const STYLE_DEFAULTS = Object.freeze({
    opacity:100,
    arrowHeadSize:"large",
    fontFamily:DEFAULT_FONT_FAMILY,bold:true,textWidth:300,textAlign:"left",lineSpacing:DEFAULT_LINE_SPACING,writingMode:"horizontal",bgColor:"#ffffff",bgTransparent:true,
    outline:false,fill:"#ffffff",fillNone:true
  });
  function valueForField(layer,property){
    return layer[property] ?? STYLE_DEFAULTS[property];
  }
  function commonFieldValue(layers,property){
    const eligible = layers.filter(layer => eligibleForField(layer,property));
    if(!eligible.length) return {eligible:[],mixed:false,value:undefined};
    const value = valueForField(eligible[0],property);
    return {eligible,mixed:eligible.some(layer => valueForField(layer,property) !== value),value};
  }

  return Object.freeze({TEXT_OUTLINE_WIDTH,SHAPE_OUTLINE_EXTRA,DEFAULT_LINE_SPACING,safeLineSpacing,TEXT_ALIGNS,safeTextAlign,WRITING_MODES,safeWritingMode,isVerticalWriting,verticalGlyphSpec,ARROW_HEAD_SCALES,FONT_STACKS,DEFAULT_FONT_FAMILY,textTransform,transformTextPoint,safeFontFamily,safeArrowHeadSize,fontStackFor,fontFor,wrapText,layoutText,editingTextBox,textCaretIndex,drawText,arrowGeometry,drawArrow,drawShape,eligibleForField,valueForField,commonFieldValue});
});
