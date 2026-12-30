import {useState} from 'react'
import type {AppleGenreMatch,GenreMatch,Track,Patch} from '../model'
import {standardGenre} from '../genres'
import {api} from './api'
import {googleSearch} from './MusicLink'

export function genreQuery(dir:string,rows:Track[],draft:Patch,artistFolder=false) {
  const parts=dir.split(/[\\/]/).filter(Boolean)
  const shared=(key:'artist'|'album')=>{
    const values=new Set(rows.map(r=>r[key]?.trim()).filter(Boolean))
    return values.size===1 ? [...values][0] : undefined
  }
  const artist=draft.artist?.trim() || shared('artist') || (artistFolder ? parts.at(-1) : parts.at(-2) || parts.at(-1)) || ''
  const album=artistFolder?'':draft.album?.trim() || shared('album') || (parts.length>1 ? parts.at(-1) : '') || ''
  return {artist,album}
}

export function GenreLookup({session,initial,legacy,choose,close}:{
  session:string,initial:{artist:string,album:string},legacy:boolean,choose:(value:string)=>void,close:()=>void
}) {
  const [artist,setArtist]=useState(initial.artist)
  const [album,setAlbum]=useState(initial.album)
  const [matches,setMatches]=useState<GenreMatch[]>([])
  const [appleMatches,setAppleMatches]=useState<AppleGenreMatch[]>([])
  const [current,setCurrent]=useState<GenreMatch>()
  const [genres,setGenres]=useState<string[]>([])
  const [notice,message]=useState('')
  const [busy,setBusy]=useState(false)
  function reset(){setMatches([]);setAppleMatches([]);setCurrent(undefined);setGenres([]);message('')}
  async function lookup(match:GenreMatch){
    setCurrent(match)
    const names=await api.genreLookup(session,match)
    setGenres(names)
    return names.length>0
  }
  async function run(match?:GenreMatch,artistOnly=false){
    const albumSearch=!artistOnly && match?.type!=='artist' && !!album.trim()
    setBusy(true)
    setGenres([])
    setAppleMatches([])
    message('Searching MusicBrainz…')
    let reason='MusicBrainz has no genre for this result.'
    try {
      try {
        if (!match) {
          setCurrent(undefined)
          setMatches([])
          const found=await api.genreSearch(session,artist,artistOnly?'':album)
          setMatches(found)
          if (found.length>1) return message('Choose the matching artist or album.')
          match=found[0]
        }
        if (match && await lookup(match)) return message('Choose a genre from MusicBrainz.')
        if (!match) reason='MusicBrainz found no matches.'
      } catch(e){reason=(e as Error).message}

      if (!albumSearch) return message(reason)
      message('Searching Apple iTunes Store…')
      const found=await api.appleGenreSearch(session,artist,album)
      setAppleMatches(found)
      message(found.length ? 'Choose a genre from the matched album.' : `${reason} Apple iTunes Store found no matching album with a genre.`)
    } catch(e){message(`${reason} ${(e as Error).message}`)} finally {setBusy(false)}
  }
  function genreButton(genre:string){
    const standard=standardGenre(genre)
    return <button key={genre} disabled={busy || (legacy && !standard)} onClick={()=>choose(standard || genre)}>{standard || genre}</button>
  }
  return <dialog className="error-dialog genre-lookup" aria-label="Suggest genre" onCancel={close}
    ref={el=>{if(el && !el.open) el.showModal()}}>
    <strong>Suggest genre</strong>
    <small>Search sends these names to MusicBrainz and may check Apple iTunes Store for an album genre. Your audio stays on this device.</small>
    <label>Artist<input disabled={busy} value={artist} maxLength={250} onChange={e=>{reset();setArtist(e.target.value)}}/></label>
    <label>Album (optional)<input disabled={busy} value={album} maxLength={250} onChange={e=>{reset();setAlbum(e.target.value)}}/></label>
    <div className="dup-tools">
      <button disabled={busy || !artist.trim()} onClick={()=>run(undefined,true)}>Search artist</button>
      <button disabled={busy || !artist.trim() || !album.trim()} onClick={()=>run()}>Search album</button>
      {!!artist.trim() && <a className="music-link" href={googleSearch([artist.trim(),album.trim(),'music genre'].filter(Boolean).join(' '))}
        target="_blank" rel="noopener noreferrer">Search Google</a>}
    </div>
    <div className="genre-results">
      {matches.map(m=><button key={m.id} disabled={busy} aria-pressed={current?.id===m.id} onClick={()=>run(m)}>{m.label}</button>)}
    </div>
    <small role="status">{notice}</small>
    <div className="dup-tools">{genres.map(genreButton)}</div>
    {!!appleMatches.length && <div className="genre-results">
      <strong>Apple iTunes Store</strong>
      {appleMatches.map(m=><div className="dup-tools" key={m.id}><span>{m.label}</span>{genreButton(m.genre)}</div>)}
    </div>}
    {legacy && <small>Greyed-out genres are unavailable for ID3v1 tracks.</small>}
    <button onClick={close}>Close</button>
  </dialog>
}
