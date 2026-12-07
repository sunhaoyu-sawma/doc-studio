'use strict';

// Fit a page to the largest connected light region in a low-resolution preview.
// Reject uncertain candidates so the original photo stays intact.
function detect({data,width,height}) {
  const count = width * height;
  const histogram = new Uint32Array(256);
  const luminance = new Uint8Array(count);
  let sum = 0;
  for (let i = 0; i < count; i++) {
    const shade = Math.round(data[i*4]*.299 + data[i*4+1]*.587 + data[i*4+2]*.114);
    luminance[i] = shade;
    histogram[shade]++;
    sum += shade;
  }
  let best = 0, cutoff = 0, left = 0, leftSum = 0;
  for (let i = 0; i < 255; i++) {
    left += histogram[i];
    leftSum += i * histogram[i];
    if (!left || left === count) continue;
    const score = (leftSum * count - sum * left) ** 2 / (left * (count-left));
    if (score > best) { best = score; cutoff = i; }
  }
  const shades=luminance.slice();
  const queue = new Int32Array(count);
  let winner = null;
  for (let i = 0; i < count; i++) {
    if (luminance[i] <= cutoff) continue;
    let tail = 0, border = 0;
    const extremes = [Infinity, -Infinity, -Infinity, Infinity];
    const corners = [];
    function push(index) {
      if (luminance[index] <= cutoff) return;
      luminance[index] = 0;
      queue[tail++] = index;
    }
    push(i);
    for (let head = 0; head < tail; head++) {
      const index = queue[head], x = index % width, y = Math.floor(index / width);
      if (x === 0 || y === 0 || x === width-1 || y === height-1) border++;
      const scores = [x+y, x-y, x+y, x-y];
      scores.forEach((score,j) => {
        if (j === 0 || j === 3 ? score < extremes[j] : score > extremes[j]) {
          extremes[j] = score;
          corners[j] = {x,y};
        }
      });
      if (x > 0) push(index-1);
      if (x < width-1) push(index+1);
      if (y > 0) push(index-width);
      if (y < height-1) push(index+width);
    }
    if (tail < count*.19 || border > (width+height)*.15) continue;
    const area = corners.reduce((sum,a,j) => {
      const b = corners[(j+1)%4];
      return sum + a.x*b.y - b.x*a.y;
    },0)/2;
    if (area < count*.17 || area > count*.93 || tail/area < .66 || tail/area > 1.16) continue;
    if (!credibleEdges(corners,shades,width,height)) continue;
    if (!winner || tail > winner.size) winner = {size: tail, corners};
  }
  return winner?.corners ?? null;
}

// Check that each candidate side follows a real paper/background transition.
function credibleEdges(corners,shades,width,height){
  const at=(x,y)=>shades[Math.round(y)*width+Math.round(x)];
  return corners.every((a,index)=>{
    const b=corners[(index+1)%4];
    const length=Math.hypot(b.x-a.x,b.y-a.y);
    if(length<25)return false;
    const nx=(a.y-b.y)/length,ny=(b.x-a.x)/length;
    let supported=0;
    for(let sample=1;sample<=12;sample++){
      const t=sample/13,x=a.x+t*(b.x-a.x),y=a.y+t*(b.y-a.y);
      if(x<6 || y<6 || x>width-7 || y>height-7)continue;
      const inner=(at(x+3*nx,y+3*ny)+at(x+5*nx,y+5*ny))/2;
      const outer=(at(x-3*nx,y-3*ny)+at(x-5*nx,y-5*ny))/2;
      if(inner-outer>=17)supported++;
    }
    return supported>=8;
  });
}

