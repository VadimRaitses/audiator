import {useEffect,useMemo,useState} from 'react'
import type {CollectionInfo,CollectionResult,CollectionTrack,Playlist,PlaylistAction} from '../model'
import {api} from './api'
import {compareCollections,foldText,missingGroups,type Difference} from './compareCollections'
import {download} from './Playlists'
import {SmartPlaylistEditor} from './SmartPlaylistEditor'

type Props={active:string,report:(message:string)=>void,onLists:(root:string,lists:Playlist[])=>void}
const bytes=(n:number)=>n>=1e9?(n/1e9).toFixed(2)+' GB':(n/1e6).toFixed(1)+' MB'
const quality=(t:CollectionTrack)=>[t.name.split('.').pop()?.toUpperCase(),t.lossless?'Lossless':t.bitrate?Math.round(t.bitrate/1000)+' kbps':'',t.bytes && bytes(t.bytes)].filter(Boolean).join(' · ')
const title=(t:CollectionTrack)=>t.title || t.name.split('/').pop()
const matches=(t:CollectionTrack,q:string)=>!q || foldText([t.name,t.title,t.artist,t.album,t.genre].join(' ')).includes(q)
export function Collections({active,report,onLists}:Props) {
  const [libraries,setLibraries]=useState<CollectionInfo[]>([])
  const [source,setSource]=useState('')
  const [target,setTarget]=useState('')
  const [progress,setProgress]=useState<CollectionResult['progress']>()
  const [revision,reload]=useState(0)
  const [live,setLive]=useState<CollectionTrack[]>([])
  const [ready,setReady]=useState(false)
  const [failure,setFailure]=useState('')
  const [busy,setBusy]=useState(false)
  const running=progress?.running
  function fail(e:unknown) {if ((e as Error).message!=='Folder selection cancelled') report((e as Error).message)}
  async function run(task:()=>Promise<void>) {
    setBusy(true)
    try {await task()} catch(e){fail(e)} finally {setBusy(false)}
  }
  useEffect(()=>{
    let closed=false
    setFailure('')
    api.collections({kind:'list'}).then(r=>{
      if (closed) return
      const all=r.libraries || []
      setLibraries(all)
      setSource(old=>[old,r.pair?.source,active].find(p=>all.some(l=>l.root===p)) || all[0]?.root || '')
      setTarget(old=>[old,!ready && r.pair?.target].find(p=>typeof p==='string' && all.some(l=>l.root===p)) || '')
      setProgress(r.progress)
      setReady(true)
    }).catch(e=>{if (!closed) setFailure(e.message)})
    return ()=>{closed=true}
  },[revision])
  useEffect(()=>{
    setLive([])
    if (!running) return
    let offset=0
    let closed=false
    let timer:ReturnType<typeof setTimeout>
    async function poll(){
      try {
        const r=await api.collections({kind:'progress',offset})
        if (closed) return
        setProgress(r.progress)
        if (r.rows?.length) {
          offset+=r.rows.length
          setLive(old=>old.concat(r.rows!))
        }
        if (r.progress?.running) timer=setTimeout(poll,1000)
        else reload(v=>v+1)
      } catch(e){if (!closed) fail(e)}
    }
    timer=setTimeout(poll,500)
    return ()=>{closed=true;clearTimeout(timer)}
  },[running])
  useEffect(()=>{
    if (!ready || !source) return
    void api.collections({kind:'remember',source,target}).catch(fail)
  },[ready,source,target])
  const from=libraries.find(l=>l.root===source)
  const to=libraries.find(l=>l.root===target && l.root!==source)
  function add(){void run(async()=>{
    const r=await api.collections({kind:'choose'})
    if (r.root) {
      if (!source) setSource(r.root)
      else if (source!==r.root) setTarget(r.root)
      reload(n=>n+1)
    }
  })}
  function picker(label:string,info?:CollectionInfo) {
    const primary=label==='Source'
    return <div className="collection-picker">
      <label>{label}<select value={info?.root || ''} onChange={e=>{
        const path=e.target.value
        if (primary) {if(path===target)setTarget(source);setSource(path)}
        else setTarget(path)
      }}>
        {!primary && <option value="">Browse source only</option>}
        {libraries.filter(l=>primary || l.root!==source).map(l=><option key={l.root} value={l.root}>{l.root}</option>)}
      </select></label>
      {info && <button disabled={!info.online || busy || running} onClick={()=>run(async()=>{
        setProgress((await api.collections({kind:'index',root:info.root})).progress)
      })}>{info.updated?'Reindex':'Index'}</button>}
      <small>{info ? [info.online?'Connected':'Offline',info.count.toLocaleString()+' tracks',info.partial?'Partial index':'Indexed',
        info.updated && new Date(info.updated).toLocaleString(),info.free!=null ? bytes(info.free)+' free' : 'Free space unknown'].filter(Boolean).join(' · ') :
        'Select a card or another collection to compare.'}</small>
    </div>
  }
  return <div className="collections">
    <div className="dup-tools">
      <button disabled={busy} onClick={add}>Add folder or drive</button>
      <button disabled={busy} onClick={()=>reload(n=>n+1)}>Refresh</button>
      {running && <><small role="status">Indexing {progress.root} · {progress.done.toLocaleString()} tracks</small>
        <button onClick={()=>run(async()=>{await api.collections({kind:'cancel'})})}>Cancel</button></>}
      {progress?.warning && <small role="status">{progress.warning}</small>}
    </div>
    {failure ? <p role="alert">{failure}</p> : !ready ? <p>Loading saved collections…</p> : !from ? <p>Add an accessible folder or mounted drive, then index it to browse offline.</p> :
    <><div className="collection-pair">
      {picker('Source',from)}
      <button disabled={!to} aria-label="Swap collections" title="Swap collections" onClick={()=>{setSource(target);setTarget(source)}}>⇄</button>
      {picker('Compare with',to)}
    </div>
    {(from.partial || to?.partial) && <small role="status">Partial index. Missing tracks may be unindexed. Run Index on each connected collection for full coverage.</small>}
    <Browser live={live} liveRoot={progress?.running ? progress.root : undefined} key={JSON.stringify([from.root,to?.root,revision])} from={from} to={to} report={report} onLists={onLists}/>
    </>}
  </div>
}

