import { queueHealth } from './health'
import { libraryPath, moveExclusive } from './platform'
import { updatePlaylistPath } from './playlists'
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { convertible } from '../formats'
import type { OtherFile, ConversionResult } from '../model'
import { active } from './library'
import { directPath, stamp, message, tracks, backupRoot } from './state'
import { isReadOnly } from './volume'

const run = promisify(execFile)
const planned = new Map<string,{session:string, source:string, target:string, key:string}>()

export async function listOther(relative:string,scope:'inventory'|'folder'|'selected'='inventory',ids:string[]=[]):Promise<OtherFile[]> {
  const {root,session,folders} = active()
  if (typeof relative!=='string' || (relative && !folders.has(relative)) ||
      (relative && relative.split('/').some(part=>!part || part==='.' || part==='..'))) throw Error('Unknown folder')
  const base = path.join(root,relative)
  const result:OtherFile[] = []
  const selected = new Map<string,string>()
  const pending = new Set<string>()
  if (scope==='selected') {
    for (const id of ids) {
      const track = tracks.get(id)
      if (!track || !track.file.startsWith(base.endsWith(path.sep) ? base : base+path.sep)) throw Error('Selection changed. Reload the folder.')
      if (!convertible(track.name)) continue
      selected.set(track.file,track.before.key)
      pending.add(path.dirname(track.file))
    }
  } else pending.add(base)
  planned.clear()
  for (const dir of pending) {
    if (!await directPath(dir)) throw Error('Folder changed. Sync first.')
    const entries = await fs.readdir(dir,{withFileTypes:true})
    const used = new Set(entries.map(e=>e.name.normalize().toLowerCase()))
    for (const entry of entries) {
      const source = path.join(dir,entry.name)
      if (entry.name.startsWith('.') || source===backupRoot) continue
      if (scope==='folder' && entry.isDirectory()) pending.add(source)
      if (!entry.isFile() || /\.mp3$/i.test(entry.name)) continue
      if (scope==='selected' && !selected.has(source)) continue
      const name = libraryPath(base,source)
      if (!convertible(entry.name)) {
        if (scope==='inventory') result.push({name,reason:'Not a supported audio format'})
        continue
      }
      const filename = entry.name.slice(0,entry.name.lastIndexOf('.'))+'.mp3'
      const key = filename.normalize().toLowerCase()
      const target = path.join(dir,filename)
      const output = libraryPath(base,target)
      if (used.has(key)) {
        result.push({name,reason:output+' already exists or is planned'})
        continue
      }
      try {
        const before = await stamp(source)
        if (scope==='selected' && selected.get(source)!==before.key) throw Error('File changed. Sync first.')
        const id = randomUUID()
        planned.set(id,{source,session,target,key:before.key})
        used.add(key)
        result.push({name,id,output})
      } catch (error) { result.push({name,reason:message(error)}) }
    }
  }
  if (scope==='selected' && result.length!==selected.size) throw Error('Selection changed. Sync the folder first.')
  return result
}

const input = ['-protocol_whitelist','file','-format_whitelist',
  'mpc,mpc8,ogg,flac,wav,aiff,mov,mp4,m4a,3gp,3g2,mj2,aac,asf,ape,wv,tta,mp3,dsf,iff,ac3,dts']
async function inspect(file:string) {
  const {stdout} = await run('ffprobe',['-v','error',...input,'-show_entries',
    'stream=codec_type,codec_name:stream_disposition=attached_pic:format=duration','-of','json',file])
  const {streams,format} = JSON.parse(stdout)
  const audio = streams.filter((s:{codec_type:string})=>s.codec_type==='audio')
  if (audio.length!==1 || streams.some((s:{codec_type:string,disposition?:{attached_pic:number}})=>
    s.codec_type!=='audio' && !s.disposition?.attached_pic)) throw Error('Expected a single audio track.')
  const duration = Number(format.duration)
  if (!Number.isFinite(duration) || duration<=0) throw Error('Cannot verify track duration.')
  return {duration,codec:audio[0].codec_name}
}

export async function convertFile(id:string, replace:boolean):Promise<ConversionResult> {
  const library = active()
  const item = planned.get(id)
  if (!item || item.session!==library.session) throw Error('Reopen the non-MP3 list.')
  if (library.readOnly || await isReadOnly(library.root)) throw Error('Drive is read-only.')
  const {source,target,key} = item
  const checkSource = async()=>{
    if ((await stamp(source)).key!==key) throw Error('Source changed. Refresh the file list.')
  }
  await checkSource()
  const original = await inspect(source)
  if (original.codec==='mp3') throw Error('Already MP3 audio. Original kept.')
  const temp = path.join(path.dirname(target),'.audiator-'+randomUUID()+'.mp3')
  const flags = ['-nostdin','-v','error','-xerror']
  try {
    await run('ffmpeg',[...flags,'-n',...input,'-i',source,'-map','0:a:0','-map_metadata','0',
      '-c:a','libmp3lame','-b:a','320k','-ar','44100','-ac','2','-id3v2_version','3',temp])
    const output = await inspect(temp)
    if (output.codec!=='mp3' || Math.abs(original.duration-output.duration)>Math.max(0.15,original.duration*0.005))
      throw Error('MP3 duration or codec verification failed.')
    await run('ffmpeg',[...flags,'-i',temp,'-map','0:a:0','-f','null','-'])
    await checkSource()
    const handle = await fs.open(temp,'r+')
    try { await handle.sync() } finally { await handle.close() }
    const before = await fs.stat(temp)
    await moveExclusive(temp,target)
    if (await fs.lstat(temp).then(()=>true,e=>{if(e.code==='ENOENT') return false; throw e}))
      throw Error('Destination already exists. Original kept.')
    const saved = await fs.lstat(target)
    if (!saved.isFile() || saved.ino!==before.ino || saved.size!==before.size)
      throw Error('Could not verify destination. Original kept.')
    queueHealth(library,{directory:path.dirname(target)})
    planned.delete(id)
    const result = {output:path.basename(target),removed:false}
    if (replace===true) {
      try {
        await checkSource()
        await fs.unlink(source)
        result.removed = true
        updatePlaylistPath(library,libraryPath(library.root,source),libraryPath(library.root,target))
      } catch (error) { return {...result,warning:(result.removed ? 'Playlist update failed: ' : 'MP3 created. Source retained: ')+message(error)} }
    }
    return result
  } finally {
    await fs.unlink(temp).catch(()=>{})
  }
}
