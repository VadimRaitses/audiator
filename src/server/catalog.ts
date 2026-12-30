import { playlists } from './playlists'
import { initSmartPlaylists } from './smart-playlists'
import type { DatabaseSync } from 'node:sqlite'
import path from 'node:path'
import type { Library } from './state'
import type { LibraryView, Suggestions, Track } from '../model'

export function cacheTrack({db,root}:Library, {id,...metadata}:Track) {
  const dir = path.posix.dirname(metadata.name)
  const indexedAt = Date.now()
  db.prepare('INSERT OR REPLACE INTO catalog VALUES (?,?,?,?)')
    .run(root,dir==='.'?'':dir,metadata.name,JSON.stringify({...metadata,indexedAt}))
  db.prepare('INSERT OR IGNORE INTO catalog_track_dates(root,name,added) VALUES(?,?,?)')
    .run(root,metadata.name,indexedAt)
}

export function cacheFolderArtwork({db,root,rows}:Library,folder:string) {
  db.prepare("UPDATE catalog SET metadata=json_set(metadata,'$.hasArtwork',json('true')) WHERE root=? AND folder=?")
    .run(root,folder)
  if (db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='collection_tracks'").get()) {
    const prefix = folder ? folder+'/' : ''
    db.prepare(`UPDATE collection_tracks SET metadata=json_set(metadata,'$.hasArtwork',json('true'))
      WHERE root=? AND substr(name,1,length(?))=? AND instr(substr(name,length(?)+1),'/')=0`)
      .run(root,prefix,prefix,prefix)
  }
  for (const row of rows) {
    const parent = path.posix.dirname(row.name)
    if ((parent==='.' ? '' : parent)===folder) row.hasArtwork = true
  }
}

export function view(current:Library, rows=current.rows): LibraryView {

  const {root,session,folders,loaded,db} = current
  const options = {artist:new Set<string>(),album:new Set<string>(),genre:new Set<string>()}
  for (const {metadata} of db.prepare('SELECT metadata FROM catalog WHERE root=?').iterate(root)) {
    const row = JSON.parse(String(metadata)) as Track
    if (row.artist) options.artist.add(row.artist)
    if (row.album) options.album.add(row.album)
    for (const genre of row.genres || []) options.genre.add(genre)
  }
  const suggestions = Object.fromEntries(Object.entries(options).map(([key,set])=>[key,[...set]])) as Suggestions
  const updatedFolders = db.prepare('SELECT folder FROM updated_folders WHERE root=?').all(root)
    .map(row=>String(row.folder))
  const otherFolders:[string,number,number][] = []
  for (const [dir,[total,audio]] of current.other) if (total) otherFolders.push([dir,total,audio])
  return {playlists:playlists(current),otherFolders,updatedFolders,readOnly:current.readOnly,root,session,rows,folders:[...folders],loaded:[...loaded],suggestions}
}


export function loadFolders(db:DatabaseSync, root:string) {
    db.exec('CREATE TABLE IF NOT EXISTS trees (root TEXT PRIMARY KEY, state TEXT NOT NULL)')
    db.exec(`CREATE TABLE IF NOT EXISTS catalog (
      root TEXT, folder TEXT, name TEXT, metadata TEXT NOT NULL,
      PRIMARY KEY(root, name))`)
    db.exec(`CREATE TABLE IF NOT EXISTS updated_folders (
      root TEXT, folder TEXT, PRIMARY KEY(root,folder))`)
    db.exec(`CREATE TABLE IF NOT EXISTS playlists (
      root TEXT NOT NULL,id TEXT NOT NULL,name TEXT NOT NULL,paths TEXT NOT NULL,
      PRIMARY KEY(root,id))`)
    initSmartPlaylists(db)
    const saved = db.prepare('SELECT state FROM trees WHERE root=?').get(root)
    return new Map(saved ? JSON.parse(String(saved.state)) as [string,boolean][] : [])
}

export function storeFolder(current:Library, relative:string, rows?:Track[]) {
  const {db,root,folders} = current
  db.prepare('INSERT OR REPLACE INTO trees VALUES (?,?)').run(root,JSON.stringify([...folders]))
  if (rows) {
    db.exec('BEGIN')
    try {
      const remove = db.prepare('DELETE FROM catalog WHERE root=? AND folder=?')
      remove.run(root,relative)
      for (const row of db.prepare('SELECT DISTINCT folder FROM catalog WHERE root=?').all(root)) {
        if (row.folder && !folders.has(String(row.folder))) remove.run(root,row.folder)
      }
      for (const row of rows) if (row.id) cacheTrack(current,row)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
}

export function cacheUpdates(library:Library, rows:Track[]) {
  if (!rows.length) return
  const {db} = library
  db.exec('BEGIN')
  try {
    for (const row of rows) cacheTrack(library,row)
    const mark = db.prepare('INSERT OR IGNORE INTO updated_folders VALUES (?,?)')
    for (const folder of new Set(rows.map(row=>path.posix.dirname(row.name)))) {
      mark.run(library.root,folder==='.' ? '' : folder)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function storeBranch(current:Library, relative:string, rows:Track[]) {
  const {db,root,folders} = current
  db.exec('BEGIN')
  try {
    storeFolder(current,relative)
    db.prepare(`DELETE FROM catalog WHERE root=? AND
      (?='' OR folder=? OR instr(folder, ? || '/')=1)`).run(root,relative,relative,relative)
    for (const row of rows) if (row.id) cacheTrack(current,row)
    const remove = db.prepare('DELETE FROM updated_folders WHERE root=? AND folder=?')
    for (const {folder} of db.prepare('SELECT folder FROM updated_folders WHERE root=?').all(root)) {
      if (folder && !folders.has(String(folder))) remove.run(root,folder)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export function storeDirectories(current:Library, directories:Map<string,Track[]>) {
  const {db,root} = current
  db.exec('BEGIN')
  try {
    storeFolder(current,'')
    const remove = db.prepare('DELETE FROM catalog WHERE root=? AND folder=?')
    for (const [relative,rows] of directories) {
      remove.run(root,relative)
      for (const row of rows) if (row.id) cacheTrack(current,row)
    }
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
