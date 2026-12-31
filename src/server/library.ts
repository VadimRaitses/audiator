import { queueHealth, tagsChanged, watchHealth } from './health'
import { initHealth } from './health-store'
import { mediaTags } from './media'
import { playlistAudio } from './playlists'
import { coverName } from './artwork'
import { audioMime, convertible } from '../formats'
import { legacyText } from './id3v1'
import { isReadOnly } from './volume'
import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { readMetadata, repairCandidate, updateTag } from './tag-file'
import { analysisAudio, comparisonAudio, directPath, backupRoot, stamp, tracks, message, type Library } from './state'
import { cacheUpdates, cacheTrack, loadFolders, storeFolder, storeBranch, storeDirectories, view } from './catalog'
import { DatabaseSync } from 'node:sqlite'
import type { Track } from '../model'
import { withLibraryRead } from './library-io'

export function active(){
  if (!library) throw Error('Choose a library first')
  return library
}
export function snapshot(){
  return library ? view(library) : {}
}
export let library: Library | undefined
export const databasePath = path.resolve(process.env.AUDIATOR_DATA_DIR || '.', 'audiator.sqlite')

export function knownLibraries(database:string):string[] {
  if (!existsSync(database)) return []
  const db = new DatabaseSync(database,{readOnly:true})
  try {
    const has = db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?")
    if (!has.get('trees')) return []
    // Older databases only record when a folder tree was last saved.
    const query = has.get('library_history')
      ? 'SELECT t.root FROM trees t LEFT JOIN library_history h ON h.root=t.root ORDER BY h.rowid DESC,t.rowid DESC'
      : 'SELECT root FROM trees ORDER BY rowid DESC'
    return db.prepare(query).all().map(row=>String(row.root)).filter(root=>path.isAbsolute(root))
  } finally {
    db.close()
  }
}

export async function restoreLibrary(database = databasePath, requested?:string) {
  if (library) return snapshot()
  const roots = knownLibraries(database)
  if (requested!==undefined && !roots.includes(requested)) throw Error('Unknown library. Choose the folder again.')
  for (const root of requested===undefined ? roots : [requested]) {
    try {
      if (await directPath(root)) return await scan(root,database)
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (!code || !['ENOENT','ENOTDIR','EACCES','EPERM','ENODEV','EIO','ESTALE','ENXIO'].includes(code)) throw error
    }
  }
  if (requested!==undefined) throw Error('Library unavailable. Connect the drive and try again.')
  return roots.length ? {knownRoots:roots} : null
}

export async function scan(root:string, database = databasePath) {
  root = await fs.realpath(root)
  
  const db = new DatabaseSync(database)
  try {
    initHealth(db)
    const folders = loadFolders(db,root)
    const current: Library = {root,db,folders,readOnly:await isReadOnly(root),session:randomUUID(),loaded:new Set(),rows:[],other:new Map()}
    const result = await folder('',true,current)
    db.exec('CREATE TABLE IF NOT EXISTS library_history(root TEXT PRIMARY KEY)')
    db.prepare('INSERT OR REPLACE INTO library_history(root) VALUES (?)').run(root)
    library?.db.close()
    playlistAudio.clear()
    comparisonAudio.clear()
    analysisAudio.clear()
    library = current
    await watchHealth(current)
    return result
  } catch(error) { db.close(); throw error }
}

