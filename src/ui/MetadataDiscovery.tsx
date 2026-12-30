import { useEffect, useRef, useState } from 'react'
import type { Artwork, DiscoveryEdit, DiscoveryRecording, DiscoveryRelease, DiscoveryTrackMatch, Patch, SaveResult, Track } from '../model'
import { api } from './api'
import { toJpeg } from './ArtworkDialog'
import { genreQuery } from './GenreLookup'

const labels = {title:'Title',artist:'Artist',album:'Album',year:'Release year',trackNumber:'Track number'} as const
type Field = keyof typeof labels
type LocalTrack = Track & {id:string}
type Change = {field:Field,before?:string,after:string,missing:boolean}
type Review = {label:string,source:string,tracks:{track:LocalTrack,score:number,evidence:string[],changes:Change[]}[],cover?:string}

interface Props {
  session:string
  folder:string
  tracks:LocalTrack[]
  readOnly:boolean
  close:()=>void
  save:(edits:DiscoveryEdit[])=>Promise<SaveResult>
}

function releaseLabel(release:DiscoveryRelease) {
  return [release.artist,release.title,release.date,release.country,release.trackCount && `${release.trackCount} tracks`].filter(Boolean).join(' · ')
}

function suggestedChanges(track:LocalTrack,patch:Patch):Change[] {
  const changes:Change[] = []
  for (const field of Object.keys(labels) as Field[]) {
    const after=patch[field], before=track[field]
    const missing=!before || (field==='title' && !!track.titleMissing)
    if (!after || (!missing && after===before) || (field==='trackNumber' && after===before?.split('/')[0])) continue
    changes.push({field,before,after,missing})
  }
  return changes
}

