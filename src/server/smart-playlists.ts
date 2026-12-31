import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { audioMime } from '../formats'
import type { Track } from '../model'
import { maxSmartRules, maxSmartTracks, type SmartPlaylistDefinition, type SmartPlaylistPreview, type SmartPlaylistRule } from '../smart-playlist'
import { libraryPath } from './platform'
import type { Library } from './state'

type Catalog = Pick<Library,'db'|'root'>
type Candidate = Track & {dateAdded?:number}

export function initSmartPlaylists(db:DatabaseSync) {
  db.exec(`CREATE TABLE IF NOT EXISTS smart_playlists (
    root TEXT NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,definition TEXT NOT NULL,seed TEXT NOT NULL,
    PRIMARY KEY(root,id));
    CREATE TABLE IF NOT EXISTS catalog_track_dates (
    root TEXT NOT NULL,name TEXT NOT NULL,added INTEGER NOT NULL,PRIMARY KEY(root,name));`)
}

const fold = (value:string)=>value.normalize().trim().toLowerCase()

const aliases = new Map([
  ['numetal','nu metal'],['nü metal','nu metal'],['nümetal','nu metal'],
  ['alt metal','alternative metal'],['alt. metal','alternative metal'],['alternativemetal','alternative metal'],
  ['thrash','thrash metal'],['old school metal','heavy metal'],['classic metal','heavy metal'],
  ['new wave of british heavy metal','nwobhm'],['metal core','metalcore'],
  ['alt rock','alternative rock'],['postgrunge','post grunge'],['hardrock','hard rock'],
])

const branches = new Map([
  ['metal',['heavy metal','thrash metal','alternative metal','metalcore','black metal','death metal',
    'doom metal','power metal','speed metal','progressive metal','industrial metal','symphonic metal','folk metal']],
  ['heavy metal',['nwobhm']],
  ['alternative metal',['nu metal']],
  ['black metal',['atmospheric black metal','symphonic black metal','melodic black metal']],
  ['death metal',['melodic death metal','technical death metal','deathcore']],
  ['metalcore',['melodic metalcore','deathcore']],
  ['rock',['hard rock','alternative rock','classic rock','progressive rock','punk rock']],
  ['alternative rock',['grunge','post grunge','indie rock']],
])

function genreKey(value:string) {
  const key = fold(value).replace(/[\s_\p{Dash_Punctuation}]+/gu,' ')
  return aliases.get(key) ?? key
}

function genrePredicate(terms:string[],includeBranches:boolean) {
  const keys = new Set(terms.map(genreKey))
  // Set iteration visits newly added descendants and skips duplicates.
  if (includeBranches) for (const key of keys) {
    for (const child of branches.get(key) ?? []) keys.add(child)
  }
  return (track:Candidate)=>genres(track).some(tag=>keys.has(genreKey(tag)))
}

function genres(track:Candidate) {
  if (!track.genres?.length) return track.genre?.split(/[,;]/) ?? []
  return track.genres.some(tag=>/[,;]/.test(tag)) ? track.genres.flatMap(tag=>tag.split(/[,;]/)) : track.genres
}

function dateValue(value:string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN
  const date = Date.parse(value)
  return Number.isFinite(date) && new Date(date).toISOString().startsWith(value+'T') ? date : NaN
}

