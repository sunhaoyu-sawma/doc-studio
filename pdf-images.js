'use strict';

function imageObject(page,id) {
  const store=id.startsWith('g_') ? page.commonObjs : page.objs;
  if(store.has(id)) return Promise.resolve(store.get(id));
  return new Promise(resolve=>{
    const wait=setTimeout(()=>resolve(null),1200);
    store.get(id,value=>{clearTimeout(wait);resolve(value);});
  });
}

function encodeEmbeddedImage(image) {
  if(!image?.width || !image?.height || image.width*image.height>20_000_000) return null;
  const source=document.createElement('canvas');
  source.width=image.width;
  source.height=image.height;
  const context=source.getContext('2d');
  if(image.bitmap) {
    context.drawImage(image.bitmap,0,0);
  } else if(image.data && [2,3].includes(image.kind)){
    const pixels=context.createImageData(image.width,image.height);
    const channels=image.kind===3?4:3;
    for(let index=0;index<image.width*image.height;index++){
      pixels.data[index*4]=image.data[index*channels];
      pixels.data[index*4+1]=image.data[index*channels+1];
      pixels.data[index*4+2]=image.data[index*channels+2];
      pixels.data[index*4+3]=channels===4?image.data[index*channels+3]:255;
    }
    context.putImageData(pixels,0,0);
  } else return null;
  const result=source.toDataURL('image/jpeg',.94);
  source.width=source.height=1;
  return result;
}

async function embeddedImages(lib,page,viewport) {
  const operators=await page.getOperatorList();
  const ops=lib.OPS;
  let transform=[1,0,0,1,0,0];
  const state=[];
  const result=[];
  let count=0;
  for(const [index,op] of operators.fnArray.entries()){
    if(op===ops.save){state.push(transform);continue;}
    if(op===ops.restore){transform=state.pop() || transform;continue;}
    const args=operators.argsArray[index];
    if(op===ops.transform){transform=lib.Util.transform(transform,args);continue;}
    if(op!==ops.paintImageXObject && op!==ops.paintInlineImageXObject) continue;
    const [x0,y0]=viewport.convertToViewportPoint(transform[4],transform[5]);
    const [x1,y1]=viewport.convertToViewportPoint(transform[0]+transform[2]+transform[4],
      transform[1]+transform[3]+transform[5]);
    const width=Math.abs(x1-x0),height=Math.abs(y1-y0);
    if(width<34 || height<34 || width*height>viewport.width*viewport.height*.81) continue;
    if(++count>28) break;
    checkConversion();
    const image=op===ops.paintImageXObject?await imageObject(page,args[0]):args[0];
    const source=encodeEmbeddedImage(image);
    if(source) result.push({image:source,y:Math.min(y0,y1),width});
  }
  return result;
}
