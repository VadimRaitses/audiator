import { MusicLink } from './MusicLink'
import { ArtworkDialog } from './ArtworkDialog'
import { adjacent, shuffled } from './queue'
import { useEffect, useRef, useState, type Ref } from 'react'
import { useAudition } from './PlaybackBoundary'
import type { Track } from '../model'

export interface PlaybackActions {
  play:(rows:Track[],id?:string)=>void
  remove:(id?:string,name?:string)=>void
}

export function clock(seconds:number) {
  return Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0')
}

interface Props {
  session:string
  rows:Track[]
  startId?:string
  report:(message:string)=>void
  actions?:Ref<PlaybackActions>
  sampleRates?:Record<string,number>
}

export function Player({session,rows,startId,report,actions,sampleRates}:Props) {
  const audition = useAudition()
  const controller = audition?.controller
  const [album,setAlbum] = useState<Track>()
  const [revision,setRevision] = useState(0)
  const [queue,setQueue] = useState<Track[]>([])
  const [current,setCurrent] = useState<string>()
  const [shuffle,setShuffle] = useState(false)
  const [playing,setPlaying] = useState(false)
  const [elapsed,setElapsed] = useState(0)
  const [duration,setDuration] = useState(0)
  const [volume,setVolume] = useState(1)
  const [queueOpen,setQueueOpen] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)
  const originalOrder = useRef<Track[]>([])
  const previewSeek = useRef(0)
  const request = useRef(0)
  const ids = queue.map(row=>row.id!)
  const track = current ? rows.find(row=>row.id===current) ?? queue.find(row=>row.id===current) : undefined
  const suggestion = rows.find(row=>row.id && row.id===startId) ?? rows.find(row=>row.id)
  const total = duration || track?.duration

  useEffect(()=>{
    const media = audio.current
    if (!media) return
    controller?.setMain(media)
    return ()=>{
      controller?.setMain(undefined)
      media.pause()
      media.removeAttribute('src')
      media.load()
    }
  },[controller])

  function stop() {
    request.current++
    const media = audio.current
    if (!media) return
    controller?.end(undefined,false)
    media.pause()
    media.removeAttribute('src')
    media.load()
    previewSeek.current=0
    setCurrent(undefined)
    setQueue([])
    originalOrder.current=[]
    setPlaying(false)
    setElapsed(0)
    setDuration(0)
    setQueueOpen(false)
  }

  function startMedia(media:HTMLAudioElement,fallback=false) {
    const pending = ++request.current
    void media.play().catch(error=>{
      if (request.current===pending && error.name!=='AbortError' && !media.error && media.isConnected)
        report(fallback ? 'Cannot start playback. Check FFmpeg availability.' : 'Could not start playback. '+error.message)
    })
  }

  function play(target:string|undefined,resume=false) {
    const media = audio.current
    if (!media || !target || !session) return
    controller?.end(undefined,false)
    const src = '/audio/'+encodeURIComponent(target)
    if (!resume || !media.getAttribute('src') || media.error) {
      setCurrent(target)
      setElapsed(0)
      setDuration(0)
      previewSeek.current=0
      media.src=src
    }
    startMedia(media)
  }

  function playQueue(source:Track[],requested?:string) {
    const playable = [...new Map(source.filter(row=>row.id).map(row=>[row.id,row])).values()]
    const target = requested && playable.some(row=>row.id===requested) ? requested : undefined
    const order = shuffle ? shuffled(playable.map(row=>row.id!),target) : playable.map(row=>row.id!)
    if (!order.length) return
    const byId = new Map(playable.map(row=>[row.id,row]))
    originalOrder.current=playable
    setQueue(order.map(id=>byId.get(id)!))
    play(target ?? order[0])
  }

  function remove(id?:string,name?:string) {
    const matches = (row:Track)=>!!(id && row.id===id || name && row.name===name)
    if (track && matches(track)) stop()
    else if (queue.some(matches)) setQueue(previous=>previous.filter(row=>!matches(row)))
  }

  useEffect(()=>{
    if (typeof actions==='function') {
      actions({play:playQueue,remove})
      return ()=>{actions(null)}
    }
    if (actions) {
      actions.current={play:playQueue,remove}
      return ()=>{actions.current=null}
    }
  })

  function advance(direction:1|-1,automatic=false) {
    const next = current && adjacent(ids,current,direction,automatic)
    if (next) play(next)
    else stop()
  }

  function toggleShuffle() {
    if (queue.length) {
      if (shuffle) setQueue(originalOrder.current.filter(row=>ids.includes(row.id!)))
      else {
        const byId = new Map(queue.map(row=>[row.id,row]))
        setQueue(shuffled(ids,current).map(id=>byId.get(id)!))
      }
    }
    setShuffle(!shuffle)
  }

  return <div className="player" role="region" aria-label="Track player">
    <audio ref={audio} preload="none"
      onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onEnded={()=>advance(1,true)}
      onTimeUpdate={event=>setElapsed(event.currentTarget.currentTime)}
      onLoadedMetadata={event=>{
        const media = event.currentTarget
        if (previewSeek.current && Number.isFinite(media.duration))
          media.currentTime=Math.min(media.duration,previewSeek.current)
        previewSeek.current=0
      }}
      onDurationChange={event=>{
        const value = event.currentTarget.duration
        setDuration(Number.isFinite(value) ? value : 0)
      }}
      onError={event=>{
        const media = event.currentTarget
        const src=media.getAttribute('src')
        if (!src || !current) return
        const code=media.error?.code
        if (track && !/\.mp3$/i.test(track.name) && !src.endsWith('/preview') && (code===3 || code===4)) {
          previewSeek.current=media.currentTime || elapsed
          media.src=src+'/preview'
          startMedia(media,true)
          return
        }
        setPlaying(false)
        report(src.endsWith('/preview') ? 'Cannot decode this track. Check the drive and FFmpeg installation.' :
          'Cannot play this track. Check the drive connection. If files moved, sync their shared parent folder.')
      }}/>
    <div className="player-album">
      {track?.id && <button className="art-button" title="Album artwork" aria-label="Album artwork" onClick={()=>setAlbum(track)}>
        <span aria-hidden="true">♫</span>
        <img key={track.id+':'+revision} src={'/cover/'+encodeURIComponent(track.id)+'?v='+revision} alt="" onError={e=>e.currentTarget.hidden=true}/>
      </button>}
      <div className="now-playing">
        <strong>{track?.title || track?.name.split('/').at(-1) || (session ? 'No track playing' : 'Choose a folder to play music')}</strong>
        <small>{!track && suggestion && 'Ready · '+(suggestion.title || suggestion.name)}<MusicLink artist={track?.artist}/>{track?.artist && track.album && ' · '}
          {track?.album && <MusicLink artist={track.artist} album={track.album}/>}</small>
        {track && <small>{[track.name.split('.').at(-1)?.toUpperCase(),track.bitrate && Math.round(track.bitrate/1000)+' kbps',
          sampleRates?.[track.name] && sampleRates[track.name]+' Hz'].filter(Boolean).join(' · ')}</small>}
      </div>
    </div>
    {album && <ArtworkDialog session={session} track={album} close={saved=>{
      setAlbum(undefined)
      if (saved) setRevision(value=>value+1)
    }}/>}
    <div className="transport">
      <button aria-label="Previous track" title="Previous track" disabled={queue.length<2 || !!audition?.mode} onClick={()=>advance(-1)}>⏮</button>
      <button disabled={!session || (!track && !suggestion) || !!audition?.mode} onClick={()=>{
        if (playing) audio.current?.pause()
        else if (current) play(current,true)
        else playQueue(rows,startId)
      }}>{playing ? 'Pause' : '▶ Play'}</button>
      <button disabled={!current && !audition?.mode} onClick={stop}>■ Stop</button>
      <button aria-label="Next track" title="Next track" disabled={queue.length<2 || !!audition?.mode} onClick={()=>advance(1)}>⏭</button>
      <button aria-pressed={shuffle} onClick={toggleShuffle}>Shuffle</button>
    </div>
    <div className="timeline">
      <span>{clock(elapsed)}</span>
      <input type="range" aria-label="Playback progress" title="Drag or click to seek"
        min={0} max={total || 1} step={0.1} value={Math.min(elapsed,total || 1)}
        aria-valuetext={total ? clock(elapsed)+' of '+clock(total) : clock(elapsed)}
        disabled={!duration || !!audition?.mode}
        onChange={event=>{
          const media = audio.current
          if (!media || !duration) return
          media.currentTime=event.currentTarget.valueAsNumber
          setElapsed(media.currentTime)
        }}/>
      <span>{total ? clock(total) : '–:––'}</span>
    </div>
    <div className="player-options">
      <input type="range" aria-label="Volume" min={0} max={1} step={0.01} value={volume}
        onChange={event=>{
          const value=event.currentTarget.valueAsNumber
          if (controller) controller.setVolume(value)
          else if (audio.current) audio.current.volume=value
          setVolume(value)
        }}/>
      {audition?.mode ? <button type="button" onClick={()=>controller?.end()}>Return to queue</button>
        : <button type="button" aria-expanded={queueOpen} disabled={!queue.length} onClick={()=>setQueueOpen(!queueOpen)}>Queue</button>}
      <small role="status">{audition?.mode || (track ? 'Main queue' : 'Idle')}</small>
    </div>
    {queueOpen && <div className="player-queue" aria-label="Main queue">
      <ol>{queue.map((row,index)=><li key={row.id ?? index}>
        <button aria-current={row.id===current || undefined} onClick={()=>play(row.id)}>{row.title || row.name}</button>
      </li>)}</ol>
    </div>}
  </div>
}
