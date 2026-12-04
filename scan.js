'use strict';

let scanWorker;
let scanRequest = 0;
const scanPending = new Map();
function scanPixels(mode, pixels, filter) {
  if (!scanWorker) {
    scanWorker = new Worker('./scan-worker.js');
    scanWorker.onmessage = ({data:{id,value,error}}) => {
      const pending = scanPending.get(id);
      scanPending.delete(id);
      if (error) pending.reject(new Error(error));
      else pending.resolve(value);
    };
    scanWorker.onerror = () => {
      for (const {reject} of scanPending.values()) reject(new Error('扫描处理进程异常，请重试'));
      scanPending.clear();
      scanWorker.terminate();
      scanWorker = null;
    };
  }
  return new Promise((resolve,reject) => {
    const id = ++scanRequest;
    scanPending.set(id,{resolve,reject});
    scanWorker.postMessage({id,mode,pixels,filter},[pixels.data.buffer]);
  });
}

async function detectPaper(source) {
  const preview = document.createElement('canvas');
  const ratio = Math.min(1,360/Math.max(source.width,source.height));
  preview.width = Math.max(1,Math.round(source.width*ratio));
  preview.height = Math.max(1,Math.round(source.height*ratio));
  const context = preview.getContext('2d',{willReadFrequently:true});
  context.drawImage(source,0,0,preview.width,preview.height);
  const corners = await scanPixels('detect',context.getImageData(0,0,preview.width,preview.height));
  return corners?.map(({x,y}) => ({
    x:x*(source.width-1)/Math.max(1,preview.width-1),
    y:y*(source.height-1)/Math.max(1,preview.height-1)
  }));
}
