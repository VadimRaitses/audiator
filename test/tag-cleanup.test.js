const test=require('node:test')
const assert=require('node:assert/strict')
const {cleanupTree,cleanupChanges,variants}=require('../src/ui/TagCleanup')
const row=(name,artist,album='Home')=>({id:name,name,artist,album,genre:"Rock"})
test('tag cleanup counts physical folders with mixed or missing fields without combining different albums',()=>{
  const rows=[row('Band/a/1.mp3','Band'),row('Band/a/2.flac','BAND'),
    row('Band/b/1.mp3','Band','Second'),row('Band/c/1.mp3','Band',''),
    row('Band/c/2.wav','Other'),row('Band/d/broken.mp3','')]
  rows.at(-1).error='Invalid MP3'
  const {root,nodes}=cleanupTree({folders:[['Unopened',false]],rows:[],loaded:['']},rows)
  assert.equal(root.flagged,2)
  assert.equal(nodes.get('Band').rows.length,0)
  assert.deepEqual(nodes.get('Band/a').issues,['artist'])
  assert.deepEqual(nodes.get('Band/c').issues,['album'])
  assert.equal(nodes.get('Band/b').flagged,0)
  assert.ok(nodes.has('Unopened'))
})
test('currently loaded tags override cached values and deleted tracks stay absent',()=>{
  const rows=[row('Artist/a.mp3','Artist'),row('Artist/b.mp3','Artist')]
  const {root,nodes}=cleanupTree({folders:[],loaded:['','Artist'],rows},[row('Artist/a.mp3',''),row('Artist/deleted.mp3','Other')])
  assert.equal(root.flagged,0)
  assert.deepEqual(variants(nodes.get('Artist').rows,'artist'),[['Artist',2]])
})
test('cleanup previews only changed selected editable files and ignores blank values',()=>{
  const rows=[row('a.mp3','Old'),row('b.flac','Band'),row('c.wav','Old'),row('d.mp3','Old')]
  const {changed,patch}=cleanupChanges(rows,new Set(['a.mp3','b.flac','c.wav']),{artist:' Band ',album:' ',title:'No'})
  assert.deepEqual(patch,{artist:'Band'})
  assert.deepEqual(changed,[rows[0]])
})
test('genre review flags missing and mixed values and respects ID3v1 restrictions',()=>{
  const tracks=[{...row('a.mp3','Band'),legacy:true},{...row('b.flac','Band'),genre:''}]
  assert.deepEqual(cleanupTree({rows:tracks,folders:[],loaded:['']},[]).root.issues,['genre'])
  const all=new Set(tracks.map(t=>t.id))
  const result=cleanupChanges(tracks,all,{genre:'rock'})
  assert.deepEqual(result.patch,{genre:'Rock'})
  assert.deepEqual(result.changed,[tracks[1]])
  assert.equal(cleanupChanges(tracks,all,{genre:'Custom'}).invalidGenre,true)
  assert.equal(cleanupChanges(tracks,new Set(['b.flac']),{genre:'Custom'}).invalidGenre,false)
})
