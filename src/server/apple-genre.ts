import type { AppleGenreMatch } from '../model'

interface Album {
  wrapperType?:string
  collectionType?:string
  collectionId?:number
  artistName?:string
  collectionName?:string
  primaryGenreName?:string
  releaseDate?:string
}

const fold=(name:string)=>name.normalize().trim().replace(/\s+/g,' ').toLowerCase()

export async function appleGenreSearch(artist:string,album:string):Promise<AppleGenreMatch[]> {
  if (typeof artist!=='string' || typeof album!=='string' || !artist.trim() || !album.trim() ||
      artist.length>250 || album.length>250 || /[\r\n]/.test(artist+album)) throw Error('Enter an artist and album.')
  const query=new URLSearchParams({term:[artist.trim(),album.trim()].join(' '),media:'music',entity:'album',limit:'12'})
  let results:Album[]
  try {
    const response=await fetch('https://itunes.apple.com/search?'+query,{redirect:'error',signal:AbortSignal.timeout(8000)})
    if (!response.ok) throw Error('iTunes Search request failed.')
    const data=await response.json()
    if (!Array.isArray(data?.results)) throw Error('Invalid iTunes Search response.')
    results=data.results
  } catch {
    throw Error('Apple iTunes Store search is unavailable. Try again later.')
  }

  const matches=new Map<number,AppleGenreMatch>()
  const artistName=fold(artist), albumName=fold(album)
  for (const row of results) {
    if (row?.wrapperType!=='collection' || row.collectionType!=='Album' || typeof row.collectionId!=='number' ||
        typeof row.artistName!=='string' || fold(row.artistName)!==artistName ||
        typeof row.collectionName!=='string' || fold(row.collectionName)!==albumName ||
        typeof row.primaryGenreName!=='string' || !row.primaryGenreName.trim()) continue
    const year=typeof row.releaseDate==='string' ? /^\d{4}(?=-)/.exec(row.releaseDate)?.[0] : undefined
    matches.set(row.collectionId,{id:row.collectionId,
      label:[row.artistName,row.collectionName,year].filter(Boolean).join(' · '),genre:row.primaryGenreName.trim()})
  }
  return [...matches.values()]
}
