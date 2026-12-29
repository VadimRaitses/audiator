const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const {execFileSync} = require('node:child_process')
const os = require('node:os')
const dir = fs.mkdtempSync(os.tmpdir()+'/audiator-')
process.env.HOME = dir
const {save} = require('../src/server/save')
const {scan,snapshot,tryFix} = require('../src/server/library')
test('bulk edits preserve titles, skip backups and reject stale files', t => {
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  for (const v of [3,4]) {
    try {
      execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','anullsrc','-t','0.2','-metadata','title=Test','-metadata','artist=Original artist name with enough room for the new tags and padding','-id3v2_version',String(v),dir+'/'+v+'.mp3'])
    } catch(e) { if(e.code==='ENOENT') return t.skip('requires ffmpeg'); throw e }
  }
  return verify()
})
async function verify() {
  const before = [3,4].map(v=>{
    const path = dir+'/'+v+'.mp3'
    return {path,ino:fs.statSync(path).ino,bytes:fs.readFileSync(path)}
  })
  const original = fs.readFileSync(dir+'/3.mp3')
  fs.writeFileSync(dir+'/stale.mp3',original)
  const {rows} = await scan(dir, ':memory:')
  fs.appendFileSync(dir+'/stale.mp3','x')
  await assert.rejects(save({ids:rows.map(r=>r.id),patch:{title:'Oops'}}),/one track/)
  const patch = {artist:'Björk',album:'音楽',genre:'Pop'}
  const {results} = await save({ids:rows.map(r=>r.id),patch})
  assert.deepEqual(results.filter(r=>r.error).map(r=>r.error),['File changed. Rescan first'])
  for (const {path,ino,bytes} of before) {
    assert.equal(fs.statSync(path).ino,ino)
    const offset = 10+bytes.subarray(6,10).reduce((n,x)=>n*128+x,0)
    assert.deepEqual(fs.readFileSync(path).subarray(offset),bytes.subarray(offset))
  }
  const stale = rows.find(r=>r.name==='stale.mp3')
  assert.deepEqual(snapshot().suggestions.artist.sort(),['Björk',stale.artist])
  assert.deepEqual(snapshot().suggestions.album,['音楽'])
  assert.deepEqual(snapshot().suggestions.genre,['Pop'])
  assert.deepEqual(snapshot().updatedFolders,[''])
  assert.equal(snapshot().rows.find(r=>r.name==='3.mp3').artist,'Björk')
  assert.equal(fs.existsSync(dir+'/Music/Audiator Backups'),false)
  assert.equal(fs.readdirSync(dir).some(name=>name.startsWith('.audiator-')),false)
  const current = fs.readFileSync(dir+'/3.mp3')
  const id = rows.find(r=>r.name==='3.mp3').id
  const unchanged = await save({ids:[id],patch})
  assert.equal(unchanged.results[0].unchanged,true)
  const tooLarge = await save({ids:[rows.find(r=>r.name==='3.mp3').id],patch:{album:'X'.repeat(500)}})
  assert.deepEqual(snapshot().suggestions.album,[patch.album])
  assert.match(tooLarge.results[0].error,/Not enough ID3 space/)
  assert.deepEqual(fs.readFileSync(dir+'/3.mp3'),current)
  for(const r of (await scan(dir, ':memory:')).rows.filter(r=>/^[34]/.test(r.name))){
    assert.equal(r.title,'Test')
    const saved = await save({ids:[r.id],patch:{title:'Новый трек'}})
    assert.equal(saved.results[0].error,undefined)
    assert.equal(snapshot().rows.find(row=>row.id===r.id).title,'Новый трек')
    for(const k in patch) assert.equal(r[k],patch[k])
  }
}

test('ID3v2.3 artist containing a slash survives save and rescan', async t=>{
  const root = fs.mkdtempSync(os.tmpdir()+'/slash-')
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  try {
    execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','anullsrc','-t','0.2',
      '-metadata','artist=no artist','-id3v2_version','3',root+'/song.mp3'])
  } catch(e) { if(e.code==='ENOENT') return t.skip('requires ffmpeg'); throw e }
  const {rows} = await scan(root,':memory:')
  const {results} = await save({ids:[rows[0].id],patch:{artist:'AC/DC'}})
  assert.equal(results[0].error,undefined)
  assert.equal((await scan(root,':memory:')).rows[0].artist,'AC/DC')
})

