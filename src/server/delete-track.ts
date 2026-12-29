import { queueHealth } from './health'
import { updatePlaylistPath } from './playlists'
import { unlink } from 'node:fs/promises'
import { active } from './library'
import { tracks, stamp, message } from './state'
import { isReadOnly } from './volume'
import { view } from './catalog'

export async function deleteTrack(id:string) {
  const library = active()
  const track = tracks.get(id)
  if (!track || !library.rows.some(row=>row.id===id)) throw Error('Track unavailable. Reload the folder.')
  if (library.readOnly || await isReadOnly(library.root)) throw Error('Cannot delete from a read-only drive.')
  if ((await stamp(track.file)).key !== track.before.key) throw Error('File changed. Rescan before deleting.')
  await unlink(track.file)
  queueHealth(library,{files:[track.file]})
  tracks.delete(id)
  library.rows = library.rows.filter(row=>row.id!==id)
  try {
    updatePlaylistPath(library,track.name)
    library.db.prepare('DELETE FROM catalog WHERE root=? AND name=?').run(library.root,track.name)
    return {suggestions:view(library,[]).suggestions}
  } catch (error) {
    return {warning:'File deleted, but the catalog could not refresh. '+message(error)}
  }
}
