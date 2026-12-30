const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const {scan,active}=require('../src/server/library')
const {scanHealth,flushHealth,latestHealth}=require('../src/server/health')
const {duplicates}=require('../src/server/duplicates')
const {comparisonAudio}=require('../src/server/state')
const {lossWarnings,advice}=require('../src/ui/DuplicateManager')

async function setup(t) {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'copies-')))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const roots=['A','B'].map(name=>path.join(dir,name))
  const db=path.join(dir,'db.sqlite')
  const frame=Buffer.alloc(417)
  frame.set([255,251,144,0])
  const files=roots.map(root=>{
    fs.mkdirSync(path.join(root,'Band'),{recursive:true})
    const file=path.join(root,'Band','Song.mp3')
    fs.writeFileSync(file,Buffer.concat([frame,frame,frame,frame]))
    return file
  })
  await scan(roots[0],db)
  await scanHealth(active(),roots,false,{done:0},new AbortController().signal)
  const {groups}=await duplicates({kind:'list'})
  assert.equal(groups.length,1)
  const key=groups[0].key
  const [remove,keep]=files
  return {db,roots,key,remove,keep,preview:()=>duplicates({kind:'preview',key,remove,keep})}
}

test('unopened copies stream independently, and intentional groups survive restarts',async t=>{
  const {db,roots,key,preview}=await setup(t)
  assert.equal(active().rows.length,0)
  const {copies}=await duplicates({kind:'inspect',key})
  assert.deepEqual(copies.map(c=>c.drive),roots)
  for (const c of copies) assert.equal(comparisonAudio.get(c.audio).file,c.path)
  await duplicates({kind:'mark',key,intentional:true})
  await assert.rejects(preview(),/active group/)
  await scan(roots[0],db)
  await flushHealth(active())
  assert.equal(comparisonAudio.size,0)
  assert.equal((await duplicates({kind:'list'})).groups[0].intentional,true)
  await duplicates({kind:'mark',key,intentional:false})
  assert.equal((await duplicates({kind:'list'})).groups[0].intentional,false)
})

test('confirmation checks the retained file and rejects reused or fabricated selections',async t=>{
  const {key,keep,remove,preview}=await setup(t)
  await assert.rejects(duplicates({kind:'preview',key,remove,keep:remove}))
  await assert.rejects(duplicates({kind:'preview',key,remove:'/unknown',keep}))
  const {token}=await preview()
  assert.ok(fs.existsSync(remove))
  fs.appendFileSync(keep,'changed')
  await assert.rejects(duplicates({kind:'remove',token}),/changed/)
  await assert.rejects(duplicates({kind:'remove',token}),/Review/)
  assert.ok(fs.existsSync(remove))
})

test('missing retained drive or changed deletion target blocks removal',async t=>{
  const {roots,keep,remove,preview}=await setup(t)
  const {token}=await preview()
  fs.renameSync(roots[1],roots[1]+'-off')
  await assert.rejects(duplicates({kind:'remove',token}))
  const result=await duplicates({kind:'list'})
  const {copies}=await duplicates({kind:'inspect',key:result.groups[0].key})
  assert.equal(copies.find(c=>c.path===keep).audio,undefined)
  fs.renameSync(roots[1]+'-off',roots[1])
  const again=await preview()
  fs.appendFileSync(remove,'changed')
  await assert.rejects(duplicates({kind:'remove',token}),/Review/)
  await assert.rejects(duplicates({kind:'remove',token:again.token}))
  assert.ok(fs.existsSync(remove))
})