async function readDirectory(root:string, relative:string, next:typeof tracks, existing?:Map<string,Track>, only?:string) {
  const dir = path.resolve(root,relative)
  const rows:Track[] = []
  if (!await directPath(dir)) throw Error('Folder changed. Choose the drive again.')
  const entries = (await fs.readdir(dir,{withFileTypes:true})).filter(e=>
    !e.name.startsWith('.') && path.join(dir,e.name)!==backupRoot)
  const folderArt = !!coverName(entries.filter(entry=>entry.isFile()).map(entry=>entry.name))
  const children = new Set(entries.filter(e=>e.isDirectory()).map(e=>path.posix.join(relative,e.name)))
  const names = entries.filter(e=>e.isFile() && audioMime(e.name)).map(e=>path.posix.join(relative,e.name))
  for (const name of names) {
    const file = path.join(root,name)
    if (only && name!==only) continue
    if (file.startsWith(backupRoot + path.sep)) continue
    const id = randomUUID()
    try {
      const before = await stamp(file)
      const previous = existing?.get(name)
      if (previous?.id && previous.hasEmbeddedArtwork!==undefined && tracks.get(previous.id)?.before.key === before.key) {
        const hasArtwork = folderArt || previous.hasEmbeddedArtwork
        rows.push(previous.hasArtwork===hasArtwork && previous.bytes===before.bytes ?
          previous : {...previous,hasArtwork,bytes:before.bytes})
        continue
      }
      if (!/\.mp3$/i.test(name)) {
        const tags = await mediaTags(file)
        next.set(id,{file,name,before,legacy:false,untagged:false,footerTitle:false})
        rows.push({id,name,...tags,bytes:before.bytes,hasArtwork:folderArt || tags.hasEmbeddedArtwork,title:tags.title || path.basename(name),titleMissing:!tags.title})
        continue
      }
      const { common: c, format, native } = await readMetadata(file,false)
      if (format.container !== 'MPEG') throw Error('Unsupported audio')
      const untagged = format.tagTypes?.length === 0
      const legacy = untagged || (format.tagTypes?.length === 1 && format.tagTypes[0] === 'ID3v1')
      // A partial ID3v2 tag can inherit individual fields from the ID3v1 footer.
      const footer = native.ID3v1 || []
      for (const key of ['title','artist','album'] as const) {
        const value = c[key]
        if (legacy || (value && footer.some(tag=>tag.id===key && tag.value===value) &&
            /[À-ÿ]{3}/.test(value))) {
          c[key] = legacyText(value,name)
        }
      }
      const footerTitle = footer.some(tag=>tag.id==='title') &&
        !Object.entries(native).some(([type,tags])=>type!=='ID3v1' &&
          tags.some(tag=>['TIT2','TT2','TITLE'].includes(tag.id.toUpperCase())))
      next.set(id, { file, name, before, legacy, untagged, footerTitle })
      const repairHint=legacy ? undefined : await repairCandidate(file,true).catch(()=>undefined)
      const hasEmbeddedArtwork = !!c.picture?.length
      rows.push({ id,name,legacy,repairHint,duration:format.duration,bitrate:format.bitrate,bytes:before.bytes,hasEmbeddedArtwork,hasArtwork:folderArt || hasEmbeddedArtwork,
        title:c.title || path.basename(name),titleMissing:!c.title,artist:c.artist,album:c.album,
        year:c.year?.toString(),trackNumber:c.trackNumber?.toString(),genres:c.genres,genre:c.genres?.join(', ') })
    } catch (e) { rows.push({name,error:message(e)}) }
  }
  const other = entries.filter(e=>e.isFile() && !/\.mp3$/i.test(e.name))
  return {children,rows,other:[other.length,other.filter(e=>convertible(e.name)).length] as [number,number]}
}

function folderPath({root,folders}:Library,relative:string) {
  if (typeof relative !== 'string') throw Error('Invalid folder')
  if (relative && !folders.has(relative)) throw Error('Unknown folder')
  const dir = path.resolve(root,relative || '.')
  if (dir !== path.join(root,relative || '.') ||
      path.relative(root,dir).split(path.sep).includes('..')) throw Error('Invalid folder')
  return dir
}

export function folderTree(relative:string,open:boolean,current:Library=active()) {
  folderPath(current,relative)
  const {folders,loaded} = current
  if (open && !loaded.has(relative)) throw Error('Load the folder before expanding it.')
  if (relative && folders.get(relative)!==open) {
    folders.set(relative,open)
    storeFolder(current,relative)
  }
  return {folders:[...folders]}
}

