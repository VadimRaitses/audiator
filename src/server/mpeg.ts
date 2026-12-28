import type { FileHandle } from 'node:fs/promises'

const rates = [44100,48000,32000]
const mpeg1 = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320]
const mpeg2 = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160]

// Require three complete Layer III frames at the predicted offsets.
// Bitrate and padding may change between frames, including on VBR tracks.
export function frameRun(data:Buffer, offset:number) {
  const version = (data[offset+1] >> 3) & 3
  const rateIndex = (data[offset+2] >> 2) & 3
  if (version===1 || rateIndex===3) return false
  const rate = rates[rateIndex] / (version===3 ? 1 : version===2 ? 2 : 4)
  for (let i=0;i<3;i++) {
    if (offset+4>data.length || data[offset]!==255 ||
        (data[offset+1]&254)!==(0xe2 | (version<<3)) ||
        ((data[offset+2]>>2)&3)!==rateIndex) return false
    const bitrate = (version===3 ? mpeg1 : mpeg2)[data[offset+2]>>4]
    if (!bitrate) return false
    offset += Math.floor((version===3 ? 144000 : 72000)*bitrate/rate) + ((data[offset+2]>>1)&1)
  }
  return offset<=data.length
}

export async function findAudio(file:FileHandle, end:number) {
  const step = 64*1024
  const limit = Math.min(end,4*1024*1024)
  // Three frames can span a block boundary.
  const buffer = Buffer.alloc(step+3*1441)
  for (let base=0;base<limit;base+=step) {
    const length = Math.min(buffer.length,end-base)
    let read = 0
    while (read<length) {
      const {bytesRead} = await file.read(buffer,read,length-read,base+read)
      if (!bytesRead) break
      read += bytesRead
    }
    const data = buffer.subarray(0,read)
    for (let i=data.indexOf(255); i>=0 && i<step; i=data.indexOf(255,i+1)) {
      if (frameRun(data,i)) return base+i
    }
  }
  throw Error('No consistent MP3 frame sequence found in the first 4 MiB. File unchanged.')
}