test('batch titles use each filename and preserve artist and paths after rescan', async t=>{
  const root = fs.mkdtempSync(os.tmpdir()+'/titles-')
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const names = ['Back in the U.K.','break it up(live)','Fire']
  for (const title of names) {
    try {
      execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','anullsrc','-t','0.2',
        '-metadata','artist=Scooter','-metadata','title='+(title==='Fire' ? title : 'Track 05'),root+'/'+title+'.mp3'])
    } catch(e) { if(e.code==='ENOENT') return t.skip('requires ffmpeg'); throw e }
  }
  const {rows} = await scan(root,':memory:')
  const {results} = await save({ids:rows.map(row=>row.id),patch:{},fromNames:true})
  assert.deepEqual(results.filter(item=>item.error),[])
  assert.equal(results.filter(item=>item.unchanged).length,1)
  const fresh = await scan(root,':memory:')
  assert.equal(fresh.rows.length,3)
  for (const row of fresh.rows) {
    assert.equal(row.artist,'Scooter')
    assert.equal(row.name,row.title+'.mp3')
  }
})

test('empty Helium2 play counter preserves private data and audio across edits',async t=>{
  const root = fs.mkdtempSync(os.tmpdir()+'/helium-')
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const file = root+'/08 Song.mp3'
  const tag = Buffer.alloc(266)
  tag.write('ID3\x03\0\0\0\0\x02\0PCNT\0\0\0\x09\0\0',0,'latin1')
  function frame(id,body) {
    const header = Buffer.alloc(10)
    header.write(id)
    header.writeUInt32BE(body.length,4)
    return Buffer.concat([header,Buffer.from(body)])
  }
  const priv = frame('PRIV','HeliumID\0Tagged by Helium2')
  priv.copy(tag,20)
  frame('TIT2','\0Sweet Leaf').copy(tag,20+priv.length)
  const audio = Buffer.alloc(417)
  audio.set([255,251,144,0])
  const original = Buffer.concat([tag,audio,audio,audio,audio])
  fs.writeFileSync(file,original)
  const {rows} = await scan(root,':memory:')
  assert.equal(rows[0].title,'Sweet Leaf')
  assert.deepEqual(fs.readFileSync(file),original)
  const {results} = await save({ids:[rows[0].id],patch:{artist:'Ozzy Osbourne'}})
  assert.equal(results[0].error,undefined)
  const after = fs.readFileSync(file)
  assert.deepEqual(after.subarray(0,20+priv.length),original.subarray(0,20+priv.length))
  assert.deepEqual(after.subarray(tag.length),original.subarray(tag.length))
  const [track] = (await scan(root,':memory:')).rows
  assert.equal(track.artist,'Ozzy Osbourne')
  assert.equal((await tryFix(track.name)).outcome,'counter')
  await assert.rejects(tryFix(track.name,'wrong-id'))
  assert.deepEqual(fs.readFileSync(file),after)
  assert.equal((await tryFix(track.name,track.id)).outcome,'fixed')
  const fixed = fs.readFileSync(file)
  assert.deepEqual(fixed.subarray(10,10+priv.length),priv)
  assert.deepEqual(fixed.subarray(tag.length),original.subarray(tag.length))
  assert.equal((await tryFix(track.name)).outcome,'none')
  assert.equal((await require('music-metadata').parseFile(file)).common.title,'Sweet Leaf')
  await assert.rejects(tryFix('../outside.mp3'))
  fs.writeFileSync(file,Buffer.alloc(8))
  const broken = (await scan(root,':memory:')).rows[0]
  assert.ok(broken.error)
  await assert.rejects(tryFix(track.name),/No verified repair/)
  fs.writeFileSync(file,fixed)
  assert.equal((await tryFix(track.name)).outcome,'reloaded')
})

test('Try fix previews extra padding and joins an empty second ID3 tag without moving audio',async t=>{
  const root=fs.realpathSync(fs.mkdtempSync(os.tmpdir()+'/padding-fix-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const {edit,tagLength}=require('../src/server/tags')
  const header=Buffer.alloc(110)
  header.set([73,68,51,3,0,0,0,0,0,100])
  const tag=edit(header,{artist:'Paul Gilbert',title:'Heavy Disco Trip'})
  const frame=Buffer.alloc(835)
  frame.set([255,251,208,96])
  const audio=Buffer.concat([frame,frame,frame,frame])
  const file=require('node:path').join(root,'track.mp3')
  for (const gap of [Buffer.alloc(835),Buffer.concat([header,Buffer.alloc(500)])]) {
    const original=Buffer.concat([tag,gap,audio])
    fs.writeFileSync(file,original)
    const {rows:[row]}=await scan(root,':memory:')
    assert.equal(row.repairHint,'padding')
    assert.equal((await tryFix(row.name)).outcome,'padding')
    assert.deepEqual(fs.readFileSync(file),original)
    const result=await tryFix(row.name,row.id)
    assert.equal(result.outcome,'fixed')
    assert.equal(result.library.rows[0].repairHint,undefined)
    const saved=fs.readFileSync(file)
    assert.equal(tagLength(saved),tag.length+gap.length)
    assert.deepEqual(saved.subarray(10,tag.length),tag.subarray(10))
    assert.deepEqual(saved.subarray(tagLength(saved)),audio)
    assert.equal((await tryFix(row.name)).outcome,'none')
  }
})
