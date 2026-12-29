const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const {libraryPath} = require('../src/server/platform')

test('library paths use consistent folder keys across platforms',()=>{
  assert.equal(libraryPath('D:\\','D:\\Band\\Album\\Track.mp3',path.win32),'Band/Album/Track.mp3')
  assert.equal(libraryPath('/Volumes/Music','/Volumes/Music/Band/Album/Track.mp3',path.posix),'Band/Album/Track.mp3')
})

test('desktop server reports a loopback URL without opening a browser',t=>{
  const {Server} = require('node:http')
  const child = require('node:child_process')
  const exec = t.mock.method(child,'execFile',()=>{throw Error('Unexpected external launcher')})
  const log = t.mock.method(console,'log',()=>{})
  t.mock.method(Server.prototype,'listen',function(port,host,ready){
    assert.equal(host,'127.0.0.1')
    assert.equal(port,0)
    this.address = ()=>({port:12345})
    ready()
    return this
  })
  const previous = process.env.AUDIATOR_DESKTOP
  t.after(()=>{
    if (previous===undefined) delete process.env.AUDIATOR_DESKTOP
    else process.env.AUDIATOR_DESKTOP = previous
  })
  process.env.AUDIATOR_DESKTOP = '1'
  require('../src/server/http').start()
  assert.deepEqual(log.mock.calls[0].arguments,['http://127.0.0.1:12345'])
  assert.equal(exec.mock.callCount(),0)
})
