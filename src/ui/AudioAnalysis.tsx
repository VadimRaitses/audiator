import { useAudition } from './PlaybackBoundary'
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react'
import { hasLegacyMp3Tags } from '../audio-analysis'
import type { LibraryView } from '../model'
import type { AudioRecoveryResult, AnalysisDetail, AnalysisJob, AnalysisResponse, AnalysisTrack } from '../audio-analysis'
import { api } from './api'
import { buildTree, compare, type TreeNode } from './browse'
import { FolderTree } from './FolderTree'
import { TagMigration } from './TagMigration'

const pageSize = 100
const graphWidth = 1000
const graphHeight = 160
const floorDb = -60

function time(seconds:number) {
  const whole = Math.floor(seconds)
  return Math.floor(whole/60)+':'+String(whole%60).padStart(2,'0')
}

function genreValues(track:AnalysisTrack) {
  return (track.genres ?? track.genre?.split(/[,;]/) ?? []).map(genre=>genre.trim()).filter(Boolean)
}

const genreKey = (genre:string) => genre.normalize().toLocaleLowerCase()

function errorMessage(error:unknown) {
  return error instanceof Error ? error.message : String(error)
}

// Isolate user-supplied regex execution so a slow pattern can be cancelled
// without blocking playback or the scan controls.
function matchPatterns(patterns:string[], tracks:AnalysisTrack[], finish:(paths:Set<string>,error?:string)=>void) {
  if (patterns.length>20 || patterns.some(pattern=>pattern.length>200)) {
    finish(new Set(),'Use up to 20 patterns with at most 200 characters each.')
    return
  }
  const script = URL.createObjectURL(new Blob([`
    self.onmessage = ({data:{patterns,tracks}}) => {
      try {
        const expressions = patterns.map(pattern => new RegExp(pattern,'iu'))
        const paths = tracks.filter(row => expressions.some(expression =>
          [row.artist,row.albumArtist,row.album,row.title,row.path].some(value =>
            value && expression.test(value)))).map(row => row.path)
        self.postMessage({paths})
      } catch (error) {
        self.postMessage({error:error.message})
      }
    }
  `],{type:'text/javascript'}))
  let worker:Worker
  try { worker = new Worker(script) }
  catch {
    URL.revokeObjectURL(script)
    finish(new Set(),'Regex matching is unavailable in this browser.')
    return
  }
  const timer = setTimeout(()=>{
    worker.terminate()
    finish(new Set(),'Pattern matching timed out. Simplify the regex or choose a smaller folder.')
  },1000)
  worker.onmessage = ({data}:{data:{paths?:string[],error?:string}})=>{
    clearTimeout(timer)
    worker.terminate()
    finish(new Set(data.paths),data.error)
  }
  worker.onerror = ()=>{
    clearTimeout(timer)
    worker.terminate()
    finish(new Set(),'Could not run these patterns.')
  }
  worker.postMessage({patterns,tracks})
  return ()=>{
    clearTimeout(timer)
    worker.terminate()
    URL.revokeObjectURL(script)
  }
}

type Waveform = NonNullable<AnalysisDetail['waveform']>

