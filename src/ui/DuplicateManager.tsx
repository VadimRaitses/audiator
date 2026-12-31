import { TreePanel, TreeRow } from './TreePanel'
import { useAudition } from './PlaybackBoundary'
import { clock } from './Player'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { DuplicateGroup, DuplicateCopy, DuplicateResult, HealthRow, LibraryView } from '../model'
import { api } from './api'

const size=(n:number)=>(n/1e6).toFixed(2)+' MB'
const rate=(r:HealthRow)=>r.bitrate ? Math.round(r.bitrate/1000)+' kbps' : 'Unknown bitrate'
const format=(r:HealthRow)=>r.path.split('.').pop()?.toUpperCase()
const fields=(r:HealthRow,c:DuplicateCopy)=>({
  Title:r.title,Artist:r.artist,Album:r.album,Genre:r.genre,Year:c.year,Track:c.trackNo,
  Artwork:c.embedded?'Embedded':r.issues.includes('art')?undefined:'Folder'
})

export function lossWarnings(a:HealthRow,b:HealthRow,source:DuplicateCopy,target:DuplicateCopy) {
  const warnings:string[]=[]
  const kept=fields(b,target)
  for (const [key,value] of Object.entries(fields(a,source))) {
    if (value && value!==kept[key as keyof typeof kept]) warnings.push(key+' differs or is missing on the retained copy ('+value+')')
  }
  if (a.lossless && !b.lossless) warnings.push('The retained copy is not verified lossless.')
  else if (!b.lossless && a.bitrate && b.bitrate && a.bitrate>b.bitrate) warnings.push('The retained copy has a lower bitrate.')
  if (a.duration && b.duration && a.duration>b.duration+0.5) warnings.push('The retained recording is shorter.')
  if ((source.bits||0)>(target.bits||0) && source.bits) warnings.push('Retained bit depth is lower or unknown.')
  if ((source.sampleRate||0)>(target.sampleRate||0)) warnings.push('Retained sample rate is lower or unknown.')
  return warnings
}

export function advice(rows:HealthRow[]) {
  const lossless=rows.filter(r=>r.lossless)
  if (lossless.length && lossless.length<rows.length) return 'Prefer the lossless copy to preserve encoded detail. Its original source quality is unknown.'
  if (!lossless.length && rows.every(r=>r.bitrate && format(r)===format(rows[0])) &&
      rows.some(r=>r.bitrate!==rows[0].bitrate)) return 'Higher bitrate may preserve more detail for this format. Listen before deciding.'
  return 'No clear quality winner. Compare the recording, tags and location before choosing.'
}

interface Props {
  target?:{group:number,updated?:number}
  visible?:boolean
  removed?:(path:string)=>void
  session:string
  health:()=>void
  changed:(lib:LibraryView)=>void
  report:(message:string)=>void
}

const normalize=(name:string)=>name.normalize().trim().replace(/\s+/g,' ')
const collator=new Intl.Collator(undefined,{numeric:true,sensitivity:'base'})

export function copyFolder(file:string) {
  const windows=/^(?:[a-z]:[\\/]|\\\\)/i.test(file)
  const separator=windows ? Math.max(file.lastIndexOf('/'),file.lastIndexOf('\\')) : file.lastIndexOf('/')
  return file.slice(0,separator===0 || (windows && separator===2) ? separator+1 : Math.max(0,separator))
}

function inFolder(group:DuplicateGroup,folder:string) {
  return group.rows.some(row=>copyFolder(row.path)===folder)
}

export function removalLocation(groups:DuplicateGroup[],folder:string,removed:string,kept:string) {
  const surviving=groups.find(group=>(!folder || inFolder(group,folder)) && group.rows.some(row=>row.path===kept))
  return {key:surviving?.key || '',folder:surviving ? folder : folder || copyFolder(removed)}
}

