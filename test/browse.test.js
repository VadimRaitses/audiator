const test = require('node:test')
const assert = require('node:assert/strict')
const {buildTree,browse} = require('../src/ui/browse')
const {restore,remember,defaults,visibleTracks} = require('../src/ui/session')
const a = {name:'Music/Live/a.mp3',artist:'Zed',album:'One',genres:['Jazz','Pop'],genre:'Jazz, Pop'}
const b = {name:'Music/b.mp3',artist:'Ada',genres:['Rock'],genre:'Rock'}
test('folder scope includes descendants without synthetic metadata branches',()=>{
  const music = [...buildTree([a,b]).children.values()][0]
  assert.deepEqual(music.items,[a,b])
  const live = [...music.children.values()][0]
  assert.equal(music.children.size,1)
  assert.equal(live.children.size,0)
  assert.deepEqual(visibleTracks(buildTree([a,b]),{...defaults,album:'One'}),[a])
})
test('only folders with known subfolders have expansion controls',()=>{
  const {createElement} = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const {FolderTree} = require('../src/ui/FolderTree')
  const root = buildTree([a,b],[['Music',true],['Music/Live',true],['Empty',false]])
  const html = renderToStaticMarkup(createElement(FolderTree,{
    root,loaded:['Music','Music/Live'],branch:[],updatedFolders:[]
  }))
  assert.equal(html.match(/aria-expanded/g).length,1)
  assert.match(html,/Collapse Music/)
  assert.match(html,/Sync Music\/Live/)
  assert.match(html,/Sync entire library/)
  assert.match(html,/Live/)
  assert.match(html,/Empty/)
  assert.doesNotMatch(html,/>Zed<|Unknown album|Artist ·|Album ·/)
})
test('discography searches use shared artists or individual folder names and skip the root',()=>{
  const {createElement} = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const {FolderTree} = require('../src/ui/FolderTree')
  const root = buildTree([{...a,artist:'AC/DC & Friends'},b],[['Music',true],['Music/Empty',false]])
  const html = renderToStaticMarkup(createElement(FolderTree,{
    root,loaded:['Music'],branch:[],updatedFolders:[]
  }))
  assert.equal(html.match(/class="sync-folder discography"/g).length,3)
  for (const name of ['Music','Empty','AC/DC & Friends']) {
    assert.ok(html.includes('href="https://www.google.com/search?q='+encodeURIComponent(name+' discography')+'"'))
  }
})
test('combines artist and individual genres and sorts both ways',()=>{
  assert.deepEqual(browse([a,b],'Zed','Pop','name'),[a])
  assert.deepEqual(browse([a,b],'Ada','Pop','name'),[])
  assert.deepEqual(browse([a,b],'','','artist'),[b,a])
  assert.deepEqual(browse([a,b],'','','genre-desc'),[b,a])
})
test('restored folders appear before their tracks load',()=>{
  const root=buildTree([], [['Music',true],['Music/Live',false]])
  const music=[...root.children.values()][0]
  assert.equal(music.open,true)
  assert.equal([...music.children.values()][0].relative,'Music/Live')
  assert.deepEqual(music.items,[])
})

test('refresh keeps selected tracks and drafts in the same session',()=>{
  const data = new Map()
  const storage = {getItem:key=>data.get(key),setItem:(key,value)=>data.set(key,value)}
  const selection = {...defaults,ids:['one'],draft:{album:'My draft'},genre:'Jazz'}
  remember('drive',selection,storage)
  assert.deepEqual(restore('drive',storage),selection)
  assert.deepEqual(visibleTracks(buildTree([a,b]),selection),[a])
  assert.deepEqual(restore('other',storage),defaults)
})

test('React renders the library and editable suggestions',()=>{
  const {createElement} = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const {App} = require('../src/ui/App')
  const {TagEditor} = require('../src/ui/TagEditor')
  assert.match(renderToStaticMarkup(createElement(App)),/Choose folder or USB drive/)
  const editor = renderToStaticMarkup(createElement(TagEditor,{
    rows:[a],count:1,draft:{album:'Draft'},suggestions:{artist:['Zed'],album:['One'],genre:['Jazz']}
  }))
  for (const value of ['Zed','One','Jazz','Draft']) assert.ok(editor.includes(value))
})

