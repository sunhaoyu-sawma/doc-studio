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
    if (!winner || tail > winner.size) winner = {size: tail, corners};
  }
  return winner?.corners ?? null;
}

function enhance({data,width,height}, filter) {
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

self.onmessage = ({data: {id,mode,pixels,filter}}) => {
  try {
    if (mode === 'detect') {
      self.postMessage({id,value:detect(pixels)});
    } else {
      enhance(pixels,filter);
      self.postMessage({id,value:pixels},[pixels.data.buffer]);
    }
  } catch (error) {
    self.postMessage({id,error:error.message});
  }
};
