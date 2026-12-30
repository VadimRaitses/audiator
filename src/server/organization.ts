import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { audioMime } from '../formats'
import type { AlbumMove, Track } from '../model'
import type { OrganizationRequest, OrganizationResult } from '../organization'
import { coverName } from './artwork'
import { cacheTrack, view } from './catalog'
import { queueHealth } from './health'
import { active, refreshLibraryDirectories } from './library'
import { compileTemplate } from './organization-template'
import { moveExclusive } from './platform'
import { updatePlaylistPath } from './playlists'
import { backupRoot, directPath, message, stamp, tracks } from './state'
import { isReadOnly } from './volume'

type Preview = Extract<OrganizationRequest,{kind:'preview'}>
type Operation = AlbumMove & {contents?:string[],rows:Track[],signature:string,device:number}
type Directory = {name:string,key?:string,device:number,entries?:Map<string,string>}
type Plan = {session:string,token:string,moves:Map<string,Operation>,directories:Map<string,Directory>}
let pending:Plan|undefined
const fold = (name:string)=>name.normalize().toLowerCase()
const parent = (name:string)=>path.posix.dirname(name)==='.' ? '' : path.posix.dirname(name)
const changed = 'Path or contents changed. Sync and preview again.'

async function directory(file:string) {
  const stat = await fs.lstat(file)
  if (!stat.isDirectory() || !await directPath(file) || fold(file)===fold(backupRoot))
    throw Error('Unsafe or redirected folder.')
  return {key:[stat.dev,stat.ino].join(),device:stat.dev}
}

async function entries(file:string) {
  const names = new Map<string,string>()
  for (const name of await fs.readdir(file)) names.set(fold(name),names.has(fold(name)) ? '' : name)
  return names
}

// Record the identity of every existing ancestor and the spelling of prospective
// folders. Only directories created by this confirmation can fill a missing slot.
async function destination(plan:Plan,requested:string,device:number,apply=false) {
  const {root} = active()
  const parts = requested.split('/')
  const name = parts.pop()!
  let relative = ''
  let previous:Directory|undefined
  for (const segment of ['',...parts]) {
    const key = fold(path.posix.join(relative,segment))
    let dir = plan.directories.get(key)
    if (!apply && !dir) {
      const actual = previous?.entries?.get(fold(segment))
      if (actual==='') throw Error('Ambiguous folder name.')
      const next = segment ? path.posix.join(relative,actual ?? segment) : ''
      const file = path.join(root,next)
      if (fold(file)===fold(backupRoot)) throw Error('Cannot organize into the backup folder.')
      if (!segment || actual) {
        const stat = await directory(file)
        dir = {name:next,...stat,entries:await entries(file)}
      } else dir = {name:next,device:previous!.device}
      plan.directories.set(key,dir)
    }
    if (!dir) throw Error(changed)
    if (apply) {
      const file = path.join(root,dir.name)
      if (!dir.key) {
        if ((await entries(path.dirname(file))).has(fold(segment))) throw Error(changed)
        await fs.mkdir(file)
        dir.key = (await directory(file)).key
      }
      if ((await directory(file)).key!==dir.key) throw Error(changed)
    }
    previous = dir
    relative = dir.name
  }
  const current = previous!
  if (current.device!==device) throw Error('Destination is on another volume.')
  if (current.entries?.has(fold(name))) throw Error('Destination already exists.')
  return path.posix.join(relative,name)
}

async function inspect(source:string,rows:Track[],folder:boolean) {
  const {root} = active()
  const file = path.join(root,source)
  const dir = await directory(folder ? file : path.dirname(file))
  const selected = new Map(rows.map(row=>[row.name,row]))
  const contents = folder ? (await fs.readdir(file)).sort() : undefined
  const keys = [dir.key]
  for (const name of contents?.map(item=>path.posix.join(source,item)) ?? [source]) {
    const actual = path.join(root,name)
    const row = selected.get(name)
    if (folder && !(await fs.lstat(actual)).isFile()) throw Error('Contains a subfolder, link or special file.')
    if (audioMime(name) && !row) throw Error('Check every audio file in this folder first.')
    const before = await stamp(actual)
    if (row) {
      const track = row.id && tracks.get(row.id)
      if (!track || track.file!==actual || track.before.key!==before.key) throw Error(changed)
      selected.delete(name)
    }
    keys.push(name,before.key)
  }
  if (selected.size) throw Error(changed)
  return {signature:JSON.stringify(keys),device:dir.device,contents}
}

