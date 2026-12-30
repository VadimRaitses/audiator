import {useState} from 'react'
import type {GenreMatch,Track,Patch} from '../model'
import {standardGenre} from '../genres'
import {api} from './api'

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
  const [current,setCurrent]=useState<GenreMatch>()
  const [genres,setGenres]=useState<string[]>([])
  const [notice,message]=useState('')
  const [busy,setBusy]=useState(false)
  function reset(){setMatches([]);setCurrent(undefined);setGenres([]);message('')}
  async function lookup(match:GenreMatch){
    setCurrent(match)
    setGenres([])
    const names=await api.genreLookup(session,match)
    setGenres(names)
    message(names.length?'Choose a suggested genre.':'No genres listed. Try another result or search by artist only.')
  }
  async function run(match?:GenreMatch,artistOnly=false){
    setBusy(true)
    message('Searching MusicBrainz…')
    try {
      if(match) return await lookup(match)
      setCurrent(undefined)
      setGenres([])
      setMatches([])
      const found=await api.genreSearch(session,artist,artistOnly?'':album)
      setMatches(found)
      if(found.length===1) await lookup(found[0])
      else message(found.length?'Choose the matching artist or album.':'No matches. Check the spelling or try the artist alone.')
    } catch(e){message((e as Error).message)} finally {setBusy(false)}
  }
  return <dialog className="error-dialog genre-lookup" aria-label="Suggest genre" onCancel={close}
    ref={el=>{if(el && !el.open) el.showModal()}}>
    <strong>Suggest genre · MusicBrainz</strong>
    <small>Search sends the names below to MusicBrainz. Your audio stays on this device.</small>
    <label>Artist<input disabled={busy} value={artist} maxLength={250} onChange={e=>{reset();setArtist(e.target.value)}}/></label>
    <label>Album (optional)<input disabled={busy} value={album} maxLength={250} onChange={e=>{reset();setAlbum(e.target.value)}}/></label>
    <div className="dup-tools">
      <button disabled={busy || !artist.trim()} onClick={()=>run(undefined,true)}>Search artist</button>
      <button disabled={busy || !artist.trim() || !album.trim()} onClick={()=>run()}>Search album</button>
    </div>
    <div className="genre-results">
      {matches.map(m=><button key={m.id} disabled={busy} aria-pressed={current?.id===m.id} onClick={()=>run(m)}>{m.label}</button>)}
    </div>
    <small role="status">{notice}</small>
    <div className="dup-tools">{genres.map(g=>{
      const standard=standardGenre(g)
      return <button key={g} disabled={busy || (legacy && !standard)} onClick={()=>choose(standard || g)}>{standard || g}</button>
    })}</div>
    {legacy && <small>Greyed-out genres are unavailable for ID3v1 tracks.</small>}
    <button onClick={close}>Close</button>
  </dialog>
}
