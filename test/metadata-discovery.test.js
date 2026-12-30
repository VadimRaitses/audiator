const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const childProcess = require('node:child_process')
const {scan} = require('../src/server/library')
const {discoverMetadata} = require('../src/server/metadata-discovery')
const {onlinePicture} = require('../src/server/cover-search')

const album = '12345678-1234-1234-1234-123456789abc'
const recording = '22222222-1234-1234-1234-123456789abc'
const frame = Buffer.alloc(417)
frame.set([255,251,144,0])
const audio = Buffer.concat([frame,frame,frame,frame])

async function files(t,names) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'discovery-')))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  for (const name of names) fs.writeFileSync(path.join(root,name),audio)
  const {rows} = await scan(root,':memory:')
  assert.ok(rows.every(row=>!!row.id))
  return {root,rows}
}

test('release search escapes query terms and exposes valid editions with credited artist names',async t=>{
  const fetch = t.mock.method(global,'fetch',async url=>{
    assert.equal(url.origin,'https://musicbrainz.org')
    assert.equal(url.pathname,'/ws/2/release')
    assert.equal(url.searchParams.get('query'),'artist:"A & B" AND release:"Say \\"Hi\\""')
    return Response.json({releases:[{id:album,title:'Say "Hi"',score:98,'track-count':12,country:'US',
      date:'2002-02','artist-credit':[{name:'A',joinphrase:' & '},{name:'B'}]},
      {id:'../bad',title:'Invalid'},{id:recording,title:''}]})
  })
  await assert.rejects(discoverMetadata({kind:'search',artist:'X',album:'\n'}),/album/)
  const {releases} = await discoverMetadata({kind:'search',artist:' A & B ',album:'Say "Hi"'})
  assert.deepEqual(releases,[{id:album,title:'Say "Hi"',artist:'A & B',score:98,trackCount:12,date:'2002-02',country:'US'}])
  assert.equal(fetch.mock.callCount(),1)
})

test('release review uses evidence across discs, rejects ties and never assigns by list order',async t=>{
  const {rows,root} = await files(t,['02 - Finale.mp3','01 - Unknown.mp3','Intro.mp3','Other.mp3','Wrong.mp3','Blank.mp3'])
  const byName = Object.fromEntries(rows.map(row=>[row.name,row]))
  for (const row of rows) row.duration = 100
  byName['Wrong.mp3'].duration = 140
  const track = (title,position,seconds=100)=>({title,position,length:seconds*1000})
  const fetch = t.mock.method(global,'fetch',async url=>{
    if (url.origin==='https://coverartarchive.org') {
      assert.equal(url.pathname,'/release/'+album+'/front-500')
      return new Response('sample',{headers:{'Content-Type':'image/jpeg'}})
    }
    assert.equal(url.pathname,'/ws/2/release/'+album)
    assert.equal(url.searchParams.get('inc'),'recordings artist-credits')
    return Response.json({id:album,title:'Demo',date:'1984-03-12','artist-credit':[{name:'Band'}],
      'cover-art-archive':{front:true},media:[
        {tracks:[track('First',1),{...track('Finale',2),'artist-credit':[{name:'Guest'}]},track('Intro',3)]},
        {tracks:[track('Alternate',1,130),track('Wrong',2,80),track('Intro',3)]}
      ]})
  })
  const id = byName['02 - Finale.mp3'].id
  await assert.rejects(onlinePicture('release-'+album),/Invalid release/)
  await assert.rejects(discoverMetadata({kind:'release',id:'../bad',ids:[id]}),/valid MusicBrainz/)
  await assert.rejects(discoverMetadata({kind:'release',id:album,ids:[id,id]}),/different tracks/)
  await assert.rejects(discoverMetadata({kind:'release',id:album,ids:['../file']}),/known MP3/)
  assert.equal(fetch.mock.callCount(),0)
  const {preview} = await discoverMetadata({kind:'release',id:album,ids:rows.map(row=>row.id).reverse()})
  assert.equal(preview.release.trackCount,6)
  assert.equal(preview.tracks.length,2)
  const finale = preview.tracks.find(m=>m.id===id)
  assert.deepEqual(finale.patch,{title:'Finale',artist:'Guest',album:'Demo',year:'1984',trackNumber:'2'})
  assert.deepEqual(finale.evidence,['Filename','Track number','Duration within 3 s'])
  const first = preview.tracks.find(m=>m.id===byName['01 - Unknown.mp3'].id)
  assert.equal(first.patch.title,'First')
  assert.ok(first.score<finale.score)
  assert.equal(preview.cover,'/cover/release-'+album+'?online=1')
  assert.equal((await onlinePicture('release-'+album)).bytes.toString(),'sample')
  assert.equal(fetch.mock.callCount(),2)
  for (const row of rows) assert.deepEqual(fs.readFileSync(path.join(root,row.name)),audio)
  fs.appendFileSync(path.join(root,'02 - Finale.mp3'),'changed')
  await assert.rejects(discoverMetadata({kind:'release',id:album,ids:[id]}),/File changed/)
})

