const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { setTimeout:wait } = require('node:timers/promises')
const { AudioAnalysis } = require('../src/server/audio-analysis')
const { analysisAudio } = require('../src/server/state')
const { withLibraryRead, waitForLibraryRead } = require('../src/server/library-io')
const { AudioDecodeError } = require('../src/server/waveform')
const { hasLegacyMp3Tags } = require('../src/audio-analysis')

const waveform = {duration:1,peaks:[[-0.5,0.5]],loudness:[-9]}

async function setup(t) {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'analysis-')))
  const root = path.join(temp,'music')
  const library = {root,session:'analysis-test'}
  const database = path.join(temp,'analysis.sqlite')
  await fs.mkdir(path.join(root,'Nested'),{recursive:true})
  const frame = Buffer.alloc(417)
  frame.set([255,251,144,0])
  const footer = Buffer.alloc(128)
  footer.write('TAGSong')
  footer.write('Band',33)
  footer[127] = 17
  const source = Buffer.concat([frame,frame,frame,frame,footer])
  await fs.writeFile(path.join(root,'Nested','One.mp3'),source)
  await fs.writeFile(path.join(root,'Two.mp3'),source)
  await fs.writeFile(path.join(temp,'Outside.mp3'),source)
  if (process.platform!=='win32') await fs.symlink(path.join(temp,'Outside.mp3'),path.join(root,'Link.mp3'))
  t.after(async()=>{
    analysisAudio.clear()
    await fs.rm(temp,{recursive:true,force:true})
  })
  const create = (decode,readTags) => {
    const service = new AudioAnalysis(database,decode,readTags)
    return action=>service.handle(library,action)
  }
  return {create,root,source}
}

async function inventory(call) {
  await call({kind:'list',refresh:true})
  for (let step=0;step<200;step++) {
    const result = await call({kind:'list'})
    if (!['finding','reading'].includes(result.inventory.state)) return result
    await wait(15)
  }
  assert.fail('Inventory did not finish')
}

async function until(call, state) {
  for (let i=0;i<200;i++) {
    const {job} = await call({kind:'status'})
    if (job?.state===state) return job
    await wait(15)
  }
  assert.fail('Scan did not reach '+state)
}

test('analysis has its own inventory and can reuse a waveform after reopening the service',async t=>{
  const {create,root,source} = await setup(t)
  let decoded = 0
  const decode = async()=>{decoded++;return waveform}
  const call = create(decode)
  const {tracks} = await inventory(call)
  assert.deepEqual(tracks.map(row=>[row.path,row.artist,row.cached]),
    [['Nested/One.mp3','Band',false],['Two.mp3','Band',false]])
  await assert.rejects(call({kind:'scan',paths:['../Outside.mp3']}),/current library/)
  if (process.platform!=='win32') await assert.rejects(call({kind:'inspect',path:'Link.mp3'}),/path changed/)
  const paths = ['Nested/One.mp3','Two.mp3']
  await call({kind:'scan',paths})
  const first = await until(call,'completed')
  assert.equal(first.done,2)
  assert.equal(first.reused,0)
  assert.equal(decoded,2)
  assert.deepEqual(await fs.readFile(path.join(root,paths[0])),source)

  const reopened = create(decode)
  const {detail} = await reopened({kind:'inspect',path:paths[0]})
  assert.deepEqual(detail.waveform,waveform)
  assert.ok(analysisAudio.has(detail.audio))
  assert.equal((await reopened({kind:'inspect',path:paths[0]})).detail.audio,detail.audio)
  assert.ok((await inventory(reopened)).tracks.every(row=>row.cached))
  await reopened({kind:'scan',paths})
  assert.equal((await until(reopened,'completed')).reused,2)
  assert.equal(decoded,2)

  await fs.appendFile(path.join(root,paths[0]),'changed')
  assert.equal((await reopened({kind:'inspect',path:paths[0]})).detail.waveform,undefined)
  await reopened({kind:'scan',paths:[paths[0]]})
  assert.equal((await until(reopened,'completed')).reused,0)
  assert.equal(decoded,3)
})

