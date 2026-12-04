'use strict';

let pdfLibrary;
async function loadPDFWriter() {
  if (!pdfLibrary) {
    pdfLibrary = script(vendor+'pdf-lib/pdf-lib.min.js').then(()=>window.PDFLib)
      .catch(error=>{pdfLibrary=null;throw error;});
  }
  return pdfLibrary;
}

function pageRange(value,total) {
  if (!value.trim()) return Array.from({length:total},(_,index)=>index);
  const result = [];
  for (const part of value.split(/[,，]/)) {
    const interval = part.trim().match(/^(\d+)(?:\s*-\s*(\d+))?$/);
    if (!interval) throw Error('页码格式应为 1,3-5');
    const first = Number(interval[1]), last = Number(interval[2] || interval[1]);
    if (first < 1 || last > total || first > last) throw Error(`页码超出 1–${total} 的范围`);
    for (let index = first; index <= last; index++) result.push(index-1);
  }
  return result;
}

async function saveToolPDF(pdf,title) {
  const blob = new Blob([await pdf.save()],{type:'application/pdf'});
  download(blob,name(title,'pdf'));
  await putFile({id:crypto.randomUUID(),type:'PDF',title,blob,time:Date.now(),pages:pdf.getPageCount()});
  status(`已导出 ${pdf.getPageCount()} 页 PDF`,1);
}

async function collectPages(files,action,range) {
  const {PDFDocument} = await loadPDFWriter();
  const output = await PDFDocument.create();
  let index = 0;
  for (const file of files) {
    checkConversion();
    status(`读取 ${++index}/${files.length} 份 PDF`,index/files.length);
    const original = await PDFDocument.load(await file.arrayBuffer());
    const indices = pageRange(action==='merge'?'':range,original.getPageCount());
    for (const page of await output.copyPages(original,indices)) output.addPage(page);
  }
  checkConversion();
  await saveToolPDF(output,`${action==='merge'?'合并':action==='split'?'提取':'排序'}_${files[0].name}`);
}

function encodeJpeg(canvas,quality) {
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('无法生成图片')),
    'image/jpeg',quality));
}

function bytesFromZip(blob) {
  return blob.slice(0,blob.size,'application/zip');
}

async function readPDFTool(file, action, range) {
  const lib = await getPDFJS();
  const loading = openPDF(lib,new Uint8Array(await file.arrayBuffer()));
  const output = [];
  const compressed = action==='compress' ? await (await loadPDFWriter()).PDFDocument.create() : null;
  try {
    const pdf = await loading.promise;
    const indices = pageRange(range,pdf.numPages);
    for (let position = 0; position < indices.length; position++) {
      checkConversion();
      const index = indices[position];
      status(`处理第 ${position+1}/${indices.length} 页`,position/indices.length);
      const page = await pdf.getPage(index+1);
      const base = page.getViewport({scale:1});
      if (action==='text') {
        const lines = textLayout(await page.getTextContent(),base.width);
        output.push(lines.map(line=>line.runs.map(run=>run.text).join('')).join('\n'));
      } else {
        const scale = Math.min(compressed?1.6:2.5,2600/Math.max(base.width,base.height));
        const view = page.getViewport({scale});
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(view.width);
        canvas.height = Math.ceil(view.height);
        try {
          await page.render({canvasContext:canvas.getContext('2d'),viewport:view}).promise;
          checkConversion();
          const image = await encodeJpeg(canvas,compressed ? .66 : .93);
          if (compressed) {
            const jpg = await compressed.embedJpg(await image.arrayBuffer());
            compressed.addPage([base.width,base.height]).drawImage(jpg,{
              x:0,y:0,width:base.width,height:base.height
            });
          } else output.push([`page-${String(position+1).padStart(3,'0')}.jpg`,
            new Uint8Array(await image.arrayBuffer())]);
        } finally { canvas.width=canvas.height=1; }
      }
      page.cleanup();
    }
  } finally { await loading.destroy(); }
  checkConversion();
  const basename = file.name.replace(/\.pdf$/i,'');
  if (compressed) {
    const bytes = await compressed.save();
    if (bytes.byteLength >= file.size) {
      status('图片压缩后的文件没有变小，建议保留原件');
      return;
    }
    const result = new Blob([bytes],{type:'application/pdf'});
    download(result,`${basename}-图片压缩.pdf`);
    await putFile({id:crypto.randomUUID(),type:'PDF',title:`${basename}-图片压缩`,blob:result,
      time:Date.now(),pages:compressed.getPageCount()});
    status(`压缩完成，${byteLabel(file.size)} → ${byteLabel(bytes.byteLength)}`,1);
  } else if (action==='text') {
    if (!output.join('').trim()) throw Error('选中页没有可提取的文字层，可先在扫描与转换中运行 OCR');
    download(new Blob([output.join('\n\n')],{type:'text/plain;charset=utf-8'}),`${basename}.txt`);
    status('已导出 PDF 文字',1);
  } else {
    download(bytesFromZip(zip(output)),`${basename}-页面图片.zip`);
    status(`已导出 ${output.length} 张页面图片`,1);
  }
}

