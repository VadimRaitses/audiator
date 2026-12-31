const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs/promises')
const {writeFileSync} = require('node:fs')
const {execFileSync,spawnSync} = require('node:child_process')
const {recoverAudio} = require('../src/server/recover-audio')
const {stamp} = require('../src/server/state')
const {analyzeWaveform} = require('../src/server/waveform')
const {probeAudio} = require('../src/server/media')

const skip = ['ffmpeg','ffprobe'].some(tool=>spawnSync(tool,['-version'],{stdio:'ignore'}).status!==0)
  && 'FFmpeg or FFprobe unavailable'
const name = 'Band/Track.MP3'
const destination = 'Band/Track (recovered).mp3'
const preview = {kind:'preview',path:name}

async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'audiator-recover-')))
  t.after(()=>fs.rm(root,{recursive:true,force:true}))
  const source = path.join(root,name)
  const target = path.join(root,destination)
  await fs.mkdir(path.dirname(source))
  const library = {root,session:'original',readOnly:false}
  return {library,source,target}
}

test('recovers an isolated bad MP3 frame to a separate verified copy and preserves the source', {skip},async t=>{
  const {library,source,target} = await fixture(t)
  execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','sine=frequency=440:sample_rate=44100',
    '-t','2','-metadata','title=Sample track','-metadata','artist=Band',source])
  const {packets} = JSON.parse(execFileSync('ffprobe',
    ['-v','error','-show_packets','-show_entries','packet=pos','-of','json',source]))
  const damaged = await fs.readFile(source)
  const pos = Number(packets[24].pos)
  damaged.fill(255,pos+4,pos+20)
  await fs.writeFile(source,damaged)
  const signal = new AbortController().signal
  const waveform = await analyzeWaveform(source,signal)
  assert.ok(waveform.warning)
  const {key} = await stamp(source)
  const confirmed = (track,current)=>track===name && current===key
  const {preview:plan} = await recoverAudio(library,preview,confirmed)
  assert.equal(plan.source,name)
  assert.equal(plan.destination,destination)
  await assert.rejects(fs.stat(target),{code:'ENOENT'})
  const apply = {kind:'apply',token:plan.token}
  assert.deepEqual(await recoverAudio(library,apply,confirmed),{output:destination})
  const result = await analyzeWaveform(target,signal)
  assert.equal(result.warning,undefined)
  assert.ok(Math.abs(result.duration-waveform.duration)<0.02)
  const {streams,format} = await probeAudio(target)
  assert.equal(streams[0].bit_rate,'320000')
  assert.equal(format.tags.title,'Sample track')
  assert.equal(format.tags.artist,'Band')
  assert.deepEqual(await fs.readFile(source),damaged)
  assert.equal((await stamp(source)).key,key)
  await assert.rejects(recoverAudio(library,apply,confirmed),/Preview/)
  await assert.rejects(recoverAudio(library,preview,confirmed),/already exists/)

  await fs.unlink(target)
  const retry = await recoverAudio(library,preview,confirmed)
  let checks = 0
  await assert.rejects(recoverAudio(library,{kind:'apply',token:retry.preview.token},(track,current)=>{
    // Another program saves the same name while FFmpeg is running.
    if (++checks===2) writeFileSync(target,'other file',{flag:'wx'})
    return confirmed(track,current)
  }),/already exists/)
  assert.equal(await fs.readFile(target,'utf8'),'other file')
  assert.deepEqual((await fs.readdir(path.dirname(source))).sort(),[path.basename(target),path.basename(source)].sort())
  assert.deepEqual(await fs.readFile(source),damaged)
})

test('requires a scanned warning, direct library path and current writable session',async t=>{
  const {library,source,target} = await fixture(t)
  await fs.writeFile(source,'sample')
  const confirmed = ()=>true
  await assert.rejects(recoverAudio(library,preview,()=>false),/current warning/)
  for (const file of ['../Track.mp3','Band/../Track.mp3','Band/song.flac',source])
    await assert.rejects(recoverAudio(library,{kind:'preview',path:file},confirmed),/current library/)
  if (process.platform!=='win32') {
    const link = path.join(library.root,'link.mp3')
    await fs.symlink(source,link)
    await assert.rejects(recoverAudio(library,{kind:'preview',path:'link.mp3'},confirmed),/path changed/)
  }
  await assert.rejects(recoverAudio({...library,readOnly:true},preview,confirmed),/read-only/)
  const next = async()=>({kind:'apply',token:(await recoverAudio(library,preview,confirmed)).preview.token})
  const apply = await next()
  await assert.rejects(recoverAudio({...library,session:'different'},apply,confirmed),/Preview/)
  await assert.rejects(recoverAudio({...library,readOnly:true},apply,confirmed),/read-only/)
  await assert.rejects(recoverAudio(library,await next(),()=>false),/current warning/)
  const changed = await next()
  await fs.appendFile(source,' changed')
  await assert.rejects(recoverAudio(library,changed,confirmed),/Analyze this MP3 again/)
  const collision = await next()
  await fs.writeFile(target,'keep me')
  await assert.rejects(recoverAudio(library,collision,confirmed),/already exists/)
  assert.equal(await fs.readFile(target,'utf8'),'keep me')
  assert.equal(await fs.readFile(source,'utf8'),'sample changed')
})

test('failed decoding leaves only the original file', {skip},async t=>{
  const {library,source} = await fixture(t)
  execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i','sine=frequency=440','-t','2',source])
  const {packets} = JSON.parse(execFileSync('ffprobe',
    ['-v','error','-show_packets','-show_entries','packet=pos','-of','json',source]))
  const bytes = await fs.readFile(source)
  for (const {pos} of packets.slice(24,42)) bytes.fill(255,Number(pos)+4,Number(pos)+20)
  await fs.writeFile(source,bytes)
  const {preview:plan} = await recoverAudio(library,preview,()=>true)
  await assert.rejects(recoverAudio(library,{kind:'apply',token:plan.token},()=>true),/Original kept/)
  assert.deepEqual(await fs.readdir(path.dirname(source)),[path.basename(source)])
  assert.deepEqual(await fs.readFile(source),bytes)
})
