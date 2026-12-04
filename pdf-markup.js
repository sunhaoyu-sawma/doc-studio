'use strict';

let markupFile, markupPage, markupStart, markupRect, markupLoading, signatureInk;
const markupPreview = $('markupCanvas');
const signaturePad = $('signaturePad');
let redactions = new Map();

async function showMarkupPage() {
  if (markupLoading) await markupLoading.destroy();
  const file=$('toolsInput').files[0];
  if(markupFile!==file) redactions=new Map();
  markupFile=file;
  markupPage=Number($('markupPage').value);
  markupRect=null;
  markupPreview.hidden=true;
  $('markupOverlays').replaceChildren();
  if(!markupFile || $('toolsInput').files.length!==1 || !Number.isInteger(markupPage) || markupPage<1) {
    throw Error('请选择一份 PDF 和有效页码');
  }
  const lib = await getPDFJS();
  const loading = openPDF(lib,new Uint8Array(await markupFile.arrayBuffer()));
  markupLoading = loading;
  try {
    const pdf = await loading.promise;
    if (markupPage>pdf.numPages) throw Error(`此文件只有 ${pdf.numPages} 页`);
    const page = await pdf.getPage(markupPage);
    const base = page.getViewport({scale:1});
    const viewport = page.getViewport({scale:Math.min(1.4,950/Math.max(base.width,base.height))});
    markupPreview.width = Math.ceil(viewport.width);
    markupPreview.height = Math.ceil(viewport.height);
    await page.render({canvasContext:markupPreview.getContext('2d'),viewport}).promise;
    markupPreview.hidden = false;
    paintMarkupSelection();
    status('请在预览中拖出区域');
  } finally {
    if (markupLoading===loading) markupLoading=null;
    await loading.destroy();
  }
}
bind('previewMarkup',task(showMarkupPage));

function pointOn(element,event) {
  const rect = element.getBoundingClientRect();
  const clamp = value=>Math.min(1,Math.max(0,value));
  return {x:clamp((event.clientX-rect.left)/rect.width), y:clamp((event.clientY-rect.top)/rect.height)};
}

markupPreview.onpointerdown = event=>{
  markupPreview.setPointerCapture(event.pointerId);
  markupStart = pointOn(markupPreview,event);
};
markupPreview.onpointerup = event=>{
  if (!markupStart) return;
  const end = pointOn(markupPreview,event);
  markupRect = {
    x:Math.min(markupStart.x,end.x), y:Math.min(markupStart.y,end.y),
    width:Math.abs(end.x-markupStart.x), height:Math.abs(end.y-markupStart.y)
  };
  markupStart=null;
  if (markupRect.width<.006 || markupRect.height<.006) return;
  if ($('pdfAction').value==='redact') {
    const areas=redactions.get(markupPage) || [];
    redactions.set(markupPage,[...areas,markupRect]);
  }
  paintMarkupSelection();
  status(`已选第 ${markupPage} 页区域`);
};
function paintMarkupSelection(){
  const layer=$('markupOverlays');
  layer.replaceChildren();
  const areas=$('pdfAction').value==='redact' ? redactions.get(markupPage) || [] : markupRect ? [markupRect] : [];
  for(const area of areas){
    const selection=document.createElement('span');
    selection.className='markup-selection';
    selection.style.left=`${area.x*100}%`;
    selection.style.top=`${area.y*100}%`;
    selection.style.width=`${area.width*100}%`;
    selection.style.height=`${area.height*100}%`;
    layer.append(selection);
  }
  const count=[...redactions.values()].reduce((sum,items)=>sum+items.length,0);
  $('clearRedactions').textContent=`撤销本页最后一处（共 ${count} 处）`;
  $('clearRedactions').disabled=!areas.length;
}
bind('clearRedactions',()=>{
  const areas=redactions.get(markupPage) || [];
  areas.pop();
  if(!areas.length) redactions.delete(markupPage);
  paintMarkupSelection();
});
markupPreview.onpointercancel = ()=>markupStart=null;

