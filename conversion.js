'use strict';

function checkConversion() {
  conversion?.signal.throwIfAborted();
}

let conversion = null;
async function runConversion(action) {
  conversion = new AbortController();
  $('cancelConversion').hidden = false;
  try {
    await action();
  } catch (error) {
    if (error.name !== 'AbortError') throw error;
    status('转换已取消，可以重新导入');
  } finally {
    conversion = null;
    $('cancelConversion').hidden = true;
    if (worker) {
      const idle = worker;
      worker = null;
      await idle.terminate();
    }
  }
}

bind('cancelConversion',()=>conversion?.abort());
let sourcePdf;
let sourceLoading;
let sourcePageIndex;
let sourceGeneration = 0;

async function pageCanvas(page,limit,maximum) {
  const base=page.getViewport({scale:1});
  const viewport=page.getViewport({scale:Math.min(maximum,limit/Math.max(base.width,base.height))});
  const image=document.createElement('canvas');
  image.width=Math.ceil(viewport.width);
  image.height=Math.ceil(viewport.height);
  await page.render({canvasContext:image.getContext('2d'),viewport}).promise;
  return image;
}

function compare(pdf, images = []) {
  sourceGeneration++;
  if(sourceLoading) sourceLoading.destroy().catch(console.warn);
  sourceLoading=null;
  sourcePdf=pdf;
  sourcePageIndex=1;
  $('compareButton').hidden=!pdf && !images.length;
  const panel=$('sourcePanel');
  panel.replaceChildren();
  panel.hidden=true;
  $('compareButton').setAttribute('aria-expanded','false');
  $('compareButton').textContent='查看原文';
  images.forEach((src,index)=>{
    const image=new Image();
    image.loading='lazy';
    image.alt=`原始文件第 ${index+1} 页`;
    image.src=src;
    panel.append(image);
  });
}

async function showSourcePage(target) {
  const generation=++sourceGeneration;
  const panel=$('sourcePanel');
  const file=sourcePdf;
  const lib=await getPDFJS();
  const bytes=sourceLoading?null:new Uint8Array(await file.arrayBuffer());
  if(generation!==sourceGeneration) return;
  sourceLoading ||= openPDF(lib,bytes);
  const pdf=await sourceLoading.promise;
  if(generation!==sourceGeneration) return;
  sourcePageIndex=Math.min(pdf.numPages,Math.max(1,target));
  const page=await pdf.getPage(sourcePageIndex);
  const image=await pageCanvas(page,1450,2);
  page.cleanup();
  if(generation!==sourceGeneration) return;
  const controls=document.createElement('div');
  controls.className='actions';
  for(const [label,step] of [['上一页',-1],['下一页',1]]){
    const button=document.createElement('button');
    button.className='secondary';
    button.textContent=label;
    button.disabled=sourcePageIndex+step<1 || sourcePageIndex+step>pdf.numPages;
    button.onclick=()=>showSourcePage(sourcePageIndex+step).catch(fail);
    controls.append(button);
  }
  const count=document.createElement('small');
  count.textContent=`${sourcePageIndex} / ${pdf.numPages}`;
  controls.append(count);
  image.setAttribute('aria-label',`原始 PDF 第 ${sourcePageIndex} 页`);
  panel.replaceChildren(controls,image);
}

bind('compareButton',()=>{
  const panel = $('sourcePanel');
  panel.hidden = !panel.hidden;
  $('compareButton').textContent=panel.hidden?'查看原文':'返回编辑';
  $('compareButton').setAttribute('aria-expanded',String(!panel.hidden));
  if(!panel.hidden && sourcePdf && !panel.children.length) showSourcePage(sourcePageIndex).catch(fail);
});

function insertPageBreak() {
  const node = document.createElement('p');
  node.dataset.pageBreak = '';
  editor.append(node);
}

function appendRuns(paragraph,runs) {
  for (const run of runs) {
    if (run.break) {
      paragraph.append(document.createElement('br'));
      continue;
    }
    const span = document.createElement('span');
    span.textContent = run.text;
    if (run.size) span.style.fontSize = `${run.size}pt`;
    if (run.bold) span.style.fontWeight = 'bold';
    if (run.italic) span.style.fontStyle = 'italic';
    if (run.family) span.style.fontFamily = run.family;
    if (run.confidence !== undefined && run.confidence < .75) {
      span.className = 'review';
      span.title = `识别置信度 ${Math.round(run.confidence*100)}%`;
    }
    paragraph.append(span);
  }
}

function structuredRuns(lines) {
  return lines.flatMap((line,index)=>[
    ...(index ? [{break:true}] : []),
    {text:line.text,confidence:line.confidence}
  ]);
}

function renderGrid(cells) {
  const grid = document.createElement('table');
  const rowCount = Math.max(...cells.map(cell=>cell.row+cell.rowSpan));
  const colCount = Math.max(...cells.map(cell=>cell.column+cell.columnSpan));
  const byPosition = new Map();
  for (const cell of cells) {
    for (let y=cell.row;y<cell.row+cell.rowSpan;y++) {
      for (let x=cell.column;x<cell.column+cell.columnSpan;x++) byPosition.set(`${y},${x}`,cell);
    }
  }
  for (let y=0;y<rowCount;y++) {
    const row = grid.insertRow();
    for (let x=0;x<colCount;x++) {
      const data = byPosition.get(`${y},${x}`);
      if (data && (data.row!==y || data.column!==x)) continue;
      const cell = row.insertCell();
      if (!data) continue;
      cell.rowSpan = data.rowSpan;
      cell.colSpan = data.columnSpan;
      appendRuns(cell,structuredRuns(data.lines));
    }
  }
  return grid;
}

