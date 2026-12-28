const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {scan} = require('../src/server/library')
const {save} = require('../src/server/save')
const {editLegacy,legacyText} = require('../src/server/id3v1')

test('ID3v1 decodes Cyrillic and rejects unsupported edits',()=>{
  const tag = Buffer.alloc(128)
  tag.write('TAG')
  assert.equal(legacyText('Àðèÿ','song.mp3'),'Ария')
  assert.equal(legacyText('Björk','song.mp3'),'Björk')
  assert.throws(()=>editLegacy(tag,{artist:'x'.repeat(31)},'song.mp3'),/30 bytes/)
  assert.throws(()=>editLegacy(tag,{genre:'not a genre'},'song.mp3'),/standard genre/)
  assert.throws(()=>editLegacy(tag,{album:'音楽'},'song.mp3'),/represented/)
  assert.throws(()=>editLegacy(Buffer.alloc(128),{genre:'Metal'},'song.mp3'),/No existing/)
})

test('ID3v1-only MP3 updates survive a rescan and preserve audio and unrelated tags',async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'legacy-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file = path.join(dir,'07-Дай руку мне.mp3')
  try {
    execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','anullsrc','-t','0.2','-id3v2_version','0',file])
  } catch(e) { if(e.code==='ENOENT') return t.skip('requires ffmpeg'); throw e }
  const tag = Buffer.alloc(128)
  tag.write('TAGAudioTrack 07')
  tag.write('no artist',33)
  tag.write('no title',63)
  tag.write('1987',93)
  tag[126]=7
  tag[127]=255
  fs.appendFileSync(file,tag)
  const before = fs.readFileSync(file)
  const {rows} = await scan(dir,':memory:')
  assert.equal(rows[0].legacy,true)
  const patch = {artist:'Ария',album:'Герой асфальта',genre:'Rock'}
  const result = await save({ids:[rows[0].id],patch})
  assert.equal(result.results[0].error,undefined)
  const after = fs.readFileSync(file)
  assert.deepEqual(after.subarray(0,-95),before.subarray(0,-95))
  assert.deepEqual(after.subarray(-35,-1),before.subarray(-35,-1))
  assert.equal(after.at(-1),17)
  const [track] = (await scan(dir,':memory:')).rows
  for (const [key,value] of Object.entries(patch)) assert.equal(track[key],value)
})

test('mixed ID3v2 and ID3v1 tags decode inherited Cyrillic titles only',async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'mixed-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file = path.join(dir,'01 - Это рок.mp3')
  try {
    execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','anullsrc','-t','0.2',
      '-id3v2_version','3','-metadata','artist=Aria','-metadata','album=Mania',file])
  } catch(e) { if(e.code==='ENOENT') return t.skip('requires ffmpeg'); throw e }
  const tag = Buffer.alloc(128)
  tag.write('TAGÝòî ðîê','latin1')
  tag.write('Other',33)
  tag[127]=17
  fs.appendFileSync(file,tag)
  const before = fs.readFileSync(file)
  const [row] = (await scan(dir,':memory:')).rows
  assert.equal(row.title,'Это рок')
  assert.equal(row.artist,'Aria')
  assert.equal(row.album,'Mania')
  assert.equal(row.genre,'Rock')
  assert.equal(row.legacy,false)
  assert.deepEqual(fs.readFileSync(file),before)
  const result = await save({ids:[row.id],patch:{title:'Новое название'}})
  assert.equal(result.results[0].error,undefined)
  const updated = fs.readFileSync(file)
  assert.deepEqual(updated.subarray(0,-125),before.subarray(0,-125))
  assert.deepEqual(updated.subarray(-95),before.subarray(-95))
  assert.equal((await scan(dir,':memory:')).rows[0].title,'Новое название')
})

test('untagged MP3s gain one verified footer without touching audio',async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'untagged-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const frame = Buffer.alloc(417)
  frame.set([255,251,144,76])
  const audio = Buffer.concat([frame,frame,frame,frame])
  const file = path.join(dir,'Track 11.mp3')
  fs.writeFileSync(file,audio)
  const {rows} = await scan(dir,':memory:')
  const ids = [rows[0].id]
  assert.equal(rows[0].legacy,true)
  const bad = await save({ids,patch:{album:'x'.repeat(31)}})
  assert.match(bad.results[0].error,/30 bytes/)
  assert.deepEqual(fs.readFileSync(file),audio)
  const result = await save({ids,patch:{artist:'Ария',album:'Химера'}})
  assert.equal(result.results[0].error,undefined)
  assert.equal(fs.readFileSync(file).at(-1),255)
  const second = await save({ids,patch:{genre:'Rock'}})
  assert.equal(second.results[0].error,undefined)
  const bytes = fs.readFileSync(file)
  assert.equal(bytes.length,audio.length+128)
  assert.deepEqual(bytes.subarray(0,audio.length),audio)
  const [track] = (await scan(dir,':memory:')).rows
  assert.equal(track.artist,'Ария')
  assert.equal(track.album,'Химера')
  assert.equal(track.genre,'Rock')
})

test('delayed MPEG frames allow footer edits without altering the original bytes',async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'delayed-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const frame = Buffer.alloc(418)
  frame.set([255,251,146,96])
  const audio = Buffer.concat([Buffer.alloc(841686),frame,frame,frame,frame,Buffer.alloc(5000)])
  const file = path.join(dir,'delayed.mp3')
  fs.writeFileSync(file,audio)
  const {rows} = await scan(dir,':memory:')
  assert.ok(rows[0].id,rows[0].error)
  for (const artist of ['First','Second']) {
    const {results} = await save({ids:[rows[0].id],patch:{artist}})
    assert.equal(results[0].error,undefined)
    const bytes = fs.readFileSync(file)
    assert.equal(bytes.length,audio.length+128)
    assert.deepEqual(bytes.subarray(0,audio.length),audio)
  }
  assert.equal((await scan(dir,':memory:')).rows[0].artist,'Second')
})

test('an isolated sync word does not qualify as delayed MP3 audio',async t=>{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'invalid-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file = path.join(fs.realpathSync(dir),'invalid.mp3')
  const data = Buffer.alloc(3000)
  data.set([255,251,146,96],100)
  fs.writeFileSync(file,data)
  const {updateTag} = require('../src/server/tag-file')
  const {stamp} = require('../src/server/state')
  await assert.rejects(updateTag(file,(await stamp(file)).key,{artist:'Test'},
    {name:file,legacy:true,untagged:true}),/No consistent MP3/)
  assert.deepEqual(fs.readFileSync(file),data)
})
