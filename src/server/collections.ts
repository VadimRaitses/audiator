import fs from 'node:fs/promises'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { CollectionAction, CollectionInfo, CollectionResult, CollectionTrack, HealthReport, Track } from '../model'
import { audioMime } from '../formats'
import { databasePath } from './library'
import { chooseFolder, libraryPath } from './platform'
import { directPath, message, stamp } from './state'
import { healthIdentity } from './volume'
import { displayLegacyTags } from './id3v1'
import { readMetadata } from './tag-file'
import { mediaTags } from './media'
import { editPlaylist, playlists, previewPlaylist } from './playlists'
import { initHealth, savedReport } from './health-store'
import { loadFolders } from './catalog'
import { coverName } from './artwork'

type Progress=NonNullable<CollectionResult['progress']>
const jobs=new Map<string,{progress:Progress,controller:AbortController,rows:CollectionTrack[]}>()
type Location={root:string,updated?:number,report?:string,partial:boolean,identity?:string}

function connect(database:string) {
  const db=new DatabaseSync(database)
  db.exec('PRAGMA busy_timeout=3000')
  initHealth(db)
  loadFolders(db,'')
  db.exec(`CREATE TABLE IF NOT EXISTS collections(root TEXT PRIMARY KEY,identity TEXT,updated INTEGER,partial INTEGER);
    CREATE TABLE IF NOT EXISTS collection_pair(id INTEGER PRIMARY KEY,source TEXT,target TEXT);
    CREATE TABLE IF NOT EXISTS collection_tracks(root TEXT,name TEXT,stamp TEXT,metadata TEXT,PRIMARY KEY(root,name));`)
  return db
}

function locations(db:DatabaseSync) {
  const known=new Map<string,Location>()
  for (const row of db.prepare('SELECT root FROM trees UNION SELECT root FROM playlists UNION SELECT root FROM smart_playlists').all()) {
    const root=String(row.root)
    known.set(root,{root,partial:true})
  }
  for (const row of db.prepare('SELECT * FROM collections').all()) {
    const root=String(row.root)
    known.set(root,{root,identity:row.identity as string,updated:Number(row.updated)||undefined,partial:!!row.partial})
  }
  // A two-drive health report contains separate roots. Never count the other
  // volume's tracks as part of the primary library.
  for (const row of db.prepare('SELECT root,updated,volumes FROM health_reports ORDER BY updated').all()) {
    const volumes=JSON.parse(String(row.volumes)) as HealthReport['volumes']
    for (const {root} of volumes) {
      const old=known.get(root)
      if ((old?.updated || 0)>=Number(row.updated)) continue
      known.set(root,{root,report:String(row.root),updated:Number(row.updated),partial:false,identity:old?.identity})
    }
  }
  return known
}

function validName(root:string,name:string) {
  return !!name && !path.isAbsolute(name) && !name.split('/').includes('..') &&
    libraryPath(root,path.join(root,name))===name && !!audioMime(name)
}

function snapshot(db:DatabaseSync,location:Location):CollectionTrack[] {
  const {root,report,updated}=location
  if (report) {
    const saved=savedReport(db,report)!
    return saved.rows.flatMap(r=>{
      const name=libraryPath(root,r.path)
      if (!validName(root,name)) return []
      const {title,artist,album,genre,duration,bitrate,lossless,bytes,error}=r
      return [{name,title,artist,album,genre,duration,bitrate,lossless,bytes,error}]
    })
  }
  const table=updated?'collection_tracks':'catalog'
  return db.prepare('SELECT metadata FROM '+table+' WHERE root=? ORDER BY name').all(root)
    .map(r=>JSON.parse(String(r.metadata)) as CollectionTrack)
}

async function available(location:Location) {
  try {
    if (!await directPath(location.root) || !(await fs.stat(location.root)).isDirectory()) return false
    return !location.identity || location.identity===await healthIdentity(location.root)
  } catch { return false }
}

async function describe(db:DatabaseSync,loc:Location):Promise<CollectionInfo> {
  const {root,updated,report}=loc
  const online=await available(loc)
  const stats=online ? await fs.statfs(root).catch(()=>undefined) : undefined
  const prefix=root.endsWith(path.sep)?root:root+path.sep
  const count=report ? db.prepare('SELECT count(*) n FROM health_members WHERE root=? AND substr(file,1,length(?))=?').get(report,prefix,prefix) :
    db.prepare('SELECT count(*) n FROM '+(updated?'collection_tracks':'catalog')+' WHERE root=?').get(root)
  const warnings=report && db.prepare("SELECT json_extract(report,'$.warnings') w FROM health_reports WHERE root=?").get(report)
  return {root,online,updated,count:Number(count?.n),free:stats && stats.bavail*stats.bsize,
    partial:loc.partial || !!(warnings && /could not be accessed|offline/i.test(String(warnings.w)))}
}

