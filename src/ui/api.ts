import type { AppleGenreMatch, DiscoveryAction, DiscoveryEdit, DiscoveryResult, GenreMatch } from '../model'
import type { CollectionAction, CollectionResult, DuplicateAction, DuplicateResult, HealthProgress, Artwork, FileInfo, PlaylistAction, PlaylistResult } from '../model'
import type { LibraryView, SaveResult, Patch, Suggestions, AlbumPlan, AlbumMove, OtherFile, ConversionResult } from '../model'
import type { OrganizationRequest, OrganizationResult } from '../organization'
import type { AnalysisAction, AnalysisResponse, AudioRecoveryAction, AudioRecoveryResult } from '../audio-analysis'
import type { SmartPlaylistDefinition, SmartPlaylistPreview } from '../smart-playlist'

export type TagMigrationEncoding = 'unicode' | 'latin1'
export interface TagMigrationTrack {
  path:string
  versions:string[]
}
export interface TagMigrationList {
  tracks:TagMigrationTrack[]
  canUndo:boolean
  readOnly:boolean
  maxBatchSize:number
}
export interface TagMigrationPreview {
  token:string
  tracks:(TagMigrationTrack & { status:'ready'|'skipped',message:string })[]
}
export interface TagMigrationResult {
  tracks:{ path:string,status:'saved'|'restored'|'skipped',message:string }[]
  library?:LibraryView
  warning?:string
}

function requestToken() {
  return document.querySelector<HTMLMetaElement>('meta[name=token]')!.content
}

async function post<T>(action:string, body:object = {}, busyRetries=0, signal?:AbortSignal):Promise<T> {
  const token = requestToken()
  while (true) {
    signal?.throwIfAborted()
    const response = await fetch('/'+action, {
      method:'POST', headers:{'X-Token':token}, body:JSON.stringify(body), signal
    })
    if (!response.ok) throw Error('Server unavailable. Refresh the page.')
    const data = await response.json()
    if (data === null) {
      if (action === 'restore') return data
      throw Error('No response data. Check the drive connection and retry.')
    }
    if (!signal && (action === 'restore' || action === 'collections') && data.busy) {
      await new Promise(resolve => setTimeout(resolve,300))
      continue
    }
    if (data.busy && busyRetries>0) {
      busyRetries--
      await new Promise(resolve=>setTimeout(resolve,250))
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
  audioAnalysis:(session:string,action:AnalysisAction)=>post<AnalysisResponse>('audio-analysis',{session,action},3),
  recoverAudio:(session:string,action:AudioRecoveryAction)=>post<AudioRecoveryResult>('recover-audio',{session,action}),
  collections:(action:CollectionAction)=>post<CollectionResult>('collections',{action}),
  duplicates:(session:string,action:DuplicateAction)=>post<DuplicateResult>('duplicates',{session,action},
    action.kind==='list' || action.kind==='inspect' ? 8 : 0),
  savedHealth:(session:string,known?:number)=>post<HealthProgress>('health',{session,action:'latest',known}),
  health:(session:string,action:'start'|'status'|'cancel',deep=false,compare=false)=>
    post<HealthProgress>('health',{session,action,deep,compare}),
  tagMigrationList:(session:string,path?:string)=>
    post<TagMigrationList>('api/tag-migration/list',{session,path},8),
  tagMigrationPreview:(session:string,paths:string[],encoding:TagMigrationEncoding)=>
    post<TagMigrationPreview>('api/tag-migration/preview',{session,paths,encoding},8),
  tagMigrationApply:(session:string,token:string)=>
    post<TagMigrationResult>('api/tag-migration/apply',{session,token}),
  tagMigrationUndo:(session:string)=>
    post<TagMigrationResult>('api/tag-migration/undo',{session}),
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
  smartPlaylistPreview: (session:string,smart:SmartPlaylistDefinition,seed:string,signal?:AbortSignal)=>
    post<SmartPlaylistPreview>('smart-playlist-preview',{session,smart,seed},3,signal),
  collectionSmartPlaylistPreview: async(root:string,smart:SmartPlaylistDefinition,seed:string,signal?:AbortSignal)=>{
    const {preview} = await post<CollectionResult>('collections',{action:{kind:'preview-smart',root,smart,seed}},3,signal)
    if (!preview) throw Error('Playlist preview is unavailable.')
    return preview
  },
  restore: (root?:string) => post<LibraryView | {knownRoots:string[],session?:undefined} | null>('restore',{root}),
  choose: () => post<LibraryView>('scan'),
  folder: (session:string, relative:string, open:boolean) =>
    post<LibraryView>('folder',{session,relative,open}),
  folderTree: (session:string, relative:string, open:boolean) =>
    post<Pick<LibraryView,'folders'>>('folder',{session,relative,open,treeOnly:true}),
  findOther: (session:string)=>post<{library:LibraryView,skipped:number}>('find-other',{session}),
  other: (session:string,relative:string,scope:'inventory'|'folder'|'selected',ids:string[])=>
    post<OtherFile[]>('other',{session,relative,scope,ids}),
  convert: (session:string,id:string,replace:boolean)=>post<ConversionResult>('convert',{session,id,replace}),
  albums: (session:string, relative:string) => post<AlbumPlan>('albums',{session,relative}),
  moveAlbums: (session:string, relative:string, moves:AlbumMove[]) =>
    post<{library:LibraryView,moved:number,errors:string[]}>('move-albums',{session,relative,moves}),
  organize: (session:string,action:OrganizationRequest)=>post<OrganizationResult>('organize',{session,action}),
  importTrack: async (session:string,relative:string,name:string,file:File):Promise<{directory:string}>=>{
    const params = new URLSearchParams({session,relative,name,size:String(file.size)})
    const response = await fetch('/import-track?'+params,{method:'POST',headers:{'X-Token':requestToken()},body:file})
    if (!response.ok) throw Error('Server unavailable. Refresh the page.')
    const result = await response.json()
    if (result.error) throw Error(result.error)
    return result
  },
  refreshImported: (session:string,directories:string[])=>post<LibraryView>('import-refresh',{session,directories}),
  sync: (session:string, relative:string) => post<LibraryView>('sync',{session,relative}),
  deleteTrack: (session:string,id:string) =>
    post<{warning?:string, suggestions?:Suggestions}>('delete',{session,id}),
  save: (session:string, ids:string[], patch:Patch, fromNames=false) =>
    post<SaveResult>('save',{session,ids,patch,fromNames})
}
