const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {scan,active,folder,syncFolder} = require('../src/server/library')
const {scanHealth,flushHealth,latestHealth,queueHealth} = require('../src/server/health')
const {offlineReport} = require('../src/server/health-store')
const {save} = require('../src/server/save')
const {deleteTrack} = require('../src/server/delete-track')
const {listOther,convertFile} = require('../src/server/convert')
const {saveCover} = require('../src/server/artwork')
const {planAlbums,moveAlbums} = require('../src/server/organize')

function setup(t) {
  const tmp=fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'indexed-')))
  const root=path.join(tmp,'USB')
  const db=path.join(tmp,'index.sqlite')
  fs.mkdirSync(root)
  t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}))
  return {tmp,root,db}
}
function song(file) {
  const frame=Buffer.alloc(417)
  frame.set([255,251,144,0])
  const tag=Buffer.alloc(128)
  tag.write('TAGTrack 01')
  tag.write('Band',33)
  tag.write('Album',63)
  tag[127]=17
  fs.writeFileSync(file,Buffer.concat([frame,frame,frame,frame,tag]))
}
async function baseline(deep=false) {
  const status={done:0}
  await scanHealth(active(),[active().root],deep,status,new AbortController().signal)
  return status.report
}
async function updated() {
  await flushHealth(active())
  const {notice,report} = latestHealth()
  assert.equal(notice,undefined)
  return report
}

test('edits update scores and duplicate hashes without walking the library, and delete prunes the cache',async t=>{
  const {root,db}=setup(t)
  for (const name of ['a','b']) {
    fs.mkdirSync(path.join(root,name))
    song(path.join(root,name,'song.mp3'))
  }
  await scan(root,db)
  const {rows:[track]}=await folder('a',true)
  const first=await baseline()
  assert.ok(first.recoverable>0)
  const io=require('node:fs/promises')
  const listing=t.mock.method(io,'readdir')
  const stat=t.mock.method(io,'lstat')
  const result=await save({ids:[track.id],patch:{title:'Real title'}})
  assert.equal(result.results[0].error,undefined)
  const report=await updated()
  assert.ok(!listing.mock.calls.some(c=>c.arguments[0]===root))
  assert.ok(!stat.mock.calls.some(c=>c.arguments[0]===path.join(root,'b','song.mp3')))
  assert.equal(report.scannedAt,first.scannedAt)
  assert.ok(report.updatedAt>first.updatedAt)
  assert.equal(report.recoverable,0)
  assert.equal(report.rows.filter(r=>r.issues.includes('generic')).length,1)
  assert.deepEqual(offlineReport(db),report)
  await deleteTrack(track.id)
  assert.equal((await updated()).rows.length,1)
  assert.equal(active().db.prepare('SELECT count(*) n FROM health_cache').get().n,1)
})

test('branch sync, album organization and reconnect reconcile moved, new and removed tracks',async t=>{
  const {root,db}=setup(t)
  song(path.join(root,'one.mp3'))
  await scan(root,db)
  const first=await baseline()
  await moveAlbums('',(await planAlbums('')).moves)
  assert.equal((await updated()).rows[0].path,path.join(root,'Album','one.mp3'))
  const file=path.join(root,'Album','two.mp3')
  song(file)
  await syncFolder('Album')
  assert.equal((await updated()).rows.length,2)
  fs.renameSync(path.join(root,'Album'),path.join(root,'Renamed'))
  fs.unlinkSync(path.join(root,'Renamed','one.mp3'))
  await scan(root,db)
  const report=await updated()
  assert.equal(report.scannedAt,first.scannedAt)
  assert.deepEqual(report.rows.map(r=>r.path),[path.join(root,'Renamed','two.mp3')])
  assert.equal(report.recoverable,0)
  assert.equal(active().db.prepare('SELECT count(*) n FROM health_cache').get().n,1)
})