test('confirmed removal updates health, catalog and playlist and leaves the retained file intact',async t=>{
  const {key,roots,remove,keep,preview}=await setup(t)
  const db=active().db
  db.prepare('INSERT INTO playlists VALUES(?,?,?,?)').run(roots[0],'id','Gym','["Band/Song.mp3"]')
  db.prepare('INSERT INTO catalog VALUES(?,?,?,?)').run(roots[0],'Band','Band/Song.mp3','{}')
  const {copies}=await duplicates({kind:'inspect',key})
  assert.deepEqual(copies[0].playlists,['Gym'])
  const original=fs.readFileSync(keep)
  const {token}=await preview()
  const result=await duplicates({kind:'remove',token})
  assert.equal(fs.existsSync(remove),false)
  assert.deepEqual(fs.readFileSync(keep),original)
  assert.deepEqual(result.library.playlists[0].paths,[])
  assert.equal(db.prepare('SELECT count(*) n FROM catalog').get().n,0)
  assert.deepEqual(latestHealth().report.rows.map(r=>r.path),[keep])
  assert.deepEqual((await duplicates({kind:'list'})).groups,[])
})

test('quality guidance distinguishes missing metadata from encoding risks',()=>{
  const a={lossless:true,artist:'Band',album:'Album',issues:[]}
  const b={artist:'Band',issues:['art']}
  const warnings=lossWarnings(a,b,{embedded:true,year:1980},{})
  assert.match(warnings.join(' '),/Album.*Year.*Artwork.*lossless/)
  assert.match(advice([a,b]),/original source quality is unknown/)
})

test('a new playlist reference or read-only volume invalidates removal',async t=>{
  const {roots,remove,preview}=await setup(t)
  const {token}=await preview()
  active().db.prepare('INSERT INTO playlists VALUES(?,?,?,?)').run(roots[0],'id','New','["Band/Song.mp3"]')
  await assert.rejects(duplicates({kind:'remove',token}),/changed/)
  active().readOnly=true
  await assert.rejects(preview(),/read-only/)
  assert.ok(fs.existsSync(remove))
})

test('a second drive copy can be removed after review without touching the first',async t=>{
  const {key,remove,keep}=await setup(t)
  const {token}=await duplicates({kind:'preview',key,keep:remove,remove:keep})
  await duplicates({kind:'remove',token})
  assert.ok(fs.existsSync(remove))
  assert.equal(fs.existsSync(keep),false)
  assert.deepEqual(latestHealth().report.rows.map(r=>r.path),[remove])
})

test('open folder uses the verified folder of a copy on its own drive',async t=>{
  const {key,keep,roots}=await setup(t)
  const calls=[]
  const open=async dir=>{calls.push(dir);return {opened:true}}
  await assert.rejects(duplicates({kind:'open-folder',key,copy:'/some/other/song.mp3'},open),/indexed copy/)
  await assert.rejects(duplicates({kind:'open-folder',key,copy:path.join(roots[1],'other.mp3')},open),/indexed copy/)
  assert.deepEqual(await duplicates({kind:'open-folder',key,copy:keep},open),{opened:true})
  fs.appendFileSync(keep,'changed')
  await assert.rejects(duplicates({kind:'open-folder',key,copy:keep},open),/changed/)
  assert.deepEqual(calls,[path.dirname(keep)])
  assert.ok(fs.existsSync(keep))
})

test('a stale duplicate can be played with its current stamp while deletion waits for verification',async t=>{
  const {key,remove,keep,preview}=await setup(t)
  const {updated}=await duplicates({kind:'list'})
  assert.equal((await duplicates({kind:'list',known:updated})).groups,undefined)
  fs.appendFileSync(remove,'changed')
  const {copies,updating}=await duplicates({kind:'inspect',key})
  const live=copies.find(copy=>copy.path===remove)
  assert.equal(live.stale,true)
  assert.equal(comparisonAudio.get(live.audio).file,remove)
  assert.equal(comparisonAudio.get(live.audio).before.key,await require('../src/server/state').stamp(remove).then(value=>value.key))
  assert.ok(!copies.find(copy=>copy.path===keep).stale)
  assert.equal(updating,true)
  await assert.rejects(preview(),/Copy changed/)
  assert.ok(fs.existsSync(remove))
  await flushHealth(active())
  const refreshed=await duplicates({kind:'list',known:updated})
  assert.ok(refreshed.updated>updated)
  assert.ok(Array.isArray(refreshed.groups))
})