export function MetadataDiscovery({session,folder,tracks,readOnly,close,save}:Props) {
  const dialog=useRef<HTMLDialogElement>(null)
  const coverImage=useRef<HTMLImageElement>(null)
  const [query,setQuery]=useState(()=>genreQuery(folder,tracks,{}))
  const [trackId,setTrackId]=useState(tracks[0]?.id || '')
  const [recognizedTrack,setRecognizedTrack]=useState('')
  const [keys,setKeys]=useState({clientKey:'',userKey:''})
  const [releases,setReleases]=useState<DiscoveryRelease[]>([])
  const [recordings,setRecordings]=useState<DiscoveryRecording[]>([])
  const [review,setReview]=useState<Review>()
  const [chosen,select]=useState<Set<string>>(new Set())
  const [busy,setBusy]=useState('')
  const [status,setStatus]=useState('')
  const [art,setArt]=useState<Artwork>()
  const [coverState,setCoverState]=useState<'loading'|'available'|'missing'|'saved'>('loading')
  const [currentCoverMissing,setCurrentCoverMissing]=useState(false)
  const coverTrack=tracks[0]?.id

  useEffect(()=>{dialog.current?.showModal()},[])

  async function run(label:string,task:()=>Promise<void>) {
    setBusy(label)
    setStatus('')
    try { await task() }
    catch (error) { setStatus((error as Error).message || 'Metadata discovery failed.') }
    finally { setBusy('') }
  }

  async function showReview(label:string,source:string,matches:DiscoveryTrackMatch[],cover?:string) {
    const byId=new Map(tracks.map(track=>[track.id,track]))
    const matched=matches.flatMap(({id,patch,score,evidence})=>{
      const track=byId.get(id)
      return track ? [{track,score,evidence,changes:suggestedChanges(track,patch)}] : []
    })
    setReview({label,source,tracks:matched,cover})
    select(new Set())
    setArt(undefined)
    setCurrentCoverMissing(false)
    setCoverState('loading')
    if (cover && coverTrack) {
      try { setArt(await api.artwork(session,coverTrack)) }
      catch (error) { setStatus((error as Error).message) }
    }
  }

  function openRelease(release:DiscoveryRelease,recording?:DiscoveryRecording) {
    return run('Comparing release tracks…',async()=>{
      const {preview}=await api.discoverMetadata(session,{kind:'release',id:release.id,ids:tracks.map(track=>track.id),
        recording:recording && {trackId:recognizedTrack,id:recording.id}})
      if (!preview) throw Error('Release details are unavailable.')
      await showReview(releaseLabel(preview.release),'MusicBrainz',preview.tracks,preview.cover)
    })
  }

  function toggle(id:string) {
    select(old=>{
      const next=new Set(old)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function selectMissing() {
    select(old=>new Set([...old,...(review?.tracks.flatMap(({track,changes})=>changes.filter(c=>c.missing)
      .map(c=>`${track.id}:${c.field}`)) || [])]))
  }

  async function apply() {
    const edits:DiscoveryEdit[]=(review?.tracks || []).flatMap(({track,changes})=>{
      const patch:Patch={}, before:Patch={}
      for (const change of changes) {
        if (!chosen.has(`${track.id}:${change.field}`)) continue
        patch[change.field]=change.after
        before[change.field]=change.before
      }
      return Object.keys(patch).length ? [{id:track.id,patch,before}] : []
    })
    const result=await save(edits)
    const saved=new Set(result.results.filter(item=>!item.error).map(item=>item.id))
    const names=new Map(tracks.map(track=>[track.id,track.name.split('/').at(-1)]))
    const failures=result.results.filter(item=>item.error).map(item=>`${names.get(item.id) || 'Track'} — ${item.error}`)
    if (review) setReview({...review,tracks:review.tracks.map(match=>saved.has(match.track.id) ? {
      ...match,changes:match.changes.filter(change=>!chosen.has(`${match.track.id}:${change.field}`))
    } : match)})
    select(new Set([...chosen].filter(value=>!saved.has(value.split(':')[0]))))
    const unchanged=result.results.filter(item=>item.unchanged && !item.error).length
    setStatus([`${saved.size-unchanged} saved.`,unchanged && `${unchanged} unchanged.`,result.warning,...failures].filter(Boolean).join('\n'))
  }

  async function saveArtwork() {
    if (!coverTrack || !art || !coverImage.current) return
    await api.saveCover(session,coverTrack,art.version,await toJpeg(coverImage.current))
    setCoverState('saved')
    setStatus('Saved folder cover.jpg.')
  }

  const hasChanges=review?.tracks.some(match=>match.changes.length)
  return <dialog ref={dialog} aria-labelledby="discovery-heading" className="error-dialog discovery-dialog"
    onCancel={event=>{event.preventDefault();if (!busy) close()}}>
    <h2 id="discovery-heading">Discover metadata</h2>
    <div className="discovery-content">
      {!review ? <>
        <form onSubmit={event=>{
          event.preventDefault()
          void run('Searching MusicBrainz…',async()=>{
            setReleases([])
            const result=await api.discoverMetadata(session,{kind:'search',...query})
            setReleases(result.releases || [])
            if (!result.releases?.length) setStatus('No releases found. Check the artist and album names or try recognizing a song.')
          })
        }}>
          <label>Artist<input value={query.artist} maxLength={250} disabled={!!busy} onChange={event=>{
            setQuery({...query,artist:event.target.value});setReleases([])
          }}/></label>
          <label>Album<input value={query.album} maxLength={250} disabled={!!busy} onChange={event=>{
            setQuery({...query,album:event.target.value});setReleases([])
          }}/></label>
          <button disabled={!!busy || !query.album.trim()}>Find release</button>
        </form>
        {!!releases.length && <div className="discovery-results">
          {releases.map(release=><button key={release.id} disabled={!!busy} onClick={()=>void openRelease(release)}>
            {releaseLabel(release)}{release.score!==undefined && <small>MusicBrainz search score {release.score}%</small>}
          </button>)}
        </div>}
        <details>
          <summary>Recognize a song with AcoustID</summary>
          <small>Creates a fingerprint on this device and sends it to AcoustID. The audio file stays on this device.</small>
          <label>Track<select disabled={!!busy} value={trackId} onChange={event=>setTrackId(event.target.value)}>
            {tracks.map(track=><option key={track.id} value={track.id}>{track.name.split('/').at(-1)}</option>)}
          </select></label>
          <details>
            <summary>AcoustID keys</summary>
            <label>Application key<input type="password" autoComplete="off" value={keys.clientKey} maxLength={256} disabled={!!busy}
              onChange={event=>setKeys({...keys,clientKey:event.target.value})}/></label>
            <label>User key<input type="password" autoComplete="off" value={keys.userKey} maxLength={256} disabled={!!busy}
              onChange={event=>setKeys({...keys,userKey:event.target.value})}/></label>
          </details>
          <button disabled={!!busy || !trackId} onClick={()=>void run('Recognizing song…',async()=>{
            setRecordings([])
            const result=await api.discoverMetadata(session,{kind:'recognize',id:trackId,
              clientKey:keys.clientKey.trim() || undefined,userKey:keys.userKey.trim() || undefined})
            setRecognizedTrack(trackId)
            setRecordings(result.recordings || [])
            if (!result.recordings?.length) setStatus('AcoustID found no recording for this track.')
          })}>Recognize song</button>
        </details>
        {recordings.map(recording=><div className="discovery-results" key={recording.id}>
          <strong>{[recording.artist,recording.title].filter(Boolean).join(' · ')}</strong>
          <small>AcoustID match {recording.score}%</small>
          <button disabled={!!busy} onClick={()=>void run('Preparing recording review…',()=>showReview(recording.title,'AcoustID',[
            {id:recognizedTrack,score:recording.score,evidence:['Audio fingerprint'],patch:{title:recording.title,artist:recording.artist}}
          ]))}>Review recording tags</button>
          {recording.releases.map(release=><button key={release.id} disabled={!!busy} onClick={()=>void openRelease(release,recording)}>{releaseLabel(release)}</button>)}
        </div>)}
      </> : <>
        <div className="dup-tools"><button disabled={!!busy} onClick={()=>{setReview(undefined);setStatus('')}}>Back to results</button>
          <strong>{review.label}</strong></div>
        <small>{review.source} · {review.tracks.length} of {tracks.length} tracks matched</small>
        {readOnly && <p>Drive is read-only. Suggestions can be reviewed here.</p>}
        {hasChanges ? <>
          <button disabled={!!busy || readOnly || !review.tracks.some(match=>match.changes.some(c=>c.missing))}
            onClick={selectMissing}>Select missing fields</button>
          <table><thead><tr><th>Apply field</th><th>Current</th><th>Suggested</th></tr></thead>
            {review.tracks.filter(match=>match.changes.length).map(({track,score,evidence,changes})=><tbody key={track.id}>
              <tr><th colSpan={3}>{track.name.split('/').at(-1)}<small>{score}% confidence · {evidence.join(' · ')}</small></th></tr>
              {changes.map(({field,before,after,missing})=>{
                const key=`${track.id}:${field}`
                return <tr key={field}><td><label><input type="checkbox" checked={chosen.has(key)} disabled={!!busy || readOnly}
                  onChange={()=>toggle(key)}/> {labels[field]}</label></td><td>{missing ? 'Missing' : before}</td><td>{after}</td></tr>
              })}
            </tbody>)}
          </table>
        </> : <p>{review.tracks.length ? 'The matched tracks already have the suggested tags.' : 'No track matches could be verified for this release.'}</p>}
        {review.cover && <div className="discovery-art">
          {art && !currentCoverMissing && <div><strong>Current artwork</strong><img src={`/cover/${coverTrack}`} alt="Current album artwork"
            onError={()=>setCurrentCoverMissing(true)}/></div>}
          <div><strong>Cover Art Archive</strong>
            {coverState==='missing' ? <small>No artwork available for this release.</small> :
              <img ref={coverImage} src={review.cover} alt="Suggested album artwork" onLoad={()=>setCoverState(old=>old==='saved'?old:'available')}
                onError={()=>setCoverState('missing')}/>}
            <button disabled={!!busy || readOnly || !art || coverState!=='available'} onClick={()=>{
              if (art?.version && !confirm('Replace the existing cover.jpg for this folder?')) return
              void run('Saving cover…',saveArtwork)
            }}>{coverState==='saved'?'Cover saved':art?.version?'Replace folder cover':'Save folder cover'}</button>
          </div>
        </div>}
      </>}
    </div>
    <small className="discovery-status" role="status">{busy || status}</small>
    <div className="delete-actions">
      <button disabled={!!busy} onClick={close}>Close</button>
      {review && <button disabled={!!busy || readOnly || !chosen.size} onClick={()=>void run('Saving selected tags…',apply)}>Save selected tags</button>}
    </div>
  </dialog>
}
