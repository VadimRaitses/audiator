const headers = {'User-Agent':'Audiator/1.0 (https://github.com/VadimRaitses/audiator)'}
let nextSearch = 0
const releases = new Set<string>()
const releaseCovers = new Set<string>()
const mbid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
interface Release {
  id:string
  title:string
  'artist-credit'?:{name:string}[]
  'first-release-date'?:string
}

export async function searchCovers(query:string) {
  if (typeof query!=='string' || !query.trim() || query.length>250) throw Error('Enter an artist or album.')
  const data=await musicBrainz('release-group',{query,limit:'12'})
  const groups:Release[] = data['release-groups']
  releases.clear()
  for (const group of groups) releases.add(group.id)
  return groups.map(item=>({
    id:item.id,title:item.title,artist:item['artist-credit']?.[0]?.name,year:item['first-release-date']?.slice(0,4)
  }))
}

export function releaseCover(id:string) {
  if (!mbid.test(id)) throw Error('Invalid release')
  releaseCovers.delete(id)
  if (releaseCovers.size>=100) releaseCovers.delete(releaseCovers.values().next().value!)
  releaseCovers.add(id)
  return '/cover/release-'+id+'?online=1'
}

// Only follow Cover Art Archive redirects to Internet Archive image servers.
export async function onlinePicture(id:string) {
  const release = id.startsWith('release-')
  const key = release ? id.slice(8) : id
  if (!mbid.test(key) || !(release ? releaseCovers : releases).has(key)) throw Error('Invalid release')
  let url = new URL('https://coverartarchive.org/'+(release?'release/':'release-group/')+key+'/front-500')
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

const responses=new Map<string,{until:number,data:Record<string,any>}>()
export async function musicBrainz(endpoint:string,params:Record<string,string>) {
  const url=new URL('https://musicbrainz.org/ws/2/'+endpoint)
  url.search=new URLSearchParams({...params,fmt:'json'}).toString()
  const cached=responses.get(url.href)
  if (cached && cached.until>Date.now()) return cached.data
  const start=Math.max(Date.now(),nextSearch)
  nextSearch=start+1050
  const delay=start-Date.now()
  if (delay>0) await new Promise(resolve=>setTimeout(resolve,delay))
  const response=await fetch(url,{headers,redirect:'error',signal:AbortSignal.timeout(12000)}).catch(()=>{
    throw Error('Cannot reach MusicBrainz. Check your connection and try again.')
  })
  if (!response.ok) throw Error('MusicBrainz is unavailable. Try again later.')
  const data=await response.json()
  if (responses.size>=100) responses.delete(responses.keys().next().value!)
  responses.set(url.href,{until:Date.now()+3600000,data})
  return data
}