async function preview(action:Preview):Promise<OrganizationResult> {
  const current = active()
  const render = compileTemplate(action)
  const folder = action.mode==='folders'
  const plan:Plan = {session:current.session,token:randomUUID(),moves:new Map(),directories:new Map()}
  const skipped:{name:string,reason:string}[] = []
  const groups = new Map<string,Track[]>()
  const rows = new Map(current.rows.map(row=>[row.id,row]))
  for (const id of action.ids) {
    const row = rows.get(id)
    if (!row || !tracks.has(id)) throw Error('Unknown track. Reload the folder.')
    const source = folder ? parent(row.name) : row.name
    const group = groups.get(source) || []
    group.push(row)
    groups.set(source,group)
  }
  const targets = new Map<string,number>()
  const folders = new Set<string>()
  for (const [source,rows] of groups) {
    try {
      if (!source) throw Error('Cannot rename the library root.')
      const outputs = new Set(rows.map(render))
      if (outputs.size!==1) throw Error('Tracks give different folder names.')
      const output = [...outputs][0]
      const requested = folder ? path.posix.join(parent(source),output) : output
      if (fold(source)===fold(requested)) throw Error('Already named or only capitalization differs.')
      const checked = await inspect(source,rows,folder)
      const target = await destination(plan,requested,checked.device)
      const id = rows[0].id!
      plan.moves.set(id,{id,source,destination:target,rows,...checked})
      targets.set(fold(target),(targets.get(fold(target)) || 0)+1)
      for (let dir=parent(target);dir;dir=parent(dir)) folders.add(fold(dir))
    } catch (error) { skipped.push({name:source || current.root,reason:message(error)}) }
  }
  for (const [id,move] of plan.moves) {
    const key = fold(move.destination)
    if (targets.get(key)!>1 || folders.has(key)) {
      skipped.push({name:move.source,reason:'Multiple planned paths conflict.'})
      plan.moves.delete(id)
    }
  }
  for (const dir of plan.directories.values()) delete dir.entries
  pending = plan
  return {kind:'preview',token:plan.token,skipped,moves:[...plan.moves.values()].map(({id,source,destination,contents})=>
    ({id,source,destination,contents}))}
}

// Renames can change ctime. Verify device, inode, length and mtime at the
// destination before using a fresh stamp for future writes or a rollback.
async function verifyMove(from:string,to:string,folder:boolean,identity:string) {
  const found = folder ? (await directory(to)).key : (await stamp(to)).key.split(',').slice(0,4).join()
  if (found!==identity) throw Error('Unexpected destination identity. Check both paths.')
  const source = await fs.lstat(from).catch(error=>{
    if (error.code!=='ENOENT') throw error
  })
  if (source) throw Error('Source still exists. Check both paths.')
}

