const test = require('node:test')
const assert = require('node:assert/strict')
const {edit} = require('../src/server/tags')

test('uses existing padding and preserves unrelated frames', () => {
  const tag = Buffer.alloc(110)
  tag.write('ID3')
  tag[3] = 3
  tag[9] = 100
  const first = edit(tag,{album:'Album',artist:'Old'})
  const second = edit(first,{artist:'New'})
  assert.ok(second.includes(Buffer.from('Album')))
  assert.ok(!second.includes(Buffer.from('Old')))
  assert.equal(second.length,tag.length)
  assert.deepEqual(second.subarray(0,10),tag.subarray(0,10))
})
test('rejects unsupported tags and malformed audio', () => {
  for (const input of ['ID3\x02','invalid']) assert.throws(()=>edit(Buffer.from(input),{genre:'Rock'}))
})

test('tag-only edits preserve file-alter flags and the original empty encoder frame', () => {
  function frame(id,body,status=0,format=0) {
    return Buffer.concat([Buffer.from(id),Buffer.from([0,0,0,body.length,status,format]),Buffer.from(body)])
  }
  for (const [version,flag] of [[3,0x40],[4,0x20]]) {
    const header = Buffer.from([73,68,51,version,0,0,0,0,0,100])
    const encoder = frame('TENC','\0',flag)
    const link = frame('WXXX','\0\0url')
    const tag = (...frames)=>Buffer.concat([header,...frames],110)
    const original = tag(encoder,link,frame('TCON','\0Old',flag))
    const saved = edit(original,{genre:'Metal'})
    const expected = frame('TCON',version===3 ? '\0Metal' : '\x03Metal',flag)
    assert.deepEqual(saved,tag(encoder,link,expected))

    const readOnly = version === 3 ? 0x20 : 0x10
    const tagAlter = version === 3 ? 0x80 : 0x40
    for (const unsafe of [
      frame('TCON','\0Old',readOnly),frame('WXXX','\0\0url',tagAlter),
      frame('TENC','\0',flag | 1),frame('TENC','\0',flag,1),
      frame('BAD!','\0'),frame('WXXX','x'.repeat(100))
    ]) {
      assert.throws(()=>edit(tag(encoder,unsafe),{genre:'Metal'}),/Unsupported or damaged ID3 frame/)
    }
  }
})

test('preserves flagged TLEN and empty secondary tags or padding before verified audio',async t=>{
  const fs=require('node:fs/promises')
  const path=require('node:path')
  const {stamp}=require('../src/server/state')
  const {updateTag}=require('../src/server/tag-file')
  const dir=await fs.realpath(await fs.mkdtemp(path.join(require('node:os').tmpdir(),'tag-gap-')))
  t.after(()=>fs.rm(dir,{recursive:true,force:true}))
  const name=path.join(dir,'song.mp3')
  const tag=Buffer.alloc(110)
  tag.set([73,68,51,3,0,0,0,0,0,100])
  tag.write('TLEN',10)
  tag.set([7,64,0,0],17)
  tag.write('205897',21)
  const frame=Buffer.alloc(835)
  frame.set([255,251,208,96])
  const empty=Buffer.alloc(2883)
  empty.set([73,68,51,3,0,0,0,0,15,118])
  for (const gap of [empty,Buffer.alloc(835)]) {
    const tail=Buffer.concat([gap,frame,frame,frame])
    await fs.writeFile(name,Buffer.concat([tag,tail]))
    await updateTag(name,(await stamp(name)).key,{artist:'Paul Gilbert'},{name})
    const saved=await fs.readFile(name)
    assert.deepEqual(saved.subarray(0,27),tag.subarray(0,27))
    assert.ok(saved.subarray(27,110).includes('Paul Gilbert'))
    assert.deepEqual(saved.subarray(110),tail)
  }
  empty[15]=1
  for (const tail of [Buffer.concat([empty,frame,frame,frame]),Buffer.concat([Buffer.alloc(15),frame,frame])]) {
    const original=Buffer.concat([tag,tail])
    await fs.writeFile(name,original)
    await assert.rejects(updateTag(name,(await stamp(name)).key,{artist:'Test'},{name}),/File unchanged/)
    assert.deepEqual(await fs.readFile(name),original)
  }
})