let previousStroke;
signaturePad.onpointerdown = event=>{
  signaturePad.setPointerCapture(event.pointerId);
  previousStroke = pointOn(signaturePad,event);
};
signaturePad.onpointermove = event=>{
  if (!previousStroke) return;
  const next = pointOn(signaturePad,event), context = signaturePad.getContext('2d');
  context.beginPath();
  context.strokeStyle='#151515';
  context.lineWidth=4;
  context.lineCap='round';
  context.moveTo(previousStroke.x*signaturePad.width,previousStroke.y*signaturePad.height);
  context.lineTo(next.x*signaturePad.width,next.y*signaturePad.height);
  context.stroke();
  signatureInk = true;
  previousStroke=next;
};
signaturePad.onpointerup = signaturePad.onpointercancel = ()=>previousStroke=null;
bind('clearSignature',()=>{
  signaturePad.getContext('2d').clearRect(0,0,signaturePad.width,signaturePad.height);
  signatureInk = false;
});

function updateMarkupPanel() {
  const action = $('pdfAction').value;
  $('markupBox').hidden = !['redact','sign'].includes(action);
  $('signatureControls').hidden = action!=='sign';
  $('clearRedactions').hidden = action!=='redact';
  paintMarkupSelection();
  $('markupInfo').textContent = action==='redact'
    ? '可在各页拖框选择多个敏感区域。输出会重新生成每页图像并移除原文字层、链接和附件。'
    : '在签字板手写签名，再在页面上拖框指定位置。输出含图像签名。';
}
$('pdfAction').addEventListener('change',updateMarkupPanel);
updateMarkupPanel();

async function exportMarkup(file, action) {
  if (markupFile!==file || (action==='redact' && !redactions.size) ||
      (action==='sign' && (markupPreview.hidden || Number($('markupPage').value)!==markupPage ||
        !markupRect || markupRect.width<.006 || markupRect.height<.006))){
    throw Error('请预览当前文件并拖框选定区域');
  }
  if (action==='sign' && !signatureInk) throw Error('请先在签字板手写签名');
  const area = {...markupRect}, number = markupPage;
  const rectangles=new Map([...redactions].map(([page,areas])=>[page,[...areas]]));
  const lib = await getPDFJS();
  const writer = await loadPDFWriter();
  const loading = openPDF(lib,new Uint8Array(await file.arrayBuffer()));
  const output = await writer.PDFDocument.create();
  try {
    const pdf=await loading.promise;
    const signature = action==='sign' ? await writer.PDFDocument.load(await file.arrayBuffer()) : null;
    for (let numberNow=1;numberNow<=pdf.numPages;numberNow++) {
      checkConversion();
      status(`处理 ${numberNow}/${pdf.numPages} 页`,numberNow/pdf.numPages);
      if (signature) {
        const [copy] = await output.copyPages(signature,[numberNow-1]);
        output.addPage(copy);
        if (numberNow===number) {
          const preview = (await pdf.getPage(number)).getViewport({scale:1});
          const convert = (x,y)=>preview.convertToPdfPoint(x*preview.width,y*preview.height);
          const [x,y] = convert(area.x,area.y+area.height);
          const [endX,endY] = convert(area.x+area.width,area.y+area.height);
          const [topX,topY] = convert(area.x,area.y);
          const image = await output.embedPng(signaturePad.toDataURL('image/png'));
          copy.drawImage(image,{x,y,width:Math.hypot(endX-x,endY-y),
            height:Math.hypot(topX-x,topY-y),
            rotate:writer.degrees(Math.atan2(endY-y,endX-x)*180/Math.PI)});
        }
        continue;
      }
      const page = await pdf.getPage(numberNow);
      const base = page.getViewport({scale:1});
      const view = page.getViewport({scale:Math.min(2.8,2900/Math.max(base.width,base.height))});
      const canvas=document.createElement('canvas');
      canvas.width=Math.ceil(view.width);
      canvas.height=Math.ceil(view.height);
      const context=canvas.getContext('2d');
      try {
        await page.render({canvasContext:context,viewport:view}).promise;
        const width=canvas.width,height=canvas.height;
        for(const area of rectangles.get(numberNow) || []) {
          context.fillStyle='#000';
          const left=Math.floor(area.x*width),top=Math.floor(area.y*height);
          context.fillRect(left,top,Math.ceil((area.x+area.width)*width)-left,
            Math.ceil((area.y+area.height)*height)-top);
        }
        const jpeg=await output.embedJpg(await (await encodeJpeg(canvas,.94)).arrayBuffer());
        output.addPage([base.width,base.height]).drawImage(jpeg,{x:0,y:0,width:base.width,height:base.height});
      } finally {canvas.width=canvas.height=1;page.cleanup();}
    }
  } finally {await loading.destroy();}
  checkConversion();
  await saveToolPDF(output,`${action==='sign'?'签名':'永久打码'}_${file.name}`);
}
