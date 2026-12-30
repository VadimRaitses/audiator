const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {scan,folder,folderTree,active} = require('../src/server/library')

test('loads one level and restores branches without rescanning them', async t => {
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'scan-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const db = path.join(root,'test.sqlite')
  fs.mkdirSync(path.join(root,'Music','Live'),{recursive:true})
  fs.mkdirSync(path.join(root,'.Trashes'))
  fs.writeFileSync(path.join(root,'Music','track.mp3'),'fixture')
  const first = await scan(root,db)
  assert.deepEqual(first.folders,[['Music',false]])
  assert.deepEqual(first.rows,[])
  await assert.rejects(folder('../',true))
  const music = await folder('Music',true)
  assert.equal(music.rows[0].name,'Music/track.mp3')
  assert.deepEqual(music.folders,[['Music',true],['Music/Live',false]])
  const restored = await scan(root,db)
  assert.deepEqual(restored.folders,music.folders)
  assert.deepEqual(restored.loaded,[''])
  await folder('Music',false)
  assert.equal((await scan(root,db)).folders[0][1],false)
})

test('expands or collapses loaded folders without reading or returning the catalog',async t=>{
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'folder-tree-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  fs.mkdirSync(path.join(root,'Album'))
  await scan(root,':memory:')
  assert.throws(()=>folderTree('Album',true),/Load the folder/)
  await folder('Album',true)
  const {db} = active()
  db.prepare('INSERT INTO catalog VALUES (?,?,?,?)').run(active().root,'Album','Album/track.mp3','not JSON')
  assert.deepEqual(folderTree('Album',false),{folders:[['Album',false]]})
  assert.deepEqual(folderTree('Album',true),{folders:[['Album',true]]})
  assert.deepEqual(JSON.parse(db.prepare('SELECT state FROM trees WHERE root=?').get(active().root).state),[['Album',true]])
})

test('detects read-only drives by mount point including selected subfolders',()=>{
  const {readOnlyMount} = require('../src/server/volume')
  const mounts = [
    '/dev/disk1 on / (apfs, read-only)',
    '/dev/disk2 on /Volumes/EOS_DIGITAL (exfat, local, read-only, noowners)',
    '/dev/disk3 on /Volumes/EOS_DIGITAL 2 (exfat, local)'
  ].join('\n')
  assert.equal(readOnlyMount('/private/tmp',mounts),false)
  assert.equal(readOnlyMount('/Volumes/EOS_DIGITAL/7DUST',mounts),true)
  assert.equal(readOnlyMount('/Volumes/EOS_DIGITAL 2',mounts),false)
})

test('folder updates persist independently of expansion state and library root',async t=>{
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'marks-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const db = path.join(root,'test.sqlite')
  const {active} = require('../src/server/library')
  const {cacheUpdates} = require('../src/server/catalog')
  fs.mkdirSync(path.join(root,'Album'))
  assert.deepEqual((await scan(root,db)).updatedFolders,[])
  cacheUpdates(active(),[{name:'Album/song.mp3',artist:'A'}])
  assert.deepEqual((await scan(root,db)).updatedFolders,['Album'])
  assert.deepEqual((await scan(path.join(root,'Album'),db)).updatedFolders,[])
})

test('branch sync reconciles Finder moves, playback IDs and catalog paths',async t=>{
  const {syncFolder,active} = require('../src/server/library')
  const {tracks} = require('../src/server/state')
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'sync-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const frame = Buffer.alloc(417)
  frame.set([255,251,144,0])
  const song = Buffer.concat([frame,frame,frame,frame])
  fs.mkdirSync(path.join(root,'Band','Old'),{recursive:true})
  fs.mkdirSync(path.join(root,'Band2'))
  for(const name of ['Band/Old/moved.mp3','Band/keep.mp3','Band2/outside.mp3'])
    fs.writeFileSync(path.join(root,name),song)
  await scan(root,':memory:')
  const keep = (await folder('Band',true)).rows[0]
  const old = (await folder('Band/Old',true)).rows[0]
  const outside = (await folder('Band2',true)).rows[0]
  fs.renameSync(path.join(root,old.name),path.join(root,'Band/moved.mp3'))
  fs.rmdirSync(path.join(root,'Band/Old'))
  fs.mkdirSync(path.join(root,'Band/New'))
  fs.writeFileSync(path.join(root,'Band/New/added.mp3'),song)
  await assert.rejects(syncFolder('../'))
  const refreshed = await syncFolder('Band')
  assert.equal(refreshed.rows.length,4)
  assert.ok(tracks.has(keep.id) && tracks.has(outside.id))
  assert.ok(!tracks.has(old.id))
  const moved = refreshed.rows.find(row=>row.name==='Band/moved.mp3')
  assert.equal(tracks.get(moved.id).name,moved.name)
  assert.equal(new Map(refreshed.folders).has('Band/Old'),false)
  assert.equal(new Map(refreshed.folders).get('Band'),true)
  assert.equal((await folder('Band/New',true)).rows.length,0)
  const paths = active().db.prepare('SELECT name FROM catalog').all().map(r=>r.name)
  assert.deepEqual(paths.sort(),refreshed.rows.map(r=>r.name).sort())
  assert.equal((await syncFolder('')).rows.length,4)
})

test('KINO paths accept equivalent Unicode spellings but reject symlink redirects',async t=>{
  const io = require('node:fs/promises')
  const {directPath} = require('../src/server/state')
  const listed = '/Volumes/EOS_DIGITAL/KINO/Чёрный Альбом'.normalize('NFD')
  const resolved = listed.normalize('NFC')
  let link = false
  let inode = 7
  t.mock.method(io,'realpath',async()=>resolved)
  t.mock.method(io,'lstat',async name=>({
    dev:1,ino:name===resolved ? inode : 7,isSymbolicLink:()=>link && name===listed
  }))
  assert.equal(await directPath(listed),true)
  assert.equal(await directPath(listed+'2'),false)
  link = true
  assert.equal(await directPath(listed),false)
  link = false
  inode = 8
  assert.equal(await directPath(listed),false)
})