async function transfer(move:Operation,plan:Plan) {
  const library = active()
  const {root,db} = library
  const folder = !!move.contents
  const source = path.join(root,move.source)
  const target = path.join(root,move.destination)
  if ((await inspect(move.source,move.rows,folder)).signature!==move.signature) throw Error(changed)
  await destination(plan,move.destination,move.device,true)
  const items = move.rows.map(row=>{
    const track = tracks.get(row.id!)!
    const name = folder ? path.posix.join(move.destination,path.posix.basename(row.name)) : move.destination
    return {row,track,name,file:path.join(root,name)}
  })
  const identity = folder ? (await directory(source)).key : items[0].track.before.key.split(',').slice(0,4).join()
  if ((await inspect(move.source,move.rows,folder)).signature!==move.signature) throw Error(changed)
  const targetDir = plan.directories.get(fold(parent(move.destination) || '.'))!
  if ((await directory(path.dirname(target))).key!==targetDir.key) throw Error(changed)
  const siblings = await fs.readdir(path.dirname(target),{withFileTypes:true})
  if (siblings.some(entry=>fold(entry.name)===fold(path.basename(target)))) throw Error('Destination already exists.')
  const folderArt = !!coverName(move.contents ?? siblings.filter(entry=>entry.isFile()).map(entry=>entry.name))
  await moveExclusive(source,target,folder)
  try { await verifyMove(source,target,folder,identity) }
  catch (error) { throw Error('Check '+move.destination+' and sync before retrying. '+message(error)) }
  try {
    const after = await Promise.all(items.map(item=>stamp(item.file)))
    db.exec('BEGIN IMMEDIATE')
    try {
      for (const {row,name} of items) {
        updatePlaylistPath(library,row.name,name)
        cacheTrack(library,{...row,name,hasArtwork:folderArt || row.hasEmbeddedArtwork,
          title:row.titleMissing ? path.posix.basename(name) : row.title})
      }
      if (folder) db.prepare('UPDATE OR REPLACE updated_folders SET folder=? WHERE root=? AND folder=?')
        .run(move.destination,root,move.source)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
    for (const [index,{track,row,name,file}] of items.entries()) {
      Object.assign(track,{file,name,before:after[index]})
      row.name = name
      row.hasArtwork = folderArt || row.hasEmbeddedArtwork
      if (row.titleMissing) row.title = path.posix.basename(name)
    }
    if (folder) {
      library.folders.set(move.destination,library.folders.get(move.source) ?? false)
      library.folders.delete(move.source)
      library.loaded.delete(move.source)
      library.other.delete(move.source)
    }
  } catch (error) {
    try {
      await verifyMove(source,target,folder,identity)
      await directory(path.dirname(source))
      await moveExclusive(target,source,folder)
      await verifyMove(target,source,folder,identity)
      for (const item of items) item.track.before = await stamp(item.track.file)
    } catch (recovery) {
      throw Error('Check '+move.destination+' and sync before retrying. '+message(error)+' '+message(recovery))
    }
    throw Error('Restored original path. '+message(error))
  }
}

export async function organizeTracks(action:OrganizationRequest):Promise<OrganizationResult> {
  const library = active()
  if (!action || !Array.isArray(action.ids) || !action.ids.length || action.ids.some(id=>typeof id!=='string') ||
      new Set(action.ids).size!==action.ids.length) throw Error('Choose one or more unique tracks.')
  if (library.readOnly || await isReadOnly(library.root)) throw Error('Drive is read-only.')
  if (action.kind==='preview') {
    pending = undefined
    return preview(action)
  }
  const plan = pending
  if (action.kind!=='apply' || !plan || plan.session!==library.session || action.token!==plan.token ||
      action.ids.some(id=>!plan.moves.has(id))) throw Error('Invalid or expired preview. Preview again.')
  pending = undefined
  const errors:string[] = []
  const refresh = new Set<string>()
  const files:string[] = []
  let moved = 0
  for (const id of action.ids) {
    const move = plan.moves.get(id)!
    try {
      await transfer(move,plan)
      moved += move.rows.length
      refresh.add(parent(move.source))
      refresh.add(move.contents ? move.destination : parent(move.destination))
      for (const row of move.rows) {
        const old = move.contents ? path.posix.join(move.source,path.posix.basename(row.name)) : move.source
        files.push(path.join(library.root,old),path.join(library.root,row.name))
      }
    } catch (error) { errors.push(move.source+' — '+message(error)) }
  }
  try {
    if (files.length) queueHealth(library,{files})
    return {kind:'applied',moved,errors,library:await refreshLibraryDirectories([...refresh])}
  } catch (error) {
    errors.push('Sync the affected folders to refresh the library. '+message(error))
    return {kind:'applied',moved,errors,library:view(library)}
  }
}
