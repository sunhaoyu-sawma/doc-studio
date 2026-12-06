'use strict';

const draftKey = 'editor-draft';
let draftTimer;
let draftQueue = Promise.resolve();
let pendingDraft;
const fallbackDraftKey='doc-studio-draft-recovery';

function emergencyDraft(){
  try{
    const record=JSON.parse(localStorage.getItem(fallbackDraftKey) || 'null');
    return record?.type==='draft' ? record : null;
  }catch{return null;}
}

window.addEventListener('pagehide',()=>{
  if(!pendingDraft)return;
  try{
    const data=JSON.stringify(pendingDraft);
    if(data.length<2_000_000) localStorage.setItem(fallbackDraftKey,data);
  }catch{}
});


function queueDraft() {
  if (!$('edit').hidden) {
    const snapshot = {
      id: draftKey, type: 'draft', docId, title: $('docTitle').value,
      html: editor.innerHTML, margin:editor.dataset.margin, paper: editor.dataset.pageSize, time: Date.now()
    };
    pendingDraft=snapshot;
    $('draftStatus').textContent='正在保存草稿';
    clearTimeout(draftTimer);
    draftTimer = setTimeout(()=>{
      draftQueue = draftQueue.catch(()=>{}).then(()=>putFile(snapshot));
      draftQueue.then(()=>{
        if(pendingDraft!==snapshot)return;
        pendingDraft=null;
        try{
          if((emergencyDraft()?.time||0)<=snapshot.time) localStorage.removeItem(fallbackDraftKey);
        }catch{}
        $('draftStatus').textContent = '草稿已保存';
        $('restoreDraft').hidden = false;
      },()=>{$('draftStatus').textContent = '草稿保存失败';});
    },400);
  }
}

editor.addEventListener('input',queueDraft);
$('docTitle').addEventListener('input',queueDraft);
bind('restoreDraft',task(async()=>{
  const stored=await tx('readonly',store=>store.get(draftKey));
  const fallback=emergencyDraft();
  const draft=(fallback?.time||0)>(stored?.time||0)?fallback:stored;
  if (!draft) return;
  newEditor(draft.title,[]);
  docId = draft.docId;
  if (draft.margin) editor.dataset.margin = draft.margin;
  if (draft.paper) editor.dataset.pageSize = draft.paper;
  editor.innerHTML = draft.html;
  count();
  status('已恢复最近编辑草稿');
}));
tx('readonly',store=>store.get(draftKey)).then(draft=>{
  $('restoreDraft').hidden = !draft && !emergencyDraft();
}).catch(console.warn);

function byteLabel(bytes) {
  return bytes >= 1024**2 ? `${(bytes/1024**2).toFixed(1)} MB` : `${Math.ceil(bytes/1024)} KB`;
}

async function updateStorage(files) {
  const size = files.reduce((total,file)=>total+(file.blob?.size || 0),0);
  const estimate = await navigator.storage?.estimate?.().catch(()=>null);
  $('libraryStorage').textContent = `${files.length} 份 · 导出文件 ${byteLabel(size)}`+
    (estimate ? ` · 网站共使用 ${byteLabel(estimate.usage)}` : '');
  const folders = [...new Set(files.map(file=>file.folder).filter(Boolean))].sort();
  const select = $('folderFilter');
  const previous = select.value;
  select.replaceChildren(new Option('全部文件夹',''),...folders.map(folder=>new Option(folder,folder)));
  select.value = folders.includes(previous) ? previous : '';
}

let fileBeingRenamed;
function editFileInfo(file) {
  fileBeingRenamed=file.id;
  $('renameFileTitle').value=file.title;
  $('renameFileFolder').value=file.folder || '';
  $('renameFileDialog').showModal();
  $('renameFileTitle').select();
}
bind('renameFileCancel',()=>$('renameFileDialog').close());
$('renameFileForm').onsubmit=event=>{
  event.preventDefault();
  task(async()=>{
    const title=$('renameFileTitle').value.trim();
    if(!title)throw Error('请输入文件名称');
    const record=await tx('readonly',store=>store.get(fileBeingRenamed));
    if(!record || record.deleted)throw Error('文件已移至最近删除');
    const folder=$('renameFileFolder').value.trim();
    await putFile({...record,title,folder,time:Date.now()});
    if(record.id===docId)$('docTitle').value=title;
    $('renameFileDialog').close();
    await refreshFiles();
    status('文件信息已保存');
  })();
};