export async function folder(relative:string, open:boolean, current:Library=active()) {
  const {root,folders,loaded} = current
  const dir = folderPath(current,relative)
  const rows: Track[] = [], next: typeof tracks = new Map()
  const read = open && !loaded.has(relative)
  if (read) {
    const {children,rows:found,other} = await withLibraryRead(()=>readDirectory(root,relative,next))
    current.other.set(relative,other)
    for (const row of found) rows.push(row)
    for (const key of folders.keys()) {
      const rest = relative ? key.slice(relative.length+1) : key
      if ((!relative || key.startsWith(relative+'/')) && !children.has(path.posix.join(relative,rest.split('/')[0])))
        folders.delete(key)
    }
    for (const key of children) if (!folders.has(key)) folders.set(key,false)
  }
  if (relative) folders.set(relative,open)
  storeFolder(current,relative,read ? rows : undefined)
  if (read) {
    for (const row of rows) current.rows.push(row)
  }
  if (!relative) tracks.clear()
  for (const [id,track] of next) tracks.set(id,track)
  if (read) {
    loaded.add(relative)
    if (current===library) queueHealth(current,{directory:dir})
  }
  return view(current,rows)
}


// Stage the refreshed branch before replacing any live playback IDs or catalog rows.
export async function syncFolder(relative:string) {
  const current = active()
  const {root,folders} = current
  if (typeof relative !== 'string' || (relative && !folders.has(relative)) ||
      path.isAbsolute(relative) || (relative && relative.split('/').some(part=>!part || part==='..' || part==='.')))
    throw Error('Unknown folder')
  const inside = (name:string) => !relative || name===relative || name.startsWith(relative+'/')
  const existing = new Map(current.rows.map(row=>[row.name,row]))
  const next:typeof tracks = new Map()
  const refreshed:Track[] = []
  const branch = new Map([...folders].filter(([name])=>!inside(name)))
  const loaded = new Set([...current.loaded].filter(name=>!inside(name)))
  const other = new Map([...current.other].filter(([name])=>!inside(name)))
  const pending = [relative]
  while (pending.length) {
    const dir = pending.pop()!
    const {children,rows,other:counts} = await readDirectory(root,dir,next,existing)
    other.set(dir,counts)
    if (dir) branch.set(dir,folders.get(dir) ?? false)
    loaded.add(dir)
    for (const child of children) pending.push(child)
    for (const row of rows) refreshed.push(row)
  }
  const remaining = current.rows.filter(row=>!inside(row.name))
  const updated = {...current,folders:branch,loaded,other,rows:remaining.concat(refreshed),
    readOnly:await isReadOnly(root)}
  storeBranch(updated,relative,refreshed)
  const keep = new Set(updated.rows.map(row=>row.id))
  for (const id of tracks.keys()) if (!keep.has(id)) tracks.delete(id)
  for (const [id,track] of next) tracks.set(id,track)
  library = updated
  queueHealth(updated,{branch:path.join(root,relative)})
  return view(updated)
}

// Refresh changed directories without walking their unaffected descendants.
export async function refreshLibraryDirectories(relatives:string[]) {
  const current = active()
  const {root} = current
  if (!Array.isArray(relatives)) throw Error('Invalid folders')
  const pending = new Set<string>()
  for (const relative of relatives) {
    if (typeof relative!=='string' || path.isAbsolute(relative) || relative.includes('\\') ||
        (relative && relative.split('/').some(part=>!part || part==='..' || part==='.')))
      throw Error('Invalid folder')
    pending.add(relative)
    for (let dir=path.posix.dirname(relative); dir!=='.' && !current.folders.has(dir); dir=path.posix.dirname(dir))
      pending.add(dir)
  }
  if (!pending.size) return view(current)

  const folders = new Map(current.folders)
  const loaded = new Set(current.loaded)
  const other = new Map(current.other)
  const existing = new Map(current.rows.map(row=>[row.name,row]))
  const next:typeof tracks = new Map()
  const refreshed = new Map<string,Track[]>()
  for (const relative of pending) {
    const {children,rows,other:counts} = await readDirectory(root,relative,next,existing)
    if (relative && !folders.has(relative)) folders.set(relative,false)
    for (const child of children) if (!folders.has(child)) folders.set(child,false)
    loaded.add(relative)
    other.set(relative,counts)
    refreshed.set(relative,rows)
  }
  const remaining = current.rows.filter(row=>!pending.has(path.posix.dirname(row.name).replace(/^\.$/,'')))
  const updated = {...current,folders,loaded,other,rows:remaining.concat(...refreshed.values())}
  storeDirectories(updated,refreshed)
  const keep = new Set(updated.rows.map(row=>row.id))
  for (const id of tracks.keys()) if (!keep.has(id)) tracks.delete(id)
  for (const [id,track] of next) tracks.set(id,track)
  library = updated
  for (const relative of pending) queueHealth(updated,{directory:path.join(root,relative)})
  return view(updated)
}

