const test=require('node:test')
const assert=require('node:assert/strict')
const {Server}=require('node:http')
const fs=require('node:fs')
const path=require('node:path')

test('Collections list route works before any library is selected',async t=>{
  const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'collections-route-'))
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
  process.env.AUDIATOR_DATA_DIR=dir
  process.env.AUDIATOR_DESKTOP='1'
  t.mock.method(console,'log',()=>{})
  t.mock.method(Server.prototype,'listen',function(port,host,ready){
    this.address=()=>({port:12345})
    ready()
    return this
  })
  const server=require('../src/server/http').start()
  const request=server.listeners('request')[0]
  const host='127.0.0.1:12345'
  const page=fs.readFileSync('src/ui/index.html','utf8')
  t.mock.method(require('node:fs/promises'),'readFile',async()=>page)
  const res={setHeader(){},end(body){return body}}
  const html=await request({method:'GET',url:'/',headers:{host}},res)
  const token=html.match(/name="token" content="([^"]+)"/)[1]
  const req={method:'POST',url:'/collections',headers:{host,origin:'http://'+host,'x-token':token},
    setEncoding(){return [JSON.stringify({action:{kind:'list'}})]}}
  assert.deepEqual(JSON.parse(await request(req,res)),{libraries:[]})
})

test('Collections explains how to restart an older service',async t=>{
  global.document={querySelector:()=>({content:'test'})}
  t.after(()=>{delete global.document})
  t.mock.method(global,'fetch',async()=>({ok:true,json:async()=>({error:'Unknown endpoint'})}))
  await assert.rejects(require('../src/ui/api').api.collections({kind:'list'}),/make start/)
})
