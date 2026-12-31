import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { tagsChanged } from './health'
import { buildId3v23 } from './id3-migration'
import { active, refreshLibraryDirectories } from './library'
import { libraryPath } from './platform'
import { message, stamp, type Library } from './state'
import { hasOriginalTag, inspectId3, openMp3, readExact, replaceId3 } from './tag-migration-file'
import { healthIdentity, isReadOnly } from './volume'

type Encoding = 'unicode'|'latin1'
type Review = {path:string,versions:string[],status:'ready'|'skipped',message:string}
type Result = {path:string,status:'saved'|'restored'|'skipped',message:string}
type Preview = {session:string,token:string,encoding:Encoding,tracks:Review[],stamps:Map<string,string>}
type Recovery = {path:string,original:Uint8Array,updated:Uint8Array,payload:string}
const maxBatchSize = 100
let pending:Preview|undefined

function indexedTracks({db,root}:Library) {
  const files = new Map<string,string>()
  for (const row of db.prepare('SELECT file FROM health_members WHERE root=? AND linked=0 ORDER BY file').iterate(root)) {
    const file = String(row.file), name = libraryPath(root,file)
    if (name && name!=='..' && !name.startsWith('../') && !path.isAbsolute(name) && /\.mp3$/i.test(name))
      files.set(name,file)
  }
  return files
}

function indexedTrack({db,root}:Library,name:unknown):[string,string][] {
  if (typeof name!=='string' || !/\.mp3$/i.test(name) || path.isAbsolute(name) || name.startsWith('../'))
    return []
  const file = path.resolve(root,name)
  if (libraryPath(root,file)!==name) return []
  return db.prepare('SELECT 1 FROM health_members WHERE root=? AND file=? AND linked=0').get(root,file) ? [[name,file]] : []
}

function journals({db}:Library) {
  db.exec(`CREATE TABLE IF NOT EXISTS tag_migration_recovery (
    root TEXT NOT NULL, volume TEXT NOT NULL, batch TEXT NOT NULL, path TEXT NOT NULL,
    original BLOB NOT NULL, updated BLOB NOT NULL, payload TEXT NOT NULL,
    PRIMARY KEY (root, volume, batch, path)
  )`)
}

function latestBatch({db,root}:Library, volume:string|undefined) {
  return volume ? db.prepare(`SELECT batch FROM tag_migration_recovery
    WHERE root=? AND volume=? ORDER BY rowid DESC LIMIT 1`).get(root,volume)?.batch as string|undefined : undefined
}

async function migratePreview(file:string, encoding:Encoding) {
  const identity = await stamp(file)
  const handle = await openMp3(file)
  try {
    const stat = await handle.stat()
    if (stat.nlink!==1) throw Error('File has multiple hard links.')
    const {headers,footer,versions,offset} = await inspectId3(handle,stat.size,true)
    if (!versions.length) throw Error('No readable ID3 tags to migrate.')
    const original = await readExact(handle,0,offset)
    const updated = buildId3v23(headers,footer,encoding,file)
    if ((await stamp(file)).key!==identity.key) throw Error('File changed. Review it again.')
    return {identity:identity.key,versions,original,updated,footer}
  } finally { await handle.close() }
}

async function writable(current:Library) {
  current.readOnly = await isReadOnly(current.root)
  if (current.readOnly) throw Error('Library is read-only. Reconnect with write access.')
  const volume = await healthIdentity(current.root)
  if (!volume) throw Error('Cannot verify the destination volume.')
  return volume
}

type Change = {file:string,before:string,after:string}
async function refreshed(current:Library, changes:Change[]) {
  if (!changes.length) return {}
  try {
    tagsChanged(current,changes)
    const directories = changes.map(({file})=>path.posix.dirname(libraryPath(current.root,file)).replace(/^\.$/,''))
    return {library:await refreshLibraryDirectories([...new Set(directories)])}
  } catch (error) {
    return {warning:'Files changed. Refresh the library to update its display. '+message(error)}
  }
}