async function indexFiles(database:string,location:Location,progress:Progress,signal:AbortSignal,rows:CollectionTrack[]) {
  const {root}=location
  const db=connect(database)
  try {
    if (!await available(location)) throw Error('Reconnect the selected collection first.')
    const identity=await healthIdentity(root)
    const previous=db.prepare('SELECT metadata FROM collection_tracks WHERE root=? AND name=? AND stamp=?')
    db.exec('CREATE TEMP TABLE scanned(name TEXT PRIMARY KEY,stamp TEXT,metadata TEXT)')
    const add=db.prepare('INSERT INTO scanned VALUES(?,?,?)')
    const pending=[root]
    let skipped=0
    for (let cursor=0;cursor<pending.length;cursor++) {
      signal.throwIfAborted()
      const dir=pending[cursor]
      if (!await directPath(dir)) throw Error('Directory changed while indexing.')
      const entries=await fs.readdir(dir,{withFileTypes:true})
      const folderArt=!!coverName(entries.filter(entry=>entry.isFile()).map(entry=>entry.name))
      for (const entry of entries) {
        signal.throwIfAborted()
        if (entry.name.startsWith('.')) continue
        const file=path.join(dir,entry.name)
        if (entry.isDirectory()) { pending.push(file); continue }
        if (!entry.isFile() || !audioMime(file)) continue
        const name=libraryPath(root,file)
        const {key}=await stamp(file)
        const old=previous.get(root,name,key)
        let row:Track & CollectionTrack = old ? JSON.parse(String(old.metadata)) : {name}
        if (row.error || row.hasEmbeddedArtwork===undefined) {
          try {
            const {common,format}=await readMetadata(file,false)
            row={name,title:common.title,artist:common.artist,album:common.album,genre:common.genres?.join(', '),
              genres:common.genres,year:common.year?.toString(),duration:format.duration,bitrate:format.bitrate,
              lossless:format.lossless,hasEmbeddedArtwork:!!common.picture?.length}
          } catch {
            try { row={...await mediaTags(file),name} }
            catch { row={name,error:'Unreadable metadata'} }
          }
          if ((await stamp(file)).key!==key) throw Error('File changed during indexing. Retry the index.')
          const display={...row,path:file,title:row.title || ''}
          displayLegacyTags(display)
          Object.assign(row,{title:display.title,artist:display.artist,album:display.album,genre:display.genre,bytes:Number(key.split(',')[2])})
        }
        row.hasArtwork=folderArt || row.hasEmbeddedArtwork
        if (row.error) skipped++
        rows.push(row)
        add.run(name,key,JSON.stringify(row))
        progress.done++
      }
    }
    if (await healthIdentity(root)!==identity) throw Error('Collection changed during indexing.')
    signal.throwIfAborted()
    db.exec('BEGIN IMMEDIATE')
    try {
      db.prepare('DELETE FROM collection_tracks WHERE root=?').run(root)
      db.prepare('INSERT INTO collection_tracks SELECT ?,name,stamp,metadata FROM scanned').run(root)
      db.prepare('INSERT OR IGNORE INTO catalog_track_dates(root,name,added) SELECT ?,name,? FROM scanned').run(root,Date.now())
      db.prepare('INSERT OR REPLACE INTO collections VALUES (?,?,?,?)').run(root,identity || null,Date.now(),Number(skipped>0))
      db.exec('COMMIT')
    } catch (error) {db.exec('ROLLBACK');throw error}
    if (skipped) progress.warning=skipped+' tracks have unreadable metadata.'
  } finally {db.close()}
}

