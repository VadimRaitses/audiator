import { constants, createWriteStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { audioMime } from '../formats'
import { directPath, type Library } from './state'

const invalidName = /[<>:"\\|?*\x00-\x1f\x7f]|^[.]|[ .]$|^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i

async function directoryStamp(directory:string) {
  const info = await fs.lstat(directory)
  if (!info.isDirectory() || !await directPath(directory)) throw Error('Import folder changed')
  return `${info.dev}:${info.ino}`
}

export async function importTrack(library:Library, relative:string, name:string, size:number, body:Readable) {
  if (library.readOnly) throw Error('This library is read-only')
  if (relative && (!library.folders.has(relative) || path.isAbsolute(relative) || relative.includes('\\') ||
    relative.split('/').some(part=>!part || part==='.' || part==='..'))) throw Error('Unknown import folder')
  const segments = name.split('/')
  if (segments.some(segment=>!segment || invalidName.test(segment)) || !audioMime(name))
    throw Error('Choose a supported audio file with a portable name')
  if (!Number.isSafeInteger(size) || size<=0) throw Error('Invalid audio file size')

  const root = await directoryStamp(library.root)
  const filename = segments.pop()!
  let folder = path.join(library.root,relative)
  let parent = await directoryStamp(folder)
  for (const segment of segments) {
    if (await directoryStamp(folder)!==parent) throw Error('Import folder changed')
    folder = path.join(folder,segment)
    await fs.mkdir(folder).catch(error=>{ if (error.code!=='EEXIST') throw error })
    parent = await directoryStamp(folder)
  }

  const staging = await fs.mkdtemp(path.join(folder,'.audiator-import-'))
  const stage = await directoryStamp(staging)
  const source = path.join(staging,'audio')
  const destination = path.join(folder,filename)
  try {
    let received = 0
    const meter = new Transform({transform(chunk, _encoding, done) {
      received += chunk.length
      if (received>size) return done(Error('Audio file size changed during import'))
      done(null,chunk)
    }})
    await pipeline(body,meter,createWriteStream(source,{flags:'wx'}))
    if (received!==size) throw Error('Audio file size changed during import')
    if (await directoryStamp(library.root)!==root || await directoryStamp(folder)!==parent ||
        await directoryStamp(staging)!==stage)
      throw Error('Import destination changed')

    try {
      await fs.link(source,destination)
    } catch (error) {
      const {code} = error as NodeJS.ErrnoException
      if (code==='EEXIST') throw Error('A file with this name already exists')
      if (!['EPERM','ENOTSUP','EOPNOTSUPP','ENOSYS','EXDEV','EMLINK'].includes(code || '')) throw error
      // Some removable media (including FAT/exFAT) cannot link files.
      try { await fs.copyFile(source,destination,constants.COPYFILE_EXCL) }
      catch (error) {
        if ((error as NodeJS.ErrnoException).code==='EEXIST') throw Error('A file with this name already exists')
        throw error
      }
    }
    return {directory:[relative,...segments].filter(Boolean).join('/')}
  } finally {
    if (await directoryStamp(folder).catch(()=>undefined)===parent &&
        await directoryStamp(staging).catch(()=>undefined)===stage) {
      await fs.unlink(source).catch(()=>{})
      await fs.rmdir(staging).catch(()=>{})
    }
  }
}