function blobAsDataUrl(blob) {
  return new Promise((resolve,reject)=>{
    const reader = new FileReader();
    reader.onload = ()=>resolve(reader.result);
    reader.onerror = ()=>reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

bind('backupLibrary',task(async()=>{
  const files = await getFiles();
  const records = [];
  for (const file of files) {
    records.push({...file,blob:await blobAsDataUrl(file.blob)});
  }
  const draft = await tx('readonly',store=>store.get(draftKey));
  download(new Blob([JSON.stringify({format:'doc-studio-library',version:1,records,draft})],
    {type:'application/json'}),'Doc-Studio-备份.json');
  status(`已导出 ${records.length} 份文件及编辑草稿备份`);
}));

// Imported editor content is untrusted. Rebuild the editable subset before inserting it.
function cleanEditorHtml(value) {
  const input = new DOMParser().parseFromString(value,'text/html');
  const allowed = new Set(['P','DIV','SPAN','FONT','H1','H2','B','STRONG','I','EM','U','BR','UL','OL',
    'LI','TABLE','TBODY','THEAD','TFOOT','TR','TD','TH','IMG']);
  const styles = ['fontFamily','fontSize','color','fontWeight','fontStyle','textDecoration',
    'textAlign','lineHeight','width','height'];
  function clean(node) {
    if (node.nodeType===3) return document.createTextNode(node.textContent);
    if (!allowed.has(node.tagName)) return document.createTextNode('');
    const element = document.createElement(node.tagName);
    for (const property of styles) element.style[property] = node.style[property];
    if (node.tagName==='FONT') {
      for (const field of ['face','size','color']) {
        if (node.hasAttribute(field)) element.setAttribute(field,node.getAttribute(field));
      }
    }
    if (node.tagName==='IMG') {
      const src = node.getAttribute('src') || '';
      if (/^data:image\/(jpeg|png|webp);base64,[a-z0-9+/=]+$/i.test(src)) element.src = src;
      else return document.createTextNode('');
    }
    if (node.matches('td,th')) {
      element.colSpan = Math.min(60,node.colSpan);
      element.rowSpan = Math.min(60,Math.max(1,node.rowSpan));
    }
    if (node.dataset.pageBreak !== undefined) element.dataset.pageBreak = '';
    for (const child of node.childNodes) element.append(clean(child));
    return element;
  }
  const wrapper = document.createElement('div');
  for (const child of input.body.childNodes) wrapper.append(clean(child));
  return wrapper.innerHTML;
}

bind('restoreLibrary',()=>$('backupInput').click());
$('backupInput').onchange = task(async event=>{
  const [file] = event.target.files;
  event.target.value = '';
  if (!file) return;
  if (file.size > 120*1024**2) throw Error('备份超过 120 MB，请分批恢复');
  const backup = JSON.parse(await file.text());
  if (backup.format!=='doc-studio-library' || backup.version!==1 || !Array.isArray(backup.records)) {
    throw Error('无法识别此 Doc Studio 备份');
  }
  const papers = value=>/^\d+(\.\d+)?,\d+(\.\d+)?$/.test(value || '') ? value : undefined;
  const records = [];
  for (const record of backup.records) {
    const types = {
      PDF:'application/pdf',
      DOCX:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    };
    if (!Object.hasOwn(types,record.type) || typeof record.title!=='string' ||
      !record.blob?.startsWith(`data:${types[record.type]};base64,`)) throw Error('备份含无效文件记录');
    const blob = await (await fetch(record.blob)).blob();
    records.push({
      id:crypto.randomUUID(),type:record.type,title:record.title,folder:String(record.folder || ''),
      html:cleanEditorHtml(record.html || ''),blob,thumb:/^data:image\/jpeg;base64,[a-z0-9+/=]+$/i.test(record.thumb || '')?record.thumb:undefined,time:Number(record.time) || Date.now(),
      created:Number(record.created) || Number(record.time) || Date.now(),
      pages:Number(record.pages) || undefined,paper:papers(record.paper),
      margin:['720','1134','1440'].includes(record.margin)?record.margin:undefined
    });
  }
  if (backup.draft?.html && !await tx('readonly',store=>store.get(draftKey))) {
    records.push({id:draftKey,type:'draft',title:String(backup.draft.title || '恢复草稿'),
      html:cleanEditorHtml(backup.draft.html),paper:papers(backup.draft.paper),time:Date.now()});
  }
  const database = await db();
  await new Promise((resolve,reject)=>{
    const transaction = database.transaction('files','readwrite');
    transaction.oncomplete = resolve;
    transaction.onabort = transaction.onerror = ()=>reject(transaction.error);
    for (const record of records) transaction.objectStore('files').put(record);
  });
  if (records.some(record=>record.type==='draft')) $('restoreDraft').hidden = false;
  await refreshFiles();
  status(`已恢复 ${backup.records.length} 份文件`);
});
