const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {DatabaseSync} = require('node:sqlite')
const {cacheTrack} = require('../src/server/catalog')
const {saveCover} = require('../src/server/artwork')
const {collections,registerCollection} = require('../src/server/collections')
const {deleteTrack} = require('../src/server/delete-track')
const {active,scan,folder,syncFolder} = require('../src/server/library')
const {managePlaylist,playlistAudio,playlists,previewPlaylist,updatePlaylistPath} = require('../src/server/playlists')
const {smartPaths,validateSmartPlaylist} = require('../src/server/smart-playlists')
const {m3u} = require('../src/ui/Playlists')

function setup(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'audiator-smart-')))
  const root = path.join(dir,'music')
  const db = path.join(dir,'library.sqlite')
  fs.mkdirSync(path.join(root,'Band'),{recursive:true})
  fs.mkdirSync(path.join(root,'Other'),{recursive:true})
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const frame = Buffer.alloc(417)
  frame.set([255,251,144,0])
  function write(name,artist,year) {
    const footer = Buffer.alloc(128)
    footer.write('TAG'+path.basename(name,'.mp3'))
    footer.write(artist,33)
    footer.write(String(year),93)
    footer[127] = 17 // Rock
    fs.writeFileSync(path.join(root,name),Buffer.concat([frame,frame,frame,frame,footer]))
  }
  return {dir,root,db,write}
}

const rock = {field:'genre',op:'is',value:'rock'}
const definition = (rules,extra={})=>({match:'all',rules,order:'path',...extra})
const previewSeed = 'b30cb3ad-38aa-489e-b2e6-c7f8a1b9098c'

test('smart rules match known metadata and stable random results are limited without duplicates',()=>{
  const rows = [
    {name:'one.mp3',artist:'The Band',genres:['Blues','Rock'],year:'1999',bitrate:192000,dateAdded:Date.parse('2020-02-29T23:59:59Z'),hasArtwork:false},
    {name:'two.mp3',artist:'Another Artist',genre:'Rock',year:'1999',bitrate:191700,dateAdded:Date.parse('2020-02-29'),hasArtwork:false},
    {name:'three.mp3',artist:'The Band',genre:'Rock',year:'2001',bitrate:320000,dateAdded:Date.parse('2020-03-01'),hasArtwork:true},
    {name:'unknown.mp3'},
  ]
  const rules = [rock,{field:'artist',op:'is',value:'OTHER ARTIST\nThe Band\nAnother Artist'},
    {field:'year',op:'at-most',value:1999},{field:'bitrate',op:'at-least',value:192},
    {field:'dateAdded',op:'on-or-before',value:'2020-02-29'},{field:'artwork',op:'missing'}]
  assert.deepEqual(smartPaths(rows,validateSmartPlaylist(definition(rules)),'seed'),['one.mp3','two.mp3'])
  assert.deepEqual(smartPaths(rows,definition([
    {field:'artist',op:'contains',value:'another'},{field:'artwork',op:'present'},
  ],{match:'any'}),'seed'),['three.mp3','two.mp3'])
  const random = definition([rock],{order:'random',limit:2})
  const first = smartPaths(rows,random,'seed')
  assert.deepEqual(first,smartPaths([...rows].reverse(),random,'seed'))
  assert.equal(first.length,2)
  assert.equal(new Set(first).size,2)
  assert.throws(()=>validateSmartPlaylist(definition([])),/rules/)
  assert.throws(()=>validateSmartPlaylist(definition([rock],{limit:0})),/track limit/)
  assert.throws(()=>validateSmartPlaylist(definition([{field:'dateAdded',op:'on-or-after',value:'2020-02-31'}])),/valid smart playlist rule/)
})

