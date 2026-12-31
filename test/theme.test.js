const test = require('node:test')
const assert = require('node:assert/strict')
const {cssName,decodeCustom,defaultTheme,presets,readCookie,resolveTheme,roles,themeErrors} = require('../src/ui/theme')

test('all bundled schemes provide 32 semantic CSS roles with readable application pairs',()=>{
  assert.equal(presets.length,13)
  assert.equal(roles.length,32)
  assert.equal(new Set(roles.map(cssName)).size,32)
  for (const theme of presets) {
    assert.deepEqual(Object.keys(theme.colors).sort(),[...roles].sort(),theme.id)
    assert.deepEqual(themeErrors(theme.colors),[],theme.id)
  }
})

test('old theme cookies and platform appearance resolve without rewriting the preference',()=>{
  assert.equal(defaultTheme,'reference')
  assert.equal(resolveTheme('','',true).id,'reference')
  assert.equal(resolveTheme('invalid','',false).id,'reference')
  assert.equal(resolveTheme('dark','',false).mode,'dark')
  assert.equal(resolveTheme('light','',true).mode,'light')
  assert.equal(resolveTheme('system','',true).mode,'dark')
  assert.equal(resolveTheme('system','',false).mode,'light')
  assert.equal(resolveTheme('system','',false).id,'system')
  assert.equal(readCookie('another_theme=a; audiator_theme=studio-vault','audiator_theme'),'studio-vault')
})

test('custom preference round trips allowed roles and rejects malformed or unreadable values',()=>{
  const data={version:1,base:'reference',overrides:{overlay:'#01020399'}}
  const encode = overrides=>encodeURIComponent(JSON.stringify({...data,overrides}))
  const value=encode(data.overrides)
  assert.deepEqual(decodeCustom(value)?.data,data)
  assert.equal(resolveTheme('custom','audiator_custom_theme='+value,false).colors.overlay,'#01020399')
  for (const invalid of [
    '%E0%A4%A','%20'.repeat(601),encode({accent:'url(/asset)'}),
    encode({accent:'#000000'}),encode({text:'#FFFFFF80'}),
    encode({overlay:'#000000'}),encode({unknown:'#FFFFFF'}),
    encode(JSON.parse('{"__proto__":"#000000"}')),
    encodeURIComponent(JSON.stringify({...data,base:'custom'})),
    encodeURIComponent(JSON.stringify({...data,version:2})),
    encodeURIComponent(JSON.stringify({version:1,base:'reference'}))
  ]) {
    assert.equal(decodeCustom(invalid),undefined)
    assert.equal(resolveTheme('custom','audiator_custom_theme='+invalid,false).id,'reference')
  }
})
