import type { Patch, Track } from '../model'
import { fields } from '../model'
import { browse, type TreeNode } from './browse'

export const defaults = {
  search: '', missing: false, artist: '', album: '', genre: '', sort: 'name',
  titles: {} as Record<string,string>,
  branch: [] as string[], ids: [] as string[], draft: {} as Patch, drafts: {} as Record<string,Patch>
}
export type Selection = typeof defaults

export function restore(session: string, storage: Pick<Storage,'getItem'>): Selection {
  try {
    const saved = JSON.parse(storage.getItem('audiator') || 'null')
    if (saved?.session === session && saved.selection) return {...defaults,...saved.selection}
  } catch {}
  return defaults
}

export function remember(session: string, selection: Selection, storage: Pick<Storage,'setItem'>) {
  storage.setItem('audiator', JSON.stringify({session,selection}))
}

export function visibleTracks(root: TreeNode, selection: Selection): Track[] {
  let node = root
  for (const key of selection.branch) {
    const child = node.children.get(key)
    if (!child) break
    node = child
  }
  const {search,artist,genre,sort,missing} = selection
  const query = search.toLowerCase()
  return browse(node.items,artist,genre,sort).filter(row =>
    (!selection.album || row.album===selection.album) &&
    (!missing || fields.some(k => !row[k])) &&
    [row.name,row.title,row.artist,row.album,row.genre].join(' ').toLowerCase().includes(query))
}

export function navigate(current:Selection, changes:Partial<Selection>):Selection {
  const next = {...current,...changes}
  const previous = JSON.stringify(current.branch)
  const destination = JSON.stringify(next.branch)
  if (previous !== destination) {
    next.drafts = {...current.drafts,[previous]:current.draft}
    next.draft = next.drafts[destination] || {}
  }
  return next
}
