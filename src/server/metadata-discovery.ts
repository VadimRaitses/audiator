import {execFile} from 'node:child_process'
import {filenameTitle} from '../filename-title'
import {editableTags} from '../formats'
import type {DiscoveryAction, DiscoveryRecording, DiscoveryRelease, DiscoveryResult, DiscoveryTrackMatch, Patch} from '../model'
import {musicBrainz, releaseCover} from './cover-search'
import {active} from './library'
import {stamp, tracks} from './state'

const mbid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i
const validId = (id:unknown):id is string=>typeof id==='string' && mbid.test(id)
const clean = (s:unknown)=>typeof s==='string' && s.length<=500 && !/[\x00-\x1f]/.test(s) ? s.trim() || undefined : undefined
const fold = (s:string)=>s.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim()
const quote = (s:string)=>'"'+s.trim().replace(/["\\]/g,'\\$&')+'"'

interface Credit {
  name:string
  joinphrase?:string
}
interface Entity {
  id:string
  title:string
  'artist-credit'?:Credit[]
  artists?:Credit[]
  length?:number
}
interface Song extends Entity {
  recording?:Entity
  position?:number
  number?:string
}
interface Release extends Entity {
  date?:string | {year?:number}
  country?:string
  score?:number
  'track-count'?:number
  track_count?:number
  media?:{tracks?:Song[]}[]
  'cover-art-archive'?:{front?:boolean}
}
interface Recording extends Entity {
  releases?:Release[]
  releasegroups?:{releases?:Release[]}[]
}

function credit(entity?:Entity) {
  const artists = entity?.['artist-credit'] ?? entity?.artists
  if (!Array.isArray(artists) || !artists.every(a=>clean(a?.name) &&
      (a.joinphrase===undefined || typeof a.joinphrase==='string'))) return
  return clean(artists.map((a,i)=>a.name+(a.joinphrase ?? (i+1<artists.length?', ':''))).join(''))
}

function releaseInfo(item:Release):DiscoveryRelease | undefined {
  const title = clean(item?.title)
  if (!title || !validId(item.id)) return
  const date = typeof item.date==='string' ? item.date : String(item.date?.year ?? '')
  const count = item['track-count'] ?? item.track_count
  const score = Number(item.score)
  return {id:item.id,title,artist:credit(item),country:clean(item.country),
    date:/^[1-9]\d{3}(-\d{2}){0,2}$/.test(date) ? date : undefined,
    trackCount:count && Number.isInteger(count) && count>0 ? count : undefined,
    score:score>=0 && score<=100 ? Math.round(score) : undefined}
}

function candidates(items:Release[]) {
  const results = new Map<string,DiscoveryRelease>()
  for (const item of items) {
    const release = releaseInfo(item)
    if (release) results.set(release.id,release)
    if (results.size===20) break
  }
  return [...results.values()]
}

async function search(artist:string,album:string) {
  if (typeof artist!=='string' || typeof album!=='string' || !album.trim() ||
      artist.length>250 || album.length>250 || /[\x00-\x1f]/.test(artist+album))
    throw Error('Enter an album and optionally an artist.')
  const query = (artist.trim() ? 'artist:'+quote(artist)+' AND ' : '')+'release:'+quote(album)
  const result = await musicBrainz('release',{query,limit:'20'})
  if (!Array.isArray(result?.releases)) throw Error('MusicBrainz returned an invalid release list.')
  return candidates(result.releases)
}

function selected(ids:string[]) {
  if (!Array.isArray(ids) || !ids.length || ids.length>500 || new Set(ids).size!==ids.length)
    throw Error('Choose 1 to 500 different tracks.')
  const rows = new Map(active().rows.map(row=>[row.id,row]))
  return ids.map(id=>{
    const track = tracks.get(id), row = rows.get(id)
    if (!track || !row || row.name!==track.name || !editableTags(track.name))
      throw Error('Select known MP3 or FLAC tracks. Sync the folder first if the selection changed.')
    return {id,row,file:track.file,key:track.before.key}
  })
}

type Local = ReturnType<typeof selected>[number]

async function checkFiles(files:Local[]) {
  for (const {id,file,key} of files) {
    if (tracks.get(id)?.before.key!==key || (await stamp(file).catch(()=>undefined))?.key!==key)
      throw Error('File changed. Sync the folder and try again.')
  }
}

function apiKey(input?:string) {
  if (input===undefined || input==='') return ''
  if (typeof input!=='string' || !/^[\x21-\x7e]{1,256}$/.test(input.trim())) throw Error('Invalid AcoustID key.')
  return input.trim()
}

async function chromaprint(file:string) {
  try {
    const stdout = await new Promise<string>((resolve,reject)=>{
      execFile('fpcalc',['-json',file],{timeout:45000,windowsHide:true,maxBuffer:128*1024},
        (error,output)=>error ? reject(error) : resolve(output))
    })
    const {duration,fingerprint} = JSON.parse(stdout)
    if (!Number.isFinite(duration) || duration<1 || typeof fingerprint!=='string' || !/^[a-zA-Z0-9_-]+={0,2}$/.test(fingerprint))
      throw Error('Invalid fingerprint')
    return {duration:String(Math.round(duration)),fingerprint}
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code==='ENOENT') throw Error('Install Chromaprint fpcalc on the server PATH to recognize audio.')
    throw Error('Chromaprint could not fingerprint this track. Check the audio or search by album.')
  }
}

let nextLookup = 0
let backoff = 1000
async function lookup(body:URLSearchParams,client:string,user:string) {
  const url = 'https://api.acoustid.org/v2/lookup'
  const headers = {'Acoustid-App-Key':client,...(user ? {'Acoustid-User-Key':user} : {})}
  const start = Math.max(Date.now(),nextLookup)
  if (start>Date.now()+350) throw Error('AcoustID is busy. Wait before trying again.')
  nextLookup = start+350
  if (start>Date.now()) await new Promise(resolve=>setTimeout(resolve,start-Date.now()))
  const response = await fetch(url,{method:'POST',headers,body,redirect:'error',signal:AbortSignal.timeout(15000)})
    .catch(()=>{throw Error('Cannot reach AcoustID. Check your connection and try again.')})
  if (response.status===429) {
    nextLookup = Date.now()+backoff
    backoff = Math.min(backoff*2,60000)
    throw Error('AcoustID is busy. Wait before trying again.')
  }
  const data = await response.json().catch(()=>undefined)
  if (data?.error?.code===21) throw Error('AcoustID requires a user key. Enter it and try again.')
  if (!response.ok || data?.status!=='ok' || !Array.isArray(data.results))
    throw Error('AcoustID lookup failed. Check the application and user keys or try again later.')
  backoff = 1000
  const recordings = new Map<string,DiscoveryRecording>()
  for (const item of data.results) {
    if (typeof item?.score!=='number' || !(item.score>=0.6 && item.score<=1) || !Array.isArray(item.recordings)) continue
    const score = Math.round(item.score*100)
    for (const row of item.recordings as Recording[]) {
      const title = clean(row?.title)
      if (!title || !validId(row.id) || (recordings.get(row.id)?.score ?? 0)>=score) continue
      const releases = Array.isArray(row.releases) ? [...row.releases] : []
      if (Array.isArray(row.releasegroups)) {
        for (const group of row.releasegroups) if (Array.isArray(group?.releases)) releases.push(...group.releases)
      }
      recordings.set(row.id,{id:row.id,title,artist:credit(row),score,releases:candidates(releases)})
    }
  }
  return [...recordings.values()].sort((a,b)=>b.score-a.score).slice(0,10)
}

// Bind the recording evidence to the exact registered file that generated it.
const recognized = new Map<string,{key:string,recordings:DiscoveryRecording[]}>()
async function recognize(action:Extract<DiscoveryAction,{kind:'recognize'}>) {
  const [local] = selected([action.id])
  const client = apiKey(action.clientKey) || apiKey(process.env.ACOUSTID_API_KEY)
  const user = apiKey(action.userKey) || apiKey(process.env.ACOUSTID_USER_KEY)
  if (!client) throw Error('Enter an AcoustID application key or set ACOUSTID_API_KEY to recognize audio.')
  await checkFiles([local])
  const fingerprint = await chromaprint(local.file)
  await checkFiles([local])
  const body = new URLSearchParams({...fingerprint,meta:'recordings releasegroups releases',format:'json'})
  const recordings = await lookup(body,client,user)
  await checkFiles([local])
  recognized.delete(action.id)
  if (recognized.size>=50) recognized.delete(recognized.keys().next().value!)
  recognized.set(action.id,{key:local.key,recordings})
  return recordings
}

function match(local:Local,song:Song,release:DiscoveryRelease,recording?:DiscoveryRecording):DiscoveryTrackMatch | undefined {
  const {row,id} = local
  const title = clean(song?.title) ?? clean(song?.recording?.title)
  if (!title || (recording && recording.id!==song.recording?.id)) return
  const artist = credit(song) ?? credit(song.recording) ?? release.artist
  const fileTitle = filenameTitle(row.name)
  const number = Number(song.number ?? song.position)
  const trackNumber = Number.isInteger(number) && number>0 && number<=9999 ? String(number) : undefined
  const fileNumber = /^(\d{1,3})[ ._-]+/.exec(fileTitle)
  const sameNumber = !!trackNumber && number===Number(row.trackNumber || fileNumber?.[1])
  const length = song.length ?? song.recording?.length
  const delta = row.duration && length && length>0 ? Math.abs(row.duration-length/1000) : Infinity
  if (delta!==Infinity && delta>8) return
  const name = fold(title)
  const sameTag = !!name && fold(row.title ?? '')===name
  const sameFile = !!name && (fold(fileTitle)===name || (!!fileNumber && fold(fileTitle.slice(fileNumber[0].length))===name))
  const sameTitle = (sameTag || sameFile) && !/^(?:track\s*)?\d{1,3}$/.test(name)
  const close = delta<=3
  if (!recording && !sameTitle && !(sameNumber && close)) return
  const evidence:string[] = []
  if (recording) evidence.push('AcoustID recording')
  if (sameTitle) evidence.push(sameTag ? 'Title' : 'Filename')
  if (sameNumber) evidence.push('Track number')
  if (close) evidence.push('Duration within 3 s')
  const score = recording?.score ?? (sameTitle ? 75+(sameNumber?10:0)+(close?13:0) : 65)
  const values:Patch = {title,artist,album:release.title,year:release.date?.slice(0,4),trackNumber}
  const patch:Patch = {}
  for (const field of Object.keys(values) as (keyof Patch)[]) {
    if (values[field] && (values[field]!==row[field] || (field==='title' && row.titleMissing))) patch[field] = values[field]
  }
  return {id,patch,score,evidence}
}

async function preview(action:Extract<DiscoveryAction,{kind:'release'}>) {
  if (!validId(action.id)) throw Error('Choose a valid MusicBrainz release.')
  const files = selected(action.ids)
  const ref = action.recording
  const source = ref && files.find(f=>f.id===ref.trackId)
  const saved = source && recognized.get(source.id)
  const recording = saved?.recordings.find(r=>r.id===ref?.id)
  if (ref && (!recording || saved?.key!==source?.key || !recording.releases.some(r=>r.id===action.id)))
    throw Error('Recognize this track again before choosing a release.')
  await checkFiles(files)
  const item = await musicBrainz('release/'+action.id,{inc:'recordings artist-credits'}) as Release
  const release = releaseInfo(item)
  if (!release || release.id!==action.id || !Array.isArray(item.media)) throw Error('MusicBrainz returned an invalid release.')
  const songs = item.media.flatMap(m=>Array.isArray(m?.tracks) ? m.tracks : [])
  release.trackCount = songs.length
  // Require a unique best candidate in both directions. Disc positions often repeat.
  const choices = files.flatMap(file=>{
    const options = songs.flatMap(song=>{
      const result = match(file,song,release,file===source ? recording : undefined)
      return result ? [{song,result}] : []
    }).sort((a,b)=>b.result.score-a.result.score)
    return !options.length || options[0].result.score===options[1]?.result.score ? [] : [options[0]]
  })
  const matches = choices.filter(c=>!choices.some(other=>c!==other && c.song===other.song &&
    other.result.score>=c.result.score)).map(c=>c.result)
  await checkFiles(files)
  return {release,tracks:matches,cover:item['cover-art-archive']?.front ? releaseCover(release.id) : undefined}
}

export async function discoverMetadata(action:DiscoveryAction):Promise<DiscoveryResult> {
  switch (action?.kind) {
    case 'search': return {releases:await search(action.artist,action.album)}
    case 'recognize': return {recordings:await recognize(action)}
    case 'release': return {preview:await preview(action)}
    default: throw Error('Choose a metadata lookup.')
  }
}