// Explicit inventory only reads directory entries, leaving MP3 loading on demand.
export async function findOtherFolders() {
  const current = active()
  const pending = ['']
  const other:Library['other'] = new Map()
  const folders = new Map(current.folders)
  let skipped = 0
  while (pending.length) {
    const relative = pending.pop()!
    const dir = path.join(current.root,relative)
    try {
      if (!await directPath(dir)) throw Error('Folder changed')
      const entries = await fs.readdir(dir,{withFileTypes:true})
      let total = 0, audio = 0
      for (const entry of entries) {
        if (entry.name.startsWith('.') || path.join(dir,entry.name)===backupRoot) continue
        if (entry.isDirectory()) {
          const child = path.posix.join(relative,entry.name)
          if (!folders.has(child)) folders.set(child,false)
          pending.push(child)
        } else if (entry.isFile() && !/\.mp3$/i.test(entry.name)) {
          total++
          if (convertible(entry.name)) audio++
        }
      }
      if (total) other.set(relative,[total,audio])
    } catch (error) {
      if (!relative) throw error
      skipped++
    }
  }
  current.other = other
  current.folders = folders
  storeFolder(current,'')
  return {library:view(current),skipped}
}


// Only retry a known row. Never accept a filesystem path supplied by the client.
export async function tryFix(name:string,applyId?:string) {
  const current = active()
  const row = current.rows.find(item=>item.name===name)
  if (!row) throw Error('Unknown track. Sync this folder first.')
  current.readOnly = await isReadOnly(current.root)
  if (!row.id) {
    if (applyId!==undefined) throw Error('Track changed. Check it again.')
    const next:typeof tracks = new Map()
    const dir = path.posix.dirname(row.name)
    const result = await readDirectory(current.root,dir==='.'?'':dir,next,undefined,row.name)
    const fresh = result.rows[0]
    if (!fresh?.id) throw Error((fresh?.error || 'Track missing')+'. No verified repair available. Sync the folder if the file moved.')
    cacheTrack(current,fresh)
    tracks.set(fresh.id,next.get(fresh.id)!)
    current.rows[current.rows.indexOf(row)] = fresh
    queueHealth(current,{files:[path.join(current.root,row.name)]})
    return {library:view(current),outcome:'reloaded'}
  }
  if (!/\.mp3$/i.test(name)) throw Error('Tag repair applies only to MP3s.')
  const track = tracks.get(row.id)
  if (!track || (await stamp(track.file)).key!==track.before.key)
    throw Error('File changed. Sync this folder first.')
  const repair=await repairCandidate(track.file)
  if (applyId===undefined) {
    return {library:view(current),outcome:repair || 'none'}
  }
  if (applyId!==row.id) throw Error('Track changed. Check it again.')
  if (current.readOnly) throw Error('Drive is read-only.')
  if (!repair) throw Error('No verified repair available.')
  await updateTag(track.file,track.before.key,{}, {...track,footerOnly:false,repair})
  delete row.repairHint
  const before = track.before.key
  track.before = await stamp(track.file)
  tagsChanged(current,[{file:track.file,before,after:track.before.key}])
  cacheUpdates(current,[row])
  return {library:view(current),outcome:'fixed'}
}
