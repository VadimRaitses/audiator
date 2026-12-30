import { libraryPath } from './platform'
import { audioMime } from '../formats'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import type { Playlist, PlaylistAction, PlaylistResult, Track } from '../model'
import { type Library, stamp, tracks } from './state'

export function playlists({db,root}:Pick<Library,'db'|'root'>):Playlist[] {
  return db.prepare('SELECT id,name,paths FROM playlists WHERE root=? ORDER BY name COLLATE NOCASE')
    .all(root).map(row=>({id:String(row.id),name:String(row.name),paths:JSON.parse(String(row.paths))}))
}

function store({db,root}:Pick<Library,'db'|'root'>,list:Playlist) {
  db.prepare('INSERT OR REPLACE INTO playlists(root,id,name,paths) VALUES(?,?,?,?)')
    .run(root,list.id,list.name,JSON.stringify(list.paths))
}

export function updatePlaylistPath(library:Library,source:string,destination?:string) {
  for (const list of playlists(library)) {
    if (!list.paths.includes(source)) continue
    list.paths = [...new Set(list.paths.flatMap(p=>p!==source ? [p] : destination ? [destination] : []))]
    store(library,list)
  }
}

// Playback registrations are separate from editable tracks. Opening a playlist
// should not scan its parent folders or grant edit access to unloaded tracks.
export const playlistAudio = new Map<string,{file:string,before:Awaited<ReturnType<typeof stamp>>}>()

async function resolveTracks({root,db}:Library,list:Playlist) {
  const rows:Track[] = []
  const lookup = db.prepare('SELECT metadata FROM catalog WHERE root=? AND name=?')
  playlistAudio.clear()
  for (const name of list.paths) {
    const file = path.join(root,name)
    const cached = lookup.get(root,name)
    const track:Track = cached ? JSON.parse(String(cached.metadata)) : {name}
    const title = track.title || path.basename(name)
    try {
      if (!audioMime(name) || libraryPath(root,file)!==name ||
          name.split('/').includes('..')) throw Error('Invalid path')
      const before = await stamp(file)
      const id = randomUUID()
      playlistAudio.set(id,{file,before})
      rows.push({...track,title,name,id})
    } catch {
      rows.push({title,name,error:'Unavailable'})
    }
  }
  return rows
}

export async function managePlaylist(library:Library,action:PlaylistAction):Promise<PlaylistResult> {
  if (action.kind!=='open') return editPlaylist(library,action)
  const lists=playlists(library)
  const list=lists.find(item=>item.id===action.id)
  if (!list) throw Error('Playlist not found. Refresh the page.')
  return {lists,id:list.id,rows:await resolveTracks(library,list)}
}

export function editPlaylist(library:Pick<Library,'db'|'root'>,action:PlaylistAction,indexed?:Set<string>):PlaylistResult {
  if (action.kind==='open') throw Error('Open playlists from the library.')
  const lists = playlists(library)
  const list = action.kind==='create' ? {id:randomUUID(),name:'',paths:[] as string[]} :
    lists.find(item=>item.id===action.id)
  if (!list) throw Error('Playlist not found. Refresh the page.')
  if (action.kind==='create' || action.kind==='rename') {
    const name = action.name.trim().normalize()
    if (!name || name.length>100 || /[\x00-\x1f]/.test(name)) throw Error('Enter a valid playlist name.')
    if (lists.some(p=>p.id!==list.id && p.name.toLowerCase()===name.toLowerCase()))
      throw Error('A playlist with that name already exists.')
    list.name = name
  }
  if (action.kind==='delete') {
    library.db.prepare('DELETE FROM playlists WHERE root=? AND id=?').run(library.root,list.id)
    return {lists:playlists(library)}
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