// Only the host folder picker can register a new path. Preserve the offline
// snapshot on a verified rename, without rewriting other libraries' playlists.
export async function registerCollection(db:DatabaseSync,selected:string) {
  const root=await fs.realpath(selected)
  if (!(await fs.stat(root)).isDirectory()) throw Error('Choose a folder.')
  const identity=await healthIdentity(root)
  const old=db.prepare('SELECT root,identity FROM collections WHERE root=?').get(root)
  if (old?.identity && identity && old.identity!==identity)
    throw Error('Another device was indexed at this path. Choose a distinct mount point to keep the catalogs separate.')
  if (old) return root
  const previous=identity && db.prepare('SELECT root,updated,partial FROM collections WHERE identity=? ORDER BY updated DESC LIMIT 1').get(identity)
  const renamed=previous && !await fs.stat(String(previous.root)).then(()=>true,()=>false) ? previous : undefined
  db.exec('BEGIN IMMEDIATE')
  try {
    db.prepare('INSERT INTO collections VALUES (?,?,?,?)').run(root,identity || null,
      renamed?.updated ? Number(renamed.updated) : null,renamed ? Number(renamed.partial) : 1)
    if (renamed) {
      const before=String(renamed.root)
      db.prepare('UPDATE collection_tracks SET root=? WHERE root=?').run(root,before)
      db.prepare('DELETE FROM collections WHERE root=?').run(before)
      if (!db.prepare('SELECT 1 FROM playlists WHERE root=? UNION ALL SELECT 1 FROM smart_playlists WHERE root=?').get(root,root)) {
        db.prepare('INSERT INTO playlists SELECT ?,id,name,paths FROM playlists WHERE root=?').run(root,before)
        db.prepare('INSERT INTO smart_playlists SELECT ?,id,name,definition,seed FROM smart_playlists WHERE root=?').run(root,before)
      }
      db.prepare('INSERT OR IGNORE INTO catalog_track_dates SELECT ?,name,added FROM catalog_track_dates WHERE root=?').run(root,before)
      db.prepare('UPDATE collection_pair SET source=? WHERE source=?').run(root,before)
      db.prepare('UPDATE collection_pair SET target=? WHERE target=?').run(root,before)
    }
    db.exec('COMMIT')
  } catch(error) {db.exec('ROLLBACK');throw error}
  return root
}

export async function collections(action:CollectionAction,database=databasePath):Promise<CollectionResult> {
  const job=jobs.get(database)
  if (action.kind==='progress' || action.kind==='cancel') {
    if (action.kind==='cancel') job?.controller.abort()
    const rows=action.kind==='progress' && action.offset!==undefined && job?.progress.running ?
      job.rows.slice(action.offset) : undefined
    return {progress:job?.progress,rows}
  }
  const db=connect(database)
  try {
    const known=locations(db)
    if (action.kind==='list') {
      const libraries=await Promise.all([...known.values()].map(loc=>describe(db,loc)))
      const pair=db.prepare('SELECT source,target FROM collection_pair WHERE id=1').get()
      return {libraries,progress:job?.progress,pair:pair && {source:String(pair.source),target:String(pair.target)}}
    }
    if (action.kind==='remember') {
      if (!known.has(action.source) || (action.target && !known.has(action.target))) throw Error('Unknown collection.')
      db.prepare('INSERT OR REPLACE INTO collection_pair VALUES(1,?,?)').run(action.source,action.target)
      return {}
    }
    if (action.kind==='choose') {
      return {root:await registerCollection(db,await chooseFolder())}
    }
    if (!('root' in action)) throw Error('Invalid collections action.')
    const location=known.get(action.root)
    if (!location) throw Error('Unknown collection. Add it through the folder picker.')
    const {root}=location
    const library={root,db}
    if (action.kind==='index') {
      if (job?.progress.running) throw Error('An index is already running.')
      const controller=new AbortController()
      const progress:Progress={root,done:0,running:true}
      const rows:CollectionTrack[]=[]
      jobs.set(database,{progress,controller,rows})
      void indexFiles(database,location,progress,controller.signal,rows)
        .catch(error=>{progress.warning=controller.signal.aborted?'Index cancelled. Previous snapshot retained.':message(error)})
        .finally(()=>{progress.running=false;rows.length=0})
      return {progress}
    }
    if (action.kind==='read') return {root,rows:snapshot(db,location),lists:playlists(library)}
    if (action.kind==='preview-smart') return {preview:previewPlaylist(library,action.smart,action.seed)}
    if (action.kind==='playlist') {
      const adding=action.edit.kind==='add' || action.edit.kind==='create'
      const names=new Set(adding ? snapshot(db,location).map(t=>t.name).filter(name=>validName(root,name)) : [])
      if (job?.progress.running && job.progress.root===root) for (const track of job.rows) names.add(track.name)
      return editPlaylist(library,action.edit,names)
    }
    if (action.kind!=='verify' || !await available(location)) throw Error('Reconnect the collection to verify playlist files.')
    const list=playlists(library).find(p=>p.id===action.id)
    if (!list) throw Error('Unknown playlist.')
    const missing:string[]=[]
    for (const name of list.paths) {
      if (!validName(root,name) || !await stamp(path.join(root,name)).catch(()=>undefined)) missing.push(name)
    }
    return {missing,lists:[list]}
  } finally { db.close() }
}
