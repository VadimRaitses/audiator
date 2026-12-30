const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const {execFileSync} = require('node:child_process')
const {scan,active,syncFolder} = require('../src/server/library')
const {save,saveDiscovery} = require('../src/server/save')
const {readMetadata} = require('../src/server/tag-file')

function temporaryLibrary(t) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'discovery-save-')))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  return root
}

const frame = Buffer.alloc(417)
frame.set([255,251,144,76])
const audio = Buffer.concat([frame,frame,frame,frame])

function mp3(version,track='03/12') {
  function text(key,value) {
    const body = Buffer.concat([Buffer.from([1,255,254]),Buffer.from(value+'\0','utf16le')])
    return Buffer.concat([Buffer.from(key),Buffer.from([0,0,0,body.length,0,0]),body])
  }
  const header = Buffer.from([73,68,51,version,0,0,0,0,2,0])
  const dates = version===3 ? [text('TYER','2000'),text('TDAT','2902')] : [text('TDRC','2000-02-29T18:23')]
  const tag = Buffer.concat([header,text('TPE1','Keep me'),...dates,text('TRCK',track)],266)
  return Buffer.concat([tag,audio])
}

test('discovery saves distinct reviewed titles, years and track numbers, preserving MP3 dates and totals',async t=>{
  const root = temporaryLibrary(t)
  for (const version of [3,4]) fs.writeFileSync(path.join(root,version+'.mp3'),mp3(version))
  const {rows} = await scan(root,':memory:')
  assert.ok(rows.every(row=>row.duration>0))
  const edits = rows.map(({id,name,title,year,trackNumber})=>({
    id,before:{title,year,trackNumber},patch:{title:'Song '+name[0],year:'2024',trackNumber:name[0]==='3'?'7':'9'}
  }))
  assert.deepEqual(rows.map(row=>[row.year,row.trackNumber]),[['2000','3'],['2000','3']])
  const batch = await saveDiscovery(edits)
  assert.deepEqual(batch.results.map(item=>item.error),[undefined,undefined])
  assert.deepEqual(batch.updatedFolders,[''])
  for (const {id,patch} of edits) {
    const row = rows.find(row=>row.id===id)
    const metadata = JSON.parse(active().db.prepare('SELECT metadata FROM catalog WHERE name=?').get(row.name).metadata)
    for (const [key,value] of Object.entries(patch)) assert.equal(metadata[key],value)
    const file = path.join(root,row.name)
    const bytes = fs.readFileSync(file)
    assert.deepEqual(bytes.subarray(266),audio)
    const {common} = await readMetadata(file)
    assert.equal(common.artist,'Keep me')
    assert.equal(common.date,row.name==='3.mp3'?'2024-02-29':'2024-02-29T18:23')
    assert.equal(common.trackTotal,12)
    assert.equal(common.trackNumber,Number(patch.trackNumber))
    assert.equal(common.title,patch.title)
  }
  assert.ok((await saveDiscovery(edits.map(edit=>({...edit,before:edit.patch})))).results.every(r=>r.unchanged))
  const fresh = await scan(root,':memory:')
  for (const row of fresh.rows) assert.equal(row.year,'2024')
})

test('discovery validates all edits first and skips stale reviews, changed files and unsafe date or track edits',async t=>{
  const root = temporaryLibrary(t)
  for (const name of ['good','stale','changed','leap','total']) {
    fs.writeFileSync(path.join(root,name+'.mp3'),mp3(4,name==='total'?'3/12/15':'03/12'))
  }
  const {rows} = await scan(root,':memory:')
  function review(name,patch) {
    const {id,year,artist,trackNumber} = rows.find(row=>row.name===name+'.mp3')
    return {id,patch,before:{year,artist,trackNumber}}
  }
  const good = review('good',{artist:'Changed'})
  for (const patch of [{year:'23'},{trackNumber:'0'},{trackNumber:'2/4'},{genre:'Metal'},{other:'x'},{}]) {
    await assert.rejects(saveDiscovery([good,review('stale',patch)]))
  }
  await assert.rejects(saveDiscovery([good,good]),/Duplicate/)
  await assert.rejects(saveDiscovery([{id:good.id,patch:good.patch}]),/review/)
  const stale = review('stale',{artist:'Overwritten'})
  await save({ids:[stale.id],patch:{artist:'Another client'}})
  fs.appendFileSync(path.join(root,'changed.mp3'),'other changes')
  const originals = rows.map(row=>fs.readFileSync(path.join(root,row.name)))
  assert.deepEqual(originals[rows.findIndex(row=>row.id===good.id)],mp3(4))
  const {results} = await saveDiscovery([stale,review('changed',{artist:'New'}),
    review('leap',{year:'2025'}),review('total',{trackNumber:'4'}),good])
  assert.match(results[0].error,/changed since review/)
  assert.match(results[1].error,/File changed/)
  assert.match(results[2].error,/invalid in the selected year/)
  assert.match(results[3].error,/track total/)
  assert.equal(results[4].error,undefined)
  for (const [index,row] of rows.entries()) {
    if (row.id!==good.id) assert.deepEqual(fs.readFileSync(path.join(root,row.name)),originals[index])
  }
})

