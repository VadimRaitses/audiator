import { tagsChanged } from './health'
import { editableTags } from '../formats'
import { filenameTitle } from '../filename-title'
import { standardGenre } from '../genres'
import { isReadOnly } from './volume'
import { updateTag } from './tag-file'
import { stamp, tracks, message } from './state'
import { cacheUpdates, view } from './catalog'
import { active } from './library'
import { validateNumbers } from './tag-numbers'
import type { DiscoveryEdit, Patch, SaveResult, Track } from '../model'

function validatePatch(patch:Patch,fromNames=false) {
  if (!patch || typeof patch!=='object' || Array.isArray(patch)) throw Error('Invalid edits')
  const entries = Object.entries(patch)
  if ((fromNames ? entries.length!==0 : !entries.length) || entries.some(([k,v]) =>
    !['title','artist','album','genre','year','trackNumber'].includes(k) ||
    typeof v !== 'string' || !v.trim() || v.includes('\0') || v.length > 500)) throw Error('Invalid edits')
  validateNumbers(patch)
}

export async function save({ids,patch,fromNames=false}:{ids:string[],patch:Patch,fromNames?:boolean}): Promise<SaveResult> {
  validatePatch(patch,fromNames)
  if ('title' in patch && ids.length !== 1) throw Error('Select one track to edit its title.')
  if (patch.genre && ids.some(id=>tracks.get(id)?.legacy)) {
    const genre = standardGenre(patch.genre)
    if (!genre) throw Error('This selection includes ID3v1 tracks. Choose a listed genre or Keep current.')
    patch = {...patch,genre}
  }
  return saveBatch([...new Set(ids)].map(id=>({id,patch})),fromNames)
}

export async function saveDiscovery(edits:DiscoveryEdit[]):Promise<SaveResult> {
  if (!Array.isArray(edits) || !edits.length) throw Error('Select at least one change.')
  const seen = new Set<string>()
  for (const edit of edits) {
    if (!edit || typeof edit.id!=='string' || !edit.id || !edit.before ||
      typeof edit.before!=='object' || Array.isArray(edit.before)) throw Error('Invalid discovery review.')
    if (seen.has(edit.id)) throw Error('Duplicate track in discovery review.')
    seen.add(edit.id)
    validatePatch(edit.patch)
    if ('genre' in edit.patch) throw Error('Invalid discovery field.')
  }
  return saveBatch(edits)
}

async function saveBatch(batch:{id:string,patch:Patch,before?:Patch}[],fromNames=false):Promise<SaveResult> {
  const library = active()
  library.readOnly = await isReadOnly(library.root)
  if (library.readOnly) throw Error('Drive is read-only. Reconnect it with write access and choose it again.')
  if (batch.some(({id})=>tracks.has(id) && !editableTags(tracks.get(id)!.name)))
    throw Error('Select only MP3 and FLAC tracks to edit tags.')
  const results = [], byId = new Map(library.rows.map(row=>[row.id,row]))
  const changed:Track[] = []
  const stamps:{file:string,before:string,after:string}[] = []
  let warning
  for (const {id,patch,before} of batch) {
    const t = tracks.get(id)
    if (!t) { results.push({id,error:'Rescan this folder'}); continue }
    try {
      const row = byId.get(id)!
      if (before && (Object.keys(patch) as (keyof Patch)[]).some(key=>row[key]!==before[key]))
        throw Error('Tags changed since review. Review this track again.')
      const edits = fromNames ? {title:filenameTitle(t.name)} : patch
      if (fromNames && !edits.title?.trim()) throw Error('Filename has no title.')
      const changes = Object.fromEntries(Object.entries(edits).filter(([key,value])=>row[key as keyof Patch] !== value ||
        (before && key==='title' && row.titleMissing)))
      if (!Object.keys(changes).length) {
        results.push({id,genres:row.genres,unchanged:true})
        continue
      }
      const footerOnly = t.footerTitle && !!changes.title && Object.keys(changes).length === 1
      const written = await updateTag(t.file,t.before.key,changes,{...t,footerOnly})
      t.untagged = false
      if (changes.title && !footerOnly) t.footerTitle = false
      const genres = changes.genre ? written : row.genres
      results.push({id,genres})
      changed.push(Object.assign(row,changes,{genres},changes.title && {titleMissing:false}))
      tracks.delete(id)
      try {
        const before = t.before.key
        t.before = await stamp(t.file)
        tracks.set(id,t)
        stamps.push({file:t.file,before,after:t.before.key})
      } catch {}
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EROFS') {
        library.readOnly = true
        const error = 'Read-only file system. Reconnect with write access and choose the drive again.'
        for (const {id} of batch.slice(results.length)) results.push({id,error})
        warning = error
        break
      }
      results.push({id,error:message(e)})
    }
  }
  try { tagsChanged(library,stamps); cacheUpdates(library,changed) }
  catch (error) { warning = 'Files saved but catalog update failed: '+message(error) }
  const {suggestions,updatedFolders} = view(library,[])
  return {batchReadOnly:library.readOnly,results,warning,suggestions,updatedFolders}
}

