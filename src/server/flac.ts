import type { FileHandle } from 'node:fs/promises'
import type { Patch } from '../model'
import { validateNumbers, withTrackNumber, withYear } from './tag-numbers'

// Keep the vendor, artwork, unknown comments, block order and audio offset intact.
function number(value:number) {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32LE(value)
  return bytes
}

function comments(body:Buffer, patch:Patch) {
  let pos = 0
  function field() {
    const length = body.readUInt32LE(pos)
    pos+=4
    if (length>body.length-pos) throw Error('Truncated FLAC comment')
    const bytes = body.subarray(pos,pos+length)
    pos+=length
    return bytes
  }
  const vendor = field()
  const count = body.readUInt32LE(pos)
  pos+=4
  const entries:Buffer[] = []
  validateNumbers(patch)
  const updates = new Map(Object.entries(patch).map(([k,v])=>[k==='year' ? 'DATE' : k.toUpperCase(),v]))
  const replaced = new Set<string>()
  for (let i=0;i<count;i++) {
    const item = field()
    const separator = item.indexOf('=')
    const key = item.toString('utf8',0,separator).toUpperCase()
    if (!updates.has(key)) entries.push(item)
    else if (key==='DATE' || key==='TRACKNUMBER') {
      if (replaced.has(key)) throw Error('Multiple FLAC '+key+' comments. File unchanged.')
      const previous = item.toString('utf8',separator+1)
      updates.set(key,key==='DATE' ? withYear(previous,patch.year!) : withTrackNumber(previous,patch.trackNumber!))
      replaced.add(key)
    }
  }
  if (pos!==body.length) throw Error('Unexpected FLAC comment layout')
  for (const [key,value] of updates) entries.push(Buffer.from(key+'='+value))
  return Buffer.concat([number(vendor.length),vendor,number(entries.length),
    ...entries.flatMap(item=>[number(item.length),item])])
}

export async function flacEdit(file:FileHandle, size:number, patch:Patch,
  read:(file:FileHandle,offset:number,length:number)=>Promise<Buffer>) {
  if ((await read(file,0,4)).toString()!=='fLaC') throw Error('Expected native FLAC audio')
  let end = 4
  const blocks:{type:number,body:Buffer}[] = []
  do {
    const header = await read(file,end,4)
    const type = header[0]&127
    const length = header.readUIntBE(1,3)
    end+=4+length
    if (end>32*1024*1024 || end+2>size || blocks.length>=4096 ||
        (!blocks.length && (type!==0 || length!==34)) || type===127)
      throw Error('Unsupported FLAC metadata layout')
    blocks.push({type,body:await read(file,end-length,length)})
    if (header[0]&128) break
  } while (true)
  const sync = await read(file,end,2)
  if (sync[0]!==255 || (sync[1]&254)!==248) throw Error('Cannot verify FLAC audio boundary')
  const original = await read(file,0,end)
  const tags = blocks.filter(b=>b.type===4)
  if (tags.length>1) throw Error('Multiple FLAC comment blocks')
  if (!tags.length) blocks.push({type:4,body:Buffer.alloc(8)})
  const tag = tags[0] ?? blocks[blocks.length-1]
  tag.body = comments(tag.body,patch)
  const padding = blocks.find(b=>b.type===1)
  const free = end-4-blocks.reduce((n,b)=>n+4+b.body.length,0)
  if (padding && padding.body.length+free>=0 && padding.body.length+free<=0xffffff)
    padding.body = Buffer.alloc(padding.body.length+free)
  else if (!padding && free>=4) blocks.push({type:1,body:Buffer.alloc(free-4)})
  else if (free!==0) throw Error('Insufficient usable FLAC padding. File unchanged.')
  const updated = Buffer.concat([Buffer.from('fLaC'),...blocks.flatMap(({type,body},i)=>{
    const header = Buffer.alloc(4)
    header[0] = type | (i===blocks.length-1 ? 128 : 0)
    header.writeUIntBE(body.length,1,3)
    return [header,body]
  })])
  if (updated.length!==original.length) throw Error('FLAC metadata size changed')
  return {original,updated}
}
