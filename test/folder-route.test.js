const test = require('node:test')
const assert = require('node:assert/strict')
const {Server} = require('node:http')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const {api} = require('../src/ui/api')
const {scan,active} = require('../src/server/library')

test('loaded folder toggles use the tree-only route without rereading the folder',async t=>{
  const temp = await fs.mkdtemp(path.join(os.tmpdir(),'audiator-folder-route-'))
  t.after(()=>fs.rm(temp,{recursive:true,force:true}))
  const root = path.join(temp,'Music')
  await fs.mkdir(path.join(root,'Album','Disc 1'),{recursive:true})
  const {session} = await scan(root,':memory:')

  const previousDesktop = process.env.AUDIATOR_DESKTOP
  process.env.AUDIATOR_DESKTOP = '1'
  t.after(()=>{
    if (previousDesktop===undefined) delete process.env.AUDIATOR_DESKTOP
    else process.env.AUDIATOR_DESKTOP = previousDesktop
  })
  t.mock.method(console,'log',()=>{})
  const host = '127.0.0.1:12345'
  t.mock.method(Server.prototype,'listen',function(port,address,ready){
    this.address = ()=>({port:12345})
    ready()
    return this
  })
  const server = require('../src/server/http').start()
  const request = server.listeners('request')[0]
  const page = await fs.readFile('src/ui/index.html','utf8')
  t.mock.method(fs,'readFile',async()=>page)
  const res = {setHeader(){},end(body){return body}}
  const html = await request({method:'GET',url:'/',headers:{host}},res)
  const token = html.match(/name="token" content="([^"]+)"/)[1]
  const previousDocument = global.document
  global.document = {querySelector:()=>({content:token})}
  t.after(()=>{
    if (previousDocument===undefined) delete global.document
    else global.document = previousDocument
  })
  t.mock.method(global,'fetch',async(url,options)=>({
    ok:true,
    json:async()=>{
      let body
      await request({
        method:options.method,url,headers:{host,origin:'http://'+host,'x-token':options.headers['X-Token']},
        setEncoding(){return [options.body]}
      },{...res,end(value){body = value}})
      return JSON.parse(body)
    }
  }))

  const opened = await api.folder(session,'Album',true)
  assert.deepEqual(opened.folders,[['Album',true],['Album/Disc 1',false]])
  const directoryRead = t.mock.method(fs,'readdir')
  assert.deepEqual(await api.folderTree(session,'Album',false),{folders:[['Album',false],['Album/Disc 1',false]]})
  assert.deepEqual(await api.folderTree(session,'Album',true),{folders:opened.folders})
  assert.ok(active().loaded.has('Album'))
  assert.equal(directoryRead.mock.callCount(),0)
})