function waveWithGenre(genre) {
  const chunks = (id,data)=>{
    const header = Buffer.alloc(8)
    header.write(id)
    header.writeUInt32LE(data.length,4)
    return Buffer.concat([header,data,Buffer.alloc(data.length%2)])
  }
  const format = Buffer.alloc(16)
  format.writeUInt16LE(1)
  format.writeUInt16LE(1,2)
  format.writeUInt32LE(8000,4)
  format.writeUInt32LE(16000,8)
  format.writeUInt16LE(2,12)
  format.writeUInt16LE(16,14)
  return chunks('RIFF',Buffer.concat([
    Buffer.from('WAVE'),chunks('fmt ',format),chunks('data',Buffer.alloc(160)),
    chunks('LIST',Buffer.concat([Buffer.from('INFO'),chunks('IGNR',Buffer.from(genre+'\0'))]))
  ]))
}

test('analysis inventory exposes empty folders and genres from the entire disk, even on files it cannot analyze',async t=>{
  const {create,root} = await setup(t)
  const call = create(async()=>waveform)
  await fs.mkdir(path.join(root,'Empty','Child'),{recursive:true})
  const other = path.join(root,'Empty','jazz.wav')
  await fs.writeFile(other,waveWithGenre('Jazz'))
  await fs.writeFile(path.join(root,'rock.wav'),waveWithGenre('rock'))
  const initial = await inventory(call)
  assert.deepEqual(initial.folders,['Empty','Empty/Child','Nested'])
  assert.deepEqual(initial.genres,['Jazz','Rock'])
  assert.deepEqual(initial.tracks.map(track=>track.path),['Nested/One.mp3','Two.mp3'])
  await assert.rejects(call({kind:'scan',paths:['Empty/jazz.wav']}),/MP3 or FLAC/)

  await fs.writeFile(other,waveWithGenre('Industrial'))
  assert.deepEqual((await inventory(call)).genres,['Industrial','Rock'])
  await fs.unlink(other)
  assert.deepEqual((await inventory(call)).genres,['Rock'])
  const disconnected = root+'-offline'
  await fs.rename(root,disconnected)
  const offline = await inventory(create(async()=>waveform))
  assert.deepEqual(offline.folders,initial.folders)
  assert.deepEqual(offline.genres,['Rock'])
})

test('folders, tracks and available genres are returned while other tags are still being read',async t=>{
  const {create,root} = await setup(t)
  await fs.mkdir(path.join(root,'Empty','Child'),{recursive:true})
  let release
  const blocked = new Promise(resolve=>{release=resolve})
  const call = create(async()=>waveform,async file=>{
    if (file.endsWith('One.mp3')) await blocked
    return {genres:[file.endsWith('One.mp3') ? 'Metal' : 'Rock']}
  })
  try {
    const first = await call({kind:'list'})
    assert.equal(first.inventory.state,'finding')
    for (let step=0;step<100;step++) {
      const partial = await call({kind:'list'})
      if (!partial.genres.includes('Rock')) { await wait(15); continue }
      assert.equal(partial.inventory.state,'reading')
      assert.deepEqual(partial.folders,['Empty','Empty/Child','Nested'])
      assert.deepEqual(partial.tracks.map(row=>row.path),['Nested/One.mp3','Two.mp3'])
      assert.deepEqual(partial.genres,['Rock'])
      assert.equal(partial.inventory.done,1)
      assert.deepEqual(await call({kind:'list',known:partial.inventory.version}),{inventory:partial.inventory})
      return
    }
    assert.fail('Inventory did not publish its partial results')
  } finally {
    release()
    assert.deepEqual((await inventory(call)).genres,['Metal','Rock'])
  }
})

test('folder navigation takes priority and leaving Audio Analysis stops new tag reads until it returns',async t=>{
  const {create,root,source} = await setup(t)
  for (let number=0;number<5;number++) await fs.writeFile(path.join(root,number+'.mp3'),source)
  let finishTags, finishFolder
  const tags = new Promise(resolve=>{finishTags=resolve})
  const folder = new Promise(resolve=>{finishFolder=resolve})
  const opening = withLibraryRead(()=>folder)
  let started = 0
  const call = create(async()=>waveform,async()=>{
    started++
    await tags
    return {genres:['Rock']}
  })
  try {
    await call({kind:'list'})
    const controller = new AbortController()
    const waiting = waitForLibraryRead(controller.signal)
    controller.abort(Error('Analysis stopped'))
    await assert.rejects(waiting,/Analysis stopped/)
    await wait(15)
    assert.equal(started,0)

    finishFolder()
    await opening
    for (let step=0;step<100 && started<2;step++) await wait(10)
    assert.equal(started,2)
    await call({kind:'idle'})
    finishTags()
    await wait(30)
    assert.equal(started,2)
  } finally {
    finishFolder()
    finishTags()
    const result = await inventory(call)
    assert.equal(result.inventory.state,'ready')
    assert.equal(started,7)
  }
})

