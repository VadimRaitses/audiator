import type { Patch } from '../model'
const fields:Record<string,string> = { title: 'TIT2', artist: 'TPE1', album: 'TALB', genre: 'TCON' }

function size(n:number, sync:boolean) {
  const b = Buffer.alloc(4)
  for (let i = 3; i >= 0; i--) {
    b[i] = n % (sync ? 128 : 256)
    n = Math.floor(n / (sync ? 128 : 256))
  }
  if (n) throw Error('Tag too large')
  return b
}

function readSize(b:Buffer, sync:boolean) {
  if (b.length !== 4 || (sync && b.some(x => x > 127))) throw Error('Invalid tag size')
  return b.reduce((n, x) => n * (sync ? 128 : 256) + x, 0)
}

export function tagLength(header:Buffer) {
  if (header.toString('latin1',0,3) !== 'ID3')
    throw Error('No existing ID3v2 tag. Cannot add one without moving audio.')
  if (![3,4].includes(header[3]) || header[4] || header[5])
    throw Error('Unsupported ID3 version or flags')
  return 10 + readSize(header.subarray(6,10),true)
}

// Some Helium2 tags declare a nine-byte counter but start PRIV in its place.
export function emptyHeliumCounter(data:Buffer) {
  return data[3]===3 && data.toString('latin1',10,24)==='PCNT\0\0\0\x09\0\0PRIV' &&
    data.toString('latin1',30,39)==='HeliumID\0'
}

// Hide only the invalid header from the decoder. Preserve it on disk.
export function decoderView(data:Buffer) {
  if (!emptyHeliumCounter(data)) return data
  const end = tagLength(data)
  const copy = Buffer.from(data)
  copy.copyWithin(10,20,end)
  copy.fill(0,end-10,end)
  return copy
}

export function edit(data:Buffer, patch:Patch) {
  const version = data[3]
  const end = tagLength(data)
  if (end !== data.length) throw Error('Invalid ID3 length')
  const frames:Buffer[] = []
  const changes = new Map(Object.entries(patch).map(([key, value]) => [fields[key], value]))
  function append(id:string, value:string) {
    const body = version === 4 ? Buffer.from('\x03' + value)
      : /^[\x20-\x7e]+$/.test(value) ? Buffer.from('\x00' + value)
      : Buffer.concat([Buffer.from([1,255,254]), Buffer.from(value, 'utf16le')])
    frames.push(Buffer.from(id), size(body.length, version === 4), Buffer.alloc(2), body)
  }
  const replaced = new Set<string>()
  const start = emptyHeliumCounter(data) ? 20 : 10
  if (start===20) frames.push(data.subarray(10,20))
  for (let p = start; p < end;) {
    if (!data[p] && data.subarray(p, end).every(x => !x)) break
    const id = data.toString('latin1', p, p+4)
    const next = p + 10 + readSize(data.subarray(p+4, p+8), version === 4)
    // The ID3v2.3 TLEN file-alter flag is safe to retain for tag-only edits.
    const durationFlag = version===3 && id==='TLEN' && data[p+8]===0x40
    if (!/^[A-Z0-9]{4}$/.test(id) || next > end || (data[p+8] && !durationFlag) || data[p+9])
      throw Error('Unsupported or damaged ID3 frame')
    if (!changes.has(id)) frames.push(data.subarray(p, next))
    else if (!replaced.has(id)) {
      append(id,changes.get(id)!)
      replaced.add(id)
    }
    p = next
  }
  for (const [id,value] of changes) if (!replaced.has(id)) append(id,value)
  const used = frames.reduce((total,frame)=>total+frame.length,10)
  if (used > end) throw Error('Not enough ID3 space. Needs '+(used-end)+' more bytes. File unchanged.')
  // Keep the original header, audio offset and unused padding.
  return Buffer.concat([data.subarray(0,10),...frames,Buffer.alloc(end-used)])
}
