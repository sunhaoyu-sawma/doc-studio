'use strict';

const cameraDialog=$('cameraDialog');
const cameraVideo=$('cameraVideo');
let cameraStream;
let cameraGeneration=0;

function releaseCamera() {
  cameraGeneration++;
  for(const track of cameraStream?.getTracks() || []) track.stop();
  cameraStream=null;
  cameraVideo.srcObject=null;
}

async function openCamera(replace=-1) {
  retakeIndex=replace;
  if(!navigator.mediaDevices?.getUserMedia) {
    $('cameraInput').click();
    return;
  }
  const generation=++cameraGeneration;
  $('captureLive').disabled=true;
  cameraDialog.showModal();
  $('cameraMessage').textContent='正在打开后置摄像头…';
  try{
    const stream=await navigator.mediaDevices.getUserMedia({
      video:{facingMode:{ideal:'environment'},width:{ideal:3200},height:{ideal:2400}},
      audio:false
    });
    if(generation!==cameraGeneration || !cameraDialog.open){
      stream.getTracks().forEach(track=>track.stop());
      return;
    }
    cameraStream=stream;
    cameraVideo.srcObject=stream;
    await cameraVideo.play();
    $('captureLive').disabled=false;
    $('cameraMessage').textContent='对准纸张，可连续拍摄多页';
  }catch(error){
    releaseCamera();
    if(cameraDialog.open) $('cameraMessage').textContent='实时摄像头不可用，可改用系统相机。';
  }
}

function dismissCamera(){
  releaseCamera();
  if(cameraDialog.open) cameraDialog.close();
}

bind('cameraBtn',()=>openCamera());
bind('scanCamera',()=>openCamera());
bind('retake',()=>{if(current>=0)openCamera(current);});
bind('closeCamera',dismissCamera);
bind('cameraFallback',()=>{
  dismissCamera();
  $('cameraInput').click();
});
cameraDialog.addEventListener('close',releaseCamera);
window.addEventListener('pagehide',dismissCamera);

bind('captureLive',task(async()=>{
  if(!cameraVideo.videoWidth || !cameraVideo.videoHeight) throw Error('摄像头图像尚未就绪');
  $('captureLive').disabled=true;
  const capture=document.createElement('canvas');
  const width=cameraVideo.videoWidth,height=cameraVideo.videoHeight;
  const scale=Math.min(1,3200/Math.max(width,height));
  capture.width=Math.round(width*scale);
  capture.height=Math.round(height*scale);
  capture.getContext('2d').drawImage(cameraVideo,0,0,capture.width,capture.height);
  const replacement=retakeIndex>=0;
  try{
    const image=await encodeJpeg(capture,.95);
    await addFiles([image]);
    if(replacement) dismissCamera();
    else $('cameraMessage').textContent=`已拍摄，扫描工作台共 ${pages.length} 页`;
  }finally{
    capture.width=capture.height=1;
    $('captureLive').disabled=!cameraStream;
  }
}));
