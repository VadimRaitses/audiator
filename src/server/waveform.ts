import { spawn } from 'node:child_process'
import { setImmediate } from 'node:timers/promises'
import type { Waveform } from '../audio-analysis'
import { waitForLibraryRead } from './library-io'

const sampleRate = 24000
const maxBuckets = 1500
const quietest = -100

type Bucket = {min:number,max:number,squares:number,frames:number}

function emptyBucket():Bucket {
  return {min:Infinity,max:-Infinity,squares:0,frames:0}
}

// FFmpeg emits RIFF so the decoder can keep the original channel layout.
// Averaging squares across channels avoids cancelling out-of-phase stereo.
function readHeader(bytes:Buffer) {
  if (bytes.length<12) return
  if (bytes.toString('latin1',0,4)!=='RIFF' || bytes.toString('latin1',8,12)!=='WAVE')
    throw Error('Invalid waveform decoder output.')
  let channels = 0
  for (let offset=12; offset+8<=bytes.length;) {
    const kind = bytes.toString('latin1',offset,offset+4)
    const size = bytes.readUInt32LE(offset+4)
    const start = offset+8
    if (kind==='data') {
      if (!channels) throw Error('Missing waveform decoder format.')
      return {channels,start}
    }
    const end = start+size+(size%2)
    if (end>65536) throw Error('Waveform decoder header is too large.')
    if (end>bytes.length) return
    if (kind==='fmt ') {
      if (size<16 || ![1,65534].includes(bytes.readUInt16LE(start)) ||
          bytes.readUInt32LE(start+4)!==sampleRate || bytes.readUInt16LE(start+14)!==16)
        throw Error('Unexpected waveform decoder sample format.')
      channels = bytes.readUInt16LE(start+2)
      if (channels<1 || channels>8) throw Error('Unsupported waveform channel count.')
    }
    offset = end
  }
}

export async function analyzeWaveform(file:string, signal:AbortSignal):Promise<Waveform> {
  await waitForLibraryRead(signal)
  const format = /\.mp3$/i.test(file) ? 'mp3' : /\.flac$/i.test(file) ? 'flac' : undefined
  if (!format) throw Error('Audio analysis supports MP3 and FLAC.')
  const child = spawn('ffmpeg',[
    '-nostdin','-v','error','-xerror','-protocol_whitelist','file,pipe',
    '-threads','1','-f',format,'-i',file,'-map','0:a:0','-vn','-sn','-dn',
    '-filter_threads','1','-ar',String(sampleRate),'-c:a','pcm_s16le',
    '-fflags','+bitexact','-f','wav','pipe:1'
  ],{signal,killSignal:'SIGKILL',windowsHide:true,stdio:['ignore','pipe','pipe']})
  let childError:NodeJS.ErrnoException|undefined, stderr = '', stalled = false
  child.once('error',error=>{childError=error})
  child.stderr.on('data',(chunk:Buffer)=>{
    if (stderr.length<1024) stderr+=chunk.toString('utf8',0,1024-stderr.length)
  })
  const completed = new Promise<number|null>(resolve=>child.once('close',resolve))
  const stopStalledDecode = () => {
    stalled = true
    child.kill('SIGKILL')
  }
  let idle = setTimeout(stopStalledDecode,30000).unref()

  let pending:Buffer = Buffer.alloc(0)
  let channels = 0, totalFrames = 0, width = 256
  let buckets:Bucket[] = [], bucket = emptyBucket()
  function collect() {
    buckets.push(bucket)
    bucket = emptyBucket()
    if (buckets.length===maxBuckets) {
      // Merge equal-sized, complete adjacent windows. Keep the maximum
      // amplitude and calculate RMS from the original sum of squares.
      const merged:Bucket[] = []
      for (let index=0; index<buckets.length; index+=2) {
        const left=buckets[index], right=buckets[index+1]
        merged.push({min:Math.min(left.min,right.min),max:Math.max(left.max,right.max),
          squares:left.squares+right.squares,frames:left.frames+right.frames})
      }
      buckets = merged
      width *= 2
    }
  }

  try {
    for await (const chunk of child.stdout) {
      // A full pipe makes FFmpeg wait while interactive folder reads run.
      const foreground = waitForLibraryRead(signal)
      if (foreground) {
        clearTimeout(idle)
        await foreground
        idle = setTimeout(stopStalledDecode,30000).unref()
      }
      idle.refresh()
      signal.throwIfAborted()
      let bytes:Buffer = pending.length ? Buffer.concat([pending,chunk]) : chunk
      if (!channels) {
        const header = readHeader(bytes)
        if (!header) {
          if (bytes.length>=65536) throw Error('Missing waveform decoder header.')
          pending = bytes
          continue
        }
        channels = header.channels
        bytes = bytes.subarray(header.start)
      }
      const frameBytes = channels*2
      const end = bytes.length-bytes.length%frameBytes
      let offset = 0
      while (offset<end) {
        const frames = Math.min(width-bucket.frames,(end-offset)/frameBytes)
        const limit = offset+frames*frameBytes
        for (; offset<limit; offset+=2) {
          const sample = bytes.readInt16LE(offset)
          bucket.min = Math.min(bucket.min,sample)
          bucket.max = Math.max(bucket.max,sample)
          bucket.squares += sample*sample
        }
        bucket.frames += frames
        totalFrames += frames
        if (bucket.frames===width) collect()
      }
      pending = Buffer.from(bytes.subarray(end))
      // Let requests and the playback stream run between decode chunks.
      await setImmediate()
    }
    const code = await completed
    signal.throwIfAborted()
    if (childError?.code==='ENOENT') throw Object.assign(Error('Install FFmpeg to analyze audio.'),{code:'FFMPEG_MISSING'})
    if (stalled) throw Error('Audio decoding stopped responding. Check that the drive is connected.')
    if (childError || code!==0 || pending.length || !totalFrames) {
      const detail = stderr.trim().split('\n').at(-1)
      throw Error(detail ? 'Could not decode audio: '+detail : 'Could not decode audio.')
    }
    if (bucket.frames) buckets.push(bucket)
    return {
      duration:totalFrames/sampleRate,
      peaks:buckets.map(({min,max})=>[Math.round(min/32768*10000)/10000,Math.round(max/32768*10000)/10000]),
      loudness:buckets.map(({squares,frames})=>{
        const db = 10*Math.log10(squares/(frames*channels*32768**2))
        return Math.max(quietest,Math.round(db*10)/10)
      })
    }
  } catch (error) {
    signal.throwIfAborted()
    throw error
  } finally {
    clearTimeout(idle)
    if (child.exitCode===null && child.signalCode===null) child.kill('SIGKILL')
    await completed
  }
}
