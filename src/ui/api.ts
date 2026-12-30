import type { AppleGenreMatch, DiscoveryAction, DiscoveryEdit, DiscoveryResult, GenreMatch } from '../model'
import type { CollectionAction, CollectionResult, DuplicateAction, DuplicateResult, HealthProgress, Artwork, FileInfo, PlaylistAction, PlaylistResult } from '../model'
import type { LibraryView, SaveResult, Patch, Suggestions, AlbumPlan, AlbumMove, OtherFile, ConversionResult } from '../model'

async function post<T>(action:string, body:object = {}):Promise<T> {
  const token = document.querySelector<HTMLMetaElement>('meta[name=token]')!.content
  while (true) {
    const response = await fetch('/'+action, {
      method:'POST', headers:{'X-Token':token}, body:JSON.stringify(body)
    })
    if (!response.ok) throw Error('Server unavailable. Refresh the page.')
    const data = await response.json()
    if (data === null) {
      if (action === 'restore') return data
      throw Error('No response data. Check the drive connection and retry.')
    }
    if ((action === 'restore' || action === 'collections') && data.busy) {
      await new Promise(resolve => setTimeout(resolve,300))
      continue
    }
    if (action==='collections' && data.error==='Unknown endpoint')
      throw Error('The running Audiator service does not support Collections. Stop it with Ctrl+C, run make start and use the newly opened tab. For the desktop app, quit and reopen the latest build.')
    if (['genre-search','genre-lookup','apple-genre-search'].includes(action) && data.error==='Unknown endpoint')
      throw Error('This Audiator service does not support genre search. Save your edits, run make start and use the new tab. On desktop, quit and reopen the latest build.')
    if (['discover-metadata','save-discovery'].includes(action) && data.error==='Unknown endpoint')
      throw Error('Restart Audiator with the latest build to use metadata discovery.')
    if (data.error) throw Error(data.error)
    return data
  }
}

export const api = {
  collections:(action:CollectionAction)=>post<CollectionResult>('collections',{action}),
  duplicates:(session:string,action:DuplicateAction)=>post<DuplicateResult>('duplicates',{session,action}),
  savedHealth:(session:string,known?:number)=>post<HealthProgress>('health',{session,action:'latest',known}),
  health:(session:string,action:'start'|'status'|'cancel',deep=false,compare=false)=>
    post<HealthProgress>('health',{session,action,deep,compare}),
  artwork:(session:string,id:string)=>post<Artwork>('artwork',{session,id}),
  saveCover:(session:string,id:string,version:string|null,jpeg:string)=>post<{saved:boolean}>('save-cover',{session,id,version,jpeg}),
  genreSearch:(session:string,artist:string,album:string)=>post<GenreMatch[]>('genre-search',{session,artist,album}),
  genreLookup:(session:string,{type,id}:GenreMatch)=>post<string[]>('genre-lookup',{session,type,id}),
  appleGenreSearch:(session:string,artist:string,album:string)=>post<AppleGenreMatch[]>('apple-genre-search',{session,artist,album}),
  discoverMetadata:(session:string,action:DiscoveryAction)=>post<DiscoveryResult>('discover-metadata',{session,action}),
  saveDiscovery:(session:string,edits:DiscoveryEdit[])=>post<SaveResult>('save-discovery',{session,edits}),
  searchCovers:(session:string,query:string)=>post<{id:string,title:string,artist?:string,year?:string}[]>('cover-search',{session,query}),
  info:(session:string,name:string)=>post<FileInfo>('info',{session,name}),
  openFolder:(session:string,relative:string)=>post<{opened:boolean}>('open-folder',{session,relative}),
  repair:(session:string,name:string,applyId?:string)=>
    post<{library:LibraryView,outcome:'padding'|'counter'|'none'|'fixed'|'reloaded'}>('repair',{session,name,applyId}),
  playlist: (session:string,action:PlaylistAction)=>post<PlaylistResult>('playlist',{session,action}),
  restore: (root?:string) => post<LibraryView | {knownRoots:string[],session?:undefined} | null>('restore',{root}),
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
