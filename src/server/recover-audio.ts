import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type { AudioRecoveryAction, AudioRecoveryResult } from '../audio-analysis'
import { queueHealth } from './health'
import { probeAudio } from './media'
import { libraryPath, moveExclusive } from './platform'
import { type Library, stamp } from './state'
import { isReadOnly } from './volume'
import { excessiveMp3FrameErrors, frameErrorPattern } from './waveform'

const run = promisify(execFile)
type Plan = {session:string,root:string,token:string,source:string,key:string}
let pending:Plan|undefined

async function exists(file:string) {
  try { await fs.lstat(file); return true }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code==='ENOENT') return false
    throw error
  }
}

async function inspect(file:string) {
  const {streams,format} = await probeAudio(file)
  const duration = Number(format?.duration)
  if (streams?.[0]?.codec_name!=='mp3' || !Number.isFinite(duration) || duration<=0)
    throw Error('Could not verify the MP3 format and duration.')
  return {duration,bitrate:Number(streams[0].bit_rate)}
}

// FAT volumes can assign a different inode after moving a file.
async function verifiedDigest(file:string) {
  const {key} = await stamp(file)
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(file)) hash.update(chunk)
  if ((await stamp(file)).key!==key) throw Error('Recovered copy changed during verification.')
  return hash.digest('hex')
}

async function encodeCopy(source:string, temp:string) {
  const original = await inspect(source)
  const flags = ['-nostdin','-v','repeat+error','-protocol_whitelist','file','-threads','1','-f','mp3']
  const options = {windowsHide:true,timeout:30*60*1000}
  // Use the waveform decoder's error threshold and fill missing timestamps with silence.
  const {stderr} = await run('ffmpeg',[...flags,'-max_error_rate','0.05','-i',source,'-map','0:a:0','-map_metadata','0',
    '-filter_threads','1','-af','aresample=44100:async=1:min_hard_comp=0.001:first_pts=0',
    '-c:a','libmp3lame','-b:a','320k','-id3v2_version','3','-n',temp],options)
  const output = await inspect(temp)
  const frameErrors = stderr.split('\n').filter(line=>frameErrorPattern.test(line))
  if (excessiveMp3FrameErrors(frameErrors.length,output.duration))
    throw Error('Too many damaged MP3 frames for reliable recovery.')
  if (output.bitrate!==320000 || Math.abs(output.duration-original.duration)>Math.max(0.15,original.duration*0.005))
    throw Error('Recovered MP3 bitrate or duration verification failed.')
  await run('ffmpeg',[...flags,'-xerror','-i',temp,'-map','0:a:0','-f','null','-'],options)
}

export async function recoverAudio(library:Library, action:AudioRecoveryAction,
  confirmedFrameWarning:(name:string,stamp:string)=>boolean):Promise<AudioRecoveryResult> {
  const {root,session} = library
  let plan:Plan|undefined
  if (action?.kind==='apply') {
    if (!pending || pending.token!==action.token || pending.root!==root || pending.session!==session)
      throw Error('Preview this recovery again before saving.')
    plan = pending
    pending = undefined
  } else if (action?.kind!=='preview') throw Error('Unknown recovery action.')

  const name = action.kind==='preview' ? action.path : plan?.source
  if (typeof name!=='string' || !/\.mp3$/i.test(name) || path.isAbsolute(name) ||
      name.includes('\0') || name.split('/').some(part=>!part || part.startsWith('.')))
    throw Error('Select an MP3 in the current library.')
  const source = path.resolve(root,name)
  if (libraryPath(root,source)!==name) throw Error('Track is outside the library.')
  const destination = name.slice(0,-4)+' (recovered).mp3'
  const target = path.resolve(root,destination)
  const directory = path.dirname(source)
  const check = async(expected?:string)=>{
    const {key} = await stamp(source)
    if ((expected && key!==expected) || !confirmedFrameWarning(name,key))
      throw Error('Analyze this MP3 again. Recovery requires a current warning about damaged frames.')
    if (library.readOnly || await isReadOnly(directory)) throw Error('Drive is read-only.')
    await fs.access(directory,fs.constants.W_OK)
    if (await exists(target)) throw Error('The recovered copy already exists. Move or rename it first.')
    return key
  }
  const key = await check(plan?.key)
  if (!plan) {
    const token = randomUUID()
    pending = {root,session,token,source:name,key}
    return {preview:{token,source:name,destination}}
  }

  const staging = await fs.mkdtemp(path.join(directory,'.audiator-recovery-'))
  const temp = path.join(staging,'copy.mp3')
  try {
    try { await encodeCopy(source,temp) }
    catch (error) {
      const failure = error as NodeJS.ErrnoException & {stderr?:string}
      if (failure.code==='ENOENT') throw Error('Recovery requires FFmpeg and FFprobe.')
      const reason = failure.stderr?.trim().split('\n').pop() || failure.message
      throw Error('Could not create a verified MP3 copy. Original kept. '+reason.slice(0,250))
    }
    const handle = await fs.open(temp,'r+')
    try { await handle.sync() } finally { await handle.close() }
    const before = await verifiedDigest(temp)
    await check(key)
    await moveExclusive(temp,target)
    if (await exists(temp)) throw Error('Destination already exists. Original kept.')
    if (await verifiedDigest(target).catch(()=>undefined)!==before)
      throw Error('The copy was saved but could not be verified. Check it before use. Original kept.')
    queueHealth(library,{directory})
    return {output:destination}
  } finally {
    await fs.rm(staging,{recursive:true,force:true}).catch(()=>{})
  }
}