function renderRecognized(title, pages) {
  const first = pages.find(page => page.width && page.height);
  newEditor(title,[]);
  if (first) editor.dataset.pageSize = `${first.width},${first.height}`;
  pages.forEach((page,index)=>{
    if (index) insertPageBreak();
    for (const line of page.lines) {
      if (line.cells?.length) {
        editor.append(renderGrid(line.cells));
        continue;
      }
      if (line.image) {
        const paragraph = document.createElement('p');
        const image = new Image();
        image.src = line.image;
        image.alt = 'PDF 内嵌图片';
        if(line.width) image.style.width = Math.min(100,line.width/(page.width||595)*100)+'%';
        paragraph.append(image);
        editor.append(paragraph);
        continue;
      }
      const paragraph = document.createElement(line.heading ? `h${line.heading===1?1:2}` : 'p');
      if (line.alignment) paragraph.style.textAlign = line.alignment;
      appendRuns(paragraph,line.runs);
      editor.append(paragraph);
    }
  });
  count();
  queueDraft();
}

function ocrLayout(rows) {
  const heights = rows.map(line=>line.height).filter(height=>height>0).sort((a,b)=>a-b);
  const normal = heights[Math.floor(heights.length/2)] || 1;
  return rows.map(line=>({
    heading: line.height > normal*1.5,
    runs: line.runs || [{text:line.text,confidence:line.confidence}]
  }));
}

async function recognizeLayout(canvas) {
  checkConversion();
  if ($('ocrMode').value !== 'browser') {
    const response = await fetch('./api/ocr',{
      method:'POST', body: new Blob([jpegBytes(canvas)],{type:'image/jpeg'}),
      headers:{'X-Doc-Studio':$('ocrMode').value,'X-OCR-Language':$('lang').value},
      signal:conversion?.signal
    });
    if (!response.ok) throw Error('Mac OCR 不可用或未完成。请用 start.command --vision 启动，或切回浏览器 OCR');
    const result = await response.json();
    if (!result.blocks?.length) return ocrLayout(result.lines);
    return result.blocks.map(block=>block.kind==='table' ? {cells:block.cells} : {
      heading:block.kind==='title'?1:0, alignment:block.alignment,
      runs:structuredRuns(block.lines)
    });
  }
  const engine = await getWorker();
  const data = await recognizeData(engine,canvas);
  if (!data.lines?.length) {
    return data.text.split(/\r?\n/).filter(line=>line.trim()).map(text=>({runs:[{text}]}));
  }
  return ocrLayout(data.lines.map(line=>({
    text:line.text.trim(),
    height:line.bbox.y1-line.bbox.y0,
    runs:line.words?.length ? line.words.map((word,index,words)=>({
      text:word.text+(index<words.length-1 && !(/[\u3400-\u9fff]$/.test(word.text) &&
        /^[\u3400-\u9fff]/.test(words[index+1].text)) ? ' ' : ''),
      confidence:word.confidence/100
    })) : [{text:line.text.trim(), confidence:line.confidence/100}]
  })));
}

async function recognizeRows(engine,canvas){
  const data=await recognizeData(engine,canvas);
  return data.lines?.filter(line=>line.text.trim()) || [];
}

async function recognizeData(engine,canvas){
  checkConversion();
  const signal = conversion?.signal;
  let cancel;
  try {
    const aborted = new Promise((_,reject)=>{
      cancel = ()=>reject(new DOMException('已取消','AbortError'));
      signal?.addEventListener('abort',cancel,{once:true});
    });
    const {data} = await Promise.race([engine.recognize(canvas),aborted]);
    return data;
  } finally {
    signal?.removeEventListener('abort',cancel);
  }
}

function textLayout(content, width) {
  const groups = [];
  let row;
  for (const item of content.items) {
    if (!item.str?.trim()) {
      if (item.hasEOL) row = null;
      continue;
    }
    const [, , , , x, y] = item.transform;
    const size = Math.hypot(item.transform[2],item.transform[3]) || item.height || 11;
    if (!row || Math.abs(y-row.y)>Math.max(2,size*.35) || x<row.x-4 ||
        x-row.right > size*4) {
      row = {x,y,right:x,size,runs:[]};
      groups.push(row);
    }
    const previous = row.runs.at(-1);
    const gap = x-row.right;
    const spacing = previous && !/\s$/.test(previous.text) && gap > size*.14 ? ' ' : '';
    const family = content.styles[item.fontName]?.fontFamily;
    row.runs.push({text:spacing+item.str,size:Math.min(200,Math.max(2,size)),family});
    row.right = x+item.width;
    row.size = Math.max(row.size,size);
    if (item.hasEOL) row = null;
  }
  const sizes = groups.map(row=>row.size).sort((a,b)=>a-b);
  const normal = sizes[Math.floor(sizes.length/2)] || 11;
  return groups.map(({runs,x,y,right,size})=>({
    y,
    runs, heading: size > normal*1.24,
    alignment: x > width*.13 && Math.abs(x-(width-right)) < width*.055 ? 'center' : ''
  }));
}
