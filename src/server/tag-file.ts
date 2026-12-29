import { flacEdit } from './flac'
import { findAudio, frameRun } from './mpeg'
import { editLegacy } from './id3v1'
import { genres } from '../genres'
import fs, { type FileHandle } from 'node:fs/promises'
import { constants } from 'node:fs'
import { parseBuffer, parseFile } from 'music-metadata'
import type { Patch } from '../model'
import { edit, tagLength, decoderView, emptyHeliumCounter } from './tags'
import { message, stamp } from './state'

export async function readMetadata(path:string,skipCovers=true) {
  const options = {skipCovers,id3v23Separator:''}
  try {
    return await parseFile(path,options)
  } catch (error) {
    if (message(error)!=='decodeUintBE: value exceeds Number.MAX_SAFE_INTEGER') throw error
    const file = await fs.open(path,'r')
    try {
      const header = await readAt(file,0,39)
      if (!emptyHeliumCounter(header)) throw error
      const length = tagLength(header)
      const {size} = await file.stat()
      if (length<39 || length>32*1024*1024 || length>=size) throw error
      const sample = await readAt(file,0,Math.min(size,length+65536))
      // Validate the entire frame chain before accepting the alternate boundary.
      edit(sample.subarray(0,length),{})
      return await parseBuffer(decoderView(sample),{mimeType:'audio/mpeg'},options)
    } finally {
      await file.close()
    }
  }
}

async function readAt(file:FileHandle, position:number, length:number) {
  const buffer = Buffer.alloc(length)
  for (let offset=0; offset<length;) {
    const {bytesRead} = await file.read(buffer,offset,length-offset,position+offset)
    if (!bytesRead) throw Error('Truncated MP3 or ID3 tag')
    offset += bytesRead
  }
  return buffer
}

async function writeAt(file:FileHandle, position:number, buffer:Buffer) {
  for (let offset=0; offset<buffer.length;) {
    const {bytesWritten} = await file.write(buffer,offset,buffer.length-offset,position+offset)
    if (!bytesWritten) throw Error('Incomplete tag write')
    offset += bytesWritten
  }
  await file.sync()
  const saved = await readAt(file,position,buffer.length)
  if (!saved.equals(buffer)) throw Error('Tag read-back failed')
}

export async function repairCandidate(path:string) {
  const file = await fs.open(path,constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const {size} = await file.stat()
    if (size<39 || !emptyHeliumCounter(await readAt(file,0,39))) return false
    await repairedTag(file,size)
    return true
  } finally { await file.close() }
}

async function repairedTag(file:FileHandle,size:number) {
  const length = tagLength(await readAt(file,0,10))
  if (length<39 || length>32*1024*1024 || length>=size) throw Error('Invalid tag size')
  const original = await readAt(file,0,length)
  if (!emptyHeliumCounter(original) || original.readUInt32BE(24)<9 ||
      !frameRun(await readAt(file,length,Math.min(size-length,8192)),0))
    throw Error('Cannot verify the counter and audio boundary. File unchanged.')
  const updated = decoderView(original)
  edit(updated,{})
  await parseBuffer(updated,{mimeType:'audio/mpeg'},{skipCovers:true})
  return {original,updated}
}

interface TagOptions {
  repairCounter?:boolean
  legacy:boolean
  untagged:boolean
  name:string
  footerOnly:boolean
}

