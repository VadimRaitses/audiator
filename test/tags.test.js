const test = require('node:test')
const assert = require('node:assert/strict')
const {edit} = require('../src/server/tags')

test('uses existing padding and preserves unrelated frames', () => {
  const tag = Buffer.alloc(110)
  tag.write('ID3')
  tag[3] = 3
  tag[9] = 100
  const first = edit(tag,{album:'Album',artist:'Old'})
  const second = edit(first,{artist:'New'})
  assert.ok(second.includes(Buffer.from('Album')))
  assert.ok(!second.includes(Buffer.from('Old')))
  assert.equal(second.length,tag.length)
  assert.deepEqual(second.subarray(0,10),tag.subarray(0,10))
})
test('rejects unsupported tags and malformed audio', () => {
  for (const input of ['ID3\x02','invalid']) assert.throws(()=>edit(Buffer.from(input),{genre:'Rock'}))
})
