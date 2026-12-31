const test = require('node:test')
const assert = require('node:assert/strict')
const {DatabaseSync} = require('node:sqlite')
const {smartPresets} = require('../src/smart-playlist')
const {loadFolders} = require('../src/server/catalog')
const {previewSmartPlaylist,smartCandidates,smartPaths,validateSmartPlaylist} = require('../src/server/smart-playlists')

const genre = (value,op='is')=>({field:'genre',op,value})
const playlist = (rules,options={})=>({match:'all',order:'path',rules,...options})
const rock = playlist([genre('Rock')])

function catalog(t,tracks) {
  const db = new DatabaseSync(':memory:')
  t.after(()=>db.close())
  const root = '/offline'
  loadFolders(db,root)
  const add = db.prepare('INSERT INTO catalog VALUES(?,?,?,?)')
  for (const track of tracks) add.run(root,'',track.name,JSON.stringify(track))
  return {db,root}
}

test('genre aliases match exact alternatives and branches expand without substring guesses',()=>{
  const rows = [
    {name:'A.mp3',genres:['Funk','Nü‑Metal']},
    {name:'B.mp3',genre:'  alt_metal '},
    {name:'C.mp3',genre:'Thrash'},
    {name:'D.mp3',genre:'Metal'},
    {name:'E.mp3',genre:'Metallic Noise'},
    {name:'F.mp3',genres:[],genre:'Rap; Nu-Metal'},
    {name:'G.mp3',genre:'Rock'},
  ]
  const match = rule=>smartPaths(rows,playlist([rule]),'seed')
  assert.deepEqual(match(genre('Nu Metal\nAlternative Metal')),['A.mp3','B.mp3','F.mp3'])
  assert.deepEqual(match(genre('Metal')),['D.mp3'])
  assert.deepEqual(match(genre('Metal','in-branch')),['A.mp3','B.mp3','C.mp3','D.mp3','F.mp3'])
  assert.deepEqual(match(genre('alt-metal','in-branch')),['A.mp3','B.mp3','F.mp3'])
  assert.deepEqual(match(genre('metallic noise','in-branch')),['E.mp3'])
  assert.deepEqual(match(genre('metallic','contains')),['E.mp3'])
  assert.deepEqual(match(genre('thrash metal','contains')),[])
})

test('excluded branches veto every match mode, including multi-tag and artist matches',()=>{
  const rows = [
    {name:'A.mp3',artist:'Band',genres:['Thrash','Atmospheric Black Metal']},
    {name:'B.mp3',artist:'Band',genres:['Rock; Black-Metal']},
    {name:'C.mp3',artist:'Band',genre:'Metalcore'},
    {name:'D.mp3',artist:'Band'},
    {name:'E.mp3',genre:'Alternative Metal'},
  ]
  const rules = [genre('metal','in-branch'),{field:'artist',op:'is',value:'Band'}]
  const options = {excludeGenres:[' black metal ','alt metal']}
  const all = validateSmartPlaylist(playlist(rules,options))
  assert.deepEqual(all.excludeGenres,['black metal','alt metal'])
  assert.deepEqual(smartPaths(rows,all,'seed'),['C.mp3'])
  assert.deepEqual(smartPaths(rows,{...all,match:'any'},'seed'),['C.mp3','D.mp3'])
})

test('era presets combine inclusive years with alias-aware genre alternatives',()=>{
  const rows = [
    {name:'A.mp3',genre:'NuMetal',year:'1994'},
    {name:'B.mp3',genre:'Alt Metal',year:'2008'},
    {name:'C.mp3',genre:'Post Grunge',year:'2000'},
    {name:'D.mp3',genre:'Alternative Metal',year:'2009'},
    {name:'E.mp3',genre:'Heavy Metal',year:'1970'},
    {name:'F.mp3',genre:'New Wave of British Heavy Metal',year:'1992'},
    {name:'G.mp3',genre:'Thrash',year:'1988'},
    {name:'H.mp3',genre:'Thrash Metal',year:'1969'},
    {name:'I.mp3',genre:'Heavy Metal'},
  ]
  const preset = id=>validateSmartPlaylist(smartPresets.find(preset=>preset.id===id).definition)
  assert.deepEqual(smartPaths(rows,preset('nu-alt-metal'),'seed'),['A.mp3','B.mp3','C.mp3'])
  assert.deepEqual(smartPaths(rows,preset('classic-metal'),'seed'),['E.mp3','F.mp3','G.mp3'])
})

