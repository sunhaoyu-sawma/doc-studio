'use strict';

const spreadsheetMime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

function spreadsheetAddress(row,column) {
  let letters='';
  for(let n=column+1;n>0;n=Math.floor((n-1)/26)) letters=String.fromCharCode(65+(n-1)%26)+letters;
  return letters+(row+1);
}

function worksheet(cells) {
  const namespace='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rowMap=new Map();
  const merges=[];
  for(const cell of cells){
    const address=spreadsheetAddress(cell.row,cell.column);
    const text=cell.lines.map(line=>line.text).join('\n');
    if(!rowMap.has(cell.row)) rowMap.set(cell.row,[]);
    const values=rowMap.get(cell.row);
    const simpleNumber=/^-?(?:0|[1-9]\d{0,12})(?:\.\d{1,6})?$/.test(text);
    values.push(simpleNumber ? `<c r="${address}"><v>${text}</v></c>` :
      `<c r="${address}" t="inlineStr"><is><t xml:space="preserve">${esc(text)}</t></is></c>`);
    if(cell.rowSpan>1 || cell.columnSpan>1){
      const end=spreadsheetAddress(cell.row+cell.rowSpan-1,cell.column+cell.columnSpan-1);
      merges.push(`<mergeCell ref="${address}:${end}"/>`);
    }
  }
  const rows=[...rowMap].map(([index,values])=>`<row r="${index+1}">${values.join('')}</row>`);
  return `${xml}<worksheet xmlns="${namespace}"><sheetData>${rows.join('')}</sheetData>${merges.length?
    `<mergeCells count="${merges.length}">${merges.join('')}</mergeCells>`:''}</worksheet>`;
}

function workbookBlob(tables) {
  const sheets=tables.map((table,index)=>{
    const number=index+1;
    return {name:`页${table.page}-表${table.index}`,number,path:`worksheets/sheet${number}.xml`,
      content:worksheet(table.cells)};
  });
  const parts=[
    ['[Content_Types].xml',`${xml}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>${sheets.map(sheet=>`<Override PartName="/xl/${sheet.path}" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`],
    ['_rels/.rels',`${xml}<Relationships xmlns="${P}"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml',`${xml}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${R}"><sheets>${sheets.map(sheet=>`<sheet name="${sheet.name}" sheetId="${sheet.number}" r:id="rId${sheet.number}"/>`).join('')}</sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels',`${xml}<Relationships xmlns="${P}">${sheets.map(sheet=>`<Relationship Id="rId${sheet.number}" Type="${R}/worksheet" Target="${sheet.path}"/>`).join('')}</Relationships>`],
    ...sheets.map(sheet=>['xl/'+sheet.path,sheet.content])
  ];
  const file=zip(parts);
  return file.slice(0,file.size,spreadsheetMime);
}

async function convertSpreadsheet(file, range) {
  if ($('ocrMode').value!=='structure') throw Error('请先将识别引擎切换为 Mac Vision 文档结构');
  const lib=await getPDFJS();
  const loading=openPDF(lib,new Uint8Array(await file.arrayBuffer()));
  const tables=[];
  try{
    const pdf=await loading.promise;
    const indices=pageRange(range,pdf.numPages);
    for(let offset=0;offset<indices.length;offset++){
      checkConversion();
      const number=indices[offset]+1;
      status(`识别表格 ${offset+1}/${indices.length} 页`,offset/indices.length);
      const page=await pdf.getPage(number);
      const canvas=await pageCanvas(page,2600,2.6);
      try{
        const result=await recognizeLayout(canvas);
        result.filter(block=>block.cells?.length).forEach((block,index)=>{
          tables.push({page:number,index:index+1,cells:block.cells});
        });
      }finally{canvas.width=canvas.height=1;page.cleanup();}
    }
  }finally{await loading.destroy();}
  checkConversion();
  if(!tables.length) throw Error('未检测到表格。请核对原文是否有清晰表格边界');
  download(workbookBlob(tables),file.name.replace(/\.pdf$/i,'')+'.xlsx');
  status(`已导出 ${tables.length} 张识别表格，请核对数值和合并区域`,1);
}
