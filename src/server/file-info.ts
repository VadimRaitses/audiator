import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type { FileInfo } from '../model'
import { active } from './library'
import { directPath, stamp, tracks } from './state'
import { readMetadata } from './tag-file'
import { probeAudio } from './media'

function inside(root:string,relative:string) {
  const file = path.resolve(root,relative)
  const local = path.relative(root,file)
  if (path.isAbsolute(relative) || path.isAbsolute(local) || local.split(path.sep).includes('..'))
    throw Error('Path outside the library.')
  return file
}

export async function fileInfo(name:string):Promise<FileInfo> {
  const library = active()
  const row = library.rows.find(item=>item.name===name)
  if (!row) throw Error('Unknown track. Sync the folder first.')
  const file = inside(library.root,row.name)
  const before = await stamp(file)
  if (row.id && tracks.get(row.id)?.before.key!==before.key) throw Error('File changed. Sync the folder first.')
  const stat = await fs.stat(file)
  const info:FileInfo = {path:file,size:stat.size,modified:stat.mtimeMs,title:row.title,
    artist:row.artist,album:row.album,genre:row.genre,duration:row.duration,warning:row.error}
  try {
    const {format,common} = await readMetadata(file)
    info.container = format.container
    info.codec = format.codec
    info.bitrate = format.bitrate
    info.duration = format.duration ?? info.duration
    info.sampleRate = format.sampleRate
    info.channels = format.numberOfChannels
    info.bits = format.bitsPerSample
    info.tags = format.tagTypes?.join(', ')
    info.year = common.year
    info.track = common.trackNumber
  } catch {
    info.warning ??= 'Some technical details are unavailable.'
  }
  if (!info.bitrate || !info.duration || !info.sampleRate) {
    try {
      const {streams,format} = await probeAudio(file)
      const stream = streams[0]
      info.codec ??= stream.codec_name
      info.duration ??= Number(format?.duration) || undefined
      info.bitrate ??= Number(stream.bit_rate) || Number(format?.bit_rate) || undefined
      info.sampleRate ??= Number(stream.sample_rate) || undefined
      info.channels ??= stream.channels
      info.bits ??= stream.bits_per_raw_sample ? Number(stream.bits_per_raw_sample) : undefined
      if (!row.error) delete info.warning
    } catch { /* File details remain available without FFprobe. */ }
  }
  if ((await stamp(file)).key!==before.key) throw Error('File changed. Sync the folder first.')
  return info
}

export function folderCommand(platform:NodeJS.Platform,dir:string) {
  if (platform==='darwin') return {program:'/usr/bin/open',args:['-a','Finder',dir]}
  if (platform==='win32') return {program:'explorer.exe',args:[path.win32.normalize(dir)]}
  throw Error('Opening folders requires macOS or Windows.')
}

export async function folderPath(relative:string) {
  const {root,folders} = active()
  if (typeof relative!=='string' || (relative && !folders.has(relative))) throw Error('Unknown folder.')
  const dir = inside(root,relative)
  if (!await directPath(dir) || !(await fs.lstat(dir)).isDirectory()) throw Error('Folder changed. Sync first.')
  return dir
}

export async function openFolder(relative:string) {
  return openFolderPath(await folderPath(relative))
}

export async function openFolderPath(dir:string) {
  if (!await directPath(dir) || !(await fs.lstat(dir)).isDirectory()) throw Error('Folder changed. Sync first.')
  const {program,args} = folderCommand(process.platform,dir)
  if (process.platform==='win32') {
    // Explorer can return a nonzero exit code when an existing window handles the request.
    await new Promise<void>((resolve,reject)=>{
      const child = spawn(program,args,{stdio:'ignore'})
      child.once('error',reject)
      child.once('spawn',()=>{child.unref(); resolve()})
    })
  } else await promisify(execFile)(program,args)
  return {opened:true}
}