export function validateSmartPlaylist(definition:SmartPlaylistDefinition):SmartPlaylistDefinition {
  if (!definition || !['all','any'].includes(definition.match) || !['path','random'].includes(definition.order) ||
      !Array.isArray(definition.rules) || !definition.rules.length || definition.rules.length>maxSmartRules)
    throw Error('Enter one to '+maxSmartRules+' smart playlist rules.')
  const {limit,excludeGenres,durationLimitSeconds,sizeLimitBytes} = definition
  if (limit!==undefined && (!Number.isInteger(limit) || limit<1 || limit>maxSmartTracks))
    throw Error('Enter a track limit between 1 and '+maxSmartTracks+'.')
  if (durationLimitSeconds!==undefined && (!Number.isSafeInteger(durationLimitSeconds) || durationLimitSeconds<1))
    throw Error('Enter a positive duration limit in whole seconds.')
  if (sizeLimitBytes!==undefined && (!Number.isSafeInteger(sizeLimitBytes) || sizeLimitBytes<1))
    throw Error('Enter a positive size limit in whole bytes.')
  if (excludeGenres!==undefined && (!Array.isArray(excludeGenres) || excludeGenres.length>maxSmartRules ||
      excludeGenres.some(term=>typeof term!=='string' || !term.trim() || term.length>1000 || /[\r\n]/.test(term))))
    throw Error('Enter up to '+maxSmartRules+' excluded genres, one per line.')
  const rules = definition.rules.map((rule):SmartPlaylistRule=>{
    if (!rule) throw Error('Enter a valid smart playlist rule.')
    switch (rule.field) {
      case 'artist':
      case 'genre':
        if (typeof rule.value==='string' && rule.value.trim() && rule.value.length<=1000) {
          if (rule.op==='is' || rule.op==='contains')
            return {field:rule.field,op:rule.op,value:rule.value.trim()}
          if (rule.field==='genre' && rule.op==='in-branch')
            return {field:rule.field,op:rule.op,value:rule.value.trim()}
        }
        break
      case 'year':
      case 'bitrate':
        if (['is','at-least','at-most'].includes(rule.op) && Number.isInteger(rule.value) &&
            rule.value>0 && rule.value<=(rule.field==='year' ? 9999 : 100000))
          return {field:rule.field,op:rule.op,value:rule.value}
        break
      case 'dateAdded':
        if (['on-or-before','on-or-after'].includes(rule.op) && typeof rule.value==='string' && Number.isFinite(dateValue(rule.value)))
          return {field:rule.field,op:rule.op,value:rule.value}
        break
      case 'artwork':
        if (rule.op==='missing' || rule.op==='present') return {field:rule.field,op:rule.op}
    }
    throw Error('Enter a valid smart playlist rule.')
  })
  return {match:definition.match,order:definition.order,limit,rules,
    excludeGenres:excludeGenres?.map(term=>term.trim()),durationLimitSeconds,sizeLimitBytes}
}

function predicate(rule:SmartPlaylistRule):(track:Candidate)=>boolean {
  switch (rule.field) {
    case 'artist':
    case 'genre': {
      const terms = rule.value.split(/\r?\n/).map(fold).filter(Boolean)
      if (rule.field==='genre' && rule.op!=='contains') return genrePredicate(terms,rule.op==='in-branch')
      return track=>{
        const tags = rule.field==='artist' ? [track.artist] : genres(track)
        return tags.some(tag=>tag && terms.some(term=>rule.op==='is' ? fold(tag)===term : fold(tag).includes(term)))
      }
    }
    case 'year':
    case 'bitrate':
      return track=>{
        const value = rule.field==='year' ? Number(track.year) : Math.round(Number(track.bitrate)/1000)
        return Number.isFinite(value) && value>0 && (rule.op==='is' ? value===rule.value :
          rule.op==='at-least' ? value>=rule.value : value<=rule.value)
      }
    case 'dateAdded': {
      const date = dateValue(rule.value)
      return track=>track.dateAdded!==undefined && (rule.op==='on-or-after' ? track.dateAdded>=date : track.dateAdded<date+86400000)
    }
    case 'artwork':
      return track=>track.hasArtwork===(rule.op==='present')
  }
}

