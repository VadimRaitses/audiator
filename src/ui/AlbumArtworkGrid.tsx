import { useMemo } from 'react'
import type { Track } from '../model'
import { compare } from './browse'

interface AlbumCard {
  key:string
  folder:string
  title:string
  album?:string
  artists:Set<string>
  cover:string
  count:number
}

export function AlbumArtworkGrid({rows,open}:{rows:Track[],open:(folder:string,album?:string)=>void}) {
  const albums = useMemo(()=>{
    const result = new Map<string,AlbumCard>()
    for (const row of rows) {
      if (!row.id) continue
      const folder = row.name.split('/').slice(0,-1).join('/')
      const key = JSON.stringify([folder,row.album])
      let album = result.get(key)
      if (!album) {
        album = {key,folder,album:row.album,title:row.album || folder.split('/').at(-1) || 'Unknown album',
          artists:new Set(),cover:row.id,count:0}
        result.set(key,album)
      }
      if (!album.count || row.hasEmbeddedArtwork) album.cover = row.id
      if (row.artist) album.artists.add(row.artist)
      album.count++
    }
    return [...result.values()].sort((a,b)=>compare(a.title,b.title) || compare(a.folder,b.folder))
  },[rows])

  return <section className="album-artwork-panel" aria-label="Album artwork">
    {albums.length ? <ul className="album-artwork-grid">
      {albums.map(album=><li key={album.key}><button type="button" className="album-artwork-card"
        onClick={()=>open(album.folder,album.album)} title={album.folder || album.title}>
        <span className="album-artwork-image" aria-hidden="true"><span>♫</span><img
          key={album.cover} src={'/cover/'+album.cover} alt="" loading="lazy" decoding="async"
          onError={event=>event.currentTarget.hidden=true}/></span>
        <strong>{album.title}</strong>
        <small>{album.artists.size===1 ? [...album.artists][0]+' · ' : ''}{album.count} {album.count===1?'track':'tracks'}</small>
      </button></li>)}
    </ul> : <p className="album-artwork-empty">No albums in the loaded tracks.</p>}
  </section>
}
