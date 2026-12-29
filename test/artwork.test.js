const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {execFileSync} = require('node:child_process')
const {scan,active} = require('../src/server/library')
const {saveCover,picture,artwork} = require('../src/server/artwork')
const {searchCovers,onlinePicture} = require('../src/server/cover-search')

test('cover writes only beside a registered track, checks replacements and preserves audio',async t=>{
  const root = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'album-art-'))
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}))
  const song = path.join(root,'song.mp3')
  const frame = Buffer.alloc(417)
  frame.set([255,251,144,0])
  const audio = Buffer.concat([frame,frame,frame,frame])
  fs.writeFileSync(song,audio)
  const {rows:[{id}]} = await scan(root,':memory:')
  let jpg
  try { jpg=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=blue:s=32x32','-frames:v','1','-f','mjpeg','-']) }
  catch(e) {if(e.code==='ENOENT') return t.skip('requires ffmpeg'); throw e}
  const url = 'data:image/jpeg;base64,'+jpg.toString('base64')
  await assert.rejects(saveCover(id,null,'bad'))
  await assert.rejects(picture(id,'../other.jpg'))
  await saveCover(id,null,url)
  assert.deepEqual((await picture(id)).bytes,jpg)
  assert.equal((await artwork(id)).cover,'cover.jpg')
  await assert.rejects(saveCover(id,null,url),/changed/)
  const {version} = await artwork(id)
  await saveCover(id,version,url)
  active().readOnly=true
  await assert.rejects(saveCover(id,version,url),/read-only/)
  assert.deepEqual(fs.readFileSync(song),audio)
})

test('online cover search restricts redirects to the archive',async t=>{
  const id='12345678-1234-1234-1234-123456789abc'
  const mock = t.mock.method(global,'fetch',async()=>Response.json({'release-groups':[{id,title:'Demo'}]}))
  assert.equal((await searchCovers('Demo'))[0].title,'Demo')
  mock.mock.mockImplementation(async()=>Response.redirect('https://example.org/image.jpg'))
  await assert.rejects(onlinePicture(id),/Unknown artwork host/)
})
