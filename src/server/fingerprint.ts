import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mediaInput } from './media'

// Encode local time/frequency contrasts rather than filenames, tags or encoded bytes.
export async function fingerprint(file:string,duration:number,signal:AbortSignal) {
  const start = duration>35 ? 8 : 0
  const filter = '[0:a:0]aresample=8000,aformat=channel_layouts=mono,'+
    'showspectrumpic=s=96x64:legend=0:color=intensity:scale=sqrt,format=gray'
  const {stdout} = await promisify(execFile)('ffmpeg',['-nostdin',...mediaInput,'-ss',String(start),
    '-t','24','-i',file,'-filter_complex',filter,'-frames:v','1','-f','rawvideo','pipe:1'],
    {encoding:'buffer',signal,timeout:30000,windowsHide:true})
  if (stdout.length!==96*64) throw Error('Incomplete audio spectrum')
  const bits = Buffer.alloc(96*4)
  let active = 0
  for (let x=0;x<96;x++) {
    for (let y=0;y<32;y++) {
      const index = y*192+x
      const diff = stdout[index]-stdout[index+96]
      if (Math.abs(diff)>3) active++
      if (diff>0) bits[x*4+(y>>3)] |= 1<<(y&7)
    }
  }
  return active>=64 ? bits.toString('base64') : ''
}

const counts = Uint8Array.from({length:256},(_,n)=>n.toString(2).split('1').length-1)
export function similar(a:Buffer,b:Buffer) {
  if (!a.length || a.length!==b.length) return false
  // Allow a small encoder delay and up to 12% differing spectral comparisons.
  for (const offset of [0,4,-4]) {
    const limit = (a.length-Math.abs(offset))*8*0.12
    let distance = 0
    for (let i=Math.max(0,-offset);i<Math.min(a.length,a.length-offset);i++) {
      distance+=counts[a[i]^b[i+offset]]
      if (distance>limit) break
    }
    if (distance<=limit) return true
  }
  return false
}