test('removal keeps the surviving group or continues in the folder under review',()=>{
  const {copyFolder,removalLocation}=require('../src/ui/DuplicateManager')
  const removed='/Drive A/Album/Track.mp3', kept='/Drive B/Album/Track.mp3'
  const group=(key,...paths)=>({key,rows:paths.map(path=>({path}))})
  const unrelated=group('top','/Other/A.mp3','/Other/B.mp3')
  const surviving=group('new-key',kept,'/Drive C/Track.mp3')
  assert.deepEqual(removalLocation([unrelated,surviving],'',removed,kept),{key:'new-key',folder:''})
  assert.deepEqual(removalLocation([unrelated,surviving],'/Drive A/Album',removed,kept),{key:'',folder:'/Drive A/Album'})
  assert.deepEqual(removalLocation([unrelated],'',removed,kept),{key:'',folder:'/Drive A/Album'})
  assert.deepEqual(removalLocation([unrelated],'/Drive B/Album',removed,kept),{key:'',folder:'/Drive B/Album'})
  assert.equal(copyFolder('X:\\Album\\Track.mp3'),'X:\\Album')
  assert.equal(copyFolder('X:\\Track.mp3'),'X:\\')
  assert.equal(copyFolder('/Track.mp3'),'/')
})

test('artist tree groups equivalent tags once and opens the selected track branch',()=>{
  const {artistTree,ArtistList}=require('../src/ui/DuplicateManager')
  const group=(key,title,...artists)=>({key,rows:artists.map(artist=>({artist,title}))})
  const branches=artistTree([
    group('a','Song 10',' Paul  Gilbert ','PAUL GILBERT'),
    group('b','Song 2',undefined,'Paul Gilbert'),
    group('c','Different','One','Two'),
    group('d','Untitled',undefined,' ')
  ])
  assert.equal(branches.length,3)
  assert.deepEqual(branches.find(b=>b.id==='artist:paul gilbert').tracks.map(g=>g.key),['b','a'])
  const html=require('react-dom/server').renderToStaticMarkup(require('react').createElement(ArtistList,{branches,active:'a'}))
  assert.match(html,/Mixed artists/)
  assert.match(html,/Unknown artist/)
  assert.match(html,/Song 2.*Song 10/)
  assert.doesNotMatch(html,/Different|Untitled/)
  assert.equal(html.match(/aria-expanded="true"/g).length,1)
})

test('cached CP1251 names display in Cyrillic and group with Unicode copies without changing stored tags',async t=>{
  const {roots}=await setup(t)
  const db=active().db
  const report=latestHealth().report
  Object.assign(report.rows[0],{artist:'Àðèÿ',title:'Ãåðîé Àñôàëüòà',album:'Àðìàãåääîí'})
  Object.assign(report.rows[1],{artist:'Ария',title:'Герой Асфальта',album:'Армагеддон'})
  db.prepare('UPDATE health_reports SET report=?,updated=updated+1 WHERE root=?').run(JSON.stringify(report),roots[0])
  const {groups}=await duplicates({kind:'list'})
  const {artistTree}=require('../src/ui/DuplicateManager')
  assert.equal(artistTree(groups)[0].name,'Ария')
  assert.equal(groups[0].rows[0].title,'Герой Асфальта')
  assert.equal(groups[0].rows[0].album,'Армагеддон')
  assert.ok(db.prepare('SELECT report FROM health_reports').get().report.includes('Àðèÿ'))
})

test('new health scans match Cyrillic titles and preserve ordinary accented names',()=>{
  const {summarize}=require('../src/server/health')
  const data=[['Àðèÿ','Ýòî ðîê'],['Ария','Это рок'],['Björk','Jóga']]
  const result=summarize(data.map(([artist,title],i)=>({file:'/Музыка/'+i+'.mp3',bytes:100,data:{artist,title,duration:30}})),[],[])
  assert.deepEqual(result.rows[0].matches,['Tags + duration'])
  assert.equal(result.rows[0].title,'Это рок')
  assert.equal(result.rows[2].artist,'Björk')
  assert.equal(result.rows[2].title,'Jóga')
})