function WaveformPlayer({detail}:{detail:AnalysisDetail}) {
  const audio = useRef<HTMLAudioElement>(null)
  const seekAfterLoading = useRef<number|undefined>(undefined)
  const [position,setPosition] = useState(0)
  const [duration,setDuration] = useState(0)
  const [playing,setPlaying] = useState(false)
  const [showLoudness,setShowLoudness] = useState(true)
  const [error,setError] = useState('')
  const audition = useAudition()?.controller
  const waveform = detail.waveform
  const total = duration || waveform?.duration || 0

  useEffect(()=>{
    const media = audio.current
    return ()=>{
      if (media) audition?.end(media)
      media?.pause()
      media?.removeAttribute('src')
      media?.load()
    }
  },[])

  function seek(seconds:number) {
    const media = audio.current
    if (!media) return
    const next = Math.max(0,Math.min(total,seconds))
    if (media.readyState>0) media.currentTime = next
    else seekAfterLoading.current = next
    setPosition(next)
  }

  function scrub(event:PointerEvent<SVGSVGElement>) {
    const {left,width} = event.currentTarget.getBoundingClientRect()
    if (width>0) seek(total*(event.clientX-left)/width)
  }

  function togglePlayback() {
    const media = audio.current
    if (!media) return
    if (!media.paused) media.pause()
    else {
      setError('')
      if (media.error) media.load()
      audition?.begin(media,'Waveform audition')
      void media.play().catch(error=>{
        if (error.name!=='AbortError' && media.isConnected)
          setError('Playback could not start. Check the drive connection.')
      })
    }
  }

  return <div className="analysis-player">
    {detail.audio && <audio ref={audio} preload="metadata" src={'/audio/'+encodeURIComponent(detail.audio)}
      onLoadedMetadata={event=>{
        const media = event.currentTarget
        if (Number.isFinite(media.duration)) setDuration(media.duration)
        if (seekAfterLoading.current!==undefined) {
          media.currentTime = Number.isFinite(media.duration) ? Math.min(media.duration,seekAfterLoading.current) : 0
          seekAfterLoading.current = undefined
        }
      }}
      onTimeUpdate={event=>setPosition(event.currentTarget.currentTime)}
      onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onEnded={()=>setPlaying(false)}
      onError={()=>{
        setPlaying(false)
        setError('Cannot play this track. Check the drive connection, then refresh the track list.')
      }}/>}
    {waveform && <WaveformGraph waveform={waveform} showLoudness={showLoudness}
      fraction={total>0 ? position/total : 0}
      onPointerDown={event=>{
        if (!detail.audio || event.button!==0) return
        event.currentTarget.setPointerCapture(event.pointerId)
        scrub(event)
      }}
      onPointerMove={event=>{
        if (event.currentTarget.hasPointerCapture(event.pointerId)) scrub(event)
      }}/>}
    <div className="analysis-transport">
      <button type="button" disabled={!detail.audio} onClick={togglePlayback}>{playing ? 'Pause audio' : 'Play audio'}</button>
      <label className="analysis-position">
        <span>Position</span>
        <input aria-label="Track position" aria-valuetext={time(position)+' of '+time(total)} type="range"
          min={0} max={total || 1} step={0.05} value={Math.min(position,total)} disabled={!detail.audio || !total}
          onChange={event=>seek(Number(event.target.value))}/>
        <span>{time(position)} / {time(total)}</span>
      </label>
      {waveform && <label className="analysis-overlay-toggle"><input type="checkbox" checked={showLoudness}
        onChange={event=>setShowLoudness(event.target.checked)}/> Show RMS loudness</label>}
    </div>
    {waveform && showLoudness && <small className="analysis-scale">RMS loudness · {floorDb} to 0 dBFS</small>}
    {error && <p role="alert">{error}</p>}
  </div>
}

function WaveformGraph({waveform,showLoudness,fraction,onPointerDown,onPointerMove}:{
  waveform:Waveform,showLoudness:boolean,fraction:number,
  onPointerDown:(event:PointerEvent<SVGSVGElement>)=>void,onPointerMove:(event:PointerEvent<SVGSVGElement>)=>void
}) {
  const peaks = useMemo(()=>{
    const center = graphHeight/2
    return waveform.peaks.map(([min,max],index)=>{
      const x = graphWidth*(index+0.5)/waveform.peaks.length
      return `M${x.toFixed(2)} ${(center-center*max).toFixed(2)}V${(center-center*min).toFixed(2)}`
    }).join('')
  },[waveform])
  const loudness = useMemo(()=>waveform.loudness.map((value,index)=>{
    const x = graphWidth*(index+0.5)/waveform.loudness.length
    const y = graphHeight*Math.max(0,Math.min(1,value/floorDb))
    return x.toFixed(2)+','+y.toFixed(2)
  }).join(' '),[waveform])
  const cursor = Math.max(0,Math.min(graphWidth,graphWidth*fraction))
  return <svg className="analysis-graph" viewBox={`0 0 ${graphWidth} ${graphHeight}`} preserveAspectRatio="none"
    role="img" aria-label={showLoudness ? 'Track waveform with RMS loudness overlay' : 'Track waveform'}
    onPointerDown={onPointerDown} onPointerMove={onPointerMove}>
    <path className="analysis-baseline" d={`M0 ${graphHeight/2}H${graphWidth}`}/>
    <path className="analysis-wave" d={peaks}/>
    {showLoudness && <polyline className="analysis-loudness" points={loudness}/>}
    <line className="analysis-cursor" x1={cursor} x2={cursor} y1={0} y2={graphHeight}/>
  </svg>
}

