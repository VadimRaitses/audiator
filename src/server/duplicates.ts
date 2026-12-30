import { createHash, randomUUID } from 'node:crypto'
import { unlink } from 'node:fs/promises'
import path from 'node:path'
import type { DuplicateAction, DuplicateCopy, DuplicateGroup, DuplicateResult, HealthRow } from '../model'
import { active } from './library'
import { savedReport, settings } from './health-store'
import { flushHealth, latestHealth, queueHealth } from './health'
import { view } from './catalog'
import { libraryPath } from './platform'
import { playlists, updatePlaylistPath } from './playlists'
import { comparisonAudio, message, stamp, tracks, type Library } from './state'
import { isReadOnly } from './volume'
import { readMetadata } from './tag-file'
import { openFolderPath } from './file-info'

type Group = {key:string,rows:HealthRow[],stamps:string[]}
let index:{session:string,updated:number,groups:Map<string,Group>,roots:string[]}|undefined
let pending:{session:string,token:string,key:string,remove:string,keep:string,lists:string[]}|undefined

function groupsFor(current:Library) {
  const {db,session,root}=current
  const saved=settings(current)
  if (!saved) return
  if (index?.session===session && index.updated===saved.updated) return index
  const report=savedReport(db,root)!
  const stamps=new Map(db.prepare('SELECT file,stamp FROM health_members WHERE root=?').all(root)
    .map(row=>[String(row.file),String(row.stamp)]))
  const buckets=new Map<number,HealthRow[]>()
  for (const row of report.rows) if (row.group) {
    if (!buckets.has(row.group)) buckets.set(row.group,[])
    buckets.get(row.group)!.push(row)
  }
  const groups=new Map<string,Group>()
  for (const rows of buckets.values()) {
    if (rows.length<2 || rows.some(row=>!stamps.has(row.path))) continue
    const versions=rows.map(row=>stamps.get(row.path)!)
    const key=createHash('sha256').update(JSON.stringify(rows.map((row,i)=>[row.path,versions[i]]))).digest('hex')
    groups.set(key,{key,rows,stamps:versions})
  }
  index={session,updated:saved.updated,groups,roots:saved.volumes.map(v=>v.root)}
  return index
}

function relative(root:string,file:string) {
  const name=libraryPath(root,file)
  return name && !name.startsWith('../') && name!=='..' && !path.isAbsolute(name) ? name : undefined
}

function affected(current:Library,file:string) {
  const roots=current.db.prepare('SELECT root FROM trees UNION SELECT root FROM playlists').all()
  return roots.flatMap(item=>{
    const root=String(item.root), name=relative(root,file)
    if (!name) return []
    const lib={...current,root}
    return [{lib,name,lists:playlists(lib).filter(list=>list.paths.includes(name)).map(list=>list.name)}]
  })
}

async function verified(group:Group,file:string) {
  const i=group.rows.findIndex(row=>row.path===file)
  if (i<0 || group.rows[i].error) throw Error('Choose an indexed copy from this group.')
  const before=await stamp(file)
  if (before.key!==group.stamps[i]) throw Error('Copy changed. Refresh Library health before continuing.')
  return before
}

