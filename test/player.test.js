const test = require('node:test')
const assert = require('node:assert/strict')
const {Writable} = require('node:stream')
const fs = require('node:fs/promises')
const {tracks,stamp} = require('../src/server/state')
const {audioRange,streamAudio} = require('../src/server/audio')
const {createElement} = require('react')
const {renderToStaticMarkup} = require('react-dom/server')
const {Player} = require('../src/ui/Player')

test('audio ranges support initial requests, suffixes and invalid offsets',()=>{
  assert.deepEqual(audioRange(undefined,100),{start:0,end:99})
  assert.deepEqual(audioRange('bytes=0-1',100),{start:0,end:1})
  assert.deepEqual(audioRange('bytes=20-',100),{start:20,end:99})
  assert.deepEqual(audioRange('bytes=-5',100),{start:95,end:99})
  for(const header of ['bytes=100-','bytes=8-3','bytes=-','bytes=0-2,5-7'])
    assert.equal(audioRange(header,100),null)
})

test('player streams only registered, unchanged track bytes',async t=>{
  const dir = await fs.realpath(await fs.mkdtemp(require('node:os').tmpdir()+'/player-'))
  const file = dir+'/audio.mp3'
  t.after(async()=>{ tracks.clear(); await fs.rm(dir,{recursive:true,force:true}) })
  await fs.writeFile(file,'0123456789',{mode:0o444})
  tracks.set('track',{file,before:await stamp(file)})
  async function request(id){
    const chunks = []
    const res = new Writable({write(chunk,enc,done){chunks.push(chunk);done()}})
    res.setHeader=(k,v)=>{res[k]=v}
    res.writeHead=code=>{res.statusCode=code;return res}
    await streamAudio({method:'GET',headers:{range:'bytes=2-6'}},res,id)
    return [res.statusCode,res['Content-Range'],Buffer.concat(chunks).toString()]
  }
  assert.deepEqual(await request('track'),[206,'bytes 2-6/10','23456'])
  assert.equal((await request(file))[0],404)
  tracks.get('track').before.key = 'stale'
  assert.equal((await request('track'))[0],409)
})

test('player shows selected title, controls and progress without preloading',()=>{
  const render = track=>renderToStaticMarkup(createElement(Player,{rows:track?[track]:[]}))
  assert.match(render(),/Open a folder to play music/)
  const html = render({id:'id',title:'Home',artist:'Sevendust'})
  assert.match(html,/Home/)
  assert.match(html,/▶ Play/)
  assert.match(html,/■ Stop/)
  assert.match(html,/<input[^>]*type="range"[^>]*aria-label="Playback progress"[^>]*disabled/)
  assert.match(html,/step="0.1"/)
  assert.doesNotMatch(html,/<audio[^>]*src=/)
  assert.match(html,/Album artwork/)
  assert.match(html,/google.com\/search\?q=Sevendust/)
})

test('folder playback starts at the first playable track or selected track',()=>{
  const rows = [{error:'unreadable'},{id:'a',title:'First'},{id:'b',title:'Second'}]
  const render = startId=>renderToStaticMarkup(createElement(Player,{rows,startId}))
  assert.match(render(),/First/)
  assert.match(render('b'),/Second/)
  for (const label of ['Previous track','Next track','Shuffle']) assert.ok(render().includes(label))
})

test('shuffle visits each track once and previous retraces the order',()=>{
  const {shuffled,adjacent} = require('../src/ui/queue')
  const ids = ['a','b','c','d']
  const order = shuffled(ids,'c')
  assert.equal(order[0],'c')
  assert.deepEqual([...order].sort(),ids)
  assert.equal(adjacent(order,order[0],1,true),order[1])
  assert.equal(adjacent(order,order[1],-1),order[0])
  assert.equal(adjacent(order,order[3],1,true),undefined)
  assert.equal(adjacent(order,order[3],1),order[0])
  assert.equal(adjacent(order,order[0],-1),order[3])
})