const jobLabels = {running:'Analyzing audio',paused:'Scan paused',completed:'Scan complete',cancelled:'Scan cancelled'}

export function AudioAnalysis({session,changed,openHealth,visible=true}:{
  session:string,changed:(library:LibraryView)=>void,openHealth:()=>void,visible?:boolean
}) {
  const [tracks,setTracks] = useState<AnalysisTrack[]>()
  const [job,setJob] = useState<AnalysisJob>()
  const [detail,setDetail] = useState<AnalysisDetail>()
  const [selected,setSelected] = useState('')
  const [issueFilter,setIssueFilter] = useState('all')
  const [migrationPath,setMigrationPath] = useState('')
  const [recovery,setRecovery] = useState<AudioRecoveryResult>()
  const [recoveryBusy,setRecoveryBusy] = useState(false)
  const [recoveryError,setRecoveryError] = useState('')
  const recoveryDialog = useRef<HTMLDialogElement>(null)
  const [folders,setFolders] = useState<string[]>([])
  const [diskGenres,setDiskGenres] = useState<string[]>()
  const [inventory,setInventory] = useState<AnalysisResponse['inventory']>()
  const [inventoryError,setInventoryError] = useState('')
  const [branch,setBranch] = useState<string[]>([])
  const [openFolders,setOpenFolders] = useState(new Set<string>())
  const [selectedGenres,setSelectedGenres] = useState(new Set<string>())
  const [terms,setTerms] = useState('')
  const [regex,setRegex] = useState(false)
  const [limit,setLimit] = useState(pageSize)
  const [patternResult,setPatternResult] = useState<{patterns:string[],tracks:AnalysisTrack[],paths:Set<string>}>()
  const [patternError,setPatternError] = useState('')
  const [error,setError] = useState('')
  const [detailError,setDetailError] = useState('')
  const [busy,setBusy] = useState(false)
  const [revision,setRevision] = useState(0)
  const jobRequest = useRef(0)
  const jobState = job?.state
  const checkpoint = jobState==='running' && !(detail?.path===selected && detail.waveform) ? job?.done : undefined

  useEffect(()=>{
    if (!visible) return
    return ()=>{void api.audioAnalysis(session,{kind:'idle'}).catch(()=>{})}
  },[session,visible])

  useEffect(()=>{
    if (!visible) return
    let active = true
    let timer:ReturnType<typeof setTimeout>
    setInventory(undefined)
    setInventoryError('')
    async function poll(refresh:boolean,known?:number) {
      try {
        const response = await api.audioAnalysis(session,{kind:'list',refresh,known})
        if (!active) return
        if (response.tracks) setTracks(response.tracks)
        if (response.folders) setFolders(response.folders)
        if (response.genres) setDiskGenres(response.genres)
        const progress = response.inventory
        setInventory(progress ?? {state:'ready',done:0,total:0,version:0})
        if (progress?.state==='finding' || progress?.state==='reading')
          timer = setTimeout(()=>void poll(false,progress.version),700)
      } catch (error) {
        if (active) setInventoryError(errorMessage(error))
      }
    }
    void poll(true)
    return ()=>{active = false;clearTimeout(timer)}
  },[session,revision,visible])

  useEffect(()=>{
    if (!visible || !selected) return
    let active = true
    setDetailError('')
    void api.audioAnalysis(session,{kind:'inspect',path:selected}).then(response=>{
      if (!active) return
      setDetail(response.detail)
    }).catch(error=>{
      if (active) setDetailError(errorMessage(error))
    })
    return ()=>{active = false}
  },[session,selected,revision,checkpoint,visible])

  useEffect(()=>{
    if (!visible || (jobState && jobState!=='running')) return
    let stopped = false
    let timer:ReturnType<typeof setTimeout>
    async function poll() {
      const before = jobRequest.current
      try {
        const {job:next} = await api.audioAnalysis(session,{kind:'status'})
        if (stopped) return
        if (before!==jobRequest.current || before%2) {
          timer = setTimeout(()=>void poll(),700)
          return
        }
        if (!next) return
        setJob(next)
        if (jobState==='running' && next.state!=='running') setRevision(value=>value+1)
        else if (next.state==='running') timer = setTimeout(()=>void poll(),700)
      } catch (error) {
        if (!stopped) {
          if (jobState==='running') timer = setTimeout(()=>void poll(),1500)
          else setError(errorMessage(error))
        }
      }
    }
    void poll()
    return ()=>{stopped = true; clearTimeout(timer)}
  },[session,jobState,visible])

  const tree = useMemo(()=>{
    const root = buildTree((tracks ?? []).map(track=>({name:track.path})),folders.map(path=>[path,openFolders.has(path)]))
    root.label = 'Entire selected folder or drive'
    return root
  },[tracks,folders,openFolders])
  const folder = branch.reduce<TreeNode|undefined>((node,key)=>node?.children.get(key),tree)?.relative ?? ''
  const genres = useMemo(()=>{
    const values = diskGenres ?? tracks?.flatMap(genreValues) ?? []
    const byKey = new Map(values.map(genre=>[genreKey(genre),genre]))
    return [...byKey.values()].sort(compare)
  },[diskGenres,tracks])
  const activeGenres = useMemo(()=>new Set(genres.map(genreKey).filter(key=>selectedGenres.has(key))),[genres,selectedGenres])
  const scoped = useMemo(()=>(tracks ?? []).filter(track=>
    (!folder || track.path.startsWith(folder+'/')) &&
    (!activeGenres.size || genreValues(track).some(genre=>activeGenres.has(genreKey(genre))))),[tracks,folder,activeGenres])
  const patterns = useMemo(()=>terms.split('\n').map(line=>line.trim()).filter(Boolean),[terms])
  const patternPaths = patternResult?.patterns===patterns && patternResult.tracks===scoped ? patternResult.paths : undefined

  useEffect(()=>{
    setPatternError('')
    setLimit(pageSize)
    if (!regex || !patterns.length) return
    let cleanup:(()=>void)|undefined
    const timer = setTimeout(()=>{
      cleanup = matchPatterns(patterns,scoped,(paths,error)=>{
        setPatternResult({patterns,tracks:scoped,paths})
        setPatternError(error ?? '')
      })
    },200)
    return ()=>{clearTimeout(timer);cleanup?.()}
  },[regex,patterns,scoped])

  const literalPatterns = useMemo(()=>patterns.map(value=>value.toLocaleLowerCase()),[patterns])
  const batchTracks = useMemo(()=>{
    if (!patterns.length) return scoped
    if (regex) return scoped.filter(track=>patternPaths?.has(track.path))
    return scoped.filter(track=>[track.artist,track.albumArtist,track.album,track.title,track.path].some(field=>
      field && literalPatterns.some(pattern=>field.toLocaleLowerCase().includes(pattern))))
  },[patterns,regex,scoped,patternPaths,literalPatterns])
  const matching = useMemo(()=>batchTracks.filter(track=>issueFilter==='all' ||
    (issueFilter==='audio' && !!track.issue) ||
    (issueFilter==='legacy' && hasLegacyMp3Tags(track.tagVersions))),[batchTracks,issueFilter])
  const analyzed = matching.reduce((total,track)=>total+Number(track.cached),0)
  const current = detail?.path===selected ? detail : undefined
  const highlighted = tracks?.find(track=>track.path===selected)
  const issue = current?.issue ?? highlighted?.issue
  const legacyTag = hasLegacyMp3Tags(highlighted?.tagVersions)
  const locked = busy || recoveryBusy || jobState==='running' || jobState==='paused'
  const matchingPatterns = regex && patterns.length>0 && patternPaths===undefined
  const inventoryPending = !inventoryError && (!inventory || inventory.state==='finding' || inventory.state==='reading')
  const inventoryUnavailable = !!inventoryError || inventory?.state==='offline' || inventory?.state==='error'
  const inventoryMessage = inventoryError || inventory?.message
  const filtered = activeGenres.size>0 || patterns.length>0
  const waitingForBatch = inventoryPending && (inventory?.state!=='reading' || filtered)
  const batchLabel = folder ? 'Analyze folder' : filtered ? 'Analyze matching tracks' : 'Analyze drive'

  async function command(kind:'scan'|'pause'|'resume'|'cancel', paths:string[] = []) {
    jobRequest.current++
    setBusy(true)
    setError('')
    try {
      const response = await api.audioAnalysis(session,kind==='scan' ? {kind,paths} : {kind})
      setJob(response.job)
      if (response.job?.state!=='running') setRevision(value=>value+1)
    } catch (error) {setError(errorMessage(error))}
    finally {jobRequest.current++;setBusy(false)}
  }

  useEffect(()=>{
    if (recovery && !recoveryDialog.current?.open) recoveryDialog.current?.showModal()
  },[recovery])

  async function recoverAudio(confirm=false) {
    const token = recovery?.preview?.token
    if (confirm && !token) return
    setRecoveryBusy(true)
    setRecoveryError('')
    try {
      const response = await api.recoverAudio(session,confirm && token ? {kind:'apply',token} : {kind:'preview',path:selected})
      setRecovery(response)
      if (response.library) changed(response.library)
      if (response.output) setRevision(value=>value+1)
    } catch (error) {setRecoveryError(errorMessage(error))}
    finally {setRecoveryBusy(false)}
  }

  return <div className="analysis-workspace">
    <div className="analysis-top">
      <button type="button" className="analysis-secondary" onClick={()=>{
        setError('');setRevision(value=>value+1)
      }}>Refresh tracks</button>
    </div>
    <div className="analysis-columns">
      <div className="analysis-panel analysis-browser">
        <h3>What to scan</h3>
        <div className="analysis-scan-actions">
          <button type="button" disabled={locked || waitingForBatch || inventoryUnavailable || !batchTracks.length || matchingPatterns}
            aria-describedby="analysis-batch-scope" onClick={()=>void command('scan',batchTracks.map(track=>track.path))}>
            {batchLabel}
          </button>
          <small id="analysis-batch-scope">
            {folder || 'Selected drive'} · {batchTracks.length} {filtered ? 'matching ' : ''}
            {batchTracks.length===1 ? 'track' : 'tracks'}{folder ? ' including subfolders' : ''}
          </small>
        </div>
        {inventoryPending && <p className="analysis-inventory" role="status">
          {inventory?.state==='reading' ? `Reading tags · ${inventory.done} of ${inventory.total} files` : 'Finding folders and audio files…'}
        </p>}
        {inventoryUnavailable && <p className="analysis-error" role="alert">{inventoryMessage ||
          (inventory?.state==='offline' ? 'Reconnect the selected drive and refresh tracks.' : 'Could not read the selected disk. Refresh tracks to retry.')}</p>}
        {!inventoryUnavailable && inventoryMessage && <p className="analysis-inventory" role="status">{inventoryMessage}</p>}
        <div className="analysis-filters">
          <FolderTree mode="scan" root={tree} branch={folder ? branch : []} select={setBranch} toggle={(path,open,keys)=>{
            setOpenFolders(previous=>{
              const next = new Set(previous)
              if (open) next.add(path)
              else next.delete(path)
              return next
            })
            if (keys) setBranch(keys)
          }}/>
          <details className="analysis-genres">
            <summary>
              <strong>Genres on this disk</strong>
              <small>{activeGenres.size ? `${activeGenres.size} selected` :
                genres.length ? `${genres.length} available` :
                inventoryPending ? 'Reading tags…' : inventoryUnavailable ? 'Unavailable' : 'None found'}</small>
            </summary>
            {!!activeGenres.size && <button type="button" className="analysis-secondary"
              onClick={()=>setSelectedGenres(new Set())}>Clear selection</button>}
            {genres.length ? <ul className="analysis-genre-list" aria-label="Genres on this disk">
              {genres.map(genre=>{
                const key = genreKey(genre)
                return <li key={key}><label>
                  <input type="checkbox" checked={activeGenres.has(key)} onChange={event=>{
                    const checked = event.target.checked
                    setSelectedGenres(previous=>{
                      const next = new Set(previous)
                      if (checked) next.add(key)
                      else next.delete(key)
                      return next
                    })
                  }}/>{genre}
                </label></li>
              })}
            </ul> : <small>{inventoryPending ? 'Genres appear as tags are read.' :
              inventoryUnavailable ? 'Refresh tracks to check this disk again.' : 'No tagged genres found.'}</small>}
          </details>
          <label>File issues <select value={issueFilter} onChange={event=>setIssueFilter(event.target.value)}>
            <option value="all">All tracks</option>
            <option value="audio">Audio problems</option>
            <option value="legacy">Legacy MP3 tags</option>
          </select></label>
          <label className="analysis-band-filter">{regex ? 'One regex pattern per line' : 'One band name or search term per line'}
            <textarea rows={3} value={terms} onChange={event=>setTerms(event.target.value)} placeholder={regex ? '^Korn$' : 'Korn'}/>
          </label>
          <label className="analysis-overlay-toggle">
            <input type="checkbox" checked={regex} onChange={event=>setRegex(event.target.checked)}/> Use regular expressions
          </label>
        </div>
        {patternError && <p role="alert" className="analysis-error">{patternError}</p>}
        <div className="analysis-scan-actions">
          {jobState==='running' && <button type="button" className="analysis-secondary" disabled={busy}
            onClick={()=>void command('pause')}>Pause scan</button>}
          {jobState==='paused' && <button type="button" className="analysis-secondary" disabled={busy}
            onClick={()=>void command('resume')}>Resume scan</button>}
          {(jobState==='running' || jobState==='paused') && <button type="button" className="analysis-secondary" disabled={busy}
            onClick={()=>void command('cancel')}>Cancel scan</button>}
        </div>
        {job && <div className="analysis-progress" role="status">
          <strong>{jobLabels[job.state]}</strong>
          <progress aria-label="Audio analysis progress" max={job.total || 1} value={job.done}/>
          <small>{job.done} / {job.total} · {job.reused} reused · {job.failed} failed</small>
          {job.message && <p>{job.message}</p>}
        </div>}
        {error && <p role="alert" className="analysis-error">{error}</p>}
      </div>
      <div className="analysis-main">
        <div className="analysis-panel analysis-waveform">
          <h3>Track waveform</h3>
          {selected ? <>
            {current ? <>
              {!current.waveform && !issue && <p>Analyze this track to display its waveform and loudness.</p>}
              {!issue && current.waveform?.warning && <p role="status">{current.waveform.warning}</p>}
              {!current.audio && current.waveform && <p>Reconnect the drive to play this cached waveform.</p>}
              <WaveformPlayer key={selected+':'+(current.audio ?? '')} detail={current}/>
            </> : !detailError && <p role="status">Loading track…</p>}
          </> : <p>Choose a track to play it or view its saved waveform.</p>}
        </div>
        <div className="analysis-panel analysis-results">
          <h3>Matching tracks</h3>
          <p className="analysis-track-count" role="status">{matchingPatterns ? 'Matching patterns…' :
            `${matching.length} matching${inventoryPending ? ' so far' : ''} · ${analyzed} analyzed`}</p>
          {matching.length>0 && <ul className="analysis-track-list" aria-label="Matching tracks">
            {matching.slice(0,limit).map(track=><li key={track.path}>
              <button type="button" aria-pressed={track.path===selected} disabled={recoveryBusy} onClick={()=>{setSelected(track.path);setRecoveryError('')}}>
                <span><strong>{track.title || track.path.split('/').at(-1)}</strong><small>{track.artist || track.path}</small></span>
                <small>{[
                  track.issue?.kind==='failed' ? 'Decode failed' : track.issue?.kind==='warning' ? 'Decoded with errors' : undefined,
                  hasLegacyMp3Tags(track.tagVersions) ? 'Legacy MP3 tags' : undefined
                ].filter(Boolean).join(' · ') || (track.cached ? 'Analyzed' : 'Needs analysis')}</small>
              </button>
            </li>)}
          </ul>}
          {!matching.length && !inventoryPending && issueFilter==='audio' &&
            <p>{batchTracks.some(track=>track.cached) ? 'No audio problems were recorded for the analyzed tracks in this selection.' :
              'Run a scan to check for audio problems in the selected tracks.'}</p>}
          {!matching.length && !inventoryPending && issueFilter==='legacy' && <p>No legacy MP3 tags found in this selection.</p>}
          {matching.length>limit && <button type="button" className="analysis-secondary" onClick={()=>setLimit(value=>value+pageSize)}>Show more</button>}
        </div>
      </div>
        <div className="analysis-panel analysis-inspector">
          <h3>{highlighted?.title || selected.split('/').at(-1) || 'Track waveform'}</h3>
          {selected ? <>
            <p className="analysis-path">{selected}</p>
            <button type="button" className="analysis-secondary" disabled={locked || inventoryUnavailable || !!highlighted?.cached}
              onClick={()=>void command('scan',[selected])}>Analyze track</button>
            {legacyTag && <p>Legacy MP3 tag detected. <button type="button" className="analysis-secondary"
              disabled={locked || inventoryUnavailable} onClick={()=>setMigrationPath(selected)}>Review tag migration</button></p>}
            {issue && <p role="status">{issue.message}</p>}
            {issue?.kind==='failed' && <p>Use an intact source copy if the audio cannot be decoded.</p>}
            {issue?.kind==='warning' && /\.mp3$/i.test(selected) &&
              <button type="button" className="analysis-secondary" disabled={locked || inventoryUnavailable}
                onClick={()=>void recoverAudio()}>Recover MP3 copy</button>}
            {recoveryError && !recovery && <p role="alert" className="analysis-error">{recoveryError}</p>}
            {detailError && <p role="alert" className="analysis-error">{detailError}</p>}
          </> : <p>Choose a track to view its properties and diagnostics.</p>}
        </div>
    </div>
    {migrationPath && <TagMigration session={session} initialPath={migrationPath} close={()=>{setMigrationPath('');setRevision(value=>value+1)}}
      openHealth={()=>{setMigrationPath('');openHealth()}} changed={library=>{
        changed(library)
        setRevision(value=>value+1)
      }}/>}
    {recovery && <dialog ref={recoveryDialog} className="error-dialog album-dialog" aria-labelledby="recovery-title"
      onCancel={event=>{event.preventDefault();if (!recoveryBusy) setRecovery(undefined)}}>
      <h2 id="recovery-title">Recover MP3 copy</h2>
      {recovery.preview && <>
        <p>Audiator will re-encode the readable audio into a new 320 kbps MP3. The original file stays unchanged. Gaps may remain, and embedded artwork is omitted.</p>
        <p><strong>Source</strong><br/>{recovery.preview.source}</p>
        <p><strong>Destination</strong><br/>{recovery.preview.destination}</p>
      </>}
      {recovery.output && <p role="status">Created {recovery.output}</p>}
      {recovery.warning && <p role="status">{recovery.warning}</p>}
      {recoveryError && <p role="alert" className="analysis-error">{recoveryError}</p>}
      {recoveryBusy && <p role="status">Recovering audio… Keep the drive connected.</p>}
      <div className="delete-actions">
        <button type="button" disabled={recoveryBusy} onClick={()=>setRecovery(undefined)}>
          {recovery.output ? 'Close' : 'Cancel'}</button>
        {recovery.preview && <button type="button" disabled={recoveryBusy} onClick={()=>void recoverAudio(true)}>
          Create recovered copy</button>}
      </div>
    </dialog>}
  </div>
}