const modes=['Source tracks','Source only','Card only','Differences','Both','Missing artists','Missing albums'] as const
type Mode=typeof modes[number]
function Browser({from,to,report,onLists,live,liveRoot}:{from:CollectionInfo,to?:CollectionInfo,live:CollectionTrack[],liveRoot?:string}&Omit<Props,'active'>) {
  const root=from.root
  const [baseSource,setSource]=useState<CollectionTrack[]>([])
  const [baseTarget,setTarget]=useState<CollectionTrack[]>([])
  const source=useMemo(()=>liveRoot===root ? mergeIndex(baseSource,live) : baseSource,[baseSource,liveRoot,live])
  const target=useMemo(()=>liveRoot && liveRoot===to?.root ? mergeIndex(baseTarget,live) : baseTarget,[baseTarget,liveRoot,live])
  const [loading,load]=useState(true)
  const [query,search]=useState('')
  const [folder,setFolder]=useState('')
  const [limit,more]=useState(100)
  const [mode,choose]=useState<Mode>(to?'Source only':'Source tracks')
  const [lists,setLists]=useState<Playlist[]>([])
  const [ruleEditor,setRuleEditor]=useState<'create'|'edit'>()
  const [listId,pick]=useState('')
  const [drawer,show]=useState(false)
  const [busy,setBusy]=useState(false)
  const [selection,select]=useState(new Set<string>())
  const list=lists.find(l=>l.id===listId)
  useEffect(()=>{
    let closed=false
    async function read(){
      const a=await api.collections({kind:'read',root})
      if (closed) return
      const b=to && await api.collections({kind:'read',root:to.root})
      if (closed) return
      setSource(a.rows || []);setTarget(b?.rows || []);setLists(a.lists || []);load(false)
    }
    void read().catch(e=>{if (!closed) report(e.message)})
    return ()=>{closed=true}
  },[])
  const all=useMemo(()=>source.map(source=>({source,changes:[]} as Difference)),[source])
  const pairs=useMemo(()=>to?compareCollections(source,target):[],[source,target])
  const views=useMemo(()=>({
    'Source tracks':all,'Source only':pairs.filter(r=>!r.target),'Card only':pairs.filter(r=>!r.source),
    'Differences':pairs.filter(r=>r.changes.length),'Both':pairs.filter(r=>r.source && r.target),
    'Missing artists':to?missingGroups(source,target,false):[], 'Missing albums':to?missingGroups(source,target,true):[]
  }),[all,pairs])
  const folders=useMemo(()=>{
    const names=new Set<string>()
    for (const row of source) {
      let prefix=''
      for (const dir of row.name.split('/').slice(0,-1)) {prefix+=dir+'/';names.add(prefix)}
    }
    return [...names].sort()
  },[source])
  const q=foldText(query)
  const visible=useMemo(()=>views[mode].filter(item=>Array.isArray(item)?item.some(t=>matches(t,q)):
    (!folder || item.source?.name.startsWith(folder)) && (item.source && matches(item.source,q) || item.target && matches(item.target,q))),[views,mode,q,folder])
  const byName=useMemo(()=>new Map(source.map(row=>[row.name,row])),[source])
  async function edit(action:PlaylistAction) {
    setBusy(true)
    try {
      const r=await api.collections({kind:'playlist',root,edit:action})
      setLists(r.lists || []);onLists(root,r.lists || []);pick(r.id || '')
      if (action.kind==='add' || action.kind==='create') select(new Set())
      return true
    } catch(e){report((e as Error).message);return false} finally {setBusy(false)}
  }
  async function exportList(){
    if (!list) return
    setBusy(true)
    try {
      const r=await api.collections({kind:'verify',root,id:list.id})
      if (r.missing?.length) return report('Missing tracks. Remove or restore them before export.\n'+r.missing.join('\n'))
      download(r.lists?.[0] || list)
    } catch(e){report((e as Error).message)} finally {setBusy(false)}
  }
  function toggle(names:string[]) {
    const next=new Set(selection)
    const remove=names.every(n=>next.has(n))
    for (const name of names) if (remove) next.delete(name);else next.add(name)
    select(next)
  }
  if (loading) return <p>Reading local index…</p>
  const selectedBytes=[...selection].reduce((sum,name)=>sum+(byName.get(name)?.bytes || 0),0)
  const sizeKnown=[...selection].every(name=>byName.get(name)?.bytes!=null)
  const total=visible.reduce((n,r)=>n+(Array.isArray(r)?r.reduce((v,t)=>v+(t.bytes||0),0):r.source?.bytes || r.target?.bytes || 0),0)
  return <div className="collection-browser">
    <div className="collection-tabs">{(to?modes:modes.slice(0,1)).map(m=><button key={m} aria-pressed={mode===m}
      onClick={()=>{choose(m);more(100);setFolder('')}}>{m} · {views[m].length.toLocaleString()}</button>)}</div>
    <div className="dup-tools">
      <input type="search" aria-label="Search indexed tracks" placeholder="Search title, artist, album, genre or path" value={query} onChange={e=>{search(e.target.value);more(100)}}/>
      {mode==='Source tracks' && <select aria-label="Source folder" value={folder} onChange={e=>{setFolder(e.target.value);more(100)}}>
        <option value="">All folders</option>{folders.map(f=><option key={f}>{f}</option>)}</select>}
      <small>{visible.length.toLocaleString()} results{total>0 && ' · '+bytes(total)}</small>
      {!!selection.size && <button onClick={()=>select(new Set())}>Clear {selection.size}</button>}
      <button aria-pressed={drawer} onClick={()=>show(!drawer)}>Source playlists ({lists.length})</button>
    </div>
    {!!selection.size && <small role="status">Selected · {sizeKnown ? bytes(selectedBytes) : 'Size incomplete'}
      {sizeKnown && to?.free!=null && (selectedBytes>to.free ? ' · Exceeds available space by '+bytes(selectedBytes-to.free) :
        ' · '+bytes(to.free-selectedBytes)+' free after adding all selected files at original size')}. No files will be copied.</small>}
    {to && <small>Snapshot comparison by relative path or artist and title. Known durations must agree within two seconds. Swap to reverse missing artists and albums.</small>}
    <div className="collection-body">
      <div className="collection-table"><table><thead><tr><th>Source</th>{to && <th>Card</th>}<th>Details</th></tr></thead>
        <tbody>{visible.slice(0,limit).map(item=>{
          if (Array.isArray(item)) {
            const t=item[0]
            return <tr key={t.name}><td><label><input type="checkbox" checked={item.every(t=>selection.has(t.name))} onChange={()=>toggle(item.map(t=>t.name))}/>
              {t.artist}{mode==='Missing albums' && ' · '+t.album}</label></td><td>Missing</td><td>{item.length} tracks · {bytes(item.reduce((n,t)=>n+(t.bytes||0),0))}</td></tr>
          }
          const {source:a,target:b}=item
          return <tr key={JSON.stringify([a?.name,b?.name])}><td>{a && <label><input type="checkbox" checked={selection.has(a.name)} onChange={()=>toggle([a.name])}/>
            <TrackInfo row={a}/></label>}</td>{to && <td>{b && <TrackInfo row={b}/>}</td>}
            <td>{item.reason || (mode==='Source tracks'?'Indexed':a?'Source only':'Card only')}<small>{item.changes.join(' · ')}</small></td></tr>
        })}</tbody></table>
        {!visible.length && <p>No matching entries in this view.</p>}
        {visible.length>limit && <button onClick={()=>more(limit+200)}>Show more</button>}
      </div>
      {drawer && <div className="collection-lists">
        <strong>Source playlists</strong>
        <small>Stored locally for {root}</small>
        <select aria-label="Playlist" value={listId} onChange={e=>{setRuleEditor(undefined);pick(e.target.value)}}><option value="">New playlist</option>
          {lists.map(l=><option key={l.id} value={l.id}>{l.name}{l.smart?' · Smart':''} ({l.paths.length})</option>)}</select>
        {ruleEditor ? <SmartPlaylistEditor key={ruleEditor==='edit'?list?.id:'create'} root={root} list={ruleEditor==='edit'?list:undefined}
          cancel={()=>setRuleEditor(undefined)} save={async action=>{if (await edit(action)) setRuleEditor(undefined)}}/> :
        <button disabled={busy} onClick={()=>setRuleEditor(list?.smart?'edit':'create')}>{list?.smart?'Edit rules':'New smart playlist'}</button>}
        {!list?.smart && <button disabled={busy || !selection.size} onClick={()=>{
          if (list) void edit({kind:'add',id:list.id,tracks:[...selection]})
          else {
            const name=prompt('Playlist name')?.trim()
            if (name) void edit({kind:'create',name,tracks:[...selection]})
          }
        }}>{list?'Add':'Create with'} {selection.size} tracks</button>}
        {list && <>
          <button disabled={busy || !from.online || !list.paths.length} onClick={exportList}>Verify and download M3U</button>
          {list.paths.map((name,i)=><div key={name}><span>{i+1}. {byName.get(name)?.title || name}</span>
            {!byName.has(name) && <small>Not indexed</small>}
            {!list.smart && <div>{([-1,1] as const).map(step=><button key={step} disabled={busy || i+step<0 || i+step>=list.paths.length}
              onClick={()=>edit({kind:'move',id:list.id,path:name,step})}>{step===1?'↓':'↑'}</button>)}
            <button disabled={busy} onClick={()=>edit({kind:'remove',id:list.id,path:name})}>Remove</button></div>}
          </div>)}
        </>}
      </div>}
    </div>
  </div>
}

function mergeIndex(base:CollectionTrack[],live:CollectionTrack[]) {
  const rows=new Map(base.map(r=>[r.name,r]))
  for (const t of live) rows.set(t.name,t)
  return [...rows.values()]
}

function TrackInfo({row}:{row:CollectionTrack}) {
  return <span><b>{title(row)}</b><small>{[row.artist,row.album,row.genre].filter(Boolean).join(' · ')}</small>
    <small>{row.name}</small><small>{row.error || quality(row)}</small></span>
}