test('an unavailable drive pauses a running scan without losing progress and resumes the pending track',async t=>{
  const {create,root} = await setup(t)
  const paths = ['Two.mp3','Nested/One.mp3']
  let started, interrupted = false
  const entered = new Promise(resolve=>{started=resolve})
  const call = create(async(file,signal)=>{
    if (file.endsWith('One.mp3') && !interrupted) {
      interrupted = true
      started()
      await wait(10000,undefined,{signal})
    }
    return waveform
  })
  await inventory(call)
  await call({kind:'scan',paths})
  await entered
  const disconnected = root+'-offline'
  await fs.rename(root,disconnected)
  const paused = await until(call,'paused')
  assert.equal(paused.done,1)
  assert.equal(paused.failed,0)
  assert.match(paused.message,/Reconnect/)
  assert.deepEqual((await call({kind:'inspect',path:paths[0]})).detail.waveform,waveform)
  await assert.rejects(call({kind:'resume'}),/Reconnect/)
  await fs.rename(disconnected,root)

  const restarted = create(async()=>waveform)
  await restarted({kind:'resume'})
  const final = await until(restarted,'completed')
  assert.equal(final.done,2)
  assert.equal(final.failed,0)
  assert.ok((await inventory(restarted)).tracks.every(row=>row.cached))
})

test('retains per-track audio issues across visits and ignores them after the file changes',async t=>{
  const {create,root} = await setup(t)
  const warning = 'Some MP3 frames could not be decoded.'
  const bad = 'Nested/One.mp3', recoverable = 'Two.mp3'
  let repaired = false
  const decode = async file=>{
    if (file.endsWith('Two.mp3')) return {...waveform,warning}
    if (!repaired) throw new AudioDecodeError('No decodable MP3 audio was found.')
    return waveform
  }
  const first = create(decode)
  assert.ok((await inventory(first)).tracks.every(track=>hasLegacyMp3Tags(track.tagVersions)))
  await first({kind:'scan',paths:[bad,recoverable]})
  assert.equal((await until(first,'completed')).failed,1)
  const reopened = create(decode)
  const {tracks} = await inventory(reopened)
  assert.deepEqual(tracks.map(({path,issue})=>[path,issue.kind]),[[bad,'failed'],[recoverable,'warning']])
  const {detail} = await reopened({kind:'inspect',path:recoverable})
  assert.deepEqual(detail.issue,{kind:'warning',message:warning})
  assert.equal(detail.waveform.warning,warning)
  assert.equal((await reopened({kind:'inspect',path:bad})).detail.issue.kind,'failed')

  await fs.appendFile(path.join(root,bad),'different bytes')
  assert.equal((await reopened({kind:'inspect',path:bad})).detail.issue,undefined)
  assert.equal((await inventory(reopened)).tracks.find(row=>row.path===bad).issue,undefined)
  repaired = true
  await reopened({kind:'scan',paths:[bad]})
  assert.equal((await until(reopened,'completed')).failed,0)
  assert.equal((await reopened({kind:'inspect',path:bad})).detail.issue,undefined)
})

test('pausing and cancelling an analysis aborts its decoder without publishing partial data',async t=>{
  const {create} = await setup(t)
  let entered
  const started = new Promise(resolve=>{entered=resolve})
  const call = create(async(file,signal)=>{
    entered()
    await wait(10000,undefined,{signal})
    return waveform
  })
  const name = 'Two.mp3'
  await call({kind:'scan',paths:[name]})
  await started
  const {job:paused} = await call({kind:'pause'})
  assert.equal(paused.state,'paused')
  assert.equal(paused.done,0)
  await assert.rejects(call({kind:'scan',paths:[name]}),/paused scan/)
  assert.equal((await call({kind:'cancel'})).job.state,'cancelled')
  assert.equal((await call({kind:'inspect',path:name})).detail.waveform,undefined)
})
