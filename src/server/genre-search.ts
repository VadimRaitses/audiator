import type { GenreMatch } from '../model'
import { musicBrainz } from './cover-search'

interface Entity {
  id:string
  name?:string
  title?:string
  disambiguation?:string
  'artist-credit'?:{name:string}[]
  'first-release-date'?:string
}
const uuid=/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const quote=(text:string)=>'"'+text.replace(/["\\]/g,'\\$&')+'"'

export async function genreSearch(artist:string,album:string):Promise<GenreMatch[]> {
  if (typeof artist!=='string' || typeof album!=='string' || !artist.trim() ||
      artist.length>250 || album.length>250 || /[\r\n]/.test(artist+album)) throw Error('Enter an artist and optionally an album.')
  const type=album.trim()?'release-group':'artist'
  const query='artist:'+quote(artist.trim())+(album.trim()?' AND releasegroup:'+quote(album.trim()):'')
  const data=await musicBrainz(type,{query,limit:'8'})
  const entities:Entity[]=data[type==='artist'?'artists':'release-groups'] || []
  return entities.filter(e=>uuid.test(e.id)).map(e=>({
    id:e.id,type,label:[e['artist-credit']?.map(a=>a.name).join(', '),e.name || e.title,
      e['first-release-date']?.slice(0,4),e.disambiguation].filter(Boolean).join(' · ')
  }))
}

export async function genreLookup(type:GenreMatch['type'],id:string):Promise<string[]> {
  if (!['artist','release-group'].includes(type) || typeof id!=='string' || !uuid.test(id)) throw Error('Choose a valid MusicBrainz result.')
  const data=await musicBrainz(type+'/'+id,{inc:'genres'})
  const genres:{name:string,count:number}[]=data.genres || []
  return genres.filter(g=>g.name && g.count>0).sort((a,b)=>b.count-a.count).slice(0,12).map(g=>g.name)
}
