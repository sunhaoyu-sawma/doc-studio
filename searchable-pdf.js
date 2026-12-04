'use strict';

function searchableFont(writer,document,characters) {
  const {PDFName}=writer;
  const context=document.context;
  const blank=context.register(context.flateStream('1000 0 d0'));
  const hex=value=>value.toString(16).padStart(2,'0').toUpperCase();
  const glyphNames=characters.map((_,index)=>'uni'+hex(index+1));
  const unicode=Array.from({length:Math.ceil(characters.length/100)},(_,index)=>
    characters.slice(index*100,index*100+100)).map((chunk,index)=>{
    const lines=chunk.map((char,offset)=>{
      const unicodeUnits=char.split('').map(unit=>unit.charCodeAt(0).toString(16).padStart(4,'0')).join('');
      return `<${hex(index*100+offset+1)}> <${unicodeUnits}>`;
    });
    return `${lines.length} beginbfchar\n${lines.join('\n')}\nendbfchar`;
  }).join('\n');
  const map=context.register(context.flateStream(`/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def
/CMapName /DocStudioText def
/CMapType 2 def
1 begincodespacerange
<01> <FF>
endcodespacerange
${unicode}
endcmap
CMapName currentdict /CMap defineresource pop
end
end`));
  return context.register(context.obj({
    Type:PDFName.of('Font'),Subtype:PDFName.of('Type3'),Name:PDFName.of('DocStudioOCR'),
    FontBBox:[0,0,1000,1000],FontMatrix:[.001,0,0,.001,0,0],
    FirstChar:1,LastChar:characters.length,Widths:characters.map(()=>1000),
    Encoding:{Type:PDFName.of('Encoding'),Differences:[1,...glyphNames.map(name=>PDFName.of(name))]},
    CharProcs:Object.fromEntries(glyphNames.map(name=>[name,blank])),ToUnicode:map,Resources:{}
  }));
}

function appendSearchLayer(writer,document,page,rows,destination,source) {
  const valid=rows.filter(row=>row.text.trim() && row.bbox.x1>row.bbox.x0 && row.bbox.y1>row.bbox.y0);
  const unique=[...new Set(valid.flatMap(row=>Array.from(row.text.trim())))];
  if(!unique.length) return;
  const fonts=[];
  const indices=new Map();
  for(let index=0;index<unique.length;index+=255){
    const characters=unique.slice(index,index+255);
    const key=page.node.newFontDictionary('OCR',searchableFont(writer,document,characters));
    for(const [offset,char] of characters.entries()){
      indices.set(char,{font:fonts.length,code:(offset+1).toString(16).padStart(2,'0')});
    }
    fonts.push(key);
  }
  const operations=['q','BT','3 Tr'];
  const decimal=value=>value.toFixed(5);
  for(const row of valid){
    const chars=Array.from(row.text.trim());
    const {x0,x1,y0,y1}=row.bbox;
    const x=destination.x+x0/source.width*destination.width;
    const y=destination.y+(1-y1/source.height)*destination.height;
    const height=(y1-y0)/source.height*destination.height;
    const advance=(x1-x0)/source.width*destination.width/chars.length;
    operations.push(`${decimal(advance)} 0 0 ${decimal(height)} ${decimal(x)} ${decimal(y)} Tm`);
    let lastFont=-1,buffer='';
    for(const char of chars){
      const {font,code}=indices.get(char);
      if(font!==lastFont){
        if(buffer) operations.push(`<${buffer}> Tj`);
        operations.push(`${fonts[font]} 1 Tf`);
        lastFont=font;
        buffer='';
      }
      buffer+=code;
    }
    if(buffer) operations.push(`<${buffer}> Tj`);
  }
  operations.push('ET','Q');
  page.node.addContentStream(document.context.register(document.context.flateStream(operations.join('\n')+'\n')));
}

bind('searchablePDF',task(()=>runConversion(async()=>{
  if(!pages.length) throw Error('请先添加照片');
  const inputs=pages.map(page=>({...page}));
  const writer=await loadPDFWriter();
  const document=await writer.PDFDocument.create();
  const engine=await getWorker();
  const empty=[];
  for(const [index,input] of inputs.entries()){
    checkConversion();
    status(`生成文字层 ${index+1}/${inputs.length}`,index/inputs.length);
    const canvas=await processed(input);
    try{
      const rows=await recognizeRows(engine,canvas);
      checkConversion();
      const {width,height}=canvas;
      const paper=width>height?[841.9,595.3]:[595.3,841.9];
      const page=document.addPage(paper);
      const scale=Math.min((paper[0]-20)/width,(paper[1]-20)/height);
      const destination={x:(paper[0]-width*scale)/2,y:(paper[1]-height*scale)/2,
        width:width*scale,height:height*scale};
      const image=await document.embedJpg(await (await encodeJpeg(canvas,.94)).arrayBuffer());
      page.drawImage(image,destination);
      if(rows.length) appendSearchLayer(writer,document,page,rows,destination,canvas);
      else empty.push(index+1);
    }finally{canvas.width=canvas.height=1;}
  }
  if(empty.length===inputs.length) throw Error('未识别到文字，无法生成可搜索 PDF');
  checkConversion();
  await saveToolPDF(document,`可搜索扫描_${new Date().toLocaleDateString('sv-SE')}`);
  if(empty.length) status(`已导出，以下页未识别到文字：${empty.join('、')}`,1);
})));
