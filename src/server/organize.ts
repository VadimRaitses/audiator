import { updatePlaylistPath } from './playlists'
import fs from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { AlbumMove, AlbumPlan } from '../model'
import { active, syncFolder } from './library'
import { directPath, message, stamp, tracks } from './state'
import { isReadOnly } from './volume'

const run = promisify(execFile)
const fold = (text:string)=>text.normalize('NFC').toLowerCase()

function albumName(value:string) {
  return value.trim().normalize('NFC').replace(/[\x00-\x1f<>:"/\\|?*]/g,'-').replace(/[. ]+$/,'')
}

async function directory(dir:string) {
  const stat = await fs.lstat(dir)
  if (!stat.isDirectory() || !await directPath(dir)) throw Error('Unsafe or changed folder')
  return stat
}

async function exists(file:string) {
  try { await fs.lstat(file); return true }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code==='ENOENT') return false
    throw error
  }
}

export async function planAlbums(relative:string):Promise<AlbumPlan> {
  const {root,loaded,rows} = active()
  if (!loaded.has(relative)) throw Error('Open this folder first.')
  const dir = path.join(root,relative)
  await directory(dir)
  const entries = await fs.readdir(dir,{withFileTypes:true})
  const names = new Map(entries.map(entry=>[fold(entry.name),entry.name]))
  const planned = new Set<string>()
  const plan:AlbumPlan = {relative,moves:[],skipped:[]}
  for (const row of rows) {
    if (path.dirname(row.name)!==(relative || '.')) continue
    const skip = (reason:string)=>plan.skipped.push({name:row.name,reason})
    if (!row.id || !tracks.has(row.id)) { skip('Unreadable track'); continue }
    if (!row.album?.trim()) { skip('No album tag'); continue }
    const label = albumName(row.album)
    if (!label || label.startsWith('.') || Buffer.byteLength(label)>255) {
      skip('Invalid album folder name')
      continue
    }
    const key = fold(label)
    const name = names.get(key) ?? label
    names.set(key,name)
    const folder = path.join(dir,name)
    const destination = path.join(relative,name,path.basename(row.name))
    try {
      if (await exists(folder)) await directory(folder)
      if (planned.has(fold(destination)) || await exists(path.join(root,destination))) {
        skip('Destination already exists')
        continue
      }
      planned.add(fold(destination))
      plan.moves.push({id:row.id,source:row.name,destination})
    } catch (error) { skip(message(error)) }
  }
  return plan
}

export async function moveAlbums(relative:string, requested:AlbumMove[]) {
  const {root,readOnly} = active()
  if (readOnly || await isReadOnly(root)) throw Error('Drive is read-only.')
  if (!Array.isArray(requested) || !requested.length) throw Error('Choose an album first.')
  const plan = await planAlbums(relative)
  const allowed = new Map(plan.moves.map(move=>[move.id,move]))
  const moves = requested.map(item=>{
    const move = allowed.get(item.id)
    if (!move || move.destination!==item.destination || move.source!==item.source)
      throw Error('Folder contents changed. Sync and review the plan again.')
    allowed.delete(item.id)
    return move
  })
  const errors:string[] = []
  let moved = 0
  for (const move of moves) {
    const track = tracks.get(move.id)!
    const target = path.join(root,move.destination)
    const parent = path.dirname(target)
    try {
      const sourceDir = await directory(path.dirname(track.file))
      if ((await stamp(track.file)).key!==track.before.key) throw Error('File changed. Sync first.')
      if (!await exists(parent)) await fs.mkdir(parent)
      if ((await directory(parent)).dev!==sourceDir.dev) throw Error('Destination is on another volume.')
      if (await exists(target)) throw Error('Destination already exists.')
      // macOS mv -n refuses to replace a file that appears after the preview.
      await run('/bin/mv',['-n',track.file,target])
      if (await exists(track.file) || !await exists(target)) throw Error('Move was skipped.')
      moved++
      updatePlaylistPath(active(),move.source,move.destination)
    } catch (error) { errors.push(move.source+' — '+message(error)) }
  }
  try {
    return {moved,errors,library:await syncFolder(relative)}
  } catch (error) {
    throw Error(moved+' moved. Sync this folder to refresh the library. '+message(error))
  }
}