bind('runPDFTool',task(()=>runConversion(async()=>{
  const files = [...$('toolsInput').files];
  const action = $('pdfAction').value;
  const range = $('toolRange').value;
  if (!files.length) throw Error('请选择 PDF');
  if (files.length>1 && action!=='merge') throw Error('请为此操作选择一份 PDF');
  if (action==='merge' && files.length<2) throw Error('合并需要至少两份 PDF');
  if (action==='word') await importPDF(files[0],true);
  else if (['merge','split','reorder'].includes(action)) await collectPages(files,action,range);
  else if (action==='xlsx') await convertSpreadsheet(files[0],range);
  else if (['sign','redact'].includes(action)) await exportMarkup(files[0],action);
  else await readPDFTool(files[0],action,range);
})));

const themeChoice = $('themeChoice');
try { themeChoice.value = localStorage.getItem('doc-studio-theme') || 'system'; } catch {}
function applyTheme() {
  const dark=window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.documentElement.dataset.theme=themeChoice.value==='system' ? (dark?'dark':'light') : themeChoice.value;
  document.querySelector('meta[name="theme-color"]').content=document.documentElement.dataset.theme==='dark'?'#16181c':'#f5f5f2';
  try { localStorage.setItem('doc-studio-theme',themeChoice.value); } catch {}
}
themeChoice.onchange = applyTheme;
window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change',applyTheme);
applyTheme();
bind('settingsInstall',()=>$('installDialog').showModal());
bind('prepareOffline',task(()=>runConversion(async()=>{
  if (!navigator.serviceWorker?.controller) throw Error('请刷新页面后再下载离线资源');
  await getWorker();
  checkConversion();
  status('正在缓存 PDF 和 Word 组件…');
  const manifest=await fetch(vendor+'offline-assets.json',{signal:conversion.signal});
  if (!manifest.ok) throw Error('离线资源清单无法加载');
  const assets=await manifest.json();
  for(let index=0;index<assets.length;index+=8) {
    checkConversion();
    status(`缓存文档资源 ${Math.min(assets.length,index+8)}/${assets.length}`,index/assets.length);
    await Promise.all(assets.slice(index,index+8).map(async asset=>{
      const response=await fetch(vendor+asset,{signal:conversion.signal});
      if(!response.ok) throw Error('离线资源下载失败，请重试');
      await response.arrayBuffer();
    }));
  }
  status('当前语言、PDF 和 Word 离线资源已缓存',1);
})));

$('toolOCRMode').onchange=()=>{$('ocrMode').value=$('toolOCRMode').value;};
$('ocrMode').onchange=()=>{$('toolOCRMode').value=$('ocrMode').value;};

if (!['127.0.0.1','localhost'].includes(location.hostname)) {
  for(const select of [$('ocrMode'),$('toolOCRMode')]){
    for(const option of [...select.options]){
      if(option.value!=='browser') option.remove();
    }
  }
  $('pdfAction').querySelector('[value="xlsx"]').remove();
}
