const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const {stamp} = require('../src/server/state')
const {readMetadata,repairCandidate,updateTag} = require('../src/server/tag-file')

// Keep the two tags deliberately inconsistent, as on compilation tracks.
function tag(version,fields,size=120) {
  const tag = Buffer.alloc(10+size)
  tag.set([73,68,51,version,0,version===4 ? 0x80 : 0,0,0,0,size])
  let pos=10
  for (const [id,body] of Object.entries(fields)) {
    tag.write(id,pos)
    tag[pos+7]=body.length
    tag.write(body,pos+10,'latin1')
    pos+=10+body.length
  }
  assert.ok(pos<=tag.length)
  return tag
}

const collection = {TALB:'\0Compilation',TYER:'\0'+'2011',TRCK:'\0'+'10'}
const studio = {TALB:'\x03Studio\0',TDRC:'\0'+'2009\0',TRCK:'\0'+'02\0'}
const first = tag(3,collection)
const second = tag(4,{...studio,TCON:'\x03Alternative\0'})
const frame = Buffer.alloc(835)
frame.set([255,251,208,96])
const tail = Buffer.concat([frame,frame,frame,Buffer.from('TAG'),Buffer.alloc(125,42)])
const original = Buffer.concat([first,second,tail])

async function fixture(t) {
  const dir=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'chained-id3-')))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  const file=path.join(dir,'song.mp3')
  await fs.writeFile(file,original)
  const save=async (options={})=>updateTag(file,(await stamp(file)).key,{genre:'Hard Rock'},{name:file,...options})
  return {file,save}
}

test('genre edits update both leading ID3 tags without replacing unrelated compilation metadata',async t=>{
  const {file,save}=await fixture(t)
  assert.equal(await repairCandidate(file,true),undefined)
  assert.equal(await repairCandidate(file),undefined)
  await assert.rejects(save({repair:'padding'}),/Padding changed/)
  assert.deepEqual(await fs.readFile(file),original)
  assert.deepEqual(await save(),['Hard Rock'])
  assert.deepEqual(await fs.readFile(file),Buffer.concat([
    tag(3,{...collection,TCON:'\0Hard Rock'}),
    tag(4,{...studio,TCON:'\x03Hard Rock'}),tail
  ]))
  const {common}=await readMetadata(file)
  assert.deepEqual([common.album,common.year,common.trackNumber,common.genres],['Studio',2009,2,['Hard Rock']])
})

test('unsupported or ambiguous second ID3 tags leave both tags and audio untouched',async t=>{
  const {file,save}=await fixture(t)
  function changed(offset,byte) {
    const copy=Buffer.from(second)
    copy[offset]=byte
    return copy
  }
  for (const [suffix,error] of [
    [changed(5,0xc0),/Unsupported ID3 version or flags/],
    [changed(19,2),/Unsupported or damaged ID3 frame/],
    [changed(26,255),/Unsupported ID3 unsynchronisation/],
    [changed(17,125),/Unsupported or damaged ID3 frame/],
    [tag(4,{TCON:'\x03Old'},14),/Not enough ID3 space/],
    [Buffer.concat([second,second]),/Cannot locate MPEG audio/],
    [Buffer.concat([second,Buffer.alloc(1)]),/Cannot locate MPEG audio/]
  ]) {
    const bytes=Buffer.concat([first,suffix,tail])
    await fs.writeFile(file,bytes)
    await assert.rejects(save(),error)
    assert.deepEqual(await fs.readFile(file),bytes)
  }
})

test('one recovery write restores both ID3 tags after an interrupted save',async t=>{
  const {file,save}=await fixture(t)
  const open=fs.open
  const mock=t.mock.method(fs,'open',async (...args)=>{
    const handle=await open(...args)
    const write=handle.write.bind(handle)
    handle.write=async (buffer,offset,length,position)=>{
      handle.write=write
      await write(buffer,offset,length-1,position)
      throw Error('Interrupted tag write')
    }
    return handle
  })
  await assert.rejects(save(),/Interrupted tag write/)
  mock.mock.restore()
  assert.deepEqual(await fs.readFile(file),original)
  assert.deepEqual(await save(),['Hard Rock'])
})
