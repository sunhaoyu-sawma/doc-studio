'use strict';
const $=id=>document.getElementById(id), $$=s=>[...document.querySelectorAll(s)], enc=new TextEncoder();
let pages=[], current=-1, cropPoints=null, drag=-1, busy=false, docId=null, worker=null, workerLang='', pdfjs=null, selection=null;
const canvas=$('canvas'), ctx=canvas.getContext('2d',{willReadFrequently:true}), editor=$('editor');
function show(view){$$('.view').forEach(e=>e.hidden=e.id!==view);$$('.nav').forEach(e=>{const active=e.dataset.view===view;e.classList.toggle('active',active);if(active)e.setAttribute('aria-current','page');else e.removeAttribute('aria-current')});$('heading').textContent={home:'工作台',scan:'扫描与转换',edit:'文档编辑',library:'我的文件',tools:'文件转换',settings:'设置',history:'历史记录'}[view];if(view==='library'||view==='home'||view==='history')refreshFiles();window.scrollTo(0,0)}
function status(s,p){$('retryAction').hidden=true;$('status').hidden=false;$('statusText').textContent=s;$('progress').hidden=p===undefined;if(p!==undefined)$('progress').value=p}function fail(e){console.error(e);status('操作未完成：'+(e.message||e))}function task(fn){return async(...args)=>{if(busy)return;busy=true;$$('#recognize,#makePDF,#exportWord').forEach(b=>b.disabled=true);try{await fn(...args)}catch(e){fail(e);$('retryAction').onclick=task(()=>fn(...args));$('retryAction').hidden=false}finally{busy=false;$$('#recognize,#makePDF,#exportWord').forEach(b=>b.disabled=false)}}}
function download(blob,name){const a=document.createElement('a'),url=URL.createObjectURL(blob);a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000)}function name(s,ext){return (s||'未命名').replace(/[\\/:*?"<>|]/g,'_').replace(/\.(pdf|docx)$/i,'')+'.'+ext}function dataURL(c){return c.toDataURL('image/jpeg',.92)}
function loadImg(src){return new Promise((res,rej)=>{let i=new Image;i.onload=()=>res(i);i.onerror=()=>rej(new Error('图片无法打开，请使用 JPEG 或 PNG 格式'));i.src=src})}async function fromFile(f){const url=URL.createObjectURL(f);try{let i=await loadImg(url),c=document.createElement('canvas'),scale=Math.min(1,3200/Math.max(i.naturalWidth,i.naturalHeight));c.width=Math.max(1,Math.round(i.naturalWidth*scale));c.height=Math.max(1,Math.round(i.naturalHeight*scale));let x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,c.width,c.height);x.drawImage(i,0,0,c.width,c.height);return dataURL(c)}finally{URL.revokeObjectURL(url)}}
let retakeIndex = -1;
async function addFiles(files){if(!files.length)return;show('scan');status('正在读取照片…');const replace = retakeIndex;
  retakeIndex = -1;
  const start = pages.length;
  let n = 0, detected = 0, unreadable = 0;
  for (const f of files) {
    try {
      const page=await prepareScanPhoto(f);
      if(page.cropped)detected++;
      if (replace >= 0 && n === 0 && pages[replace]) pages[replace] = page;
      else pages.push(page);
      n++;
    } catch (error) {
      console.warn(error);
      unreadable++;
    }
  }
  if (!n && unreadable) throw Error('无法读取图片，请尝试 JPEG 或 PNG');
  if (n) {
    current = replace >= 0 ? replace : start;
    cropPoints = null;
    await saveScanDraft();
    await render();
  }
  status(`已读取 ${n} 页，自动裁切 ${detected} 页${unreadable ? `，${unreadable} 页无法读取` : ''}`);
}

function thumbs(){const list=$('pageList');list.replaceChildren();pages.forEach((p,i)=>{const b=document.createElement('button');b.className='pageitem'+(i===current?' active':'');const im=new Image;im.src=p.src;const t=document.createElement('span');t.textContent=i+1;b.append(im,t);b.onclick=()=>{current=i;cropPoints=null;render().catch(fail)};list.append(b)});if(pages.length>1&&current>=0){for(const [txt,delta] of [['←',-1],['→',1]]){const b=document.createElement('button');b.className='secondary';b.textContent=txt;b.title='移动当前页';b.onclick=()=>{const j=current+delta;if(j<0||j>=pages.length)return;[pages[current],pages[j]]=[pages[j],pages[current]];current=j;saveScanDraft().catch(fail);render().catch(fail)};list.append(b)}}}
async function processed(p) {
  const image = await loadImg(p.src);
  const output = document.createElement('canvas');
  output.width = image.naturalWidth;
  output.height = image.naturalHeight;
  const context = output.getContext('2d',{willReadFrequently:true});
  context.drawImage(image,0,0);
  if (p.filter !== 'original') {
    const pixels = context.getImageData(0,0,output.width,output.height);
    context.putImageData(await scanPixels('enhance',pixels,p.filter),0,0);
  }
  return output;
}
let cropRenderSource;
let renderSeq=0;async function render(){let seq=++renderSeq,p=pages[current];thumbs();$('cropControls').hidden=!cropPoints;canvas.hidden=!p;$('emptyScan').hidden=!!p;$$('[data-filter]').forEach(b=>b.classList.toggle('selected',b.dataset.filter===(p?.filter||'original')));if(!p)return;let c=await processed(cropPoints ? {...p,filter:'original'} : p);if(seq!==renderSeq){c.width=c.height=1;return;}if(cropRenderSource)cropRenderSource.width=cropRenderSource.height=1;cropRenderSource=cropPoints?c:null;canvas.width=c.width;canvas.height=c.height;ctx.drawImage(c,0,0);if(cropPoints)drawCrop();else c.width=c.height=1}
function drawCrop(){let s=Math.max(2,canvas.width/250);ctx.save();ctx.lineWidth=s;ctx.strokeStyle='#55dc83';ctx.fillStyle='#55dc83';ctx.beginPath();cropPoints.forEach((p,i)=>i?ctx.lineTo(p.x,p.y):ctx.moveTo(p.x,p.y));ctx.closePath();ctx.stroke();cropPoints.forEach(p=>{ctx.beginPath();ctx.arc(p.x,p.y,s*3,0,2*Math.PI);ctx.fill()});ctx.restore()}
function pos(e){let r=canvas.getBoundingClientRect();return{x:Math.min(canvas.width-1,Math.max(0,(e.clientX-r.left)*canvas.width/r.width)),y:Math.min(canvas.height-1,Math.max(0,(e.clientY-r.top)*canvas.height/r.height))}}
canvas.onpointerdown=e=>{if(!cropPoints)return;const p=pos(e);let distances=cropPoints.map(q=>Math.hypot(p.x-q.x,p.y-q.y));const nearest=Math.min(...distances);if(nearest>Math.max(18,canvas.width*24/canvas.getBoundingClientRect().width))return;drag=distances.indexOf(nearest);canvas.setPointerCapture(e.pointerId)};canvas.onpointermove=e=>{if(drag<0||!cropPoints)return;cropPoints[drag]=pos(e);if(cropRenderSource){ctx.drawImage(cropRenderSource,0,0);drawCrop()}};canvas.onpointerup=canvas.onpointercancel=()=>drag=-1;
function bind(id,fn){$(id).onclick=fn}$$('[data-view],[data-go]').forEach(b=>b.onclick=()=>show(b.dataset.view||b.dataset.go));for(const [a,b] of [['pdfTool','pdfInput'],['topImport','anyInput'],['addPhoto','imageInput'],['insertImage','inlineImage']])bind(a,()=>$(b).click());for(const id of ['cameraInput','imageInput','pdfInput','anyInput']){
  $(id).onchange=event=>{
    const files=[...event.target.files];
    event.target.value='';
    if(id!=='cameraInput') retakeIndex=-1;
    task(()=>importWorkspaceFiles(files))();
  };
}
$('cameraInput').addEventListener('cancel',()=>retakeIndex=-1);
$$('[data-filter]').forEach(b=>b.onclick=()=>{if(current<0)return;pages[current].filter=b.dataset.filter;saveScanDraft().catch(fail);render().catch(fail)});bind('rotate',task(async()=>{if(current<0)return;let p=pages[current],i=await loadImg(p.src),c=document.createElement('canvas');c.width=i.naturalHeight;c.height=i.naturalWidth;let x=c.getContext('2d');x.translate(c.width,0);x.rotate(Math.PI/2);x.drawImage(i,0,0);p.src=dataURL(c);cropPoints=null;await saveScanDraft();await render()}));bind('crop',()=>{if(current<0)return;let w=canvas.width,h=canvas.height;cropPoints=[{x:w*.05,y:h*.05},{x:w*.95,y:h*.05},{x:w*.95,y:h*.95},{x:w*.05,y:h*.95}];render().catch(fail)});bind('applyCrop',task(async()=>{if(!cropPoints||current<0)return;let p=pages[current],c=await processed({...p,filter:'original'});const points=cropPoints.map(point=>({...point}));try{p.src=dataURL(await warp(c,points));}finally{c.width=c.height=1;}cropPoints=null;await saveScanDraft();await render();status('透视矫正已完成')}));bind('resetImage',()=>{if(current<0)return;Object.assign(pages[current],{src:pages[current].original,filter:'original'});cropPoints=null;saveScanDraft().catch(fail);render().catch(fail)});bind('removePage',()=>{if(current<0)return;pages.splice(current,1);current=Math.min(current,pages.length-1);cropPoints=null;saveScanDraft().catch(fail);render().catch(fail)});
// Local image PDF writer (JPEG XObjects, A4 pages; no network required).
function jpegBytes(c){return Uint8Array.from(atob(c.toDataURL('image/jpeg',.92).split(',')[1]),s=>s.charCodeAt(0))}function concat(chunks){let len=chunks.reduce((n,a)=>n+a.length,0),b=new Uint8Array(len),p=0;for(const a of chunks){b.set(a,p);p+=a.length}return b}
async function makePDF(inputs=pages.map(page=>({...page})),quick=false){if(!inputs.length)throw Error('请先添加照片');const chunks=[],offsets=[0];let thumb,preview;let size=0;function add(x){let a=typeof x==='string'?enc.encode(x):x;chunks.push(a);size+=a.length}function obj(n,head,bytes){offsets[n]=size;add(`${n} 0 obj\n${head}`);if(bytes){add('\nstream\n');add(bytes);add('\nendstream')}add('\nendobj\n')}add('%PDF-1.4\n');obj(1,'<< /Type /Catalog /Pages 2 0 R >>');obj(2,`<< /Type /Pages /Count ${inputs.length} /Kids [${inputs.map((_,i)=>`${3+i*3} 0 R`).join(' ')}] >>`);for(let i=0;i<inputs.length;i++){checkConversion();status(`生成 PDF ${i+1}/${inputs.length}`,i/inputs.length);let c=await processed(inputs[i]),j=jpegBytes(c),n=3+i*3,W=c.width>c.height?842:595,H=c.width>c.height?595:842,s=Math.min((W-20)/c.width,(H-20)/c.height),w=c.width*s,h=c.height*s;if(i===0){thumb=previewThumbnail(c);if(quick)preview=previewThumbnail(c,960);}const pixelWidth=c.width,pixelHeight=c.height;c.width=c.height=1;obj(n,`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${n+1} 0 R >> >> /Contents ${n+2} 0 R >>`);obj(n+1,`<< /Type /XObject /Subtype /Image /Width ${pixelWidth} /Height ${pixelHeight} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${j.length} >>`,j);let stream=enc.encode(`q ${w.toFixed(3)} 0 0 ${h.toFixed(3)} ${((W-w)/2).toFixed(3)} ${((H-h)/2).toFixed(3)} cm /Im0 Do Q`);obj(n+2,`<< /Length ${stream.length} >>`,stream)}let xref=size;add(`xref\n0 ${offsets.length}\n0000000000 65535 f \n`);for(let i=1;i<offsets.length;i++)add(`${String(offsets[i]).padStart(10,'0')} 00000 n \n`);add(`trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);let blob=new Blob(chunks,{type:'application/pdf'}),title='扫描_'+new Date().toISOString().slice(0,10);const file={id:crypto.randomUUID(),type:'PDF',title,blob,time:Date.now(),created:Date.now(),pages:inputs.length,thumb};
if(!quick)download(blob,name(title,'pdf'));
let saved=true;
try{await putFile(file)}catch{saved=false;}
if(quick){await refreshFiles();showPhotoResult(file,saved,{inputs,preview});}
else status(saved?'扫描 PDF 已导出并保存（图片型）':'PDF 已导出，但本地保存失败',1);}bind('makePDF',task(()=>makePDF()));
const vendor=new URL('./vendor/',document.baseURI).href;function script(src){return new Promise((resolve,reject)=>{let s=document.createElement('script');s.src=src;s.onload=resolve;s.onerror=()=>{s.remove();reject(Error('组件下载失败，请检查网络后重试'))};document.head.append(s)})}async function getWorker(){
  const language=$('lang').value;
  if(worker&&workerLang===language)return worker;
  if(worker){await worker.terminate();worker=null;}
  if(!window.Tesseract)await script(vendor+'tesseract/tesseract.min.js');
  checkConversion();
  const signal=conversion?.signal;
  let stopping=false;
  let timer;
  let abort;
  try{
    worker=await new Promise((resolve,reject)=>{
      const stop=error=>{stopping=true;reject(error);};
      abort=()=>stop(new DOMException('已取消','AbortError'));
      signal?.addEventListener('abort',abort,{once:true});
      timer=setTimeout(()=>stop(Error('OCR 启动超时，请重试')),45_000);
      const logger=m=>{
        if(stopping)return;
        const labels={'recognizing text':'识别文字','loading language traineddata':'下载语言模型',
          'initializing api':'初始化识别引擎','loading tesseract core':'加载识别引擎'};
        status('OCR · '+(labels[m.status]||m.status),m.progress||0);
      };
      Tesseract.createWorker(language.split('+'),1,{
        workerPath:vendor+'tesseract/worker.min.js',corePath:vendor+'tesseract/core',
        langPath:vendor+'tesseract/models',gzip:false,cachePath:'doc-studio-tessdata-fast-4.1.0-verified',
        workerBlobURL:false,logger,errorHandler:error=>stop(Error('OCR 引擎初始化或识别失败，请重试'))
      }).then(engine=>stopping?engine.terminate():resolve(engine),stop).catch(console.warn);
    });
    workerLang=language;
    return worker;
  }finally{
    clearTimeout(timer);
    signal?.removeEventListener('abort',abort);
  }
}
function newEditor(title,lines){
  docId=null;selection=null;
  delete editor.dataset.pageSize;
  delete editor.dataset.margin;
  compare(null);
  $('docTitle').value=title;
  editor.replaceChildren();
  for(const line of lines){
    const paragraph=document.createElement('p');
    paragraph.textContent=line||' ';
    editor.append(paragraph);
  }
  count();show('edit');
}
async function recognizePhotos(inputs){
  if(!inputs.length)throw Error('请先添加照片');
  const converted=[];
  for(let index=0;index<inputs.length;index++){
    checkConversion();
    status(`正在识别 ${index+1}/${inputs.length} 页`,index/inputs.length);
    const image=await processed(inputs[index]);
    try { converted.push({lines:await recognizeLayout(image)}); }
    finally { image.width=image.height=1; }
  }
  checkConversion();
  if(!converted.some(page=>page.lines.length))throw Error('没有识别到文字，请检查照片清晰度后重试');
  renderRecognized('扫描识别文档',converted);
  compare(null,inputs.map(page=>page.original));
  status('识别完成，黄色内容需要校对',1);
}
bind('recognize',task(()=>runConversion(()=>recognizePhotos(pages.map(page=>({...page}))))));
async function getPDFJS(){if(pdfjs)return pdfjs;try{pdfjs=await import(vendor+'pdfjs/pdf.min.mjs');pdfjs.GlobalWorkerOptions.workerSrc=vendor+'pdfjs/pdf.worker.min.mjs';return pdfjs}catch(e){throw Error('PDF 解析组件无法加载，请检查网络')}}
function openPDF(lib,bytes){
  return lib.getDocument({data:bytes,cMapUrl:vendor+'pdfjs/cmaps/',cMapPacked:true,standardFontDataUrl:vendor+'pdfjs/standard_fonts/',isEvalSupported:false});
}
async function importPDF(file, alreadyRunning=false) {
  const convert=async()=>{
    status('加载 PDF 解析组件…');
    const lib = await getPDFJS();
    checkConversion();
    const loading = openPDF(lib,new Uint8Array(await file.arrayBuffer()));
    const output = [];
    const empty = [];
    try {
      const pdf = await loading.promise;
      for (let index=1;index<=pdf.numPages;index++) {
        checkConversion();
        status(`读取 PDF ${index}/${pdf.numPages}`,(index-1)/pdf.numPages);
        const page = await pdf.getPage(index);
        const viewport = page.getViewport({scale:1});
        let lines = textLayout(await page.getTextContent(),viewport.width);
        const hasTextLayer=lines.length>0;
        if (!lines.length || $('ocrMode').value==='structure') {
          const scale = Math.min(2.6,2600/Math.max(viewport.width,viewport.height));
          const view = page.getViewport({scale});
          const image = document.createElement('canvas');
          image.width = Math.ceil(view.width);
          image.height = Math.ceil(view.height);
          try {
            await page.render({canvasContext:image.getContext('2d'),viewport:view}).promise;
            const recognized = await recognizeLayout(image);
            if (recognized.length) lines = recognized;
          } finally { image.width=image.height=1; }
        }
        if (hasTextLayer) {
          try {
            const images=await embeddedImages(lib,page,viewport);
            if ($('ocrMode').value==='structure') lines.push(...images);
            else lines=[...lines.map(line=>({...line,y:viewport.convertToViewportPoint(0,line.y)[1]})),
              ...images].sort((a,b)=>a.y-b.y);
          } catch(error){
            if(error.name==='AbortError') throw error;
            console.warn('PDF embedded image omitted',error);
          }
        }
        if (!lines.length) empty.push(index);
        output.push({lines,width:viewport.width,height:viewport.height});
        page.cleanup();
      }
    } finally { await loading.destroy(); }
    checkConversion();
    if (empty.length === output.length) throw Error('PDF 未识别到文字');
    renderRecognized(file.name.replace(/\.pdf$/i,''),output);
    compare(file);
    status(empty.length ? `未识别到文字的页：${empty.join('、')}，请与原文核对` : '转换完成，请与原文核对后导出 Word',1);
  };
  return alreadyRunning ? convert() : runConversion(convert);
}
const crcTable=Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0});function crc32(a){let c=0xffffffff;for(const x of a)c=crcTable[(c^x)&255]^(c>>>8);return(c^0xffffffff)>>>0}function zip(entries){let parts=[],central=[],offset=0;for(const [path,value] of entries){const n=enc.encode(path),d=typeof value==='string'?enc.encode(value):value,crc=crc32(d),h=new Uint8Array(30+n.length),v=new DataView(h.buffer);v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(6,0x800,true);v.setUint32(14,crc,true);v.setUint32(18,d.length,true);v.setUint32(22,d.length,true);v.setUint16(26,n.length,true);h.set(n,30);parts.push(h,d);let ch=new Uint8Array(46+n.length),cv=new DataView(ch.buffer);cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x800,true);cv.setUint32(16,crc,true);cv.setUint32(20,d.length,true);cv.setUint32(24,d.length,true);cv.setUint16(28,n.length,true);cv.setUint32(42,offset,true);ch.set(n,46);central.push(ch);offset+=h.length+d.length}let end=new Uint8Array(22),ev=new DataView(end.buffer),centralSize=central.reduce((n,a)=>n+a.length,0);ev.setUint32(0,0x06054b50,true);ev.setUint16(8,entries.length,true);ev.setUint16(10,entries.length,true);ev.setUint32(12,centralSize,true);ev.setUint32(16,offset,true);return new Blob([...parts,...central,end],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'})}
const esc=s=>String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[x]));const xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';const W='http://schemas.openxmlformats.org/wordprocessingml/2006/main',R='http://schemas.openxmlformats.org/officeDocument/2006/relationships',P='http://schemas.openxmlformats.org/package/2006/relationships';
async function wordBlob(){let media=[],rels=[];async function imageRun(node){if(!node.src.startsWith('data:image/'))return '';let im=await loadImg(node.src),c=document.createElement('canvas');let sc=Math.min(1,1600/Math.max(im.naturalWidth,im.naturalHeight));c.width=Math.max(1,Math.round(im.naturalWidth*sc));c.height=Math.max(1,Math.round(im.naturalHeight*sc));let x=c.getContext('2d');x.fillStyle='white';x.fillRect(0,0,c.width,c.height);x.drawImage(im,0,0,c.width,c.height);let n=media.length+1,id='rIdImg'+n,file='image'+n+'.jpg';media.push(['word/media/'+file,jpegBytes(c)]);rels.push(`<Relationship Id="${id}" Type="${R}/image" Target="media/${file}"/>`);let cx=Math.round(Math.min(c.width*9525,5200000)*(parseFloat(node.style.width)||100)/100),cy=Math.round(cx*c.height/c.width);return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="${n}" name="${file}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`}
function wordColor(value){
  if (!value) return '';
  if (/^#[\da-f]{6}$/i.test(value)) return value.slice(1);
  const match=value.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
  return match?match.slice(1).map(part=>Number(part).toString(16).padStart(2,'0')).join(''):'';
}
async function runs(node,fmt={}){if(node.nodeType===3){let t=node.textContent;if(!t)return '';let pr=(fmt.family?`<w:rFonts w:ascii="${esc(fmt.family)}" w:hAnsi="${esc(fmt.family)}"/>`:'')+
  (fmt.b?'<w:b/>':'')+(fmt.i?'<w:i/>':'')+(fmt.color?`<w:color w:val="${fmt.color}"/>`:'')+
  (fmt.sz?`<w:sz w:val="${fmt.sz}"/>`:'')+(fmt.u?'<w:u w:val="single"/>':'');return `<w:r>${pr?'<w:rPr>'+pr+'</w:rPr>':''}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`}if(node.nodeType!==1)return '';let t=node.tagName;if(t==='BR')return '<w:r><w:br/></w:r>';if(t==='IMG')return imageRun(node);let f={...fmt,b:fmt.b||['B','STRONG','H1','H2'].includes(t)||node.style.fontWeight==='bold',i:fmt.i||['I','EM'].includes(t)||node.style.fontStyle==='italic',u:fmt.u||t==='U'||node.style.textDecoration.includes('underline'),color:wordColor(node.style.color||node.getAttribute('color'))||fmt.color,family:node.style.fontFamily||node.getAttribute('face')||fmt.family,sz:t==='FONT'&&node.getAttribute('size')?[0,16,20,24,28,36,48,72][Number(node.getAttribute('size'))]:node.style.fontSize.endsWith('pt')?Math.round(parseFloat(node.style.fontSize)*2):t==='H1'?36:t==='H2'?28:fmt.sz};let out='';for(const child of node.childNodes)out+=await runs(child,f);return out}
async function para(node,prefix=''){let align=node.style?.textAlign,pr=(align==='center'||align==='right'||align==='justify')?`<w:jc w:val="${align==='justify'?'both':align}"/>`:'';if(node.style?.lineHeight)pr=`<w:spacing w:line="${Math.round(Number(node.style.lineHeight)*240)}" w:lineRule="auto"/>`+pr;if(node.tagName==='H1'||node.tagName==='H2')pr=`<w:pStyle w:val="Heading${node.tagName[1]}"/><w:keepNext/>`+pr;return `<w:p>${pr?'<w:pPr>'+pr+'</w:pPr>':''}${prefix?`<w:r><w:t xml:space="preserve">${esc(prefix)}</w:t></w:r>`:''}${await runs(node)}</w:p>`}
async function blocks(root, textWidth){let out='';for(const n of root.childNodes){if(n.nodeType===3){if(n.textContent.trim())out+=await para(n);continue}if(n.nodeType!==1)continue;if(Object.hasOwn(n.dataset,'pageBreak')){out+='<w:p><w:r><w:br w:type="page"/></w:r></w:p>';continue}let t=n.tagName;if(t==='TABLE'){let table='<w:tbl><w:tblPr><w:tblW w:w="'+textWidth+'" w:type="dxa"/><w:tblBorders>'+['top','left','bottom','right','insideH','insideV'].map(s=>`<w:${s} w:val="single" w:sz="4" w:color="AEB5AE"/>`).join('')+'</w:tblBorders></w:tblPr>';const {grid,positions}=tableGrid(n);
const cols=Math.max(1,...grid.map(row=>row.length));
table+='<w:tblGrid>'+Array.from({length:cols},()=>'<w:gridCol w:w="'+Math.floor(textWidth/cols)+'"/>').join('')+'</w:tblGrid>';
for(let y=0;y<grid.length;y++){
  table+='<w:tr>';
  for(let x=0;x<cols;){
    const cell=grid[y]?.[x];
    if(!cell){table+='<w:tc><w:p/></w:tc>';x++;continue;}
    const continuation=positions.get(cell).y<y;
    const span=cell.colSpan;
    const gridSpan=span>1?`<w:gridSpan w:val="${span}"/>`:'';
    const vertical=continuation?'<w:vMerge/>':cell.rowSpan>1?'<w:vMerge w:val="restart"/>':'';
    table+=`<w:tc><w:tcPr><w:tcW w:w="${Math.floor(textWidth*span/cols)}" w:type="dxa"/>${gridSpan}${vertical}</w:tcPr>${continuation?'<w:p/>':await para(cell)}</w:tc>`;
    x+=span;
  }
  table+='</w:tr>';
}
out+=table+'</w:tbl>'}else if(t==='UL'||t==='OL'){let i=0;for(const child of n.children)out+=await para(child,t==='UL'?'• ':`${++i}. `)}else if(t==='DIV'&&[...n.children].some(c=>['DIV','P','H1','H2','TABLE','UL','OL'].includes(c.tagName)))out+=await blocks(n,textWidth);else out+=await para(n)}return out||'<w:p/>'}
const margin = ['720','1134','1440'].includes(editor.dataset.margin) ? editor.dataset.margin : '1134';
const paper = (editor.dataset.pageSize || '595.3,841.9').split(',').map(value=>Math.max(1440,Math.min(31680,Math.round(Number(value)*20))));
let body=await blocks(editor,Math.max(720,paper[0]-2*Number(margin))),doc=`${xml}<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${body}<w:sectPr><w:pgSz w:w="${paper[0]}" w:h="${paper[1]}"/><w:pgMar w:top="${margin}" w:right="${margin}" w:bottom="${margin}" w:left="${margin}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;return zip([['[Content_Types].xml',`${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`],['_rels/.rels',`${xml}<Relationships xmlns="${P}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="word/document.xml"/></Relationships>`],['word/document.xml',doc],['word/_rels/document.xml.rels',`${xml}<Relationships xmlns="${P}"><Relationship Id="rIdStyles" Type="${R}/styles" Target="styles.xml"/>${rels.join('')}</Relationships>`],['word/styles.xml',`${xml}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="宋体"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="300" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>${[1,2].map(level=>`<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:qFormat/><w:pPr><w:outlineLvl w:val="${level-1}"/></w:pPr></w:style>`).join('')}</w:styles>`],...media])}
function count(){$('wordCount').textContent=(editor.innerText||'').trim().length+' 字符'}editor.addEventListener('input',count);editor.addEventListener('paste',e=>{e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'));count()});document.addEventListener('selectionchange',()=>{let s=window.getSelection();if(s.rangeCount&&editor.contains(s.anchorNode)&&editor.contains(s.focusNode))selection=s.getRangeAt(0).cloneRange()});function restoreSelection(){editor.focus();if(selection&&editor.contains(selection.commonAncestorContainer)){let s=window.getSelection();s.removeAllRanges();s.addRange(selection)}}$$('[data-cmd]').forEach(b=>{b.onmousedown=e=>e.preventDefault();b.onclick=()=>{restoreSelection();document.execCommand(b.dataset.cmd,false,b.dataset.val||null);count();queueDraft()}});bind('insertTable',()=>{let rows=Number(prompt('表格行数（1–20）','3')),cols=Number(prompt('表格列数（1–10）','3'));if(!Number.isInteger(rows)||!Number.isInteger(cols)||rows<1||rows>20||cols<1||cols>10)return;restoreSelection();document.execCommand('insertHTML',false,'<table><tbody>'+Array.from({length:rows},()=>'<tr>'+Array.from({length:cols},()=>'<td>&nbsp;</td>').join('')+'</tr>').join('')+'</tbody></table><p><br></p>');count();queueDraft()});$('inlineImage').onchange=task(async e=>{let f=e.target.files[0];e.target.value='';if(!f)return;let src=await fromFile(f);restoreSelection();document.execCommand('insertImage',false,src);count();queueDraft()});bind('newDoc',()=>newEditor('未命名文档',[]));bind('copyText',task(async()=>{await navigator.clipboard.writeText(editor.innerText);status('文字已复制')}));
// IndexedDB local library. Store editable HTML separately from the exported Word binary.
let dbPromise;function db(){if(!dbPromise)dbPromise=new Promise((res,rej)=>{let r=indexedDB.open('doc-studio-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('files',{keyPath:'id'});r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});return dbPromise}async function tx(mode,action){let d=await db();return new Promise((res,rej)=>{let t=d.transaction('files',mode),r=action(t.objectStore('files'));t.oncomplete=()=>res(Array.isArray(r.result)?r.result.map(restoreStoredFile):restoreStoredFile(r.result));t.onerror=()=>rej(t.error||r.error||Error('本地文件库写入失败'));t.onabort=()=>rej(t.error||Error('本地保存被取消'))})}function restoreStoredFile(record){
  if(!record?.blobBytes)return record;
  const {blobBytes,blobMime,...metadata}=record;
  return {...metadata,blob:new Blob([blobBytes],{type:blobMime})};
}
async function putFile(file){
  try{return await tx('readwrite',store=>store.put(file));}
  catch(error){
    if(!(file.blob instanceof Blob))throw error;
    const {blob,...metadata}=file;
    const blobBytes=await blob.arrayBuffer();
    return tx('readwrite',store=>store.put({...metadata,blobBytes,blobMime:blob.type}));
  }
}
const getFiles=()=>tx('readonly',s=>s.getAll()).then(files=>files.filter(file=>['PDF','DOCX'].includes(file.type)&&!file.deleted)),deleteFile=id=>tx('readwrite',s=>s.delete(id));async function saveEditor(blob){if(!docId)docId=crypto.randomUUID();let previous=await tx('readonly',s=>s.get(docId));if(previous?.deleted){previous=null;docId=crypto.randomUUID();}let f={...previous,id:docId,created:previous?.created||previous?.time||Date.now(),pages:editor.querySelectorAll('[data-page-break]').length+1,type:'DOCX',title:$('docTitle').value.trim()||'未命名文档',html:editor.innerHTML,paper:editor.dataset.pageSize,margin:editor.dataset.margin,time:Date.now(),blob:blob||await wordBlob()};await putFile(f);queueDraft();return f}bind('saveDoc',task(async()=>{await saveEditor();status('已保存到我的文件')}));bind('exportWord',task(async()=>{let b=await wordBlob();download(b,name($('docTitle').value,'docx'));try{await saveEditor(b);status('Word 文档已导出并保存')}catch(e){status('Word 已导出，但本地保存失败')}}));bind('dismissStatus',()=>$('status').hidden=true);bind('installHelp',()=>$('installDialog').showModal());bind('mobileInstall',()=>$('installDialog').showModal());bind('closeDialog',()=>$('installDialog').close());if('serviceWorker'in navigator)navigator.serviceWorker.register('./sw.js').catch(console.warn);window.addEventListener('DOMContentLoaded',()=>refreshFiles());
