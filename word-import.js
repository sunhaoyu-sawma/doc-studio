'use strict';

let wordReader;
async function openWord(file) {
  if(!/\.docx$/i.test(file.name)) throw Error('请选择 .docx 文件');
  if(file.size>64*1024**2) throw Error('请将超过 64 MB 的 Word 文件拆分后再转换');
  status('正在读取 Word 文档…');
  wordReader ||= script(vendor+'mammoth/mammoth.browser.min.js')
    .then(()=>window.mammoth).catch(error=>{wordReader=null;throw error;});
  const importer=await wordReader;
  const result=await importer.convertToHtml({arrayBuffer:await file.arrayBuffer()},{
    externalFileAccess:false
  });
  newEditor(file.name.replace(/\.docx$/i,''),[]);
  editor.innerHTML=cleanEditorHtml(result.value);
  count();
  queueDraft();
  status(result.messages.length?
    'Word 内容已导入，有部分格式需要校对。可在编辑器打印为 PDF':
    'Word 内容已导入。可在编辑器打印为 PDF',1);
}

bind('wordToPDF',()=>$('wordInput').click());
$('wordInput').onchange=task(async event=>{
  const [file]=event.target.files;
  event.target.value='';
  if(file) await openWord(file);
});
