const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {scan,active} = require('../src/server/library')
const {scanHealth,summarize} = require('../src/server/health')
const {createElement} = require('react')
const {renderToStaticMarkup} = require('react-dom/server')
const {Results} = require('../src/ui/HealthDialog')

test('metadata groups require artist, title and similar duration and never count as freed bytes',()=>{
  const data = {artist:'AC/DC',title:'Sweet Leaf',album:'Back & Black',genre:'Rock',duration:123,embedded:true}
  const entries = [data,{...data,artist:'ac/dc',duration:125},{...data,duration:127.5},
    {...data,title:'Track 05',artist:'Ýòî ðîê',genre:'',album:'',bitrate:128000,embedded:false}]
    .map((data,i)=>({data,file:'/Music/'+i+'.mp3',bytes:1000}))
  const report = summarize(entries,[],[])
  assert.deepEqual(report.rows.map(r=>r.group),[1,1,undefined,undefined])
  assert.equal(report.recoverable,0)
  assert.equal(report.score,25)
  assert.deepEqual(report.rows[3].issues,['album','genre','generic','encoding','low','art'])
  const html = renderToStaticMarkup(createElement(Results,{report}))
  assert.match(html,/AC%2FDC%20Back%20%26%20Black%20album/)
  assert.match(html,/Tags \+ duration/)
})

test('health compares unopened folders across drives, with cached acoustic and byte matches',async t=>{
  const root = fs.realpathSync(fs.mkdtempSync(path.join(require('node:os').tmpdir(),'health-')))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const roots = ['one','two'].map(n=>path.join(root,n))
  const album = path.join(roots[0],'Album')
  fs.mkdirSync(album,{recursive:true})
  fs.mkdirSync(roots[1])
  function ff(...args) {execFileSync('ffmpeg',['-v','error',...args])}
  const song = path.join(album,'test.flac')
  try { ff('-f','lavfi','-i','sine=frequency=440:duration=4',song) }
  catch(e) {if(e.code==='ENOENT') return t.skip('requires ffmpeg'); throw e}
  const before = fs.readFileSync(song)
  fs.copyFileSync(song,path.join(roots[1],'same.flac'))
  ff('-i',song,path.join(roots[1],'renamed.mp3'))
  ff('-f','lavfi','-i','sine=frequency=880:duration=4',path.join(roots[1],'different.flac'))
  fs.symlinkSync(roots[1],path.join(album,'skip'))
  await scan(roots[0],':memory:')
  const status = {done:0}
  await scanHealth(active(),roots,true,status,new AbortController().signal)
  const {rows,recoverable,volumes} = status.report
  assert.equal(volumes.length,2)
  assert.equal(rows.length,4)
  assert.equal(recoverable,before.length)
  assert.equal(rows.filter(r=>r.matches.includes('Identical bytes')).length,2)
  assert.equal(rows.filter(r=>r.matches.includes('Acoustic')).length,3)
  assert.equal(rows.find(r=>r.path===song).recommendation,'Prefer lossless')
  assert.equal(rows.find(r=>r.path.endsWith('different.flac')).group,undefined)
  assert.equal(active().rows.length,0)
  assert.deepEqual(fs.readFileSync(song),before)
  assert.equal(active().db.prepare('select count(*) as n from health_cache where fingerprint is not null').get().n,4)
  await scanHealth(active(),roots,false,status,new AbortController().signal)
  assert.equal(status.report.rows.filter(r=>r.matches.includes('Acoustic')).length,0)
  await assert.rejects(scanHealth(active(),roots,true,status,AbortSignal.abort()),/abort/i)
})

test('artist and album links encode searches independently without exposing paths',()=>{
  const {MusicLink} = require('../src/ui/MusicLink')
  const artist = 'Ария & AC/DC'
  const link = album=>renderToStaticMarkup(createElement(MusicLink,{artist,album}))
  assert.ok(link().includes(encodeURIComponent(artist+' music artist')))
  assert.ok(link('Live #1').includes(encodeURIComponent(artist+' Live #1 album')))
  assert.match(link(),/rel="noopener noreferrer"/)
})