test('recognition sends only Chromaprint data and keys, then binds the recording to its registered track',async t=>{
  const {rows:[row,other],root} = await files(t,['Unidentified.mp3','Unknown.mp3'])
  row.duration = 203
  const source = path.join(root,row.name)
  const releaseId = album.replace('1234','4444')
  const albumInfo = {id:releaseId,title:'The record',date:{year:2005}}
  t.mock.method(childProcess,'execFile',(program,args,options,callback)=>{
    assert.equal(program,'fpcalc')
    assert.deepEqual(args,['-json',source])
    assert.ok(options.timeout>0)
    callback(null,JSON.stringify({duration:203.4,fingerprint:'abc_DEF-0123'}))
  })
  const fetch = t.mock.method(global,'fetch',async (url,options)=>{
    if (url instanceof URL) {
      assert.equal(url.pathname,'/ws/2/release/'+releaseId)
      return Response.json({...albumInfo,date:'2005',media:[{tracks:[
        {number:'7',recording:{id:recording,title:'Real title',length:203000,'artist-credit':[{name:'Artist'}]}}
      ]}]})
    }
    assert.equal(url,'https://api.acoustid.org/v2/lookup')
    assert.equal(options.method,'POST')
    assert.equal(options.redirect,'error')
    assert.deepEqual(options.headers,{'Acoustid-App-Key':'client-test','Acoustid-User-Key':'user-test'})
    assert.deepEqual(Object.fromEntries(options.body),{
      duration:'203',fingerprint:'abc_DEF-0123',format:'json',meta:'recordings releasegroups releases'
    })
    return Response.json({status:'ok',results:[
      {score:0.2,recordings:[{id:album,title:'Weak'}]},
      {score:0.93,recordings:[{id:recording,title:'Real title',artists:[{name:'Artist'}],
        releasegroups:[{releases:[albumInfo]}]}]},
      {score:0.7,recordings:[{id:recording,title:'Duplicate'}]}
    ]})
  })
  const reference = {kind:'release',id:releaseId,ids:[row.id,other.id],recording:{trackId:row.id,id:recording}}
  await assert.rejects(discoverMetadata(reference),/Recognize this track again/)
  const {recordings} = await discoverMetadata({kind:'recognize',id:row.id,clientKey:'client-test',userKey:'user-test'})
  assert.equal(recordings.length,1)
  assert.equal(recordings[0].score,93)
  assert.equal(recordings[0].artist,'Artist')
  assert.equal(recordings[0].releases[0].date,'2005')
  await assert.rejects(discoverMetadata({...reference,recording:{trackId:other.id,id:recording}}),/Recognize this track again/)
  const {preview} = await discoverMetadata(reference)
  assert.equal(preview.cover,undefined)
  assert.deepEqual(preview.tracks,[{id:row.id,score:93,evidence:['AcoustID recording','Duration within 3 s'],
    patch:{title:'Real title',artist:'Artist',album:'The record',year:'2005',trackNumber:'7'}}])
  assert.deepEqual(fs.readFileSync(source),audio)
  assert.equal(fetch.mock.callCount(),2)
})

test('recognition rejects missing tools, bad fingerprints and file changes before contacting AcoustID',async t=>{
  const {rows:[row],root} = await files(t,['Demo.mp3'])
  const fetch = t.mock.method(global,'fetch',()=>{throw Error('unexpected')})
  const run = t.mock.method(childProcess,'execFile',(_program,_args,_options,callback)=>{
    callback(Object.assign(Error('sensitive details'),{code:'ENOENT'}))
  })
  const action = {kind:'recognize',id:row.id,clientKey:'test'}
  await assert.rejects(discoverMetadata({...action,id:path.join(root,row.name)}),/known MP3/)
  await assert.rejects(discoverMetadata(action),/Install Chromaprint/)
  run.mock.mockImplementation((_program,_args,_options,callback)=>callback(null,'bad'))
  await assert.rejects(discoverMetadata(action),/could not fingerprint/)
  run.mock.mockImplementation((_program,args,_options,callback)=>{
    fs.appendFileSync(args[1],'new data')
    callback(null,JSON.stringify({duration:10,fingerprint:'fingerprint'}))
  })
  await assert.rejects(discoverMetadata(action),/File changed/)
  assert.equal(fetch.mock.callCount(),0)
})

test('AcoustID provider failures offer recovery without reflecting secrets',async t=>{
  const {rows:[row]} = await files(t,['Demo.mp3'])
  t.mock.method(childProcess,'execFile',(_program,_args,_options,callback)=>{
    callback(null,JSON.stringify({duration:10,fingerprint:'test'}))
  })
  t.mock.method(global,'fetch',async()=>Response.json({status:'error',error:{code:21,message:'secret-key'}},{status:400}))
  await assert.rejects(discoverMetadata({kind:'recognize',id:row.id,clientKey:'secret-key'}),error=>
    /requires a user key/.test(error.message) && !error.message.includes('secret-key'))
})