test('smart rules persist beside legacy playlists and re-evaluate live catalog metadata on open',async t=>{
  const {dir,root,db,write} = setup(t)
  const old = new DatabaseSync(db)
  old.exec('CREATE TABLE playlists(root TEXT,id TEXT,name TEXT,paths TEXT,PRIMARY KEY(root,id))')
  old.prepare('INSERT INTO playlists VALUES(?,?,?,?)').run(root,'manual','Manual','["Band/One.mp3"]')
  old.close()
  write('Band/One.mp3','The Band',1999)
  write('Other/Two.mp3','Another',2001)
  await scan(root,db)
  await folder('Band',true)
  const send = action=>managePlaylist(active(),action)
  const smart = definition([rock,{field:'artwork',op:'missing'}])
  const {id,rows} = await send({kind:'create-smart',name:'Smart',smart})
  assert.deepEqual(rows.map(row=>row.name),['Band/One.mp3'])
  assert.equal(playlistAudio.get(rows[0].id).file,path.join(root,'Band/One.mp3'))
  await assert.rejects(send({kind:'add',id,tracks:[]}),/Edit the smart playlist rules/)
  await assert.rejects(send({kind:'create-smart',name:'manual',smart}),/already exists/)
  await assert.rejects(send({kind:'update-smart',id:'manual',smart}),/no rules/)
  await folder('Other',true)
  const date = active().db.prepare('SELECT added FROM catalog_track_dates WHERE root=? AND name=?')
  const originallyAdded = date.get(root,'Band/One.mp3').added
  fs.writeFileSync(path.join(root,'Band','cover.jpg'),'recognized folder cover')
  await syncFolder('Band')
  assert.equal(date.get(root,'Band/One.mp3').added,originallyAdded)
  const changed = await send({kind:'open',id})
  assert.deepEqual(changed.rows.map(row=>row.name),['Other/Two.mp3'])
  assert.equal(m3u(changed.lists.find(list=>list.id===id)),'#EXTM3U\r\n./Other/Two.mp3\r\n')
  await send({kind:'update-smart',id,smart:definition([{field:'year',op:'at-most',value:1999}])})
  await send({kind:'rename',id,name:'Nineties'})
  await scan(dir,db)
  assert.deepEqual(playlists(active()),[])
  await scan(root,db)
  assert.equal(playlists(active()).find(list=>list.id==='manual').paths[0],'Band/One.mp3')
  const reopened = await send({kind:'open',id})
  assert.equal(reopened.lists.find(list=>list.id===id).name,'Nineties')
  assert.deepEqual(reopened.rows.map(row=>row.name),['Band/One.mp3'])
  await send({kind:'delete',id})
  assert.deepEqual(playlists(active()).map(list=>list.id),['manual'])
  assert.ok(fs.existsSync(path.join(root,'Band','One.mp3')))
})

test('preview and save use the same shuffled order and the indexed source file sizes',async t=>{
  const {root,db,write} = setup(t)
  const names = ['Band/One.mp3','Band/Two.mp3','Other/Three.mp3']
  for (const name of names) write(name,'Test Band',1999)
  await scan(root,db)
  await folder('Band',true)
  await folder('Other',true)
  const oneSize = fs.statSync(path.join(root,names[0])).size
  const smart = definition([rock],{order:'random',sizeLimitBytes:oneSize*2})
  const current = active()
  assert.throws(()=>previewPlaylist(current,smart,'bad seed'),/Invalid smart playlist preview/)
  const preview = previewPlaylist(current,smart,previewSeed)
  assert.equal(preview.count,2)
  assert.equal(preview.bytes,oneSize*2)
  assert.equal(preview.unknownSize,0)
  assert.deepEqual(playlists(current),[])

  const saved = await managePlaylist(current,{kind:'create-smart',name:'Fits on USB',smart,seed:previewSeed})
  assert.deepEqual(saved.lists[0].paths,preview.tracks.map(track=>track.name))
  assert.equal(saved.lists[0].smart.sizeLimitBytes,oneSize*2)
  const edited = await managePlaylist(current,{kind:'update-smart',id:saved.id,smart,seed:previewSeed})
  assert.deepEqual(edited.lists[0].paths,saved.lists[0].paths)
})

