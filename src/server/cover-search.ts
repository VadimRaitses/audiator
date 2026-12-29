const headers = {'User-Agent':'Audiator/1.0 (https://github.com/VadimRaitses/audiator)'}
let nextSearch = 0
const releases = new Set<string>()
interface Release {
  id:string
  title:string
  'artist-credit'?:{name:string}[]
  'first-release-date'?:string
}

export async function searchCovers(query:string) {
  if (typeof query!=='string' || !query.trim() || query.length>250) throw Error('Enter an artist or album.')
  if (Date.now()<nextSearch) throw Error('Wait a second before searching again.')
  nextSearch = Date.now()+1000
  const url = new URL('https://musicbrainz.org/ws/2/release-group')
  url.search = new URLSearchParams({query,fmt:'json',limit:'12'}).toString()
  const response = await fetch(url,{headers,signal:AbortSignal.timeout(12000)}).catch(()=>{
    throw Error('Cannot reach MusicBrainz. Check your connection or browse local photos.')
  })
  if (!response.ok) throw Error('MusicBrainz search is unavailable. Try again later.')
  const data = await response.json()
  const groups:Release[] = data['release-groups']
  releases.clear()
  for (const group of groups) releases.add(group.id)
  return groups.map(item=>({
    id:item.id,title:item.title,artist:item['artist-credit']?.[0]?.name,year:item['first-release-date']?.slice(0,4)
  }))
}

// Only follow Cover Art Archive redirects to Internet Archive image servers.
export async function onlinePicture(id:string) {
  if (!releases.has(id) || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(id)) throw Error('Invalid release')
  let url = new URL('https://coverartarchive.org/release-group/'+id+'/front-500')
  const signal = AbortSignal.timeout(15000)
  for (let hop=0;hop<5;hop++) {
    const response = await fetch(url,{headers,signal,redirect:'manual'})
    const location = response.headers.get('location')
    if (response.status>=300 && response.status<400 && location) {
      await response.body?.cancel()
      url = new URL(location,url)
      if (url.protocol!=='https:' || url.port || !/(^|\.)(archive\.org|coverartarchive\.org)$/.test(url.hostname))
        throw Error('Unknown artwork host')
      continue
    }
    const type = response.headers.get('content-type')?.split(';')[0]
    if (!response.ok || !response.body || !type || !['image/jpeg','image/png','image/webp'].includes(type))
      throw Error('Cover unavailable')
    const chunks:Uint8Array[] = []
    let size = 0
    for await (const chunk of response.body) {
      size+=chunk.length
      if (size>4*1024*1024) throw Error('Cover too large')
      chunks.push(chunk)
    }
    return {type,bytes:Buffer.concat(chunks)}
  }
  throw Error('Cover unavailable')
}