function enhance({data,width,height}, filter) {
  if(filter==='grayscale'){
    for(let index=0;index<data.length;index+=4){
      const gray=.299*data[index]+.587*data[index+1]+.114*data[index+2];
      data[index]=data[index+1]=data[index+2]=gray;
    }
    return;
  }
  // Sample local bright tones. Bilinear interpolation avoids visible tile boundaries.
  const size = 64, cols = Math.ceil(width/size), rows = Math.ceil(height/size);
  const background = new Float32Array(cols*rows);
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const hist = new Uint32Array(256);
      let samples = 0;
      for (let j = y*size; j < Math.min(height,(y+1)*size); j += 4) {
        for (let i = x*size; i < Math.min(width,(x+1)*size); i += 4) {
          const k = (j*width+i)*4;
          hist[Math.round(.299*data[k]+.587*data[k+1]+.114*data[k+2])]++;
          samples++;
        }
      }
      let level = 255, count = 0;
      while (level > 0 && (count += hist[level]) < samples*.22) level--;
      background[y*cols+x] = Math.max(72,level);
    }
  }
  for (let y = 0; y < height; y++) {
    const gy = Math.max(0,Math.min(rows-1,(y+.5)/size-.5));
    const y0 = Math.floor(gy), y1 = Math.min(rows-1,y0+1), fy = gy-y0;
    for (let x = 0; x < width; x++) {
      const gx = Math.max(0,Math.min(cols-1,(x+.5)/size-.5));
      const x0 = Math.floor(gx), x1 = Math.min(cols-1,x0+1), fx = gx-x0;
      const a = background[y0*cols+x0]*(1-fx)+background[y0*cols+x1]*fx;
      const b = background[y1*cols+x0]*(1-fx)+background[y1*cols+x1]*fx;
      const gain = 250/(a*(1-fy)+b*fy);
      const k = (y*width+x)*4;
      const gray = (.299*data[k]+.587*data[k+1]+.114*data[k+2])*gain;
      for (let channel = 0; channel < 3; channel++) {
        data[k+channel] = filter === 'bw' ? (gray > 174 ? 255 : 0)
          : filter === 'color' ? data[k+channel]*gain : (gray-128)*1.12+128;
      }
    }
  }
}

// Map the output rectangle to the selected paper quadrilateral.
function warpPixels(source,points) {
  const [a,b,c,d]=points;
  const distance=(first,second)=>Math.hypot(first.x-second.x,first.y-second.y);
  const width=Math.min(3200,Math.round(Math.max(distance(a,b),distance(d,c))));
  const height=Math.min(3200,Math.round(Math.max(distance(a,d),distance(b,c))));
  if(width<20||height<20)throw Error('裁切区域太小');
  const cross=(p,q,r)=>(q.x-p.x)*(r.y-q.y)-(q.y-p.y)*(r.x-q.x);
  if(!points.every((point,index)=>cross(point,points[(index+1)%4],points[(index+2)%4])>0)) {
    throw Error('角点顺序无效，请按左上、右上、右下、左下调整');
  }
  const dx1=b.x-c.x,dx2=d.x-c.x,dx3=a.x-b.x+c.x-d.x;
  const dy1=b.y-c.y,dy2=d.y-c.y,dy3=a.y-b.y+c.y-d.y;
  const determinant=dx1*dy2-dx2*dy1;
  if(Math.abs(determinant)<1e-6)throw Error('裁切区域无效');
  const g=(dx3*dy2-dx2*dy3)/determinant,k=(dx1*dy3-dx3*dy1)/determinant;
  const ax=b.x-a.x+g*b.x,bx=d.x-a.x+k*d.x;
  const ay=b.y-a.y+g*b.y,by=d.y-a.y+k*d.y;
  const output=new Uint8ClampedArray(width*height*4);
  const {data}=source;
  for(let row=0;row<height;row++){
    const y=row/(height-1);
    for(let column=0;column<width;column++){
      const x=column/(width-1),divisor=g*x+k*y+1;
      const sx=Math.max(0,Math.min(source.width-1,(ax*x+bx*y+a.x)/divisor));
      const sy=Math.max(0,Math.min(source.height-1,(ay*x+by*y+a.y)/divisor));
      const left=Math.floor(sx),top=Math.floor(sy),fx=sx-left,fy=sy-top;
      const right=Math.min(left+1,source.width-1),bottom=Math.min(top+1,source.height-1);
      const p0=(top*source.width+left)*4,p1=(top*source.width+right)*4;
      const p2=(bottom*source.width+left)*4,p3=(bottom*source.width+right)*4;
      const index=(row*width+column)*4;
      for(let channel=0;channel<3;channel++){
        const upper=data[p0+channel]*(1-fx)+data[p1+channel]*fx;
        const lower=data[p2+channel]*(1-fx)+data[p3+channel]*fx;
        output[index+channel]=upper*(1-fy)+lower*fy;
      }
      output[index+3]=255;
    }
  }
  return new ImageData(output,width,height);
}

self.onmessage = ({data: {id,mode,pixels,options}}) => {
  try {
    if (mode === 'detect') {
      self.postMessage({id,value:detect(pixels)});
    } else {
      let value=pixels;
      if(mode==='warp') value=warpPixels(pixels,options);
      else enhance(pixels,options);
      self.postMessage({id,value},[value.data.buffer]);
    }
  } catch (error) {
    self.postMessage({id,error:error.message});
  }
};
