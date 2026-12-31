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

class Mp3FrameError extends Error {}
export class AudioDecodeError extends Error {}
export const frameErrorPattern = /Error while decoding MPEG audio frame|Error submitting packet to decoder|Error while decoding stream/i
export function excessiveMp3FrameErrors(count:number,duration:number) {
  return count>Math.max(2,Math.floor(duration))
}

export async function analyzeWaveform(file:string, signal:AbortSignal):Promise<Waveform> {
  signal.throwIfAborted()
  const format = /\.mp3$/i.test(file) ? 'mp3' : /\.flac$/i.test(file) ? 'flac' : undefined
  if (!format) throw Error('Audio analysis supports MP3 and FLAC.')
  try { return await decodeWaveform(file,signal,format) }
  catch (error) {
    if (!(error instanceof Mp3FrameError)) throw error
    return decodeWaveform(file,signal,format,true)
  }
}

async function decodeWaveform(file:string, signal:AbortSignal, format:'mp3'|'flac', recover=false):Promise<Waveform> {
  await waitForLibraryRead(signal)
  const child = spawn('ffmpeg',[
    '-nostdin','-v',recover ? 'repeat+error' : 'error',...(recover ? ['-max_error_rate','0.05'] : ['-xerror']),
    '-protocol_whitelist','file,pipe',
    '-threads','1','-f',format,'-i',file,'-map','0:a:0','-vn','-sn','-dn',
    '-filter_threads','1',
    // Fill timestamp gaps during recovery so the waveform still follows playback.
    ...(recover ? ['-af',`aresample=${sampleRate}:async=1:min_hard_comp=0.001:first_pts=0`] : ['-ar',String(sampleRate)]),
    '-c:a','pcm_s16le',
    '-fflags','+bitexact','-f','wav','pipe:1'
  ],{signal,killSignal:'SIGKILL',windowsHide:true,stdio:['ignore','pipe','pipe']})
  let childError:NodeJS.ErrnoException|undefined, stderr = '', stalled = false
  let reportedFrameErrors = 0, pendingMessage = ''
  child.once('error',error=>{childError=error})
  child.stderr.on('data',(chunk:Buffer)=>{
    if (stderr.length<1024) stderr+=chunk.toString('utf8',0,1024-stderr.length)
    if (recover) {
      const lines = (pendingMessage+chunk.toString('utf8')).split('\n')
      pendingMessage = (lines.pop() ?? '').slice(-1024)
      for (const line of lines) {
        if (frameErrorPattern.test(line)) reportedFrameErrors++
      }
    }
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
      if (format==='mp3' && !recover && !childError && code!==0 &&
          /\[(?:dec:)?mp3\w*\s[^\]\n]*\].*(?:header missing|invalid (?:data|frame)|error (?:submitting|processing|while decoding))/i.test(stderr))
        throw new Mp3FrameError()
      const detail = stderr.split('\n').map(line=>line.replace(/^(?:\[[^\]\n]+\]\s*)+/,'').trim())
        .find(line=>line && !/^(?:task finished|terminating thread|last message repeated|conversion failed)/i.test(line))
      const detailMessage = detail ? 'Could not decode audio: '+detail.slice(0,200) : 'Could not decode audio.'
      if (childError || code===null || /input\/output error|permission denied|operation not permitted|no such file|device not configured/i.test(stderr))
        throw Error(detailMessage)
      if (format==='mp3' && !totalFrames) throw new AudioDecodeError('No decodable MP3 audio was found.')
      if (recover && code===69) throw new AudioDecodeError('Too many MP3 frames could not be decoded for a reliable waveform.')
      throw new AudioDecodeError(detailMessage)
    }
    const duration = totalFrames/sampleRate
    // FFmpeg can conceal and report damaged frames without counting a decode failure.
    if (recover && excessiveMp3FrameErrors(reportedFrameErrors,duration))
      throw new AudioDecodeError('Too many MP3 frames could not be decoded for a reliable waveform.')
    if (bucket.frames) buckets.push(bucket)
    return {
      duration,
      peaks:buckets.map(({min,max})=>[Math.round(min/32768*10000)/10000,Math.round(max/32768*10000)/10000]),
      loudness:buckets.map(({squares,frames})=>{
        const db = 10*Math.log10(squares/(frames*channels*32768**2))
        return Math.max(quietest,Math.round(db*10)/10)
      }),
      ...(recover && {warning:'Some MP3 frames could not be decoded. The waveform may contain gaps.'})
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
