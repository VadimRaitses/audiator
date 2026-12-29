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

const {mergedNotes,updateChangelog} = require('../desktop/prepare-release.cjs')

test('release preparation includes only merged PRs on the selected branch in the commit range',()=>{
  const pr={number:2,title:'Fix playback',merged_at:'today',merge_commit_sha:'new',base:{ref:'master'},
    html_url:'https://github.com/example/app/pull/2',body:'## Release notes\r\n- Seek by dragging.\r\n## Verification\r\nPrivate detail'}
  const notes=mergedNotes([pr,pr,{...pr,number:3,body:'## Changes\n- Add health checks.'},
    {...pr,number:4,body:'## Release notes\n<!-- placeholder -->'},
    {...pr,number:5,merged_at:null},{...pr,number:6,merge_commit_sha:'old'},
    {...pr,number:7,base:{ref:'other'}}],new Set(['new']),'master')
  assert.equal(notes.match(/\[#2\]/g).length,1)
  assert.match(notes,/Seek by dragging/)
  assert.match(notes,/Add health checks/)
  assert.match(notes,/\[#4\]/)
  assert.doesNotMatch(notes,/Private detail|placeholder|\[#[567]\]/)
})

test('release prep retains written notes and history and replaces generated entries on retry',()=>{
  const initial='# Changelog\n\n## Unreleased\n\nPending\n\n## 0.3.1\n\nManual text\n\n## 0.3.0\n\nOld\n'
  const next=updateChangelog(initial,'0.3.1','- First')
  assert.equal(updateChangelog(next,'0.3.1','- First'),next)
  const revised=updateChangelog(next,'0.3.1','- Second')
  assert.match(releaseNotes(revised,'v0.3.1'),/Pending[\s\S]*Manual text[\s\S]*Second/)
  assert.doesNotMatch(revised,/First/)
  assert.equal(releaseNotes(revised,'v0.3.0'),'Old')
  const future=updateChangelog(revised,'0.4.0','- Future')
  assert.match(releaseNotes(future,'v0.4.0'),/Future/)
  assert.throws(()=>updateChangelog(future,'0.3.0','- Overwrite'))
  assert.throws(()=>updateChangelog(next,'0.3.2',''))
})