export async function updateTag(path:string, expected:string, patch:Patch, options:TagOptions) {
  const {legacy,untagged,name,footerOnly} = options
  const file = await fs.open(path,constants.O_RDWR | constants.O_NOFOLLOW)
  try {
    const stat = await file.stat()
    const check = async () => {
      const current = await file.stat()
      if ([current.dev,current.ino,current.size,current.mtimeMs,current.ctimeMs].join() !== expected ||
          (await stamp(path)).key !== expected) throw Error('File changed. Rescan first')
    }
    async function commit(position:number, original:Buffer, updated:Buffer) {
      // Exclude unchanged frames and trailing padding from the write.
      let start = 0, end = original.length
      while (start < end && original[start] === updated[start]) start++
      while (end > start && original[end-1] === updated[end-1]) end--
      if (start !== end) {
        await check()
        try {
          await writeAt(file,position+start,updated.subarray(start,end))
        } catch (error) {
          try { await writeAt(file,position+start,original.subarray(start,end)) }
          catch { throw Error('Tag write and recovery failed. Check this file. '+message(error),{cause:error}) }
          throw error
        }
      }
    }
    await check()
    if (/\.flac$/i.test(name) && !options.repairCounter) {
      const {original,updated} = await flacEdit(file,stat.size,patch,readAt)
      const {common} = await parseBuffer(updated,{mimeType:'audio/flac'},{skipCovers:true})
      for (const [key,value] of Object.entries(patch)) {
        const actual = key==='genre' ? common.genres?.join(', ') : common[key as 'artist'|'album'|'title']
        if (actual!==value) throw Error('Could not verify '+key)
      }
      await commit(0,original,updated)
      return common.genres
    }
    if (!/\.mp3$/i.test(name)) throw Error('Tag editing supports MP3 and FLAC only.')
    const header = await readAt(file,0,10)
    if (options.repairCounter) {
      const {original,updated} = await repairedTag(file,stat.size)
      await commit(0,original,updated)
      return
    }
    if (footerOnly && !legacy) {
      const position = stat.size-128
      if (position < tagLength(header)+2) throw Error('Invalid ID3 footer location')
      const original = await readAt(file,position,128)
      await commit(position,original,editLegacy(original,patch,name))
      return undefined
    }
    if (legacy) {
      if (stat.size < 132 || header.toString('latin1',0,3)==='ID3')
        throw Error('Unexpected MP3 layout. Rescan before editing.')
      const position = stat.size-128
      if (header[0] !== 255 || (header[1]&224) !== 224)
        await findAudio(file,untagged ? stat.size : position)
      const original = await readAt(file,position,128)
      if (untagged) {
        if (original.toString('latin1',0,3)==='TAG' || original.toString('latin1',96,104)==='APETAGEX')
          throw Error('Unexpected existing footer. Rescan before editing.')
        const blank = Buffer.alloc(128)
        blank.write('TAG')
        blank[127] = 255 // No genre specified.
        const footer = editLegacy(blank,patch,name)
        await check()
        try {
          await writeAt(file,stat.size,footer)
        } catch (error) {
          try {
            const size = (await file.stat()).size
            if (size > stat.size && size <= stat.size+128) {
              const tail = await readAt(file,stat.size,size-stat.size)
              if (tail.equals(footer.subarray(0,tail.length))) {
                await file.truncate(stat.size)
                await file.sync()
              }
            }
          } catch { throw Error('Could not verify or recover the appended tag. Rescan this track.') }
          throw error
        }
        return patch.genre ? [patch.genre] : undefined
      }
      const updated = editLegacy(original,patch,name)
      await commit(position,original,updated)
      const genre = genres[updated[127]]
      return genre ? [genre] : undefined
    }
    const length = tagLength(header)
    if (length > 32*1024*1024 || length+2 > stat.size) throw Error('Invalid or oversized ID3 tag')
    const sync = await readAt(file,length,2)
    if (sync[0] !== 255 || (sync[1]&224) !== 224) throw Error('Cannot locate MPEG audio')
    const original = Buffer.concat([header,await readAt(file,10,length-10)])
    const updated = edit(original,patch)
    const {common} = await parseBuffer(decoderView(updated),{mimeType:'audio/mpeg'},{skipCovers:true, id3v23Separator:''})
    for (const [key,value] of Object.entries(patch)) {
      const actual = key === 'genre' ? common.genres?.join(', ') : common[key as 'artist'|'album'|'title']
      if (actual !== value) throw Error('Could not verify '+key)
    }

    await commit(0,original,updated)
    return common.genres
  } finally {
    await file.close()
  }
}
