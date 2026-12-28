import type { PlaylistAction, PlaylistResult } from '../model'
import type { LibraryView, SaveResult, Patch, Suggestions, AlbumPlan, AlbumMove, OtherFile, ConversionResult } from '../model'

async function post<T>(action:string, body:object = {}):Promise<T> {
  const token = document.querySelector<HTMLMetaElement>('meta[name=token]')!.content
  while (true) {
    const response = await fetch('/'+action, {
      method:'POST', headers:{'X-Token':token}, body:JSON.stringify(body)
    })
    if (!response.ok) throw Error('Server unavailable. Refresh the page.')
    const data = await response.json()
    if (action === 'restore' && data.busy) {
      await new Promise(resolve => setTimeout(resolve,300))
      continue
    }
    if (data.error) throw Error(data.error)
    return data
  }
}

export const api = {
  repair:(session:string,name:string,applyId?:string)=>
    post<{library:LibraryView,outcome:'counter'|'none'|'fixed'|'reloaded'}>('repair',{session,name,applyId}),
  playlist: (session:string,action:PlaylistAction)=>post<PlaylistResult>('playlist',{session,action}),
  restore: () => post<LibraryView | null>('restore'),
  choose: () => post<LibraryView>('scan'),
  folder: (session:string, relative:string, open:boolean) =>
    post<LibraryView>('folder',{session,relative,open}),
  findOther: (session:string)=>post<{library:LibraryView,skipped:number}>('find-other',{session}),
  other: (session:string,relative:string,scope:'inventory'|'folder'|'selected',ids:string[])=>
    post<OtherFile[]>('other',{session,relative,scope,ids}),
  convert: (session:string,id:string,replace:boolean)=>post<ConversionResult>('convert',{session,id,replace}),
  albums: (session:string, relative:string) => post<AlbumPlan>('albums',{session,relative}),
  moveAlbums: (session:string, relative:string, moves:AlbumMove[]) =>
    post<{library:LibraryView,moved:number,errors:string[]}>('move-albums',{session,relative,moves}),
  sync: (session:string, relative:string) => post<LibraryView>('sync',{session,relative}),
  deleteTrack: (session:string,id:string) =>
    post<{warning?:string, suggestions?:Suggestions}>('delete',{session,id}),
  save: (session:string, ids:string[], patch:Patch, fromNames=false) =>
    post<SaveResult>('save',{session,ids,patch,fromNames})
}
