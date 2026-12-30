import { createHash, randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import fs, { type FileHandle } from 'node:fs/promises'
import path from 'node:path'
import { frameRun } from './mpeg'
import { stamp } from './state'

const maxTagBytes = 32 * 1024 * 1024
const chunkSize = 1024 * 1024

export async function readExact(file:FileHandle, position:number, length:number) {
  const buffer = Buffer.alloc(length)
  for (let offset=0; offset<length;) {
    const {bytesRead} = await file.read(buffer,offset,length-offset,position+offset)
    if (!bytesRead) throw Error('Unexpected end of MP3 file.')
    offset += bytesRead
  }
  return buffer
}

export async function openMp3(file:string) {
  return fs.open(file,constants.O_RDONLY | (constants.O_NOFOLLOW || 0))
}

export async function inspectId3(file:FileHandle, size:number, full=false) {
  const versions:string[] = [], headers:Buffer[] = []
  let offset = 0
  while (offset+10<=size) {
    const header = await readExact(file,offset,10)
    if (header.toString('latin1',0,3)!=='ID3') break
    const version = header[3]
    versions.push('ID3v2.'+version)
    const sizeBytes = header.subarray(6,10)
    const length = 10 + sizeBytes.reduce((total,byte)=>total*128+byte,0)
    if (![2,3,4].includes(version) || version===4 && (header[5]&0x10) || sizeBytes.some(byte=>byte>127) ||
        offset+length>Math.min(maxTagBytes,size) || versions.length>8) {
      if (full) throw Error('Unsupported or invalid ID3 header. Review this file separately.')
      break
    }
    if (full) headers.push(await readExact(file,offset,length))
    offset += length
  }

  let footer:Buffer|undefined
  if (size-offset>=128) {
    const tail = await readExact(file,size-128,128)
    if (tail.toString('latin1',0,3)==='TAG') {
      footer = tail
      versions.push('ID3v1')
    }
  }
  if (full) {
    const end = size-(footer?.length ?? 0)
    const probe = await readExact(file,offset,Math.min(end-offset,64*1024+3*1441))
    const first = probe.findIndex(byte=>byte!==0)
    if (first<0 || first>64*1024 || !frameRun(probe,first))
      throw Error('Cannot verify audio immediately after the tag or padding.')
    offset += first
  }
  return {headers,footer,versions:[...new Set(versions)],offset}
}

async function writeAll(file:FileHandle, buffer:Buffer, position:number) {
  for (let offset=0; offset<buffer.length;) {
    const {bytesWritten} = await file.write(buffer,offset,buffer.length-offset,position+offset)
    if (!bytesWritten) throw Error('Incomplete migration write.')
    offset += bytesWritten
  }
}

async function hashPayload(file:FileHandle, start:number, end:number, copy?:{file:FileHandle,start:number}) {
  const hash = createHash('sha256')
  for (let offset=start; offset<end; offset+=chunkSize) {
    const buffer = await readExact(file,offset,Math.min(chunkSize,end-offset))
    hash.update(buffer)
    if (copy) await writeAll(copy.file,buffer,copy.start+offset-start)
  }
  return hash.digest('hex')
}

export async function hasOriginalTag(file:string, expected:string, original:Buffer, payload:string) {
  const handle = await openMp3(file)
  try {
    const {size} = await handle.stat()
    return original.length<size && (await readExact(handle,0,original.length)).equals(original) &&
      await hashPayload(handle,original.length,size)===payload && (await stamp(file)).key===expected
  } finally { await handle.close() }
}

// Stage on the same volume. The original path is replaced only after reading
// back the staged tag and verifying the entire unchanged payload.
export async function replaceId3(
  file:string, expected:string, original:Buffer, updated:Buffer,
  beforeReplace:(payloadHash:string)=>void, expectedPayload?:string
) {
  await fs.access(file,constants.W_OK)
  const temp = path.join(path.dirname(file),'.audiator-tag-'+randomUUID()+'.tmp')
  const source = await openMp3(file)
  let staged:FileHandle|undefined
  let created = false, replaced = false
  const check = async () => {
    const st = await source.stat()
    if ([st.dev,st.ino,st.size,st.mtimeMs,st.ctimeMs].join()!==expected || (await stamp(file)).key!==expected)
      throw Error('File changed. Review it again.')
    return st
  }
  try {
    const st = await check()
    if (st.nlink!==1) throw Error('File has multiple hard links.')
    if (original.length>=st.size || !(await readExact(source,0,original.length)).equals(original))
      throw Error('Tags have changed since review.')
    staged = await fs.open(temp,'wx+',0o600)
    created = true
    if (process.platform!=='win32') {
      const ownership = await staged.stat()
      if (ownership.uid!==st.uid || ownership.gid!==st.gid) await staged.chown(st.uid,st.gid)
      await staged.chmod(st.mode & 0o777)
    }
    await writeAll(staged,updated,0)
    const payloadHash = await hashPayload(source,original.length,st.size,{file:staged,start:updated.length})
    const newSize = updated.length+st.size-original.length
    if (expectedPayload!==undefined && expectedPayload!==payloadHash)
      throw Error('Audio or metadata changed after migration.')
    await staged.sync()
    if ((await staged.stat()).size!==newSize || !(await readExact(staged,0,updated.length)).equals(updated) ||
        await hashPayload(staged,updated.length,newSize)!==payloadHash)
      throw Error('Could not verify the staged MP3.')
    await staged.close()
    staged = undefined

    // Persist the recovery entry before the only operation that changes the destination.
    await check()
    beforeReplace(payloadHash)
    if (process.platform==='win32') await source.close()
    if ((await stamp(file)).key!==expected) throw Error('File changed. Review it again.')
    await fs.rename(temp,file)
    replaced = true
  } finally {
    await Promise.allSettled([source.close(),staged?.close(),created && !replaced ? fs.unlink(temp) : undefined])
  }
}