test('indexed and offline Collections provide smart tracks and retain their rules on a verified rename',async t=>{
  const {root,db,write} = setup(t)
  write('Band/One.mp3','The Band',1999)
  write('Other/Two.mp3','Another',2001)
  await scan(root,db)
  const call = action=>collections(action,db)
  await call({kind:'list'})
  await registerCollection(active().db,root)
  await call({kind:'index',root})
  let progress
  for (let i=0;i<300;i++) {
    progress = (await call({kind:'progress'})).progress
    if (!progress.running) break
    await new Promise(resolve=>setTimeout(resolve,10))
  }
  assert.equal(progress.running,false)
  assert.equal(progress.done,2)
  assert.equal(progress.warning,undefined)
  assert.deepEqual(active().rows,[])
  const renamed = root+'-moved'
  fs.renameSync(root,renamed)
  const twoSize = fs.statSync(path.join(renamed,'Other/Two.mp3')).size
  const smart = definition([rock,{field:'year',op:'at-least',value:2000}])
  const {preview} = await call({kind:'preview-smart',root,smart:{...smart,sizeLimitBytes:twoSize},seed:previewSeed})
  assert.deepEqual(preview.tracks.map(row=>row.name),['Other/Two.mp3'])
  assert.equal(preview.bytes,twoSize)
  const {id,lists} = await call({kind:'playlist',root,edit:{kind:'create-smart',name:'New rock',smart,seed:previewSeed}})
  assert.deepEqual(lists[0].paths,['Other/Two.mp3'])
  await registerCollection(active().db,renamed)
  const verified = await call({kind:'verify',root:renamed,id})
  assert.deepEqual(verified.missing,[])
  assert.equal(m3u(verified.lists[0],true),'A:/Other/Two.mp3\r\n')
  await scan(renamed,db)
  const opened = await managePlaylist(active(),{kind:'open',id})
  assert.equal(opened.rows[0].artist,'Another')
  assert.equal(opened.rows[0].title,'Two')
  assert.ok(opened.rows[0].id)
  active().db.prepare('UPDATE collections SET updated=1 WHERE root=?').run(renamed)
  const tracked = {name:'Band/One.mp3',artist:'The Band',genres:['Rock'],year:'2005'}
  cacheTrack(active(),tracked)
  assert.deepEqual(playlists(active())[0].paths,['Band/One.mp3','Other/Two.mp3'])
  await managePlaylist(active(),{kind:'update-smart',id,smart:definition([rock,{field:'artwork',op:'missing'}])})
  const sources = await managePlaylist(active(),{kind:'open',id})
  const other = sources.rows.find(row=>row.name==='Other/Two.mp3')
  const jpeg = Buffer.alloc(32)
  jpeg.writeUIntBE(0xffd8ff,0,3)
  jpeg.writeUInt16BE(0xffd9,30)
  await saveCover(other.id,null,'data:image/jpeg;base64,'+jpeg.toString('base64'))
  assert.deepEqual(playlists(active())[0].paths,['Band/One.mp3'])
  await managePlaylist(active(),{kind:'update-smart',id,smart:definition([rock])})
  const moved = 'Other/Renamed.mp3'
  const date = active().db.prepare('SELECT added FROM catalog_track_dates WHERE root=? AND name=?')
  const firstSeen = date.get(renamed,other.name).added
  fs.renameSync(path.join(renamed,other.name),path.join(renamed,moved))
  updatePlaylistPath(active(),other.name,moved)
  assert.deepEqual(playlists(active())[0].paths,['Band/One.mp3',moved])
  assert.equal(date.get(renamed,moved).added,firstSeen)
  await syncFolder('Other')
  const track = active().rows.find(row=>row.name===moved)
  assert.deepEqual(await deleteTrack(track.id),{suggestions:{artist:['The Band'],album:[],genre:['Rock']}})
  assert.deepEqual(playlists(active())[0].paths,['Band/One.mp3'])
})

test('playlist playback IDs survive opening another playlist and rotate after a file changes',async t=>{
  const {root,db,write}=setup(t)
  write('Band/One.mp3','First',1999)
  write('Other/Two.mp3','Second',2001)
  await scan(root,db)
  await folder('Band',true)
  await folder('Other',true)
  const send=action=>managePlaylist(active(),action)
  const resolved=active().rows
  const first=await send({kind:'create',name:'First queue',tracks:[resolved.find(row=>row.name==='Band/One.mp3').id]})
  const second=await send({kind:'create',name:'Second queue',tracks:[resolved.find(row=>row.name==='Other/Two.mp3').id]})
  const open=id=>send({kind:'open',id})
  const {id}= (await open(first.id)).rows[0]
  await open(second.id)
  assert.equal(playlistAudio.get(id)?.file,path.join(root,'Band/One.mp3'))
  assert.equal((await open(first.id)).rows[0].id,id)
  fs.appendFileSync(path.join(root,'Band/One.mp3'),Buffer.from([0]))
  assert.notEqual((await open(first.id)).rows[0].id,id)
  assert.equal(playlistAudio.has(id),false)
  await scan(path.join(root,'Other'),db)
  assert.equal(playlistAudio.size,0)
})
