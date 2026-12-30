import { useEffect, useRef, useState } from 'react'
import type { HealthIssue, HealthProgress, HealthReport, HealthRow, LibraryView } from '../model'
import { MusicLink } from './MusicLink'
import { TagMigration } from './TagMigration'
import { api } from './api'

const checks:[HealthIssue,string,string][] = [
  ['artist','Missing artist','#e45850'],['album','Missing album','#e45850'],
  ['genre','Missing genre','#e5b22d'],['generic','Generic or missing titles','#e5b22d'],
  ['encoding','Possible encoding problems','#e5b22d'],['duplicate','Potential duplicates','#eb8934'],
  ['low','Low bitrate tracks','#eb8934'],['art','Missing album artwork','#568de5'],
  ['space','Potential recoverable space','#39ae74'],['unreadable','Unreadable tracks','#e45850']
]
function size(bytes:number) {
  if (bytes>=1e9) return (bytes/1e9).toFixed(1)+' GB'
  if (bytes>=1e6) return (bytes/1e6).toFixed(1)+' MB'
  return bytes ? Math.ceil(bytes/1000)+' KB' : '0 B'
}

function TrackResult({row,duplicates}:{row:HealthRow,duplicates?:(group:number)=>void}) {
  return <tr>
    <td><strong>{row.title}</strong>
      <small><MusicLink artist={row.artist}/>{row.album && <> · <MusicLink artist={row.artist} album={row.album}/></>}</small>
      <small>{row.path}</small>{row.error && <small>{row.error}</small>}
    </td>
    <td>{row.path.split('.').pop()?.toUpperCase()}<small>{row.lossless?'Lossless':row.bitrate ? Math.round(row.bitrate/1000)+' kbps' : 'Unknown'}</small>
      <small>{size(row.bytes)}{row.duration ? ' · '+Math.round(row.duration)+' s' : ''}</small></td>
    <td>{row.group && (duplicates ? <button onClick={()=>duplicates(row.group!)}>Group {row.group}</button> : <strong>Group {row.group}</strong>)}
      <small>{row.matches.join(' · ')}</small>{row.recommendation}</td>
  </tr>
}

export function Results({report,duplicates}:{report:HealthReport,duplicates?:(group:number)=>void}) {
  const [filter,setFilter] = useState<HealthIssue | 'all'>(()=>
    report.rows.some(row=>row.group) ? 'duplicate' : 'all')
  const [limit,setLimit] = useState(100)
  const groups = new Map<HealthIssue,HealthRow[]>(checks.map(([id])=>[id,[]]))
  for (const row of report.rows) for (const issue of row.issues) groups.get(issue)!.push(row)
  const rows = filter==='all' ? report.rows : groups.get(filter)!
  if (filter==='duplicate' || filter==='space') rows.sort((a,b)=>a.group!-b.group!)
  const choose = (id:typeof filter)=>{setFilter(id);setLimit(100)}
  return <>
    {report.volumes.map(v=><div className="health-volume" key={v.root}>
      <strong>{v.root}</strong>{v.total>0 && <><progress value={v.total-v.free} max={v.total || 1}/>
      <span>{size(v.total-v.free)} / {size(v.total)}</span></>}
    </div>)}
    <div className="health-summary">
      <button aria-pressed={filter==='all'} onClick={()=>choose('all')}>{report.rows.length.toLocaleString()} tracks</button>
      <span>{report.albums.toLocaleString()} albums</span><span>{report.artists.toLocaleString()} artists</span>
      <strong>{report.score===null?'—':report.score+'%'} healthy</strong>
    </div>
    <div className="health-results">
      <div className="health-checks">
        {checks.map(([id,label,color])=><button key={id} aria-pressed={filter===id} onClick={()=>choose(id)}>
          <span style={{backgroundColor:color}}/>{label}
          <strong>{id==='space' ? size(report.recoverable) : groups.get(id)!.length.toLocaleString()}</strong>
        </button>)}
      </div>
      <div className="health-list" key={filter}>
        <table><thead><tr><th>Track / File ({rows.length})</th><th>Quality</th><th>Review</th></tr></thead>
          <tbody>{rows.slice(0,limit).map(row=><TrackResult key={row.path} row={row} duplicates={duplicates}/>)}</tbody>
        </table>
        {!rows.length && <p>No tracks match this check.</p>}
        {limit<rows.length && <button onClick={()=>setLimit(limit+100)}>Show more</button>}
      </div>
    </div>
    <small>Healthy tracks have no flags. Low bitrate is below 192 kbps for lossy files. Space counts extra identical copies only. No files are deleted.</small>
    {!!report.warnings.length && <small role="alert">{report.warnings.join(' ')}</small>}
  </>
}

