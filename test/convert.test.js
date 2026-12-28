const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {scan,active,syncFolder} = require('../src/server/library')
const {listOther,convertFile} = require('../src/server/convert')

test('non-MP3 review excludes artwork, hidden files, links and filename collisions from conversion',async t=>{
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'other-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  for(const name of ['cover.jpg','music.mpc','music.mp3','.hidden.ogg','album.zip','audio.OGG'])
    fs.writeFileSync(path.join(dir,name),'test')
  fs.symlinkSync(path.join(dir,'audio.OGG'),path.join(dir,'link.ogg'))
  const library = await scan(dir,':memory:')
  assert.deepEqual(library.otherFolders,[['',4,2]])
  const files = await listOther('')
  assert.equal(files.length,4)
  assert.deepEqual(files.filter(f=>f.id).map(f=>f.name),['audio.OGG'])
  await assert.rejects(listOther('..'),/Unknown/)
  const id = files.find(f=>f.id).id
  active().readOnly = true
  await assert.rejects(convertFile(id,true),/read-only/)
  active().readOnly = false
  fs.appendFileSync(path.join(dir,'audio.OGG'),'changed')
  await assert.rejects(convertFile(id,true),/changed/)
  assert.equal(fs.readFileSync(path.join(dir,'music.mp3'),'utf8'),'test')
})

test('convert verifies audio, retains originals by default and removes only confirmed sources',async t=>{
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'convert-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const file = name=>path.join(dir,name)
  try {
    execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','sine=duration=1','-metadata','artist=Example',file('keep.flac')])
  } catch(e) { if(e.code==='ENOENT') return t.skip('requires FFmpeg'); throw e }
  fs.copyFileSync(file('keep.flac'),file('replace.flac'))
  fs.copyFileSync(file('keep.flac'),file('collision.flac'))
  fs.writeFileSync(file('bad.mpc'),'invalid')
  await scan(dir,':memory:')
  const entries = await listOther('')
  const id = name=>entries.find(f=>f.name===name).id
  assert.equal((await convertFile(id('keep.flac'),false)).removed,false)
  assert.equal((await convertFile(id('replace.flac'),true)).removed,true)
  await assert.rejects(convertFile(id('bad.mpc'),true))
  fs.writeFileSync(file('collision.mp3'),'original')
  await assert.rejects(convertFile(id('collision.flac'),true))
  assert.equal(fs.readFileSync(file('collision.mp3'),'utf8'),'original')
  assert.ok(fs.existsSync(file('collision.flac')))
  assert.ok(fs.existsSync(file('bad.mpc')))
  assert.ok(fs.existsSync(file('keep.flac')))
  assert.ok(!fs.existsSync(file('replace.flac')))
  assert.ok(!fs.readdirSync(dir).some(name=>name.startsWith('.audiator-')))
  const result = await syncFolder('')
  assert.deepEqual(result.rows.filter(row=>row.artist==='Example').map(row=>row.name).sort(),
    ['collision.flac','keep.flac','keep.mp3','replace.mp3'])
})

test('inventory marks nested audio and other files without loading MP3s',async t=>{
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'inventory-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  fs.mkdirSync(path.join(dir,'Band','Album'),{recursive:true})
  fs.writeFileSync(path.join(dir,'Band','cover.jpg'),'image')
  fs.writeFileSync(path.join(dir,'Band','Album','song.mpc'),'audio')
  fs.writeFileSync(path.join(dir,'Band','Album','song2.mp3'),'unloaded')
  await scan(dir,':memory:')
  const {library} = await require('../src/server/library').findOtherFolders()
  assert.deepEqual(library.loaded,[''])
  assert.deepEqual(library.otherFolders,[['Band',1,0],['Band/Album',1,1]])
  assert.equal((await listOther('Band/Album'))[0].output,'song.mp3')
})

test('review dialog defaults to keeping originals and lists skipped files',()=>{
  const {createElement}=require('react')
  const {renderToStaticMarkup}=require('react-dom/server')
  const {ConversionDialog}=require('../src/ui/ConversionDialog')
  const files=[{id:'one',name:'sample.mpc',output:'sample.mp3'},{name:'cover.jpg',reason:'Unsupported'}]
  const render = readOnly=>renderToStaticMarkup(createElement(ConversionDialog,{files,folder:'Band',readOnly}))
  assert.match(render(false),/sample.mp3/)
  assert.match(render(false),/cover.jpg/)
  assert.match(render(false),/Convert 1 file/)
  assert.doesNotMatch(render(true),/Replace originals/)
})

test('folder and selected conversion preserve originals and produce 320 kbps MP3s beside sources',async t=>{
  const dir = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'high-rate-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const band = path.join(dir,'Band')
  fs.mkdirSync(path.join(band,'Album'),{recursive:true})
  const source = path.join(band,'Album','one.flac')
  try {
    execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','sine=duration=1',source])
  } catch(e) { if(e.code==='ENOENT') return t.skip('requires FFmpeg'); throw e }
  for (const file of ['two.flac','three.flac','exists.flac']) fs.copyFileSync(source,path.join(band,file))
  fs.copyFileSync(source,path.join(dir,'outside.flac'))
  fs.writeFileSync(path.join(band,'exists.MP3'),'original')
  fs.symlinkSync(dir,path.join(band,'link'))
  await scan(dir,':memory:')
  const folder = await listOther('Band','folder')
  assert.deepEqual(folder.filter(f=>f.id).map(f=>f.name).sort(),['Album/one.flac','three.flac','two.flac'])
  assert.match(folder.find(f=>f.name==='exists.flac').reason,/already exists/)
  const {rows} = await syncFolder('Band')
  const ids = rows.filter(row=>/one\.flac|two\.flac/.test(row.name)).map(row=>row.id)
  const selected = await listOther('Band','selected',ids)
  assert.deepEqual(selected.map(f=>f.name).sort(),['Album/one.flac','two.flac'])
  for (const item of selected) {
    assert.equal((await convertFile(item.id,false)).removed,false)
    assert.ok(fs.existsSync(path.join(band,item.name)))
    const bitrate = execFileSync('ffprobe',['-v','error','-select_streams','a:0','-show_entries',
      'stream=bit_rate','-of','csv=p=0',path.join(band,item.output)],{encoding:'utf8'})
    assert.equal(Number(bitrate.trim()),320000)
  }
  assert.equal(fs.readFileSync(path.join(band,'exists.MP3'),'utf8'),'original')
  assert.ok(!fs.existsSync(path.join(band,'three.mp3')))
  assert.ok(!fs.existsSync(path.join(dir,'outside.mp3')))
})