export async function duplicates(action:DuplicateAction,openFolder=openFolderPath):Promise<DuplicateResult> {
  const current=active(), {db,session}=current
  const snapshot=groupsFor(current)
  if (action.kind==='list' && snapshot && action.known===snapshot.updated) {
    const {updating,notice}=latestHealth(snapshot.updated)
    return {updating,notice,updated:snapshot.updated}
  }
  db.exec('CREATE TABLE IF NOT EXISTS intentional_duplicates (key TEXT PRIMARY KEY)')
  const ignored=new Set(db.prepare('SELECT key FROM intentional_duplicates').all().map(row=>row.key))
  if (action.kind==='list') {
    const groups:DuplicateGroup[]=[]
    for (const {key,rows} of snapshot?.groups.values() || []) groups.push({key,rows,intentional:ignored.has(key)})
    const {updating,notice}=latestHealth(snapshot?.updated)
    return {groups,updated:snapshot?.updated,updating,notice}
  }
  const ticket=pending
  if (action.kind==='remove') {
    pending=undefined
    if (!ticket || ticket.session!==session || ticket.token!==action.token) throw Error('Review this removal again.')
  }
  const key=action.kind==='remove' ? ticket!.key : action.key
  const group=snapshot?.groups.get(key)
  if (!snapshot || !group) throw Error('Group changed. Refresh duplicates.')
  if (action.kind==='open-folder') {
    const file=action.copy
    if (typeof file!=='string' || !snapshot.roots.some(root=>relative(root,file)))
      throw Error('Choose an indexed copy from this group.')
    await verified(group,file)
    return openFolder(path.dirname(file))
  }
  if (action.kind==='mark') {
    if (action.intentional) db.prepare('INSERT OR IGNORE INTO intentional_duplicates VALUES (?)').run(key)
    else db.prepare('DELETE FROM intentional_duplicates WHERE key=?').run(key)
    pending=undefined
    return {}
  }
  if (action.kind==='inspect') {
    comparisonAudio.clear()
    const copies:DuplicateCopy[]=[]
    const stale:string[]=[]
    for (const [i,row] of group.rows.entries()) {
      const file=row.path
      const drive=snapshot.roots.find(root=>relative(root,file))
      if (!drive) throw Error('Invalid indexed location.')
      const copy:DuplicateCopy={path:file,drive,linked:false,readOnly:true,playlists:affected(current,file).flatMap(x=>x.lists)}
      copies.push(copy)
      try {
        if (row.error) continue
        const before=await stamp(file)
        if (before.key!==group.stamps[i]) {
          // Playback gets a fresh, read-only registration. Removal and folder
          // actions still require the saved index to match the live file.
          copy.stale=true
          stale.push(file)
        }
        copy.readOnly=await isReadOnly(file)
        copy.linked=!!db.prepare('SELECT linked FROM health_members WHERE root=? AND file=?').get(current.root,file)?.linked
        const tags=await readMetadata(file,false).catch(()=>undefined)
        if (tags) {
          copy.year=tags.common.year
          copy.trackNo=tags.common.trackNumber
          copy.sampleRate=tags.format.sampleRate
          copy.bits=tags.format.bitsPerSample
          copy.embedded=!!tags.common.picture?.length
        }
        copy.audio=randomUUID()
        comparisonAudio.set(copy.audio,{file,before})
      } catch { /* Keep disconnected copies visible without granting playback access. */ }
    }
    if (stale.length) queueHealth(current,{files:stale})
    const {updating,notice}=latestHealth(snapshot.updated)
    return {copies,updating,notice}
  }
  if (action.kind!=='preview' && action.kind!=='remove') throw Error('Unknown duplicate action.')
  const {remove,keep}=action.kind==='preview' ? action : ticket!
  if (typeof remove!=='string' || typeof keep!=='string' || remove===keep || ignored.has(key)) throw Error('Choose a different retained copy in an active group.')
  if (![remove,keep].every(file=>snapshot.roots.some(root=>relative(root,file))))
    throw Error('Unknown library location.')
  if (!group.rows.some(r=>r.path===remove) || !group.rows.some(r=>r.path===keep))
    throw Error('Both tracks must be members of this group.')
  const refs=affected(current,remove)
  const lists=refs.flatMap(x=>x.lists)
  if (await isReadOnly(remove) || (current.readOnly && relative(current.root,remove))) throw Error('Drive is read-only.')
  const retained=await verified(group,keep)
  const target=await verified(group,remove)
  if (retained.key===target.key) throw Error('Both paths refer to the same file.')
  if (action.kind==='preview') {
    pending={session,token:randomUUID(),key,keep,remove,lists}
    return {token:pending.token,playlists:lists}
  }
  if (JSON.stringify(lists)!==JSON.stringify(ticket!.lists) || settings(current)?.updated!==snapshot.updated)
    throw Error('Library changed. Review this removal again.')
  await unlink(remove)
  comparisonAudio.clear()
  for (const [id,track] of tracks) if (track.file===remove) {
    tracks.delete(id)
    current.rows=current.rows.filter(row=>row.id!==id)
  }
  queueHealth(current,{files:[remove]})
  let warning:string|undefined
  try {
    for (const {lib,name} of refs) {
      updatePlaylistPath(lib,name)
      db.prepare('DELETE FROM catalog WHERE root=? AND name=?').run(lib.root,name)
    }
    await flushHealth(current)
  } catch(error) { warning='Removed file. Refresh the library to reconcile changes. '+message(error) }
  return {library:view(current),warning}
}
