import { tagsChanged } from './health'
import { editableTags } from '../formats'
import { filenameTitle } from '../filename-title'
import { standardGenre } from '../genres'
import { isReadOnly } from './volume'
import { updateTag } from './tag-file'
import { stamp, tracks, message } from './state'
import { cacheUpdates, view } from './catalog'
import { active } from './library'
import type { Patch, SaveResult, Track } from '../model'

export async function save({ids,patch,fromNames=false}:{ids:string[],patch:Patch,fromNames?:boolean}): Promise<SaveResult> {
  const library = active()
  library.readOnly = await isReadOnly(library.root)
  if (library.readOnly) throw Error('Drive is read-only. Reconnect it with write access and choose it again.')
  if (ids.some(id=>tracks.has(id) && !editableTags(tracks.get(id)!.name)))
    throw Error('Select only MP3 and FLAC tracks to edit tags.')
  if ('title' in patch && ids.length !== 1) throw Error('Select one track to edit its title.')
  const entries = Object.entries(patch)
  if ((fromNames ? entries.length!==0 : !entries.length) || entries.some(([k,v]) => !['title','artist','album','genre'].includes(k) ||
    typeof v !== 'string' || !v.trim() || v.includes('\0') || v.length > 500)) throw Error('Invalid edits')
  if (patch.genre && ids.some(id=>tracks.get(id)?.legacy)) {
    const genre = standardGenre(patch.genre)
    if (!genre) throw Error('This selection includes ID3v1 tracks. Choose a listed genre or Keep current.')
    patch = {...patch,genre}
  }
  const results = [], byId = new Map(library.rows.map(row=>[row.id,row]))
  const changed:Track[] = []
  const stamps:{file:string,before:string,after:string}[] = []
  let warning
  for (const id of new Set(ids)) {
    const t = tracks.get(id)
    if (!t) { results.push({id,error:'Rescan this folder'}); continue }
    try {
      const row = byId.get(id)!
      const edits = fromNames ? {title:filenameTitle(t.name)} : patch
      if (fromNames && !edits.title?.trim()) throw Error('Filename has no title.')
      const changes = Object.fromEntries(Object.entries(edits).filter(([key,value])=>row[key as keyof Patch] !== value))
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
      changed.push(Object.assign(row,changes,{genres}))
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
        for (const remaining of [...new Set(ids)].slice(results.length)) results.push({id:remaining,error})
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

