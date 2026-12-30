import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import { audioMime } from '../formats'
import type { Track } from '../model'
import { maxSmartRules, maxSmartTracks, type SmartPlaylistDefinition, type SmartPlaylistRule } from '../smart-playlist'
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

function dateValue(value:string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return NaN
  const date = Date.parse(value)
  return Number.isFinite(date) && new Date(date).toISOString().startsWith(value+'T') ? date : NaN
}

export function validateSmartPlaylist(definition:SmartPlaylistDefinition):SmartPlaylistDefinition {
  if (!definition || !['all','any'].includes(definition.match) || !['path','random'].includes(definition.order) ||
      !Array.isArray(definition.rules) || !definition.rules.length || definition.rules.length>maxSmartRules)
    throw Error('Enter one to '+maxSmartRules+' smart playlist rules.')
  const {limit} = definition
  if (limit!==undefined && (!Number.isInteger(limit) || limit<1 || limit>maxSmartTracks))
    throw Error('Enter a track limit between 1 and '+maxSmartTracks+'.')
  const rules = definition.rules.map((rule):SmartPlaylistRule=>{
    if (!rule) throw Error('Enter a valid smart playlist rule.')
    switch (rule.field) {
      case 'artist':
      case 'genre':
        if ((rule.op==='is' || rule.op==='contains') && typeof rule.value==='string' &&
            rule.value.trim() && rule.value.length<=1000)
          return {field:rule.field,op:rule.op,value:rule.value.trim()}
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
  return {match:definition.match,order:definition.order,limit,rules}
}

function predicate(rule:SmartPlaylistRule):(track:Candidate)=>boolean {
  switch (rule.field) {
    case 'artist':
    case 'genre': {
      const terms = rule.value.split(/\r?\n/).map(fold).filter(Boolean)
      return track=>{
        const tags = rule.field==='artist' ? [track.artist] : track.genres || track.genre?.split(',') || []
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
    rows.set(name,{...track,name,bitrate:track.bitrate ?? indexed?.bitrate,hasArtwork:track.hasArtwork ?? indexed?.hasArtwork})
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

export function smartPaths(candidates:Iterable<Candidate>,definition:SmartPlaylistDefinition,seed:string):string[] {
  const rules = definition.rules.map(predicate)
  const paths:string[] = []
  for (const row of candidates) {
    const matches = definition.match==='all' ? rules.every(rule=>rule(row)) : rules.some(rule=>rule(row))
    if (matches) paths.push(row.name)
  }
  if (definition.order==='random') {
    const ranked = paths.map(name=>({name,key:createHash('sha256').update(seed).update('\0').update(name).digest('hex')}))
    ranked.sort((a,b)=>a.key.localeCompare(b.key) || a.name.localeCompare(b.name))
    return ranked.slice(0,definition.limit).map(track=>track.name)
  }
  paths.sort((a,b)=>a.localeCompare(b))
  return paths.slice(0,definition.limit)
}