export function artistTree(groups:DuplicateGroup[]) {
  const artists=new Map<string,{id:string,name:string,tracks:DuplicateGroup[]}>()
  for (const group of groups) {
    const names=new Map<string,string>()
    for (const row of group.rows) {
      const name=normalize(row.artist || '')
      if (name) names.set(name.toLowerCase(),name)
    }
    const [artist,label]=names.entries().next().value || []
    const id=names.size>1 ? 'mixed' : artist ? 'artist:'+artist : 'unknown'
    const name=names.size>1 ? 'Mixed artists' : label || 'Unknown artist'
    if (!artists.has(id)) artists.set(id,{id,name,tracks:[]})
    artists.get(id)!.tracks.push(group)
  }
  const branches=[...artists.values()]
  for (const branch of branches) branch.tracks.sort((a,b)=>collator.compare(a.rows[0].title,b.rows[0].title))
  return branches.sort((a,b)=>collator.compare(a.name,b.name))
}

export function ArtistList({branches,active,select}:{
  branches:ReturnType<typeof artistTree>,active:string,select:(key:string)=>void
}) {
  const current=branches.find(branch=>branch.tracks.some(g=>g.key===active))?.id
  const [expanded,expand]=useState(current)
  const selected=useRef<HTMLButtonElement>(null)
  useEffect(()=>{expand(current)},[current])
  useEffect(()=>{selected.current?.scrollIntoView({block:'nearest'})},[active])
  return <TreePanel className="dup-list" aria-label="Duplicate groups by artist">
    {branches.map(({id,name,tracks})=>{
      const open=expanded===id
      return <div key={id} data-tree-branch="">
        <TreeRow><button data-tree-choice="" className="dup-artist" aria-expanded={open} title={name} onClick={()=>expand(open ? undefined : id)}>
          <span aria-hidden="true">{open?'▾':'▸'}</span><strong>{name}</strong><small title="Duplicate groups">{tracks.length}</small>
        </button></TreeRow>
        {open && tracks.map(g=><TreeRow key={g.key}><button data-tree-choice="" className="dup-track" ref={g.key===active ? selected : undefined}
          aria-pressed={g.key===active} title={g.rows[0].title} onClick={()=>select(g.key)}>
          <span>{g.rows[0].title}</span><small>{g.rows.length} copies</small>
        </button></TreeRow>)}
      </div>
    })}
  </TreePanel>
}

