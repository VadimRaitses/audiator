import { flacEdit } from './flac'
import { findAudio, frameRun } from './mpeg'
import { editLegacy } from './id3v1'
import { genres } from '../genres'
import fs, { type FileHandle } from 'node:fs/promises'
import { constants } from 'node:fs'
import { parseBuffer, parseFile, type ICommonMetadata } from 'music-metadata'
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
      const metadata = await parseBuffer(decoderView(sample),{mimeType:'audio/mpeg'},options)
      // A duration estimated from this abbreviated sample cannot identify the whole song.
      return sample.length<size ? {...metadata,format:{...metadata.format,duration:undefined}} : metadata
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

export async function repairCandidate(path:string,preview=false) {
  const file = await fs.open(path,constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const {size} = await file.stat()
    if (size<12) return
    const header=await readAt(file,0,Math.min(size,39))
    if (emptyHeliumCounter(header)) {
      if (!preview) await repairedTag(file,size)
      return 'counter' as const
    }
    if (header.toString('latin1',0,3)!=='ID3') return
    const length=tagLength(header)
    if (length+2>size || length>32*1024*1024) return
    const {gap}=await verifyAudioBoundary(file,length,size)
    if (!gap) return
    if (!preview) await joinedTag(file,length,gap)
    return 'padding' as const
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
  repair?:'padding'|'counter'
  legacy:boolean
  untagged:boolean
  name:string
  footerOnly:boolean
}

function verifyPatch(common:ICommonMetadata, patch:Patch) {
  if (patch.trackNumber && common.trackTotal && Number(patch.trackNumber)>common.trackTotal)
    throw Error('The selected track number exceeds the existing track total.')
  for (const key of Object.keys(patch) as (keyof Patch)[]) {
    const actual = key==='genre' ? common.genres?.join(', ') : common[key]?.toString()
    if (actual!==patch[key]) throw Error('Could not verify '+key)
  }
}

// An empty second tag may be absorbed as padding. A populated tag must stay separate.
async function verifyAudioBoundary(file:FileHandle,length:number,size:number) {
  const sync=await readAt(file,length,2)
  if (sync[0]===255 && (sync[1]&224)===224) return {}
  const limit=64*1024
  const data=await readAt(file,length,Math.min(size-length,limit+3*1441))
  let offset=0
  if (data.toString('latin1',0,3)==='ID3') {
    offset=tagLength(data)
    if (offset>limit) throw Error('Unexpected second ID3 tag. File unchanged.')
    if (data.subarray(10,offset).some(byte=>byte!==0)) {
      if (!frameRun(data,offset)) throw Error('Cannot locate MPEG audio after second ID3 tag. File unchanged.')
      return {second:data.subarray(0,offset)}
    }
  }
  while (offset<limit && data[offset]===0) offset++
  if (!frameRun(data,offset)) throw Error('Cannot locate MPEG audio. File unchanged.')
  return {gap:data.subarray(0,offset)}
}

async function verifyTag(updated:Buffer,patch:Patch) {
  const {common} = await parseBuffer(decoderView(updated),{mimeType:'audio/mpeg'},{skipCovers:true, id3v23Separator:''})
  verifyPatch(common,patch)
  return common.genres
}

async function joinedTag(file:FileHandle,length:number,gap:Buffer) {
  if (!gap.length || length+gap.length>32*1024*1024) throw Error('Invalid ID3 padding size.')
  const tag=await readAt(file,0,length)
  edit(tag,{}) // Validate the original frames before extending the tag.
  const original=Buffer.concat([tag,gap])
  const updated=Buffer.from(original)
  updated.fill(0,length)
  let bytes=updated.length-10
  for (let i=9;i>=6;i--) {
    updated[i]=bytes & 127
    bytes>>>=7
  }
  edit(updated,{})
  await parseBuffer(updated,{mimeType:'audio/mpeg'},{skipCovers:true})
  return {original,updated}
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
    if (/\.flac$/i.test(name) && !options.repair) {
      const {original,updated} = await flacEdit(file,stat.size,patch,readAt)
      const {common} = await parseBuffer(updated,{mimeType:'audio/flac'},{skipCovers:true})
      verifyPatch(common,patch)
      await commit(0,original,updated)
      return common.genres
    }
    if (!/\.mp3$/i.test(name)) throw Error('Tag editing supports MP3 and FLAC only.')
    const header = await readAt(file,0,10)
    if (options.repair==='padding') {
      const length=tagLength(header)
      const {gap}=await verifyAudioBoundary(file,length,stat.size)
      if (!gap) throw Error('Padding changed. Check the track again.')
      const {original,updated}=await joinedTag(file,length,gap)
      await commit(0,original,updated)
      return
    }
    if (options.repair==='counter') {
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
    const {second}=await verifyAudioBoundary(file,length,stat.size)
    const original = Buffer.concat([header,await readAt(file,10,length-10)])
    if (second && (header[3]!==3 || second[3]!==4 || emptyHeliumCounter(original) ||
        length+second.length>32*1024*1024))
      throw Error('Unexpected second ID3 tag. File unchanged.')
    const updated = edit(original,patch)
    const primaryGenres = await verifyTag(updated,patch)
    if (second) {
      // Readers can prefer either tag. Verify each one and the combined view
      // before committing both in one write with a single recovery buffer.
      const next = edit(second,patch)
      await verifyTag(next,patch)
      const combined = Buffer.concat([updated,next])
      const effective = await verifyTag(combined,patch)
      await commit(0,Buffer.concat([original,second]),combined)
      return effective
    }

    await commit(0,original,updated)
    return primaryGenres
  } finally {
    await file.close()
  }
}
