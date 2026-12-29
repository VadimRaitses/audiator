const test = require('node:test')
const assert = require('node:assert/strict')
const {releaseNotes} = require('../desktop/release-notes.cjs')

test('release notes include only the exact version and its subsections',()=>{
  const input = '## Unreleased\r\nNext\r\n## 0.3.0\r\n### Added\r\nMusic\r\n## 0.2.0\r\nOld'
  assert.equal(releaseNotes(input,'v0.3.0'),'### Added\nMusic')
})

test('invalid tags and missing, empty or duplicate entries fail',()=>{
  for (const text of ['## 0.3.01\nOther','## 0.3.0\n\n## 0.2.0\nOld','## 0.3.0\nA\n## 0.3.0\nB'])
    assert.throws(()=>releaseNotes(text,'v0.3.0'))
  assert.throws(()=>releaseNotes('## 0.3.0\nMusic','0.3.0'))
})