export async function tagMigration(action:string, data:{path?:unknown,paths?:unknown,encoding?:unknown,token?:unknown}) {
  const current = active(), {db,root,session} = current
  journals(current)
  if (action==='list') {
    const entries = data.path===undefined ? [...indexedTracks(current)] : indexedTrack(current,data.path)
    const tracks:{path:string,versions:string[]}[] = []
    for (let index=0; index<entries.length; index+=16) {
      const page = await Promise.all(entries.slice(index,index+16).map(async ([name,file])=>{
        try {
          await stamp(file)
          const handle = await openMp3(file)
          try {
            const {versions} = await inspectId3(handle,(await handle.stat()).size)
            if (versions.length) return {path:name,versions}
          } finally { await handle.close() }
        } catch { /* Changes and unreadable files remain visible in Library health. */ }
      }))
      for (const row of page) if (row) tracks.push(row)
    }
    return {tracks,readOnly:await isReadOnly(root),maxBatchSize,canUndo:!!latestBatch(current,await healthIdentity(root))}
  }

  if (action==='preview') {
    pending = undefined
    const {paths,encoding} = data
    if (encoding!=='unicode' && encoding!=='latin1') throw Error('Choose a target text encoding.')
    if (!Array.isArray(paths) || !paths.length || paths.length>maxBatchSize ||
        paths.some(name=>typeof name!=='string')) throw Error('Choose up to '+maxBatchSize+' indexed MP3s.')
    const indexed = indexedTracks(current)
    const review:Preview = {session,token:randomUUID(),encoding,tracks:[],stamps:new Map()}
    for (const name of new Set<string>(paths)) {
      const row:Review = {path:name,versions:[],status:'skipped',message:''}
      review.tracks.push(row)
      try {
        const file = indexed.get(name)
        if (!file) throw Error('Choose an indexed MP3 from this library.')
        const plan = await migratePreview(file,encoding)
        row.versions = plan.versions
        if (plan.original.equals(plan.updated)) {
          row.message = 'This tag already matches the selected format and encoding.'
          continue
        }
        row.status = 'ready'
        row.message = 'Write ID3v2.3 with '+(encoding==='unicode' ? '16-bit Unicode.' : 'ISO-8859-1.')+
          (plan.footer ? ' Original ID3v1 footer will be retained.' : '')
        review.stamps.set(name,plan.identity)
      } catch (error) { row.message = message(error) }
    }
    pending = review
    return {token:review.token,tracks:review.tracks}
  }

  if (action!=='apply' && action!=='undo') throw Error('Unknown tag migration action.')
  const volume = await writable(current)
  const tracks:Result[] = [], changes:Change[] = []
  const remove = db.prepare('DELETE FROM tag_migration_recovery WHERE root=? AND volume=? AND batch=? AND path=?')

  if (action==='undo') {
    pending = undefined
    const batch = latestBatch(current,volume)
    if (!batch) throw Error('There is no migration batch to undo.')
    const entries = db.prepare(`SELECT path,original,updated,payload FROM tag_migration_recovery
      WHERE root=? AND volume=? AND batch=? ORDER BY path`).all(root,volume,batch) as unknown as Recovery[]
    for (const entry of entries) {
      try {
        const file = path.resolve(root,entry.path)
        if (libraryPath(root,file)!==entry.path || entry.path.startsWith('../') ||
            path.isAbsolute(entry.path) || !/\.mp3$/i.test(entry.path))
          throw Error('Recovery path is outside the library.')
        const before = (await stamp(file)).key
        const original = Buffer.from(entry.original)
        if (await hasOriginalTag(file,before,original,entry.payload)) {
          remove.run(root,volume,batch,entry.path)
          tracks.push({path:entry.path,status:'restored',message:'Original tags were already present.'})
          continue
        }
        await replaceId3(file,before,Buffer.from(entry.updated),original,()=>{},entry.payload)
        remove.run(root,volume,batch,entry.path)
        tracks.push({path:entry.path,status:'restored',message:'Original tags restored.'})
        changes.push({file,before,after:(await stamp(file)).key})
      } catch (error) {
        if (!tracks.some(row=>row.path===entry.path)) tracks.push({path:entry.path,status:'skipped',message:message(error)})
      }
    }
  } else {
    const review = pending
    if (!review || review.session!==session || review.token!==data.token) throw Error('Preview this migration again.')
    pending = undefined
    const indexed = indexedTracks(current)
    const journal = db.prepare('INSERT INTO tag_migration_recovery VALUES (?,?,?,?,?,?,?)')
    for (const row of review.tracks) {
      let committed = false
      try {
        if (row.status!=='ready') { tracks.push({...row,status:'skipped'}); continue }
        const file = indexed.get(row.path)
        if (!file) throw Error('Track is no longer in this library.')
        const plan = await migratePreview(file,review.encoding)
        if (plan.identity!==review.stamps.get(row.path)) throw Error('File changed. Preview it again.')
        await replaceId3(file,plan.identity,plan.original,plan.updated,payload=>{
          journal.run(root,volume,review.token,row.path,plan.original,plan.updated,payload)
        })
        committed = true
        tracks.push({path:row.path,status:'saved',message:'Migrated to ID3v2.3.'})
        changes.push({file,before:plan.identity,after:(await stamp(file)).key})
      } catch (error) {
        if (!committed) {
          remove.run(root,volume,review.token,row.path)
          tracks.push({path:row.path,status:'skipped',message:message(error)})
        }
      }
    }
  }
  return {tracks,...await refreshed(current,changes)}
}