test('new nested albums and deleted branches reconcile from parent notifications',async t=>{
  const {root,db}=setup(t)
  await scan(root,db)
  await baseline()
  const dir=path.join(root,'Band','Album')
  fs.mkdirSync(dir,{recursive:true})
  song(path.join(dir,'new.mp3'))
  queueHealth(active(),{directory:root})
  assert.equal((await updated()).rows.length,1)
  fs.renameSync(path.join(root,'Band'),path.join(root,'Other'))
  queueHealth(active(),{directory:root})
  assert.equal((await updated()).rows[0].path,path.join(root,'Other','Album','new.mp3'))
  fs.rmSync(path.join(root,'Other'),{recursive:true})
  queueHealth(active(),{directory:root})
  assert.equal((await updated()).rows.length,0)
})

test('verified tag writes reuse fingerprints, artwork clears flags and conversion adds a new indexed track',async t=>{
  const {root,db}=setup(t)
  const source=path.join(root,'song.flac')
  const ff=(...args)=>execFileSync('ffmpeg',['-v','error',...args])
  try {ff('-f','lavfi','-i','sine=duration=3','-metadata','artist=Band','-metadata','genre=Rock',
    '-metadata','album=Album','-metadata','title=Song',source)}
  catch(e) {if(e.code==='ENOENT') return t.skip('requires ffmpeg'); throw e}
  fs.copyFileSync(source,path.join(root,'other.flac'))
  const {rows}=await scan(root,db)
  const id=rows.find(row=>row.name==='song.flac').id
  const first=await baseline(true)
  assert.equal(first.rows.filter(r=>r.matches.includes('Acoustic')).length,2)
  const originalPath=process.env.PATH
  t.after(()=>{process.env.PATH=originalPath})
  // Recomputing would now fail. Both exact audio samples should remain available.
  process.env.PATH=root
  const result=await save({ids:[id],patch:{artist:'Another artist'}})
  assert.equal(result.results[0].error,undefined)
  const second=await updated()
  process.env.PATH=originalPath
  assert.deepEqual(second.warnings,[])
  assert.equal(second.rows.filter(r=>r.matches.includes('Acoustic')).length,2)
  assert.equal(second.artists,2)
  const jpg=ff('-f','lavfi','-i','color=blue:s=32x32','-frames:v','1','-f','mjpeg','-')
  await saveCover(id,null,'data:image/jpeg;base64,'+jpg.toString('base64'))
  assert.ok((await updated()).rows.every(r=>!r.issues.includes('art')))
  const planned=await listOther('','selected',[id])
  await convertFile(planned[0].id,false)
  assert.equal((await updated()).rows.length,3)
})

test('offline reports survive cancellation, reconnect and changing library roots',async t=>{
  const {root,db,tmp}=setup(t)
  song(path.join(root,'first.mp3'))
  await scan(root,db)
  const previous=JSON.parse(JSON.stringify(await baseline()))
  const other=path.join(tmp,'Second')
  fs.mkdirSync(other)
  fs.renameSync(root,root+'-offline')
  assert.deepEqual(offlineReport(db),previous)
  queueHealth(active(),{reconnect:true})
  await flushHealth(active())
  assert.ok(latestHealth().notice)
  assert.deepEqual(latestHealth().report,previous)
  fs.renameSync(root+'-offline',root)
  song(path.join(root,'second.mp3'))
  await assert.rejects(scanHealth(active(),[root],false,{done:0},AbortSignal.abort()),/abort/i)
  assert.deepEqual(offlineReport(db),previous)
  await scan(other,db)
  assert.equal(latestHealth().report,undefined)
  await baseline()
  assert.equal(latestHealth().report.rows.length,0)
  await scan(root,db)
  assert.equal((await updated()).rows.length,2)
  assert.equal(latestHealth(latestHealth().report.updatedAt).report,undefined)
})

test('new album in a monitored folder triggers an automatic update without manual sync',async t=>{
  const {root,db}=setup(t)
  await scan(root,db)
  await baseline()
  const album=path.join(root,'Band','Album')
  fs.mkdirSync(album,{recursive:true})
  song(path.join(album,'one.mp3'))
  const deadline=Date.now()+12000
  while (!latestHealth().report.rows.length && Date.now()<deadline)
    await new Promise(resolve=>setTimeout(resolve,150))
  assert.deepEqual(latestHealth().report.rows.map(row=>row.path),[path.join(album,'one.mp3')])
})
