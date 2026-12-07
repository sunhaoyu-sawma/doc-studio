'use strict';

async function importWorkspaceFiles(files) {
  if (!files.length) return;
  const pdfs = files.filter(file => /\.pdf$/i.test(file.name) || file.type === 'application/pdf');
  const docs = files.filter(file => /\.docx$/i.test(file.name));
  if (pdfs.length || docs.length) {
    if (files.length !== 1) throw Error('PDF 或 Word 请单独导入');
    if (pdfs.length) return importPDF(pdfs[0]);
    return openWord(docs[0]);
  }
  if (files.some(file => !file.type.startsWith('image/') &&
      !/\.(jpe?g|png|heic|heif|webp|gif|bmp|tiff?)$/i.test(file.name))) {
    throw Error('请选择图片、PDF 或 DOCX 文件');
  }
  return addFiles(files);
}

function searchWorkspace() {
  show('library');
  $('searchFiles').focus();
  $('searchFiles').select();
}
bind('globalSearch',searchWorkspace);
document.addEventListener('keydown',event=>{
  if((event.metaKey || event.ctrlKey) && event.key.toLowerCase()==='k'){
    event.preventDefault();
    searchWorkspace();
  }
});

const dropShade=document.createElement('div');
dropShade.className='drop-shade';
dropShade.hidden=true;
dropShade.textContent='松开以导入文件';
document.body.append(dropShade);
let dropDepth=0;
document.addEventListener('dragenter',event=>{
  if(!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  dropDepth++;
  dropShade.hidden=false;
});
document.addEventListener('dragover',event=>{
  if(event.dataTransfer?.types.includes('Files')) event.preventDefault();
});
document.addEventListener('dragleave',()=>{
  dropDepth=Math.max(0,dropDepth-1);
  if(!dropDepth) dropShade.hidden=true;
});
document.addEventListener('drop',event=>{
  if(!event.dataTransfer?.files.length) return;
  event.preventDefault();
  dropDepth=0;
  dropShade.hidden=true;
  retakeIndex=-1;
  const files=[...event.dataTransfer.files];
  task(()=>importWorkspaceFiles(files))();
});

async function openSavedFile(file){
  await putFile({...file,accessed:Date.now()});
  if(file.type==='DOCX'){
    newEditor(file.title,[]);
    docId=file.id;
    editor.innerHTML=file.html;
    if(file.paper) editor.dataset.pageSize=file.paper;
    if(file.margin) editor.dataset.margin=file.margin;
    count();
  }else{
    const preview=$('filePreview');
    const link=$('previewDownload');
    const url=URL.createObjectURL(file.blob);
    const title=$('previewTitle');
    title.textContent=file.title;
    link.href=url;
    link.download=name(file.title,'pdf');
    preview.showModal();
    preview.addEventListener('close',()=>URL.revokeObjectURL(url),{once:true});
    const picture=$('previewCover');
    picture.hidden=true;
    const lib=await getPDFJS();
    const loading=openPDF(lib,new Uint8Array(await file.blob.arrayBuffer()));
    try{
      const pdf=await loading.promise;
      const page=await pdf.getPage(1);
      if(preview.open){
        const cover=await pageCanvas(page,1100,2);
        picture.src=cover.toDataURL('image/jpeg',.9);
        picture.hidden=false;
        if(!file.thumb) await putFile({...file,accessed:Date.now(),thumb:previewThumbnail(cover)});
      }
    }finally{await loading.destroy();}
  }
}
bind('closeFilePreview',()=>$('filePreview').close());

async function shareOrDownload(file){
  const filename=name(file.title,file.type.toLowerCase());
  const payload={files:[new File([file.blob],filename,{type:file.blob.type})]};
  if(navigator.canShare?.(payload)){
    try{await navigator.share(payload);return;}
    catch(error){if(error.name==='AbortError')return;}
  }
  download(file.blob,filename);
}

function rowAction(label,action){
  const button=document.createElement('button');
  button.textContent=label;
  button.onclick=action;
  return button;
}

let refreshSequence=0;
async function refreshFiles(){
  const sequence=++refreshSequence;
  try{
    const records=await tx('readonly',store=>store.getAll());
    if(sequence!==refreshSequence)return;
    const active=records.filter(file=>['PDF','DOCX'].includes(file.type) && !file.deleted);
    await updateStorage(active);
    if(sequence!==refreshSequence)return;
    const recent=[...active].sort((a,b)=>Math.max(b.accessed||0,b.time)-Math.max(a.accessed||0,a.time));
    const query=$('searchFiles').value.trim().toLocaleLowerCase();
    const folder=$('folderFilter').value;
    fill($('recent'),recent.slice(0,5));
    fill($('historyFiles'),recent);
    fill($('allFiles'),recent.filter(file=> (!folder || file.folder===folder) &&
      `${file.title} ${file.folder||''}`.toLocaleLowerCase().includes(query)),
      query?'未找到匹配的文件':'还没有保存的文件');
    fill($('deletedFiles'),records.filter(file=>file.deleted).sort((a,b)=>b.deleted-a.deleted),'最近删除为空');
  }catch(error){
    console.error(error);
    $('allFiles').textContent='本地文件库无法读取，请重试';
  }
}

function fill(container,files,empty='还没有保存的文件'){
  container.replaceChildren();
  if(!files.length){
    const message=document.createElement('div');
    message.className='empty';
    message.textContent=empty;
    container.append(message);
    return;
  }
  for(const file of files){
    const row=document.createElement('div');
    row.className='file';
    const thumb=document.createElement(file.thumb?'img':'span');
    thumb.className=file.thumb?'file-thumb':'filetype';
    if(file.thumb){thumb.src=file.thumb;thumb.alt='';thumb.loading='lazy';}
    else thumb.textContent=file.type;
    const body=document.createElement('div');
    body.className='filebody';
    const title=document.createElement('b');
    title.textContent=file.title;
    const info=document.createElement('small');
    info.textContent=[new Date(file.accessed||file.time).toLocaleDateString('zh-CN'),
      byteLabel(file.blob.size), file.pages?`${file.pages} 页`:null,file.folder].filter(Boolean).join(' · ');
    body.append(title,info);
    const actions=document.createElement('div');
    actions.className='file-actions';
    if(file.deleted){
      actions.append(rowAction('恢复',task(async()=>{
        const restored={...file};
        delete restored.deleted;
        await putFile(restored);
        await refreshFiles();
        status('文件已恢复');
      })),rowAction('永久删除',task(async()=>{
        if(!confirm(`永久删除「${file.title}」？`))return;
        await deleteFile(file.id);
        await refreshFiles();
      })));
    }else{
      actions.append(rowAction(file.type==='DOCX'?'继续编辑':'打开',task(()=>openSavedFile(file))),
        rowAction('重命名',task(()=>editFileInfo(file))),
        rowAction('导出',()=>shareOrDownload(file)),
        rowAction('删除',task(async()=>{
          await putFile({...file,deleted:Date.now()});
          if(docId===file.id) docId=null;
          await refreshFiles();
          status('已移至最近删除');
        })));
    }
    row.append(thumb,body,actions);
    container.append(row);
  }
}
$('searchFiles').oninput=refreshFiles;
$('folderFilter').onchange=refreshFiles;

const pointers=new Map();
let pinch;
let zoom=1;
function touchDistance(){
  const [first,second]=pointers.values();
  return Math.hypot(first.x-second.x,first.y-second.y);
}
for(const [eventName,handler] of Object.entries({
  pointerdown(event){
    if(event.pointerType!=='touch')return;
    pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(pointers.size!==2)return;
    drag=-1;
    pinch={distance:touchDistance(),zoom};
    event.stopImmediatePropagation();
  },
  pointermove(event){
    if(!pointers.has(event.pointerId))return;
    pointers.set(event.pointerId,{x:event.clientX,y:event.clientY});
    if(!pinch||pointers.size<2)return;
    zoom=Math.min(3,Math.max(1,pinch.zoom*touchDistance()/Math.max(1,pinch.distance)));
    canvas.style.setProperty('--scan-zoom',zoom);
    event.stopImmediatePropagation();
  },
  pointerup(event){
    pointers.delete(event.pointerId);
    if(pointers.size<2)pinch=null;
  }
})){
  canvas.addEventListener(eventName,handler,true);
  if(eventName==='pointerup')canvas.addEventListener('pointercancel',handler,true);
}
bind('zoomReset',()=>{zoom=1;canvas.style.removeProperty('--scan-zoom');});

function previewThumbnail(source,maxSize=128){
  const thumb=document.createElement('canvas');
  const scale=Math.min(1,maxSize/Math.max(source.width,source.height));
  thumb.width=Math.max(1,Math.round(source.width*scale));
  thumb.height=Math.max(1,Math.round(source.height*scale));
  thumb.getContext('2d').drawImage(source,0,0,thumb.width,thumb.height);
  return thumb.toDataURL('image/jpeg',.78);
}

bind('autoRotate',task(()=>runConversion(async()=>{
  const page=pages[current];
  if(!page)throw Error('请先添加照片');
  const source=await processed({...page,filter:'original'});
  const engine=await getWorker();
  const choices=[];
  try{
    await engine.setParameters({tessedit_pageseg_mode:'6'});
    for(let turn=0;turn<4;turn++){
      checkConversion();
      status(`检查文字方向 ${turn+1}/4`,turn/4);
      const candidate=rotatedCanvas(source,turn,960);
      try{
        const result=await recognizeData(engine,candidate);
        const chars=result.text.replace(/\s/g,'').length;
        choices.push({turn,score:result.confidence*Math.min(chars,180)/180,chars});
      }finally{candidate.width=candidate.height=1;}
    }
    choices.sort((a,b)=>b.score-a.score);
    const [best,next]=choices;
    if(best.chars<12 || best.score-next.score<8){
      status('文字方向不明确，请使用手动旋转');
      return;
    }
    if(best.turn){
      const corrected=rotatedCanvas(source,best.turn,3200);
      page.src=dataURL(corrected);
      corrected.width=corrected.height=1;
      await saveScanDraft();
    }
    cropPoints=null;
    await render();
    status(best.turn?'已校正文字方向':'文字方向已正确',1);
  }finally{source.width=source.height=1;}
})));

function rotatedCanvas(source,turn,limit) {
  const output=document.createElement('canvas');
  const scale=Math.min(1,limit/Math.max(source.width,source.height));
  const width=Math.max(1,Math.round(source.width*scale)),height=Math.max(1,Math.round(source.height*scale));
  output.width=turn%2?height:width;
  output.height=turn%2?width:height;
  const context=output.getContext('2d');
  context.translate(output.width/2,output.height/2);
  context.rotate(turn*Math.PI/2);
  context.drawImage(source,-width/2,-height/2,width,height);
  return output;
}

const scanDraftId='scan-draft';
async function saveScanDraft(){
  const snapshot={id:scanDraftId,type:'scan-draft',pages:pages.map(page=>({...page})),current};
  try{
    await putFile(snapshot);
    $('scanDraftStatus').textContent=pages.length?'扫描页已保存在此设备':'';
  }catch(error){
    console.error(error);
    $('scanDraftStatus').textContent='扫描页保存失败，请先导出';
  }
}

tx('readonly',store=>store.get(scanDraftId)).then(saved=>{
  if(!pages.length && saved?.pages?.length){
    pages=saved.pages;
    current=Math.min(pages.length-1,Math.max(0,saved.current));
    $('scanDraftStatus').textContent='已恢复上次扫描页';
    return render();
  }
}).catch(console.warn);


async function prepareScanPhoto(file,filter='original'){
  const original=await fromFile(file);
  const page={original,src:original,filter,cropped:false};
  const source=await processed({...page,filter:'original'});
  try{
    const corners=await detectPaper(source);
    if(corners){
      const corrected=await warp(source,corners);
      try{page.src=dataURL(corrected);page.cropped=true;}
      finally{corrected.width=corrected.height=1;}
    }
  }catch(error){console.warn('Automatic crop skipped',error);}
  finally{source.width=source.height=1;}
  return page;
}

function showPhotoResult(file,saved,scan){
  $('photoResultTitle').textContent=file.type==='PDF'?'照片已转为 PDF':'照片已转为可编辑 Word';
  $('photoResultDetails').textContent=saved?'已保存到「我的文件」。可分享或存储到系统文件。':'可分享或存储到系统文件。本地文件库保存失败。';
  const preview=$('photoResultPreview');
  preview.hidden=!scan;
  if(scan)preview.src=scan.preview;
  else preview.removeAttribute('src');
  const adjust=$('photoResultAdjust');
  adjust.hidden=!scan;
  if(scan){
    $('photoResultDetails').textContent=`共 ${scan.inputs.length} 页 · 首页预览`+
      (saved?' · 已存入我的文件':' · 请分享或保存副本');
    adjust.onclick=task(async()=>{
      $('photoResult').close();
      current=pages.length;
      pages.push(...scan.inputs);
      cropPoints=null;
      show('scan');
      await saveScanDraft();
      await render();
    });
  }
  const button=$('photoResultShare');
  const filename=name(file.title,file.type.toLowerCase());
  const shareFile=new File([file.blob],filename,{type:file.blob.type});
  button.hidden=!navigator.canShare?.({files:[shareFile]});
  $('photoResultSave').className=button.hidden?'primary':'secondary';
  button.onclick=()=>shareOrDownload(file);
  $('photoResultSave').textContent=file.type==='PDF'?'保存 PDF':'保存 Word';
  $('photoResultSave').onclick=()=>download(file.blob,name(file.title,file.type.toLowerCase()));
  $('photoResultEdit').textContent=file.type==='DOCX'?'继续编辑':'关闭';
  $('photoResult').showModal();
}
bind('photoResultEdit',()=>$('photoResult').close());

for(const [format,input,buttons] of [
  ['PDF','photoPDFInput',['imageTool','toolPhotoPDF']],
  ['DOCX','photoWordInput',['ocrTool','toolPhotoWord']]
]){
  for(const button of buttons)bind(button,()=>$(input).click());
  $(input).onchange=event=>{
    const files=[...event.target.files];
    event.target.value='';
    if(!files.length)return;
    task(()=>runConversion(async()=>{
      const inputs=[];
      for(const [index,file] of files.entries()){
        checkConversion();
        status(`正在校正照片 ${index+1}/${files.length}`,index/files.length);
        inputs.push(await prepareScanPhoto(file,'color'));
      }
      checkConversion();
      if(format==='PDF'){
        const uncertain=inputs.filter(page=>!page.cropped);
        if(uncertain.length){
          await confirmPhotoCorners(uncertain,inputs);
          checkConversion();
        }
        await makePDF(inputs,true);
      }else{
        await recognizePhotos(inputs);
        const blob=await wordBlob();
        checkConversion();
        let file={type:'DOCX',blob,title:$('docTitle').value};
        let saved=true;
        try{file=await saveEditor(blob)}catch{saved=false;}
        showPhotoResult(file,saved);
      }
    }))();
  };
}

async function confirmPhotoCorners(uncertain,all){
  const modal=$('cornerReview'), surface=$('cornerCanvas'), context=surface.getContext('2d');
  const signal=conversion.signal;
  async function review(page){
    const source=await processed({...page,filter:'original'});
    const photo=rotatedCanvas(source,0,820);
    source.width=source.height=1;
    try{
      surface.width=photo.width;surface.height=photo.height;
      const w=surface.width,h=surface.height;
      const points=[{x:w*.06,y:h*.06},{x:w*.94,y:h*.06},{x:w*.94,y:h*.94},{x:w*.06,y:h*.94}];
      function draw(){
        context.drawImage(photo,0,0);
        context.strokeStyle='#42e6b0';context.fillStyle='#42e6b0';context.lineWidth=3;
        context.beginPath();
        points.forEach((point,index)=>index?context.lineTo(point.x,point.y):context.moveTo(point.x,point.y));
        context.closePath();context.stroke();
        for(const point of points){
          context.beginPath();context.arc(point.x,point.y,Math.max(8,w*.02),0,Math.PI*2);context.fill();
        }
      }
      let corner=-1;
      function position(event){
        const bounds=surface.getBoundingClientRect();
        return {x:Math.max(0,Math.min(w-1,(event.clientX-bounds.left)*w/bounds.width)),
          y:Math.max(0,Math.min(h-1,(event.clientY-bounds.top)*h/bounds.height))};
      }
      surface.onpointerdown=event=>{
        const point=position(event);
        const distances=points.map(p=>Math.hypot(p.x-point.x,p.y-point.y));
        if(Math.min(...distances)>w*.11)return;
        corner=distances.indexOf(Math.min(...distances));
        surface.setPointerCapture(event.pointerId);
      };
      surface.onpointermove=event=>{if(corner>=0){points[corner]=position(event);draw();}};
      surface.onpointerup=surface.onpointercancel=()=>{corner=-1;};
      $('cornerTitle').textContent=`确认第 ${all.indexOf(page)+1}/${all.length} 页纸边`;
      $('cornerError').textContent='';
      draw();
      checkConversion();
      modal.showModal();
      await new Promise((resolve,reject)=>{
        const cancel=()=>{signal.removeEventListener('abort',cancel);modal.close();reject(new DOMException('已取消','AbortError'));};
        signal.addEventListener('abort',cancel,{once:true});
        modal.oncancel=event=>{event.preventDefault();cancel();};
        $('cornerCancel').onclick=cancel;
        const done=()=>{signal.removeEventListener('abort',cancel);modal.close();resolve();};
        $('cornerWhole').onclick=done;
        $('cornerAccept').onclick=async()=>{
          $('cornerAccept').disabled=true;
          const original=await processed({...page,filter:'original'}).catch(error=>{
            $('cornerError').textContent=error.message;
          });
          try{
            if(!original)return;
            const result=await warp(original,points.map(({x,y})=>({x:x*original.width/w,y:y*original.height/h})));
            try{signal.throwIfAborted();page.src=dataURL(result);page.cropped=true;}
            finally{result.width=result.height=1;}
            done();
          }catch(error){$('cornerError').textContent=error.message;}
          finally{
            if(original)original.width=original.height=1;
            $('cornerAccept').disabled=false;
          }
        };
      }).finally(()=>{modal.oncancel=null;});
    }finally{photo.width=photo.height=1;}
  }
  for(const page of uncertain){checkConversion();await review(page);}
}