export function HealthDialog({session,root,report,setReport,close,duplicates,changed}:{
  duplicates?:(group?:number)=>void,session:string,root:string,report?:HealthReport,setReport:(report:HealthReport)=>void,close:()=>void,
  changed:(library:LibraryView)=>void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [deep,setDeep] = useState(report?.acoustic ?? true)
  const [background,setBackground] = useState<Pick<HealthProgress,'phase'|'done'|'total'>>()
  const updating=!!background
  const [notice,setNotice] = useState('')
  const [loading,setLoading] = useState(true)
  const [compare,setCompare] = useState(false)
  const [status,setStatus] = useState<HealthProgress>()
  const [error,setError] = useState('')
  const [migration,setMigration] = useState(false)
  const cancel = useRef(false)
  useEffect(()=>{dialog.current?.showModal()},[])
  const scanning = !!status
  useEffect(()=>{
    if (scanning) return
    let disposed=false
    let timer:ReturnType<typeof setTimeout>
    let known = report?.updatedAt
    async function refresh() {
      try {
        const result = await api.savedHealth(session,known)
        if (disposed) return
        if (result.report) {
          if (!known) setDeep(result.report.acoustic ?? true)
          known=result.report.updatedAt
          setReport(result.report)
        }
        setBackground(result.updating ? {phase:result.phase,done:result.done,total:result.total} : undefined)
        setNotice(result.notice || '')
        if (session) timer=setTimeout(refresh,result.updating ? 900 : 5000)
      } catch (e) {
        if (!disposed) {
          setNotice(e instanceof Error ? e.message : 'Could not load saved health.')
          if (session) timer=setTimeout(refresh,3000)
        }
      } finally { if (!disposed) setLoading(false) }
    }
    void refresh()
    return ()=>{disposed=true;clearTimeout(timer)}
  },[session,scanning])
  async function scan() {
    cancel.current = false
    setError('')
    setStatus({phase:compare?'Choose a second folder':'Starting scan',done:0,total:0})
    try {
      let next = await api.health(session,'start',deep,compare)
      while (!next.report && !next.error && !cancel.current) {
        setStatus(next)
        await new Promise(resolve=>setTimeout(resolve,500))
        if (!cancel.current) next = await api.health(session,'status')
      }
      if (cancel.current) await api.health(session,'cancel')
      else if (next.report) setReport(next.report)
      else setError(next.error || 'Scan failed.')
    } catch (e) { setError(e instanceof Error ? e.message : 'Scan failed.') }
    finally { setStatus(undefined) }
  }
  return <dialog ref={dialog} className="error-dialog health-dialog" aria-labelledby="health-heading"
    onCancel={e=>{e.preventDefault(); if (status) cancel.current=true; else close()}}>
    <div className="health-summary">
      <h2 id="health-heading">Library health</h2>
      {duplicates && report?.scannedAt && !status && <button onClick={()=>duplicates()}>Review duplicates</button>}
      {session && report?.scannedAt && <button disabled={scanning || updating} onClick={()=>setMigration(true)}>Migrate MP3 tags</button>}
      <button onClick={()=>{if (status) cancel.current=true; else close()}}>{status?'Cancel scan':'Close'}</button>
    </div>
    {report?.scannedAt && <small>Last full scan {new Date(report.scannedAt).toLocaleString()} · Updated {new Date(report.updatedAt!).toLocaleString()}
      </small>}
    {report && !report.scannedAt && <small>Recovered cache · awaiting verification</small>}
    {!status && background && <div role="status">{background.phase==='Saved report' ? 'Checking index' : background.phase}
      {background.phase==='Finding tracks' ? ' · '+background.total+' found' : ' · '+background.done+' / '+background.total}
      <progress max={background.total || 1} value={background.phase==='Finding tracks' || !background.total ? undefined : background.done}/></div>}
    {notice && <small role="status">{notice}</small>}
    {!session && !loading && <small>{report ? 'Saved snapshot. Choose a drive to refresh the index.' : 'Choose a music folder or USB drive to start.'}</small>}
    {session && <div className="health-options">
      <label><input type="checkbox" disabled={!!status} checked={deep} onChange={e=>setDeep(e.target.checked)}/> Acoustic matching</label>
      <label><input type="checkbox" disabled={!!status} checked={compare} onChange={e=>setCompare(e.target.checked)}/> Compare another drive or folder</label>
      <button disabled={!!status || loading || updating} onClick={scan}>{report?'Full rescan':'Scan library'}</button>
    </div>}
    {error && <div role="alert">{error}</div>}
    {status ? <div role="status">{status.phase} · {status.phase==='Finding tracks' ? status.total+' found' : status.done+' / '+status.total}
      <progress value={status.phase==='Finding tracks' ? undefined : status.done} max={status.total || 1}/></div> :
      report ? <Results key={report.volumes.map(v=>v.root).join()} report={report} duplicates={report.scannedAt ? duplicates : undefined}/> :
      loading ? <small>Loading saved report…</small> : !updating && session && <div><strong>{root}</strong><p>Check all folders, including unopened albums, for missing tags, artwork and duplicate files.</p>
        <p>Compare file contents and artist, title and duration. Acoustic matching uses FFmpeg to compare audio samples locally and can take longer on USB drives.</p>
        <small>Keep drives connected. Completing the first scan enables automatic health updates. Scanning never changes your music.</small></div>}
    {migration && <TagMigration session={session} changed={changed} close={()=>setMigration(false)}/>}
  </dialog>
}