test('discovery saves a missing title that matches the filename displayed in the library',async t=>{
  const root = temporaryLibrary(t)
  const file = path.join(root,'song.mp3')
  fs.writeFileSync(file,mp3(3))
  const {rows:[row]} = await scan(root,':memory:')
  assert.equal(row.titleMissing,true)
  assert.equal(row.title,'song.mp3')
  const {results:[result]} = await saveDiscovery([{id:row.id,before:{title:row.title},patch:{title:row.title}}])
  assert.equal(result.error,undefined)
  assert.equal(result.unchanged,undefined)
  assert.equal((await readMetadata(file)).common.title,'song.mp3')
  assert.equal(row.titleMissing,false)
})

test('discovery preserves ID3v1 comments and rejects track numbers that would overwrite them or overflow',async t=>{
  const root = temporaryLibrary(t)
  const original = Buffer.alloc(128)
  original.write('TAG')
  original.write('2000',93)
  original.write('full comment occupying 30 chars',97,30)
  const full = path.join(root,'full.mp3')
  const blank = path.join(root,'blank.mp3')
  fs.writeFileSync(full,Buffer.concat([audio,original]))
  fs.writeFileSync(blank,audio)
  const {rows} = await scan(root,':memory:')
  const ids = rows.map(row=>row.id)
  const batch = await saveDiscovery(rows.map(({id,year})=>({id,before:{year},patch:{year:'2004',trackNumber:'7'}})))
  assert.match(batch.results.find(r=>r.id===rows.find(row=>row.name==='full.mp3').id).error,/comment/)
  assert.deepEqual(fs.readFileSync(full),Buffer.concat([audio,original]))
  const saved = fs.readFileSync(blank)
  assert.deepEqual(saved.subarray(0,-128),audio)
  assert.equal(saved.at(-2),7)
  assert.equal(saved.subarray(-35,-31).toString(),'2004')
  assert.match((await save({ids,patch:{trackNumber:'256'}})).results.find(r=>r.id===rows.find(row=>row.name==='blank.mp3').id).error,/255/)
  assert.deepEqual(fs.readFileSync(blank),saved)
  const fresh = (await scan(root,':memory:')).rows.find(row=>row.name==='blank.mp3')
  assert.deepEqual([fresh.year,fresh.trackNumber],['2004','7'])
})

test('discovery preserves FLAC dates, totals, comments and audio',async t=>{
  const root = temporaryLibrary(t)
  const file = path.join(root,'song.flac')
  try {
    execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','sine=duration=0.2',
      '-metadata','date=2001-11-03','-metadata','track=2/9','-metadata','comment=Keep me',file])
  } catch (error) { if (error.code==='ENOENT') return t.skip('requires ffmpeg'); throw error }
  const original = fs.readFileSync(file)
  let offset = 4
  while (!(original[offset]&128)) offset += 4+original.readUIntBE(offset+1,3)
  offset += 4+original.readUIntBE(offset+1,3)
  const {rows:[{id,year,trackNumber}]} = await scan(root,':memory:')
  assert.deepEqual([year,trackNumber],['2001','2'])
  const invalid = await saveDiscovery([{id,before:{trackNumber},patch:{trackNumber:'10'}}])
  assert.match(invalid.results[0].error,/exceeds the existing track total/)
  assert.deepEqual(fs.readFileSync(file),original)
  const {results} = await saveDiscovery([{id,before:{year,trackNumber},patch:{year:'2023',trackNumber:'5'}}])
  assert.equal(results[0].error,undefined)
  const updated = fs.readFileSync(file)
  assert.deepEqual(updated.subarray(offset),original.subarray(offset))
  assert.ok(updated.includes('Keep me'))
  const {common} = await readMetadata(file)
  assert.deepEqual([common.date,common.trackNumber,common.trackTotal],['2023-11-03',5,9])
})

test('discovery recovers a partial write, leaves the catalog unchanged and succeeds after sync',async t=>{
  const root = temporaryLibrary(t)
  const file = path.join(root,'song.mp3')
  const original = mp3(4)
  fs.writeFileSync(file,original)
  const {rows:[row]} = await scan(root,':memory:')
  const open = fs.promises.open
  const mock = t.mock.method(fs.promises,'open',async (name,flags,...args)=>{
    const handle = await open(name,flags,...args)
    if (name===file && (flags & fs.constants.O_RDWR)) {
      const write = handle.write.bind(handle)
      handle.write = async (buffer,offset,length,position)=>{
        handle.write = write
        await write(buffer,offset,Math.ceil(length/2),position)
        throw Error('Simulated interrupted write')
      }
    }
    return handle
  })
  const patch = {year:'2024',trackNumber:'7'}
  const result = await saveDiscovery([{id:row.id,before:{...row},patch}])
  mock.mock.restore()
  assert.match(result.results[0].error,/interrupted write/)
  assert.deepEqual(fs.readFileSync(file),original)
  assert.equal(row.year,'2000')
  assert.equal(JSON.parse(active().db.prepare('SELECT metadata FROM catalog').get().metadata).trackNumber,'3')
  const {rows:[fresh]} = await syncFolder('')
  const retry = await saveDiscovery([{id:fresh.id,before:{...fresh},patch}])
  assert.equal(retry.results[0].error,undefined)
  assert.equal((await readMetadata(file)).common.year,2024)
})
