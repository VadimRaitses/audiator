import { MusicLink } from './MusicLink'
import { ArtworkDialog } from './ArtworkDialog'
import { adjacent, shuffled } from './queue'
import { useEffect, useRef, useState } from 'react'
import type { Track } from '../model'

function clock(seconds:number) {
  return Math.floor(seconds/60)+':'+String(Math.floor(seconds%60)).padStart(2,'0')
}

interface Props {
  session:string
  rows:Track[]
  startId?:string
  report:(message:string)=>void
}

export function Player({session,rows,startId,report}:Props) {
  const [album,setAlbum] = useState<Track>()
  const [revision,setRevision] = useState(0)
  const ids = rows.flatMap(row=>row.id ? [row.id] : [])
  const [current,setCurrent] = useState(startId)
  const [shuffle,setShuffle] = useState<string[] | null>(null)
  const available = new Set(ids)
  const previous = new Set(shuffle)
  const order = shuffle ? [...shuffle.filter(id=>available.has(id)),...ids.filter(id=>!previous.has(id))] : ids
  const id = current && available.has(current) ? current : order[0]
  const track = id ? rows.find(row=>row.id===id) : undefined
  const audio = useRef<HTMLAudioElement>(null)
  const [playing,setPlaying] = useState(false)
  const [elapsed,setElapsed] = useState(0)
  const [duration,setDuration] = useState(0)
  const total = duration || track?.duration

  useEffect(()=>{
    const media = audio.current
    return ()=>{
      media?.pause()
      media?.removeAttribute('src')
      media?.load()
    }
  },[])

  function stop() {
    const media = audio.current
    if (!media) return
    media.pause()
    media.currentTime = 0
    setPlaying(false)
    setElapsed(0)
  }

  useEffect(()=>{
    if (current && current !== id) {
      stop()
      setCurrent(undefined)
      setDuration(0)
    }
  },[current,id])

  function play(target:string | undefined) {
    const media = audio.current
    if (!media || !target) return
    setCurrent(target)
    if (target !== current || !media.src || media.error) {
      setElapsed(0)
      setDuration(0)
      media.src = '/audio/'+target
    } else {
      media.currentTime = 0
    }
    media.play().catch(error=>{
      if (error.name !== 'AbortError' && !media.error && media.isConnected)
        report('Could not start playback. '+error.message)
    })
  }

  function advance(direction:1|-1, automatic=false) {
    const next = id && adjacent(order,id,direction,automatic)
    if (next) play(next)
    else {
      stop()
      setCurrent(order[0])
      setDuration(0)
      audio.current?.removeAttribute('src')
      audio.current?.load()
    }
  }

  function toggleShuffle() {
    if (shuffle) {
      setShuffle(null)
      return
    }
    const mix = shuffled(ids,playing ? id : undefined)
    setShuffle(mix)
    if (!playing) play(mix[0])
  }

  return <div className="player"  role="region" aria-label="Track player">
    <audio ref={audio} preload="none"
      onPlay={()=>setPlaying(true)} onPause={()=>setPlaying(false)} onEnded={()=>advance(1,true)}
      onTimeUpdate={e=>setElapsed(e.currentTarget.currentTime)}
      onDurationChange={e=>{
        const value = e.currentTarget.duration
        setDuration(Number.isFinite(value) ? value : 0)
      }}
      onError={e=>{
        const media = e.currentTarget
        if (id && track && !/\.mp3$/i.test(track.name) && media.src.endsWith('/audio/'+id) &&
            (media.error?.code===3 || media.error?.code===4)) {
          media.src = '/audio/'+id+'/preview'
          void media.play().catch(()=>{if (!media.error) report('Cannot start playback. Check FFmpeg availability.')})
          return
        }
        if (media.src.endsWith('/preview')) {
          setPlaying(false)
          report('Cannot decode this track. Check the drive and FFmpeg installation.')
          return
        }
        setPlaying(false)
        report('Cannot play this track. Check the drive connection. If files moved, use ↻ on their shared parent folder.')
      }}/>
    <div className="player-album">
      {track?.id && <button className="art-button" title="Album artwork" aria-label="Album artwork" onClick={()=>setAlbum(track)}>
        <span aria-hidden="true">♫</span>
        <img key={track.id+':'+revision} src={'/cover/'+track.id+'?v='+revision} alt="" onError={e=>e.currentTarget.hidden=true}/>
      </button>}
      <div className="now-playing">
      <strong>{track?.title || 'Open a folder to play music'}</strong>
      <small><MusicLink artist={track?.artist}/>{track?.artist && track.album && ' · '}
        {track?.album && <MusicLink artist={track.artist} album={track.album}/>}</small>
    </div>
    </div>
    {album && <ArtworkDialog session={session} track={album} close={saved=>{
      setAlbum(undefined)
      if (saved) setRevision(value=>value+1)
    }}/>}
    <div className="transport">
      <button aria-label="Previous track" title="Previous track" disabled={ids.length<2} onClick={()=>advance(-1)}>⏮</button>
      <button disabled={!track || playing} onClick={()=>play(id)}>▶ Play</button>
      <button disabled={!playing && !elapsed} onClick={stop}>■ Stop</button>
      <button aria-label="Next track" title="Next track" disabled={ids.length<2} onClick={()=>advance(1)}>⏭</button>
      <button aria-pressed={!!shuffle} disabled={ids.length<2} onClick={toggleShuffle}>Shuffle</button>
    </div>
    <div className="timeline">
      <span>{clock(elapsed)}</span>
      <input type="range" aria-label="Playback progress" title="Drag or click to seek"
        min={0} max={total || 1} step={0.1} value={elapsed}
        aria-valuetext={total ? clock(elapsed)+' of '+clock(total) : clock(elapsed)}
        disabled={!playing || !duration}
        onChange={event=>{
          const media = audio.current
          if (!media) return
          media.currentTime = event.currentTarget.valueAsNumber
          setElapsed(media.currentTime)
        }}/>
      <span>{total ? clock(total) : '–:––'}</span>
    </div>
  </div>
}