test('album review ignores missing tags and never submits untouched fields',()=>{
  const {sharedMetadata,pendingEdits} = require('../src/ui/metadata')
  const rows = [a,{...a,artist:undefined,album:null,genre:'Rock'}]
  assert.deepEqual(sharedMetadata(rows),{artist:'Zed',album:'One'})
  assert.deepEqual(sharedMetadata([]),{})
  assert.deepEqual(pendingEdits({},rows),{})
  assert.deepEqual(pendingEdits({genre:'Soul',album:' ',artist:'Zed'},rows),{genre:'Soul',artist:'Zed'})
  assert.deepEqual(pendingEdits({album:'One'},[a]),{})
})

test('folder changes isolate manual drafts and restore them on return',()=>{
  const {navigate} = require('../src/ui/session')
  const album = {...defaults,branch:['album'],draft:{artist:'Draft'}}
  const next = navigate(album,{branch:['other']})
  assert.deepEqual(next.draft,{})
  assert.deepEqual(navigate(next,{branch:['album']}).draft,album.draft)
})

test('USB guide shows macOS commands with device-specific copying disabled initially',()=>{
  const {createElement} = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const {UsbGuide} = require('../src/ui/UsbGuide')
  const html = renderToStaticMarkup(createElement(UsbGuide))
  assert.match(html,/diskutil list external/)
  assert.match(html,/fieldset disabled/)
  assert.match(html,/diskutil info .*Read-Only/)
  assert.match(html,/diskutil unmount \/dev\/disk7/)
  assert.match(html,/diskutil mount -mountOptions rw \/dev\/disk7/)
})

test('errors render in a dismissible dialog with a single OK button',()=>{
  const {createElement} = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const {ErrorDialog} = require('../src/ui/ErrorDialog')
  const html = renderToStaticMarkup(createElement(ErrorDialog,{message:'0 saved.\nTrack failed',dismiss(){}}))
  assert.match(html,/<dialog .*role="alertdialog"/)
  assert.match(html,/0 saved\.\nTrack failed/)
  assert.match(html,/<form method="dialog"><button[^>]*>OK<\/button>/)
})

test('appearance exposes a keyboard-accessible dialog trigger',()=>{
  const {createElement} = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const {ThemePicker} = require('../src/ui/ThemePicker')
  const html = renderToStaticMarkup(createElement(ThemePicker))
  assert.match(html,/<button type="button" aria-haspopup="dialog">Appearance<\/button>/)
})

test('ID3v1 selections offer standard genres and block unsupported drafts',()=>{
  const {createElement} = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const {TagEditor} = require('../src/ui/TagEditor')
  const render = genre=>renderToStaticMarkup(createElement(TagEditor,{
    rows:[a,{...b,legacy:true}],count:2,draft:{genre}
  }))
  assert.match(render('hard rock'),/selected="">Hard Rock/)
  assert.match(render('Custom'),/Choose a listed genre/)
  assert.match(render('Custom'),/<button disabled="">Review changes/)
})

test('the shared shell renders all workspaces and owns a single player outside the scrolling content',()=>{
  const {createElement} = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const {App} = require('../src/ui/App')
  const html = renderToStaticMarkup(createElement(App))
  assert.equal(html.match(/<h1>Music library<\/h1>/g).length,1)
  assert.equal(html.match(/aria-label="Track player"/g).length,1)
  assert.match(html,/class="shell-content".*class="split-body".*<\/fieldset><div class="shell-playback">/)
  for (const label of ['Music library','Playlists','Library health','Tag cleanup','Audio Analysis','Duplicates','Collections','Devices &amp; USB'])
    assert.ok(html.includes('aria-label="'+label+'"'))
})

test('row actions target the hovered track independently of the checked track',()=>{
  const {createElement} = require('react')
  const {renderToStaticMarkup} = require('react-dom/server')
  const {TrackTable,filenameTitle} = require('../src/ui/TrackTable')
  const name = 'ARIA/12-Химера(2000)/Вампир.MP3'
  assert.equal(filenameTitle(name),'Вампир')
  assert.equal(filenameTitle('folder/01 - Song.v2.mp3'),'01 - Song.v2')
  const html = renderToStaticMarkup(createElement(TrackTable,{
    rows:[{id:'a',name},{id:'b',name:'other.mp3'},{name:'broken.mp3',error:'Unreadable'}],
    ids:['b'],readOnly:false
  }))
  assert.ok(html.includes('Use filename as title for '+name))
  assert.ok(html.includes('Delete '+name))
  assert.ok(html.includes('Try fix: broken.mp3'))
  assert.ok(html.includes('Try fix: '+name))
  assert.ok(!html.includes('Delete broken.mp3'))
})