export function smartCandidates({db,root}:Catalog):Map<string,Candidate> {
  const rows = new Map<string,Candidate>()
  let collectionIndexedAt = 0
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='collection_tracks'").get()) {
    collectionIndexedAt = Number(db.prepare('SELECT updated FROM collections WHERE root=?').get(root)?.updated) || 0
    for (const row of db.prepare('SELECT name,metadata FROM collection_tracks WHERE root=?').iterate(root)) {
      const name = String(row.name)
      rows.set(name,{...JSON.parse(String(row.metadata)),name})
    }
  }
  for (const row of db.prepare('SELECT name,metadata FROM catalog WHERE root=?').iterate(root)) {
    const name = String(row.name)
    const {indexedAt,...track}:Track & {indexedAt?:number} = JSON.parse(String(row.metadata))
    if (collectionIndexedAt && (indexedAt ?? 0)<collectionIndexedAt) continue
    const indexed = rows.get(name)
    rows.set(name,{...track,name,bitrate:track.bitrate ?? indexed?.bitrate,hasArtwork:track.hasArtwork ?? indexed?.hasArtwork,
      duration:track.duration ?? indexed?.duration,bytes:track.bytes ?? indexed?.bytes})
  }
  for (const [name,track] of rows) {
    if (track.error || !audioMime(name) || path.isAbsolute(name) || name.split('/').includes('..') ||
        libraryPath(root,path.join(root,name))!==name)
      rows.delete(name)
  }
  for (const row of db.prepare('SELECT name,added FROM catalog_track_dates WHERE root=?').iterate(root)) {
    const track = rows.get(String(row.name))
    if (track) track.dateAdded = Number(row.added)
  }
  return rows
}

const knownDuration = (value?:number):value is number=>value!==undefined && Number.isFinite(value) && value>0
const knownSize = (value?:number):value is number=>value!==undefined && Number.isSafeInteger(value) && value>0

function selectTracks(candidates:Iterable<Candidate>,definition:SmartPlaylistDefinition,seed:string) {
  const rules = definition.rules.map(predicate)
  const {excludeGenres,limit,durationLimitSeconds,sizeLimitBytes} = definition
  const excluded = excludeGenres?.length ? genrePredicate(excludeGenres,true) : undefined
  let ordered:Candidate[] = []
  for (const row of candidates) {
    const matches = definition.match==='all' ? rules.every(rule=>rule(row)) : rules.some(rule=>rule(row))
    if (matches && !excluded?.(row)) ordered.push(row)
  }
  if (definition.order==='random') {
    const ranked = ordered.map(track=>({track,key:createHash('sha256').update(seed).update('\0').update(track.name).digest('hex')}))
    ranked.sort((a,b)=>a.key.localeCompare(b.key) || a.track.name.localeCompare(b.track.name))
    ordered = ranked.map(row=>row.track)
  } else ordered.sort((a,b)=>a.name.localeCompare(b.name))

  const tracks:Candidate[] = []
  let duration = 0, bytes = 0, unknownDuration = 0, unknownSize = 0, skippedUnknownDuration = 0, skippedUnknownSize = 0
  for (const track of ordered) {
    if (tracks.length===limit) break
    const seconds = knownDuration(track.duration) ? track.duration : undefined
    const size = knownSize(track.bytes) ? track.bytes : undefined
    const needsDuration = durationLimitSeconds!==undefined && seconds===undefined
    const needsSize = sizeLimitBytes!==undefined && size===undefined
    if (needsDuration) skippedUnknownDuration++
    if (needsSize) skippedUnknownSize++
    if (needsDuration || needsSize) continue
    if (durationLimitSeconds!==undefined && duration+(seconds ?? 0)>durationLimitSeconds) continue
    if (sizeLimitBytes!==undefined && bytes+(size ?? 0)>sizeLimitBytes) continue
    tracks.push(track)
    if (seconds===undefined) unknownDuration++
    else duration+=seconds
    if (size===undefined) unknownSize++
    else bytes+=size
  }
  return {tracks,count:tracks.length,duration,bytes,unknownDuration,unknownSize,skippedUnknownDuration,skippedUnknownSize}
}

export function smartPaths(candidates:Iterable<Candidate>,definition:SmartPlaylistDefinition,seed:string):string[] {
  return selectTracks(candidates,definition,seed).tracks.map(track=>track.name)
}

export function previewSmartPlaylist(catalog:Catalog,definition:SmartPlaylistDefinition,seed:string):SmartPlaylistPreview {
  const valid = validateSmartPlaylist(definition)
  const {tracks,...summary} = selectTracks(smartCandidates(catalog).values(),valid,seed)
  return {...summary,tracks:tracks.slice(0,30).map(({name,title,artist,duration,bytes})=>({
    name,title,artist,duration:knownDuration(duration) ? duration : undefined,bytes:knownSize(bytes) ? bytes : undefined,
  }))}
}