export function DuplicateManager({session,health,changed,report,target,removed:onRemoved,visible:workspaceVisible=true}:Props) {
  const [groups,setGroups]=useState<DuplicateGroup[]>([])
  const [updated,setUpdated]=useState<number>()
  const [busy,setBusy]=useState(true)
  const [filter,setFilter]=useState('Review')
  const [search,setSearch]=useState('')
  const [folder,setFolder]=useState('')
  const [selected,select]=useState('')
  const [keptPath,chooseKeep]=useState<string>()
  const [revision,reload]=useState(0)
  const [inspection,reinspect]=useState(0)
  const [rechecking,setRechecking]=useState(false)
  const [notice,setNotice]=useState('')
  const handledTarget=useRef<typeof target>(undefined)
  const displayed=useRef<DuplicateGroup|undefined>(undefined)
  const lastRemoval=useRef<{removed:string,kept:string}|undefined>(undefined)
  const eligible=(group:DuplicateGroup)=>group.intentional===(filter==='Intentional') &&
    (filter!=='Exact' || group.rows.some(row=>row.matches.includes('Identical bytes')))
  function showStatus(result:DuplicateResult) {
    setRechecking(!!result.updating)
    setNotice(result.notice || '')
  }
  function receive(result:DuplicateResult) {
    showStatus(result)
    if (!result.groups) return
    const current=displayed.current
    if (lastRemoval.current) {
      const {removed,kept}=lastRemoval.current
      const next=removalLocation(result.groups.filter(eligible),folder,removed,kept)
      setFolder(next.folder)
      select(next.key)
      lastRemoval.current=undefined
    } else if (current && !result.groups.some(group=>group.key===current.key)) {
      const paths=new Set(current.rows.map(row=>row.path))
      const sameRecording=result.groups.find(group=>eligible(group) && (!folder || inFolder(group,folder)) &&
        group.rows.some(row=>paths.has(row.path)))
      if (sameRecording) select(sameRecording.key)
    }
    setGroups(result.groups)
    setUpdated(result.updated)
  }
  useEffect(()=>{
    let closed=false
    setBusy(true)
    api.duplicates(session,{kind:'list'}).then(result=>{
      if (closed) return
      if (target && target!==handledTarget.current && target.updated===result.updated) {
        const match=result.groups?.find(g=>g.rows[0].group===target.group)
        if (match) {
          handledTarget.current=target
          setFolder('')
          setSearch('')
          chooseKeep(undefined)
          select(match.key)
          setFilter(match.intentional?'Intentional':'Review')
        }
      }
      receive(result)
      reinspect(n=>n+1)
    }).catch(e=>{if (!closed) report(e.message)}).finally(()=>{if (!closed) setBusy(false)})
    return ()=>{closed=true}
  },[session,revision,target])
  useEffect(()=>{
    if (!workspaceVisible || !rechecking || busy) return
    let closed=false
    let timer:ReturnType<typeof setTimeout>
    async function check() {
      try {
        const result=await api.duplicates(session,{kind:'list',known:updated})
        if (closed) return
        receive(result)
        if (result.updating && result.updated===updated) timer=setTimeout(check,1250)
      } catch (error) {
        if (!closed) { setRechecking(false); setNotice((error as Error).message) }
      }
    }
    timer=setTimeout(check,1250)
    return ()=>{closed=true;clearTimeout(timer)}
  },[workspaceVisible,session,updated,rechecking,busy,filter,folder])
  const query=normalize(search).toLowerCase()
  const eligibleGroups=groups.filter(eligible)
  const folderCounts=new Map<string,number>()
  for (const group of eligibleGroups) {
    for (const directory of new Set(group.rows.map(row=>copyFolder(row.path))))
      folderCounts.set(directory,(folderCounts.get(directory) || 0)+1)
  }
  const visible=eligibleGroups.filter(g=>(!folder || inFolder(g,folder)) &&
    (!query || g.rows.some(r=>normalize([r.title,r.artist,r.album,r.path].join(' ')).toLowerCase().includes(query))))
  const branches=artistTree(visible)
  const group=visible.find(g=>g.key===selected) || branches[0]?.tracks[0]
  useEffect(()=>{displayed.current=group},[group])
  function refreshAfterRemoval(removed:string,kept:string) {
    onRemoved?.(removed)
    lastRemoval.current={removed,kept}
    reload(n=>n+1)
  }
  return <div className="duplicates" aria-busy={busy}>
    <div className="dup-tools">
      <input type="search" placeholder="Search duplicate groups" aria-label="Search duplicates" value={search} disabled={busy}
        onChange={e=>setSearch(e.target.value)}/>
      <select aria-label="Duplicate filter" value={filter} disabled={busy} onChange={e=>setFilter(e.target.value)}>
        <option>Review</option><option value="Exact">Includes exact matches</option><option>Intentional</option>
      </select>
      <small>{visible.length} groups{updated && ' · '+new Date(updated).toLocaleString()}</small>
      <button disabled={busy} onClick={()=>reload(n=>n+1)}>Refresh</button>
    </div>
    {folder && <div className="dup-tools dup-folder-filter">
      <span title={folder}>Reviewing folder <strong>{folder}</strong></span>
      <button disabled={busy} onClick={()=>setFolder('')}>Clear folder filter</button>
    </div>}
    {rechecking && <small role="status">Checking saved matches against the mounted files…</small>}
    {notice && <small role="status">{notice}</small>}
    {busy && !updated ? <p>Loading saved groups…</p> : !updated ? <div><p>Complete a Library health scan to compare recordings, including unopened folders.</p>
      <button onClick={health}>Open Library health</button></div> : !group ? <p>{folder ? 'No duplicate groups match in this folder.' : 'No groups match this view.'}</p> :
    <div className="dup-work">
      <ArtistList key={filter+':'+query} branches={branches} active={group.key} select={key=>{
        if (!busy && key!==group.key) { chooseKeep(undefined); select(key) }
      }}/>
      <Comparison key={group.key+':'+inspection} group={group} session={session} report={report} changed={changed}
        refreshing={busy} refresh={()=>reload(n=>n+1)} afterRemoval={refreshAfterRemoval}
        folderCounts={folderCounts} status={showStatus} keptPath={keptPath} chooseKeep={chooseKeep}
        reviewFolder={next=>{select(group.key);setFolder(next)}}/>
    </div>}
  </div>
}

