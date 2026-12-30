import type { Track } from '../model'

// Resolve only registered library entries. Never open paths or URLs from a playlist.
export function matchPlaylist(text:string,rows:Track[]) {
  const lookup = new Map<string,string | undefined>()
  for (const {name,id} of rows) {
    if (!id) continue
    const key = name.normalize()
    lookup.set(key,lookup.has(key) ? undefined : id)
  }
  const ids = new Set<string>()
  let skipped = 0
  for (const line of text.replace(/^\uFEFF/,'').split(/\r\n?|\n/)) {
    if (!line.trim() || line.startsWith('#')) continue
    const name = line.replace(/\\/g,'/').replace(/^(?:\.|A:)\//i,'').normalize()
    const id = lookup.get(name)
    if (id) ids.add(id)
    else skipped++
  }
  return {tracks:[...ids],skipped}
}
