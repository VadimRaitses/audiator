import { libraryPath } from './platform'
import { audioMime } from '../formats'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { Playlist, PlaylistAction, PlaylistResult, Track } from '../model'
import { type Library, stamp, tracks } from './state'
import { previewSmartPlaylist, smartCandidates, smartPaths, validateSmartPlaylist } from './smart-playlists'
import type { SmartPlaylistDefinition } from '../smart-playlist'

function previewSeed(value:unknown) {
  if (typeof value!=='string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value))
    throw Error('Invalid smart playlist preview. Reopen the editor.')
  return value
}

export function previewPlaylist(library:Pick<Library,'db'|'root'>, smart:SmartPlaylistDefinition, seed:string) {
  return previewSmartPlaylist(library,smart,previewSeed(seed))
}

export function playlists({db,root}:Pick<Library,'db'|'root'>):Playlist[] {
  const rows = db.prepare(`SELECT id,name,paths,NULL AS definition,NULL AS seed FROM playlists WHERE root=?
    UNION ALL SELECT id,name,NULL,definition,seed FROM smart_playlists WHERE root=?
    ORDER BY name COLLATE NOCASE`).all(root,root)
  const candidates = rows.some(row=>row.definition) ? smartCandidates({db,root}) : undefined
  return rows.map(row=>{
    const item = {id:String(row.id),name:String(row.name)}
    if (!row.definition) return {...item,paths:JSON.parse(String(row.paths))}
    const smart:SmartPlaylistDefinition = JSON.parse(String(row.definition))
    return {...item,smart,paths:smartPaths(candidates!.values(),smart,String(row.seed))}
  })
}

function store({db,root}:Pick<Library,'db'|'root'>,list:Playlist) {
  db.prepare('INSERT OR REPLACE INTO playlists(root,id,name,paths) VALUES(?,?,?,?)')
    .run(root,list.id,list.name,JSON.stringify(list.paths))
}

export function updatePlaylistPath(library:Library,source:string,destination?:string) {
  if (source===destination) return
  const {db,root} = library
  const manual = db.prepare('SELECT id,name,paths FROM playlists WHERE root=?').all(root)
  for (const row of manual) {
    const list:Playlist = {id:String(row.id),name:String(row.name),paths:JSON.parse(String(row.paths))}
    if (!list.paths.includes(source)) continue
    list.paths = [...new Set(list.paths.flatMap(p=>p!==source ? [p] : destination ? [destination] : []))]
    store(library,list)
  }
  if (destination) {
    db.prepare(`INSERT OR IGNORE INTO catalog_track_dates(root,name,added)
      SELECT root,?,added FROM catalog_track_dates WHERE root=? AND name=?`).run(destination,root,source)
  }
  db.prepare('DELETE FROM catalog_track_dates WHERE root=? AND name=?').run(root,source)
  db.prepare('DELETE FROM catalog WHERE root=? AND name=?').run(root,source)
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='collection_tracks'").get()) {
    if (destination) {
      const moved = db.prepare("UPDATE OR REPLACE collection_tracks SET name=?,metadata=json_set(metadata,'$.name',?) WHERE root=? AND name=?")
        .run(destination,destination,root,source)
      if (moved.changes && path.posix.dirname(source)!==path.posix.dirname(destination))
        db.prepare(`UPDATE collection_tracks SET metadata=json_remove(metadata,'$.hasArtwork')
          WHERE root=? AND name=? AND json_extract(metadata,'$.hasEmbeddedArtwork') IS NOT 1`).run(root,destination)
    } else db.prepare('DELETE FROM collection_tracks WHERE root=? AND name=?').run(root,source)
  }
}

// Playback registrations are separate from editable tracks. Opening a playlist
// should not scan its parent folders or grant edit access to unloaded tracks.
export const playlistAudio = new Map<string,{file:string,before:Awaited<ReturnType<typeof stamp>>}>()

