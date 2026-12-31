const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const fs = require('node:fs/promises')
const { execFileSync, spawnSync } = require('node:child_process')
const { analyzeWaveform } = require('../src/server/waveform')

const ffmpeg = spawnSync('ffmpeg',['-version'],{stdio:'ignore'}).status===0
const skip = ffmpeg ? false : 'FFmpeg unavailable'

async function fixture(t,extension,input,duration) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(),'audiator-waveform-'))
  t.after(()=>fs.rm(directory,{recursive:true,force:true}))
  const file = path.join(directory,'test.'+extension)
  execFileSync('ffmpeg',['-nostdin','-v','error','-f','lavfi','-i',input,'-t',String(duration),file])
  return file
}

test('decodes FLAC into bounded waveform peaks and timed RMS without cancelling stereo', {skip}, async t=>{
  const duration = 20
  const tone = '0.5*sin(2*PI*440*t)*gt(t,10)'
  const file = await fixture(t,'flac',`aevalsrc='${tone}|-(${tone})':s=48000`,duration)
  const before = await fs.readFile(file)
  const waveform = await analyzeWaveform(file,new AbortController().signal)
  assert.equal(waveform.duration,duration)
  assert.equal(waveform.peaks.length,waveform.loudness.length)
  assert.ok(waveform.peaks.length>200 && waveform.peaks.length<=1500)
  const early = Math.floor(waveform.peaks.length*0.2)
  const late = Math.floor(waveform.peaks.length*0.8)
  assert.deepEqual(waveform.peaks[early],[0,0])
  assert.equal(waveform.loudness[early],-100)
  assert.ok(waveform.peaks[late][0]<-0.49 && waveform.peaks[late][1]>0.49)
  assert.ok(Math.abs(waveform.loudness[late]+9.03)<0.2)
  assert.deepEqual(await fs.readFile(file),before)
})

test('supports MP3 and promptly cancels an in-flight decode', {skip}, async t=>{
  const file = await fixture(t,'mp3','sine=frequency=440:sample_rate=44100',2)
  const waveform = await analyzeWaveform(file,new AbortController().signal)
  assert.ok(Math.abs(waveform.duration-2)<0.02)
  assert.ok(waveform.peaks.some(([,max])=>max>0.08))
  const controller = new AbortController()
  const aborted = analyzeWaveform(file,controller.signal)
  controller.abort()
  await assert.rejects(aborted,{name:'AbortError'})
})

test('recovers isolated MP3 frame errors, flags gaps and rejects extensive damage', {
  skip: skip || (spawnSync('ffprobe',['-version'],{stdio:'ignore'}).status!==0 && 'FFprobe unavailable')
}, async t=>{
  const file = await fixture(t,'mp3','sine=frequency=440:sample_rate=44100',2)
  const clean = await fs.readFile(file)
  const {packets} = JSON.parse(execFileSync('ffprobe',
    ['-v','error','-show_packets','-show_entries','packet=pos,size','-of','json',file]))
  const damaged = Buffer.from(clean)
  const spoil = ({pos}) => damaged.fill(255,Number(pos)+4,Number(pos)+20)
  spoil(packets[24])
  await fs.writeFile(file,damaged)

  const waveform = await analyzeWaveform(file,new AbortController().signal)
  assert.match(waveform.warning,/waveform may contain gaps/)
  assert.ok(Math.abs(waveform.duration-2)<0.02)
  assert.ok(waveform.peaks.some(([,max])=>max>0.08))
  assert.deepEqual(await fs.readFile(file),damaged)

  packets.slice(24,42).forEach(spoil)
  await fs.writeFile(file,damaged)
  await assert.rejects(analyzeWaveform(file,new AbortController().signal),/Too many MP3 frames/)
  assert.deepEqual(await fs.readFile(file),damaged)
})

test('reports when a file contains no decodable MP3 audio', {skip}, async t=>{
  const file = await fixture(t,'mp3','sine=frequency=440:sample_rate=44100',1)
  await fs.writeFile(file,Buffer.alloc(8192))
  await assert.rejects(analyzeWaveform(file,new AbortController().signal),/No decodable MP3 audio/)
})

test('rejects an unsupported decoder input and pre-aborted jobs',async ()=>{
  await assert.rejects(analyzeWaveform('test.wav',new AbortController().signal),/MP3 and FLAC/)
  await assert.rejects(analyzeWaveform('test.mp3',AbortSignal.abort()),{name:'AbortError'})
})
