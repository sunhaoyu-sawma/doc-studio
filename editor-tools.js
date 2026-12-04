'use strict';

if (window.innerWidth>700) document.querySelector('.editor-advanced').open=true;

function selectedElement(selector) {
  const anchor = selection?.startContainer;
  const element = anchor?.nodeType===1 ? anchor : anchor?.parentElement;
  return element?.closest(selector);
}

function applyLineSpacing() {
  const block=selectedElement('p,h1,h2,div,li');
  if (!block || !editor.contains(block)) return;
  block.style.lineHeight=$('lineSpacing').value;
  queueDraft();
}

$('lineSpacing').onchange=applyLineSpacing;
$('paperSize').onchange=()=>{
  editor.dataset.pageSize=$('paperSize').value;
  queueDraft();
};
$('pageMargin').onchange=()=>{
  editor.dataset.margin=$('pageMargin').value;
  queueDraft();
};

for (const [id,command] of [['fontFace','fontName'],['fontPoints','fontSize'],['textColor','foreColor']]) {
  $(id).onchange=()=>{
    restoreSelection();
    document.execCommand(command,false,$(id).value);
    queueDraft();
  };
}

window.addEventListener('beforeprint',()=>{
  const css=document.createElement('style');
  css.id='print-page-style';
  const [width,height]=(editor.dataset.pageSize || '595.3,841.9').split(',').map(Number);
  const margin=Number(editor.dataset.margin || '1134')/20;
  if([width,height,margin].every(value=>Number.isFinite(value)&&value>0)) {
    css.textContent=`@page {size:${width}pt ${height}pt; margin:${margin}pt}`;
    document.head.append(css);
  }
});
window.addEventListener('afterprint',()=>$('print-page-style')?.remove());
bind('printEditor',()=>window.print());
let mergeStart;
function tableGrid(table) {
  const grid = [];
  const positions = new Map();
  Array.from(table.rows).forEach((row,y)=>{
    grid[y] ||= [];
    let x=0;
    for (const cell of row.cells) {
      while(grid[y][x]) x++;
      positions.set(cell,{x,y});
      for(let rowIndex=y;rowIndex<Math.min(y+cell.rowSpan,table.rows.length);rowIndex++){
        grid[rowIndex] ||= [];
        for(let column=x;column<x+cell.colSpan;column++) grid[rowIndex][column]=cell;
      }
      x+=cell.colSpan;
    }
  });
  return {grid,positions};
}

bind('markCell',()=>{
  mergeStart=selectedElement('td,th');
  status(mergeStart ? '已标记起点，选择矩形对角的单元格后点击合并' : '请将光标放在起始单元格内');
});
bind('mergeCells',()=>{
  const end=selectedElement('td,th'),table=end?.closest('table');
  if (!mergeStart || !table || mergeStart.closest('table')!==table) {
    status('请在同一表格内标记起点和终点');
    return;
  }
  const {grid,positions}=tableGrid(table);
  const a=positions.get(mergeStart),b=positions.get(end);
  const top=Math.min(a.y,b.y),bottom=Math.max(a.y,b.y);
  const left=Math.min(a.x,b.x),right=Math.max(a.x,b.x);
  const cells=new Set();
  for(let y=top;y<=bottom;y++) {
    for(let x=left;x<=right;x++) {
      const cell=grid[y]?.[x];
      if(!cell || cell.rowSpan!==1 || cell.colSpan!==1){
        status('请先拆分选区内已有的合并单元格');
        return;
      }
      cells.add(cell);
    }
  }
  const first=grid[top][left];
  cells.delete(first);
  for(const cell of cells){
    if(cell.textContent.trim() || cell.querySelector('img')){
      first.append(document.createElement('br'),...cell.childNodes);
    }
    cell.remove();
  }
  first.rowSpan=bottom-top+1;
  first.colSpan=right-left+1;
  mergeStart=null;
  queueDraft();
  status('已合并单元格');
});
bind('splitCell',()=>{
  const cell=selectedElement('td,th'),table=cell?.closest('table');
  if(!cell || (cell.rowSpan===1 && cell.colSpan===1)) {
    status('请选择一个已合并单元格');
    return;
  }
  const {positions}=tableGrid(table);
  const {x,y}=positions.get(cell);
  const width=cell.colSpan,height=cell.rowSpan;
  for(let row=y;row<y+height;row++){
    const children=Array.from(table.rows[row].cells);
    const next=children.find(item=>positions.get(item).x>x) || null;
    for(let column=row===y?1:0;column<width;column++){
      const empty=table.rows[row].insertBefore(document.createElement('td'),next);
      empty.append(document.createElement('br'));
    }
  }
  cell.rowSpan=cell.colSpan=1;
  queueDraft();
  status('已拆分单元格');
});

let activeImage;
editor.addEventListener('click',event=>{
  activeImage=event.target.closest('img');
  $('imageWidth').disabled=!activeImage;
  $('moveImageUp').disabled=!activeImage;
  $('moveImageDown').disabled=!activeImage;
  if(activeImage) $('imageWidth').value=parseInt(activeImage.style.width,10)||100;
});
$('imageWidth').oninput=()=>{
  if(editor.contains(activeImage)){
    activeImage.style.width=`${$('imageWidth').value}%`;
    queueDraft();
  }
};
function moveImage(direction){
  if(!editor.contains(activeImage)) return;
  let block=activeImage;
  while(block.parentElement!==editor) block=block.parentElement;
  const target=direction<0?block.previousElementSibling:block.nextElementSibling;
  if(!target) return;
  target[direction<0?'before':'after'](block);
  queueDraft();
}
bind('moveImageUp',()=>moveImage(-1));
bind('moveImageDown',()=>moveImage(1));