async function resolveTracks({root,db}:Library,list:Playlist) {
  const rows:Track[] = []
  const lookup = db.prepare('SELECT metadata FROM catalog WHERE root=? AND name=?')
  const candidates = list.smart && smartCandidates({root,db})
  const registered = new Map([...playlistAudio].map(([id,track])=>[track.file,{id,before:track.before}]))
  for (const name of list.paths) {
    const file = path.join(root,name)
    const cached = !candidates && lookup.get(root,name)
    const track:Track = candidates && candidates.get(name) || (cached ? JSON.parse(String(cached.metadata)) : {name})
    const title = track.title || path.basename(name)
    try {
      if (!audioMime(name) || libraryPath(root,file)!==name ||
          name.split('/').includes('..')) throw Error('Invalid path')
      const before = await stamp(file)
      const previous = registered.get(file)
      // Another playlist can be browsed while the current queue still uses these IDs.
      const id = previous?.before.key===before.key ? previous.id : randomUUID()
      if (previous && previous.id!==id) playlistAudio.delete(previous.id)
      playlistAudio.set(id,{file,before})
      registered.set(file,{id,before})
      rows.push({...track,title,name,id})
    } catch {
      const previous = registered.get(file)
      if (previous) playlistAudio.delete(previous.id)
      rows.push({title,name,error:'Unavailable'})
    }
  }
  return rows
}

export async function managePlaylist(library:Library,action:PlaylistAction):Promise<PlaylistResult> {
  const result = action.kind==='open' ? {lists:playlists(library),id:action.id} : editPlaylist(library,action)
  if (action.kind!=='open' && action.kind!=='create-smart' && action.kind!=='update-smart') return result
  const list=result.lists.find(item=>item.id===result.id)
  if (!list) throw Error('Playlist not found. Refresh the page.')
  return {...result,rows:await resolveTracks(library,list)}
}

export function editPlaylist(library:Pick<Library,'db'|'root'>,action:PlaylistAction,indexed?:Set<string>):PlaylistResult {
  if (action.kind==='open') throw Error('Open playlists from the library.')
  const lists = playlists(library)
  const list:Playlist|undefined = action.kind==='create' || action.kind==='create-smart' ? {id:randomUUID(),name:'',paths:[]} :
    lists.find(item=>item.id===action.id)
  if (!list) throw Error('Playlist not found. Refresh the page.')
  if (action.kind==='create' || action.kind==='create-smart' || action.kind==='rename') {
    const name = typeof action.name==='string' ? action.name.trim().normalize() : ''
    if (!name || name.length>100 || /[\x00-\x1f]/.test(name)) throw Error('Enter a valid playlist name.')
    if (lists.some(p=>p.id!==list.id && p.name.toLowerCase()===name.toLowerCase()))
      throw Error('A playlist with that name already exists.')
    list.name = name
  }
  const {db,root} = library
  if (action.kind==='delete') {
    const table = list.smart ? 'smart_playlists' : 'playlists'
    db.prepare(`DELETE FROM ${table} WHERE root=? AND id=?`).run(root,list.id)
    return {lists:playlists(library)}
  }
  if (action.kind==='create-smart' || action.kind==='update-smart') {
    if (action.kind==='update-smart' && !list.smart) throw Error('This playlist has no rules.')
    const smart = validateSmartPlaylist(action.smart)
    const seed = action.seed===undefined ? randomUUID() : previewSeed(action.seed)
    db.prepare('INSERT OR REPLACE INTO smart_playlists(root,id,name,definition,seed) VALUES(?,?,?,?,?)')
      .run(root,list.id,list.name,JSON.stringify(smart),seed)
    return {lists:playlists(library),id:list.id}
  }
  if (list.smart) {
    if (action.kind!=='rename') throw Error('Edit the smart playlist rules to change its tracks.')
    db.prepare('UPDATE smart_playlists SET name=? WHERE root=? AND id=?').run(list.name,root,list.id)
    return {lists:playlists(library),id:list.id}
  }
  if (action.kind==='create' || action.kind==='add') {
    const names = action.tracks.map(id=>{
      if (indexed) {
        if (!indexed.has(id)) throw Error('Track no longer indexed. Refresh the collection.')
        return id
      }
      const track = tracks.get(id)
      if (!track || track.file!==path.join(library.root,track.name)) throw Error('Reload this track first.')
      return track.name
    })
    list.paths = [...new Set([...list.paths,...names])]
  }
  if (action.kind==='remove' || action.kind==='move') {
    const index = list.paths.indexOf(action.path)
    if (index<0) throw Error('Track no longer in this playlist.')
    if (action.kind==='remove') list.paths.splice(index,1)
    else {
      const next = index+action.step
      if (![1,-1].includes(action.step) || next<0 || next>=list.paths.length) throw Error('Invalid position.')
      list.paths.splice(next,0,...list.paths.splice(index,1))
    }
  }
  store(library,list)
  return {lists:playlists(library),id:list.id}
}
