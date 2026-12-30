const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {scan,active} = require('../src/server/library')
const {save} = require('../src/server/save')
const {managePlaylist} = require('../src/server/playlists')
const {planAlbums} = require('../src/server/organize')
const {streamAudio} = require('../src/server/audio')
const {Writable} = require('node:stream')

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'formats-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  try { execFileSync('ffmpeg',['-version']) }
  catch(e) { if(e.code==='ENOENT') {t.skip('requires FFmpeg');return} throw e }
  return dir
}
function song(dir,name,args=[]) {
  execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','sine=duration=0.4',
    '-metadata','title=Song','-metadata','artist=Artist','-metadata','album=Demo',
    '-metadata','comment=Keep me',...args,path.join(dir,name)])
}
async function stream(id) {
  const chunks = []
  const response = new Writable({write(chunk,encoding,done){chunks.push(chunk);done()}})
  response.setHeader = (k,v)=>{response[k]=v}
  response.writeHead = status=>{response.statusCode=status;return response}
  await streamAudio({method:'GET',headers:{range:'bytes=0-3'}},response,id)
  return [response['Content-Type'],Buffer.concat(chunks)]
}

test('mixed libraries include lossless and compressed audio in playback and playlists',async t=>{
  const dir = fixture(t)
  if (!dir) return
  for (const name of ['Song.FLAC','Song.wav','Song.mp3','Song.aac','Song.aiff']) song(dir,name)
  song(dir,'Lossless.m4a',['-c:a','alac'])
  song(dir,'Song.ogg',['-c:a','flac'])
  const {rows} = await scan(dir,':memory:')
  assert.equal(rows.length,7)
  assert.deepEqual(rows.filter(r=>!r.id),[])
  const flac = rows.find(r=>r.name==='Song.FLAC')
  const wav = rows.find(r=>r.name==='Song.wav')
  assert.deepEqual(await stream(flac.id),['audio/flac',Buffer.from('fLaC')])
  const [mime,data] = await stream(wav.id+'/preview')
  assert.equal(mime,'audio/mpeg')
  assert.ok(data.length>1000)
  const {id} = await managePlaylist(active(),{kind:'create',name:'Mix',tracks:rows.map(r=>r.id)})
  const playlist = await managePlaylist(active(),{kind:'open',id})
  assert.ok(playlist.rows.every(r=>r.id))
  assert.ok((await planAlbums('')).moves.some(m=>m.source===flac.name))
  await assert.rejects(save({ids:[flac.id,wav.id],patch:{artist:'Changed'}}),/MP3 and FLAC/)
})

test('native FLAC edits preserve audio bytes and unrelated tags, including mixed batches',async t=>{
  const dir = fixture(t)
  if (!dir) return
  song(dir,'Вампир.flac')
  song(dir,'Song.mp3',['-metadata','artist=Long original artist with room for additional tags'])
  const file = path.join(dir,'Вампир.flac')
  const original = fs.readFileSync(file)
  let end=4
  while (true) {
    const last = original[end]&128
    end+=4+original.readUIntBE(end+1,3)
    if (last) break
  }
  const {rows} = await scan(dir,':memory:')
  const ids = rows.map(r=>r.id)
  const patch = {artist:'Ария',album:'Химера',genre:'Heavy Metal'}
  const batch = await save({ids,patch})
  assert.deepEqual(batch.results.filter(item=>item.error),[])
  assert.deepEqual((await save({ids,patch:{},fromNames:true})).results.filter(item=>item.error),[])
  const updated = fs.readFileSync(file)
  assert.equal(original.length,updated.length)
  assert.deepEqual(original.subarray(end),updated.subarray(end))
  assert.ok(updated.includes('Keep me'))
  const fresh = (await scan(dir,':memory:')).rows
  for (const row of fresh) {
    assert.equal(row.artist,patch.artist)
    assert.equal(row.album,patch.album)
    assert.equal(row.genre,patch.genre)
    assert.equal(row.title,path.parse(row.name).name)
  }
})

test('M3U import matches loaded paths in order and excludes unavailable and external entries',()=>{
  const {matchPlaylist} = require('../src/ui/import-playlist')
  const {m3u} = require('../src/ui/Playlists')
  const rows = [{id:'a',name:'KINO/Чёрный.flac'},{id:'b',name:'band/song.m4a'}]
  const list = m3u({paths:[rows[1].name,rows[0].name.normalize('NFD'),rows[1].name]})
  assert.deepEqual(matchPlaylist(list+'../other.mp3\nhttps://example.org/song.wav',rows),
    {tracks:['b','a'],skipped:2})
})

test('FLAC without usable padding rejects oversized changes without modifying audio',async t=>{
  const dir = fixture(t)
  if (!dir) return
  song(dir,'small.flac',['-metadata_header_padding','0'])
  const file = path.join(dir,'small.flac')
  const before = fs.readFileSync(file)
  const {rows} = await scan(dir,':memory:')
  const result = await save({ids:[rows[0].id],patch:{album:'x'.repeat(500)}})
  assert.match(result.results[0].error,/padding/)
  assert.deepEqual(fs.readFileSync(file),before)
})

test('Pura playlists resolve A:/ paths against registered card tracks only',()=>{
  const {m3u}=require('../src/ui/Playlists')
  const {matchPlaylist}=require('../src/ui/import-playlist')
  const name='Кино/Album [320]/01 - Song.mp3'
  const text=m3u({paths:[name]},true)
  assert.equal(text,'A:/'+name+'\r\n')
  assert.deepEqual(matchPlaylist(text+'A:/../missing.mp3\n', [{id:'one',name}]),{tracks:['one'],skipped:1})
})