function Comparison({group,session,report,changed,refresh,refreshing,afterRemoval,folderCounts,reviewFolder,status,keptPath,chooseKeep}:
Pick<Props,'session'|'report'|'changed'> & {
  group:DuplicateGroup
  refreshing:boolean
  refresh:()=>void
  afterRemoval:(removed:string,kept:string)=>void
  folderCounts:Map<string,number>
  reviewFolder:(folder:string)=>void
  status:(result:DuplicateResult)=>void
  keptPath?:string
  chooseKeep:(path:string)=>void
}) {
  const {rows,key,intentional}=group
  const [copies,setCopies]=useState<DuplicateCopy[]>([])
  const retained=copies.findIndex(copy=>copy.path===keptPath && copy.audio)
  const keep=retained<0 ? undefined : retained
  const [playing,setPlaying]=useState<number>()
  const [inspected,setInspected]=useState<number>()
  const [isPlaying,setIsPlaying]=useState(false)
  const [elapsed,setElapsed]=useState(0)
  const [duration,setDuration]=useState(0)
  const [busy,setBusy]=useState(false)
  const [review,setReview]=useState<{index:number,token:string}>()
  const audio=useRef<HTMLAudioElement>(null)
  const position=useRef(0)
  const audition=useAudition()?.controller
  useEffect(()=>{
    let closed=false
    const player=audio.current
    api.duplicates(session,{kind:'inspect',key}).then(r=>{
      if (!closed) { setCopies(r.copies || []); status(r) }
    })
      .catch(e=>{if (!closed) report(e.message)})
    return ()=>{closed=true;if (player) audition?.end(player);player?.pause()}
  },[])
  async function run(task:()=>Promise<void>) {
    setBusy(true)
    try { await task() } catch(e) {report((e as Error).message)}
    finally {setBusy(false)}
  }
  function listen(i:number) {
    const player=audio.current!
    if (playing!==i || !player.getAttribute('src') || player.error) {
      if (player.readyState>0) position.current=player.currentTime
      player.src='/audio/'+encodeURIComponent(copies[i].audio!)
      setPlaying(i)
    }
    audition?.begin(player,'Audition A/B')
    void player.play().catch(e=>{if (e.name!=='AbortError' && !player.error) report(e.message)})
  }
  function preview(i:number) {
    if (keep===undefined) return
    audio.current?.pause()
    void run(async()=>{
      const r=await api.duplicates(session,{kind:'preview',key,keep:rows[keep].path,remove:rows[i].path})
      if (JSON.stringify(r.playlists)!==JSON.stringify(copies[i].playlists)) throw Error('Playlists changed. Refresh the group and review again.')
      if (r.token) setReview({index:i,token:r.token})
    })
  }
  function remove(token:string,index:number) {
    if (keep===undefined) return
    const removed=rows[index].path, kept=rows[keep].path
    setReview(undefined)
    void run(async()=>{
      audio.current?.removeAttribute('src')
      audio.current?.load()
      const r=await api.duplicates(session,{kind:'remove',token})
      if (r.library) changed(r.library)
      if (r.warning) report(r.warning)
      afterRemoval(removed,kept)
    })
  }
  const inspectedCopy = inspected===undefined ? undefined : copies[inspected]
  const comparison = copies.map((copy,index)=>{
    const row = rows[index]
    return {
      ...fields(row,copy),Format:format(row),Bitrate:row.lossless ? 'Lossless' : rate(row),Size:size(row.bytes),
      Duration:row.duration ? clock(row.duration) : undefined,
      'Sample rate':copy.sampleRate ? copy.sampleRate+' Hz' : undefined,
      'Bit depth':copy.bits ? copy.bits+' bit' : undefined,
      'Match evidence':row.matches.join(' · '),Playlists:copy.playlists.join(', ') || 'None'
    }
  })
  return <div className="dup-compare">
    <div className="dup-tools">
      <strong>Group {rows[0].group} · {rows.length} copies</strong>
      <button disabled={busy || refreshing || !copies.length || copies.some(copy=>copy.stale)} onClick={()=>run(async()=>{
        await api.duplicates(session,{kind:'mark',key,intentional:!intentional})
        refresh()
      })}>{intentional?'Return to review':'Keep all as intentional'}</button>
    </div>
    <small>{advice(rows)} Match reasons may vary within a group.</small>
    <div className="dup-tools">
      <strong>{playing===undefined?'Compare audio':'Copy '+(playing+1)}</strong>
      <audio ref={audio} preload="none"
        onPause={()=>setIsPlaying(false)}
        onEnded={()=>setIsPlaying(false)}
        onTimeUpdate={event=>setElapsed(event.currentTarget.currentTime)}
        onDurationChange={event=>setDuration(Number.isFinite(event.currentTarget.duration) ? event.currentTarget.duration : 0)}
        onLoadedMetadata={e=>{
        const player=e.currentTarget
        if (Number.isFinite(player.duration)) player.currentTime=Math.min(position.current,player.duration)
        position.current=0
      }} onPlay={()=>setIsPlaying(true)} onError={e=>{
        const player=e.currentTarget
        if (!player.getAttribute('src')) return
        if (!player.src.endsWith('/preview') && [3,4].includes(player.error?.code || 0)) {
          position.current=player.currentTime || position.current
          player.src+='/preview'
          void player.play().catch(()=>{})
        } else report('Cannot play this copy. Check the drive, FFmpeg and the health index.')
      }}/>
      <button type="button" disabled={playing===undefined || !copies[playing]?.audio} onClick={()=>{
        if (isPlaying) audio.current?.pause()
        else if (playing!==undefined) listen(playing)
      }}>{isPlaying ? 'Pause copy' : 'Resume copy'}</button>
      <div className="timeline">
        <span>{clock(elapsed)}</span>
        <input type="range" aria-label="Duplicate audition position" disabled={!duration} min={0} max={duration || 1}
          step={0.05} value={Math.min(elapsed,duration || 1)}
          onChange={event=>{if (audio.current && duration) audio.current.currentTime=event.currentTarget.valueAsNumber}}/>
        <span>{duration ? clock(duration) : '–:––'}</span>
      </div>
    </div>
    <div className="dup-detail" data-inspector={!!inspectedCopy}>
      <div className="dup-cards">
        {!copies.length ? <p>Checking copies…</p> : <table className="dup-matrix" aria-label="Compare duplicate copies" style={{'--copy-count':copies.length} as CSSProperties}>
          <thead><tr><th scope="col">File details</th>
            {copies.map((copy,index)=><th key={copy.path} scope="col" className="dup-card"
              data-keep={keep===index} data-playing={isPlaying && playing===index}>
              <strong>Copy {index+1}</strong>
              <div className="dup-tools">
                <button disabled={!copy.audio || busy || refreshing} onClick={()=>listen(index)}>▶ Listen</button>
                <button aria-pressed={inspected===index} onClick={()=>setInspected(index)}>Inspect</button>
              </div>
              <small title={copy.path}>{copy.path}</small>
              <small>{!copy.audio?'Copy unavailable':copy.stale?'Index needs rechecking before removal':copy.readOnly?'Read-only':null}</small>
            </th>)}
          </tr></thead>
          <tbody>
            {Object.keys(comparison[0]).map(name=>{
              const values=comparison.map(copy=>copy[name as keyof typeof copy])
              const differs=new Set(values).size>1
              return <tr key={name}><th scope="row">{name}</th>
                {values.map((value,index)=><td key={copies[index].path} data-keep={keep===index}>
                  {value || 'Missing'}{differs && <small className="copy-difference">Differs</small>}
                </td>)}
              </tr>
            })}
            {!intentional && <tr><th scope="row">Review</th>{copies.map((copy,index)=><td key={copy.path}>
              <div className="dup-tools">
                <button disabled={busy || refreshing || !copy.audio} aria-pressed={keep===index}
                  onClick={()=>chooseKeep(copy.path)}>{keep===index?'✓ Keeping':'Keep'}</button>
                {keep!==undefined && keep!==index && <button
                  disabled={busy || refreshing || !copy.audio || copy.stale || copies[keep].stale || copy.readOnly}
                  onClick={()=>preview(index)}>Review removal</button>}
              </div>
              {keep!==undefined && keep!==index && <div className="dup-risk">
                {lossWarnings(rows[index],rows[keep],copy,copies[keep]).map(warning=><small key={warning}>{warning}</small>)}
              </div>}
            </td>)}</tr>}
          </tbody>
        </table>}
      </div>
      {inspectedCopy && inspected!==undefined && <aside className="dup-evidence" aria-label="Copy evidence">
        <div className="inspector-heading"><strong>Copy {inspected+1} evidence</strong>
          <button type="button" aria-label="Close copy inspector" onClick={()=>setInspected(undefined)}>×</button>
        </div>
        <strong>{rows[inspected].title}</strong>
        <small>{inspectedCopy.path}</small>
        <p>{rows[inspected].matches.join(' · ')}</p>
        <button disabled={!inspectedCopy.audio || inspectedCopy.stale || busy || refreshing} onClick={()=>void run(async()=>{
          await api.duplicates(session,{kind:'open-folder',key,copy:inspectedCopy.path})
        })}>Open folder</button>
        {(folderCounts.get(copyFolder(inspectedCopy.path)) || 0)>1 &&
          <button disabled={busy || refreshing} onClick={()=>reviewFolder(copyFolder(inspectedCopy.path))}>Review groups in this folder</button>}
      </aside>}
    </div>
    {review && keep!==undefined && <dialog className="error-dialog dup-review" ref={el=>{if (el && !el.open) el.showModal()}}
      onCancel={()=>setReview(undefined)} aria-label="Review duplicate removal">
      <h2>Permanently delete copy {review.index+1}?</h2>
      <strong>{rows[review.index].path}</strong>
      <div>Keep copy {keep+1}<br/>{rows[keep].path}</div>
      <div>Estimated space recovered · {size(copies[review.index].linked ? 0 : rows[review.index].bytes)}</div>
      <div>Removed from Audiator playlists · {copies[review.index].playlists.join(', ') || 'None'}</div>
      <div>{lossWarnings(rows[review.index],rows[keep],copies[review.index],copies[keep]).map(w=><p key={w}>{w}</p>)}</div>
      <small>Matches can be different recordings. Only the displayed fields are compared. Exported playlists are unchanged.</small>
      <strong>No backup or undo. Tags are not transferred.</strong>
      <div className="dup-tools"><button autoFocus onClick={()=>setReview(undefined)}>Cancel</button>
        <button className="delete-track" onClick={()=>remove(review.token,review.index)}>Delete permanently</button></div>
    </dialog>}
  </div>
}
