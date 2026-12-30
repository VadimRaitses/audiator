import type { CollectionTrack } from '../model'

export const foldText=(s?:string)=>s?.normalize().trim().replace(/\s+/g,' ').toLowerCase() || ''
const format=(t:CollectionTrack)=>foldText(t.name.split('.').pop())
const stem=(t:CollectionTrack)=>foldText(t.name.replace(/\.[^./]+$/,''))
const tags=(t:CollectionTrack)=>[t.title,t.artist,t.album,t.genre].map(foldText).join('\0')
const identity=(t:CollectionTrack)=>{
  const title=foldText(t.title)
  return foldText(t.artist) && title && !/^(?:(?:audio\s*)?track|song|untitled)\s*\d*$/.test(title)
    ? foldText(t.artist)+'\0'+title : ''
}
export interface Difference {
  source?:CollectionTrack
  target?:CollectionTrack
  reason?:string
  changes:string[]
}

// Pair each track once. Reserve matching paths before considering reorganized albums.
export function compareCollections(source:CollectionTrack[],target:CollectionTrack[]) {
  const paths=new Map<string,number[]>(), names=new Map<string,number[]>()
  function add(map:Map<string,number[]>,key:string,i:number) {
    if (!key) return
    if (!map.has(key)) map.set(key,[])
    map.get(key)!.push(i)
  }
  target.forEach((track,i)=>{add(paths,stem(track),i);add(names,identity(track),i)})
  const used=new Set<number>()
  const result:Difference[]=source.map(track=>({source:track,changes:[]}))
  for (const byPath of [true,false]) for (const row of result) {
    if (row.target) continue
    const a=row.source!
    const options=(byPath ? paths.get(stem(a)) : names.get(identity(a))) || []
    let best=-1,score=-1
    for (const i of options) {
      const b=target[i]
      if (used.has(i) || (a.duration && b.duration && Math.abs(a.duration-b.duration)>2)) continue
      if (byPath && identity(a) && identity(b) && identity(a)!==identity(b)) continue
      const rank=4*Number(foldText(a.name)===foldText(b.name))+2*Number(foldText(a.album)===foldText(b.album))+Number(format(a)===format(b))
      if (rank>score) {best=i;score=rank}
    }
    if (best<0) continue
    used.add(best)
    const b=row.target=target[best]
    row.reason=byPath?'Relative path':'Artist and title'
    if (tags(a)!==tags(b)) row.changes.push('Tags')
    if (format(a)!==format(b) || (a.lossless!=null && b.lossless!=null && a.lossless!==b.lossless) ||
        (a.bitrate && b.bitrate && Math.round(a.bitrate/1000)!==Math.round(b.bitrate/1000))) row.changes.push('Quality')
    if (foldText(a.name)!==foldText(b.name)) row.changes.push('Path')
  }
  target.forEach((track,i)=>{if (!used.has(i)) result.push({target:track,changes:[]})})
  return result
}

export function missingGroups(rows:CollectionTrack[],other:CollectionTrack[],albums:boolean) {
  const key=(r:CollectionTrack)=>foldText(r.artist)+(albums?'\0'+foldText(r.album):'')
  const known=new Set(other.map(key))
  const groups=new Map<string,CollectionTrack[]>()
  for (const row of rows) {
    const id=key(row)
    if (!foldText(row.artist) || (albums && !foldText(row.album)) || known.has(id)) continue
    if (!groups.has(id)) groups.set(id,[])
    groups.get(id)!.push(row)
  }
  return [...groups.values()].sort((a,b)=>a[0].artist!.localeCompare(b[0].artist!))
}
