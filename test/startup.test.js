const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const {DatabaseSync} = require('node:sqlite')
const {restoreLibrary} = require('../src/server/library')

test('startup skips disconnected roots and refresh reuses the session',async t=>{
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'startup-')))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const dbPath = path.join(dir,'library.sqlite')
  assert.equal(await restoreLibrary(dbPath),null)
  const db = new DatabaseSync(dbPath)
  db.exec('CREATE TABLE trees (root TEXT PRIMARY KEY, state TEXT NOT NULL)')
  assert.equal(await restoreLibrary(dbPath),null)
  const root = path.join(dir,'USB')
  const add = db.prepare('INSERT INTO trees VALUES (?,?)')
  add.run(root,JSON.stringify([['Music',true]]))
  const other = path.join(dir,'Other')
  add.run(other,'[]')
  assert.deepEqual(await restoreLibrary(dbPath),{knownRoots:[other,root]})
  await assert.rejects(restoreLibrary(dbPath,dir),/Unknown library/)
  await assert.rejects(restoreLibrary(dbPath,other),/unavailable/)
  fs.mkdirSync(path.join(root,'Music'),{recursive:true})
  db.close()
  const first = await restoreLibrary(dbPath)
  assert.equal(first.root,root)
  assert.deepEqual(first.folders,[['Music',true]])
  assert.deepEqual(first.loaded,[''])
  assert.equal((await restoreLibrary(dbPath)).session,first.session)
})

test('browser restore accepts a disconnected library after a busy response',async t=>{
  const {api} = require('../src/ui/api')
  const replies = [{busy:true},null]
  const original = global.document
  global.document = {querySelector:()=>({content:'test'})}
  t.after(()=>{ if (original===undefined) delete global.document; else global.document=original })
  t.mock.method(global,'fetch',async()=>({ok:true,json:async()=>replies.shift()}))
  assert.equal(await api.restore(),null)
  assert.equal(replies.length,0)
})

test('fresh services reopen the latest successful choice and fall back when disconnected',async t=>{
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'recent-')))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  const db=path.join(dir,'library.sqlite')
  const first=path.join(dir,'First')
  const second=path.join(dir,'Second')
  fs.mkdirSync(first)
  fs.mkdirSync(second)
  const {scan,knownLibraries}=require('../src/server/library')
  await scan(first,db)
  await scan(second,db)
  await scan(first,db)
  assert.deepEqual(knownLibraries(db),[first,second])
  const restart=()=>JSON.parse(require('node:child_process').execFileSync(process.execPath,
    ['--import','tsx','-e',`require('./src/server/library').restoreLibrary(process.argv[1]).then(data=>console.log(JSON.stringify(data)))`,db],
    {encoding:'utf8'}))
  assert.equal(restart().root,first)
  fs.renameSync(first,first+'-offline')
  assert.equal(restart().root,second)
  fs.renameSync(second,second+'-offline')
  assert.deepEqual(restart(),{knownRoots:[second,first]})
  fs.renameSync(first+'-offline',first)
  assert.equal(restart().root,first)
})

test('library picker lists saved paths and provides a manual chooser',()=>{
  const {LibraryPicker}=require('../src/ui/LibraryPicker')
  const html=require('react-dom/server').renderToStaticMarkup(require('react').createElement(LibraryPicker,{
    roots:['/Volumes/MUSIC_VAD','/Volumes/EOS_DIGITAL'],busy:false
  }))
  assert.match(html,/MUSIC_VAD.*EOS_DIGITAL.*Choose another folder or drive/)
})