test('combined caps skip oversized tracks, fit exact boundaries, and count unknowns only for active caps',t=>{
  const library = catalog(t,[
    {name:'A.mp3',genre:'Rock',duration:30.5,bytes:300},
    {name:'B.mp3',genre:'Rock',duration:40,bytes:100},
    {name:'C.mp3',genre:'Rock',duration:10,bytes:400},
    {name:'D.mp3',genre:'Rock',duration:0,bytes:100},
    {name:'E.mp3',genre:'Rock',duration:10,bytes:-1},
    {name:'F.mp3',genre:'Rock',duration:29.5,bytes:200},
    {name:'G.mp3',genre:'Pop',duration:30,bytes:300},
  ])
  const preview = options=>previewSmartPlaylist(library,{...rock,...options},'seed')
  const {tracks,...totals} = preview({durationLimitSeconds:60,sizeLimitBytes:500})
  assert.deepEqual(tracks.map(row=>row.name),['A.mp3','F.mp3'])
  assert.deepEqual(totals,{count:2,duration:60,bytes:500,unknownDuration:0,unknownSize:0,
    skippedUnknownDuration:1,skippedUnknownSize:1})
  const durationOnly = preview({durationLimitSeconds:120})
  assert.equal(durationOnly.unknownSize,1)
  assert.equal(durationOnly.skippedUnknownSize,0)
  assert.equal(durationOnly.skippedUnknownDuration,1)
  const sizeOnly = preview({sizeLimitBytes:1200})
  assert.equal(sizeOnly.unknownDuration,1)
  assert.equal(sizeOnly.skippedUnknownDuration,0)
  assert.equal(sizeOnly.skippedUnknownSize,1)
  assert.equal(preview({}).count,6)
  assert.equal(preview({limit:1,sizeLimitBytes:200}).tracks[0].name,'B.mp3')
})

test('preview samples the first 30 of the same seeded, capped paths and totals all selected tracks',t=>{
  const rows = Array.from({length:70},(_,i)=>({name:i+'.mp3',genre:'Rock',title:'Song '+i,
    artist:'Group',duration:10,bytes:200,indexedAt:2,album:'Extra metadata'}))
  const library = catalog(t,rows)
  const definition = {...rock,order:'random',durationLimitSeconds:400,sizeLimitBytes:8000,limit:35}
  const preview = previewSmartPlaylist(library,definition,'mix')
  const selected = smartPaths([...rows].reverse(),definition,'mix')
  assert.deepEqual(preview.tracks.map(row=>row.name),selected.slice(0,30))
  assert.equal(preview.count,35)
  assert.equal(preview.duration,350)
  assert.equal(preview.bytes,7000)
  assert.equal(preview.tracks[0].artist,'Group')
  assert.ok(!('album' in preview.tracks[0]))
  assert.notDeepEqual(selected,smartPaths(rows,definition,'different'))
  assert.equal(library.db.prepare('SELECT count(*) n FROM smart_playlists').get().n,0)
})

test('newer catalog metadata supplements collection duration and size without losing newer values',t=>{
  const library = catalog(t,[
    {name:'A.mp3',genre:'Rock',indexedAt:3},
    {name:'B.mp3',genre:'Rock',indexedAt:3,duration:20,bytes:200},
    {name:'C.mp3',genre:'Rock',indexedAt:1,duration:10,bytes:100},
  ])
  library.db.exec(`CREATE TABLE collections(root TEXT,updated INTEGER);
    CREATE TABLE collection_tracks(root TEXT,name TEXT,metadata TEXT);`)
  library.db.prepare('INSERT INTO collections VALUES(?,2)').run(library.root)
  for (const name of ['A.mp3','B.mp3','C.mp3']) {
    library.db.prepare('INSERT INTO collection_tracks VALUES(?,?,?)').run(library.root,name,
      JSON.stringify({genre:'Metal',duration:30,bytes:300}))
  }
  const candidates = smartCandidates(library)
  assert.equal(candidates.get('C.mp3').genre,'Metal')
  const preview = previewSmartPlaylist(library,{...rock,durationLimitSeconds:50,sizeLimitBytes:500},'seed')
  assert.equal(preview.duration,50)
  assert.equal(preview.bytes,500)
  assert.deepEqual(preview.tracks.map(track=>track.name),['A.mp3','B.mp3'])
})

test('validation rejects invalid caps, malformed exclusions and branch matching on non-genre fields',()=>{
  for (const field of ['durationLimitSeconds','sizeLimitBytes']) {
    for (const value of [0,-1,1.1,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,null,'12'])
      assert.throws(()=>validateSmartPlaylist({...rock,[field]:value}),/limit/)
  }
  for (const excludeGenres of ['Metal',null,[null],['  '],['A\nB'],['x'.repeat(1001)],Array(21).fill('Jazz')])
    assert.throws(()=>validateSmartPlaylist({...rock,excludeGenres}),/excluded genres/)
  assert.throws(()=>validateSmartPlaylist(playlist([{field:'artist',op:'in-branch',value:'Band'}])),/valid smart playlist rule/)
})
