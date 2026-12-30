const test=require('node:test')
const assert=require('node:assert/strict')
const {genreQuery}=require('../src/ui/GenreLookup')
const {genreSearch,genreLookup}=require('../src/server/genre-search')

test('genre search prefers edits and shared tags, then folder names',()=>{
  assert.deepEqual(genreQuery('Band/Home',[],{}),{artist:'Band',album:'Home'})
  assert.deepEqual(genreQuery('Music/Band',[],{},true),{artist:'Band',album:''})
  assert.deepEqual(genreQuery('Band/Home',[{artist:'Old',album:'Live'}],{artist:'New'}),{artist:'New',album:'Live'})
})

test('MusicBrainz offers distinct matches and caches ranked genre results',async t=>{
  const urls=[]
  const id='11111111-2222-3333-4444-555555555555'
  t.mock.method(global,'fetch',async url=>{
    urls.push(new URL(url))
    return {ok:true,json:async()=>urls.length===1?{'release-groups':[
      {id,title:'Home','artist-credit':[{name:'Band'}]},
      {id:id.replace('111','222'),title:'Home',disambiguation:'Live'}
    ]}:{genres:[{count:1,name:'metal'},{count:4,name:'rock'},{count:0,name:'bad'}]}}
  })
  const matches=await genreSearch('Band','Home')
  assert.equal(matches.length,2)
  assert.equal(matches[0].label,'Band · Home')
  assert.equal(urls[0].searchParams.get('query'),'artist:"Band" AND releasegroup:"Home"')
  for(let i=0;i<2;i++) assert.deepEqual(await genreLookup(matches[0].type,id),['rock','metal'])
  assert.equal(urls[1].searchParams.get('inc'),'genres')
  await assert.rejects(genreLookup('artist','../invalid'))
  await assert.rejects(genreSearch(' ','Home'))
  assert.equal(urls.length,2)
})

test('genre search and lookup explain how to recover from an outdated service', async t=>{
  global.document={querySelector:()=>({content:'test'})}
  t.after(()=>{delete global.document})
  t.mock.method(global,'fetch',async()=>({ok:true,json:async()=>({error:'Unknown endpoint'})}))
  const {api}=require('../src/ui/api')
  await assert.rejects(api.genreSearch('session','Artist',''),/make start/)
  await assert.rejects(api.genreSearch('session','Artist','Album'),/make start/)
  await assert.rejects(api.genreLookup('session',{type:'artist',id:'id'}),/make start/)
})
