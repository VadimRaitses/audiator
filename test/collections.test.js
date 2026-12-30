const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {DatabaseSync}=require('node:sqlite')
const {scan,active}=require('../src/server/library')
const {scanHealth}=require('../src/server/health')
const {collections}=require('../src/server/collections')
const {compareCollections,missingGroups}=require('../src/ui/compareCollections')

function setup(t) {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'catalog-')))
  const db=path.join(dir,'state.sqlite')
  const roots=['NAS','SD'].map(n=>path.join(dir,n))
  const frame=Buffer.alloc(417)
  frame.set([255,251,144,0])
  for (const root of roots) {
    fs.mkdirSync(path.join(root,'Artist','Album'),{recursive:true})
    for (const name of ['One','Two']) {
      const footer=Buffer.alloc(128)
      footer.write('TAG'+name)
      footer.write('Artist',33)
      footer.write('Album',63)
      fs.writeFileSync(path.join(root,'Artist','Album',name+'.mp3'),Buffer.concat([frame,frame,frame,frame,footer]))
    }
  }
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const call=action=>collections(action,db)
  async function finish(){
    for(let i=0;i<300;i++){
      const {progress}=await call({kind:'progress'})
      if(!progress.running) return progress
      await new Promise(resolve=>setTimeout(resolve,10))
    }
    throw Error('Timeout')
  }
  return {db,roots,call,finish}
}

test('separates two health volumes and browses unopened albums offline',async t=>{
  const {db,roots,call}=setup(t)
  await scan(roots[0],db)
  await scanHealth(active(),roots,false,{},new AbortController().signal)
  fs.renameSync(roots[1],roots[1]+'-off')
  const {libraries}=await call({kind:'list'})
  assert.equal(libraries.length,2)
  assert.equal(libraries.find(l=>l.root===roots[1]).online,false)
  for(const root of roots) {
    assert.equal(libraries.find(l=>l.root===root).count,2)
    const {rows}=await call({kind:'read',root})
    assert.deepEqual(rows.map(t=>t.name),['Artist/Album/One.mp3','Artist/Album/Two.mp3'])
  }
  assert.equal(active().rows.length,0)
})

test('background index, offline playlist editing, missing-track check and cancelled refresh',async t=>{
  const {db,roots:[root],call,finish}=setup(t)
  await scan(root,db)
  await assert.rejects(call({kind:'read',root:'/unknown'}),/Unknown collection/)
  assert.equal((await call({kind:'list'})).libraries[0].partial,true)
  await call({kind:'index',root})
  const progress=await finish()
  assert.equal(progress.warning,undefined)
  assert.equal(progress.done,2)
  const {rows}=await call({kind:'read',root})
  assert.equal(rows.length,2)
  assert.equal(rows[0].artist,'Artist')
  const tracks=rows.map(r=>r.name)
  fs.renameSync(root,root+'-off')
  const edit=edit=>call({kind:'playlist',root,edit})
  const {id}=await edit({kind:'create',name:'Road',tracks})
  const moved=await edit({kind:'move',id,path:tracks[1],step:-1})
  assert.deepEqual(moved.lists[0].paths,[tracks[1],tracks[0]])
  await assert.rejects(edit({kind:'add',id,tracks:['../outside.mp3']}))
  await assert.rejects(call({kind:'verify',root,id}),/Reconnect/)
  fs.renameSync(root+'-off',root)
  fs.unlinkSync(path.join(root,tracks[1]))
  assert.deepEqual((await call({kind:'verify',root,id})).missing,[tracks[1]])
  await call({kind:'index',root})
  await call({kind:'cancel'})
  assert.match((await finish()).warning,/cancelled/)
  assert.equal((await call({kind:'read',root})).rows.length,2)
  await call({kind:'index',root})
  await finish()
  assert.equal((await call({kind:'read',root})).rows.length,1)
  const check=new DatabaseSync(db,{readOnly:true})
  assert.equal(check.prepare('SELECT count(*) AS n FROM collection_tracks').get().n,1)
  check.close()
})

test('pairs moved and transcoded tracks once while separating missing albums and artists',()=>{
  const song={artist:'Band',title:'Sweet Leaf',album:'First',duration:123,name:'A/song.flac',lossless:true}
  const copy={...song,artist:'BAND',duration:124,name:'Card/song.mp3',lossless:false}
  const source=[song,{...song,name:'B/song.flac',album:'Second'},{...song,artist:'Other',name:'Other/song.flac'}]
  const target=[copy,{...song,name:'Z/song.flac',duration:300}]
  const rows=compareCollections(source,target)
  assert.deepEqual(rows[0].changes,['Quality','Path'])
  assert.equal(rows.filter(r=>!r.target).length,2)
  assert.equal(rows.filter(r=>!r.source).length,1)
  assert.equal(missingGroups(source,target,true).length,2)
  assert.equal(missingGroups(source,target,false).length,1)
  assert.equal(compareCollections([song],[{...song,genre:'Rock'}])[0].changes[0],'Tags')
})

test('saved comparison and playlist follow a verified folder rename',async t=>{
  const {db,roots:[root,card],call,finish}=setup(t)
  await call({kind:'list'})
  const {registerCollection}=require('../src/server/collections')
  const conn=new DatabaseSync(db)
  t.after(()=>conn.close())
  await registerCollection(conn,root)
  await registerCollection(conn,card)
  await call({kind:'remember',source:root,target:card})
  await call({kind:'index',root})
  await finish()
  const tracks=(await call({kind:'read',root})).rows.map(r=>r.name)
  await call({kind:'playlist',root,edit:{kind:'create',name:'Travel',tracks}})
  const renamed=root+'-new'
  fs.renameSync(root,renamed)
  await registerCollection(conn,renamed)
  const result=await call({kind:'read',root:renamed})
  assert.deepEqual(result.lists[0].paths,tracks)
  assert.equal(result.rows.length,2)
  assert.deepEqual((await call({kind:'list'})).pair,{source:renamed,target:card})
  fs.renameSync(card,card+'-old')
  fs.mkdirSync(card)
  await assert.rejects(registerCollection(conn,card),/Another device/)
  assert.equal((await call({kind:'list'})).libraries.find(l=>l.root===card).online,false)
})
