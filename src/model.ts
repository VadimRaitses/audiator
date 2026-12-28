export const fields = ['artist', 'album', 'genre'] as const
export type Field = typeof fields[number]
export type Patch = Partial<Record<Field | 'title', string>>
export type Track = Patch & {
  id?: string
  name: string
  title?: string
  duration?: number
  legacy?: boolean
  genres?: string[]
  error?: string
}
export type Suggestions = Record<Field, string[]>
export interface LibraryView {
  playlists:Playlist[]
  readOnly: boolean
  root: string
  session: string
  folders: [string, boolean][]
  loaded: string[]
  otherFolders: [string,number,number][]
  rows: Track[]
  updatedFolders: string[]
  suggestions: Suggestions
}
export interface SaveResult {
  batchReadOnly?: boolean
  warning?: string
  updatedFolders: string[]
  suggestions: Suggestions
  results: {id: string, unchanged?: boolean, error?: string, genres?: string[]}[]
}

export interface AlbumMove {
  id:string
  source:string
  destination:string
}
export interface AlbumPlan {
  relative:string
  moves:AlbumMove[]
  skipped:{name:string,reason:string}[]
}

export interface OtherFile {
  name:string
  id?:string
  output?:string
  reason?:string
}
export interface ConversionResult {
  output:string
  removed:boolean
  warning?:string
}

export interface Playlist {
  id:string
  name:string
  paths:string[]
}
export type PlaylistAction =
  | {kind:'create',name:string,tracks:string[]}
  | {kind:'rename',id:string,name:string}
  | {kind:'delete'|'open',id:string}
  | {kind:'add',id:string,tracks:string[]}
  | {kind:'remove',id:string,path:string}
  | {kind:'move',id:string,path:string,step:1|-1}

export interface PlaylistResult {
  lists:Playlist[]
  id?:string
  rows?:Track[]
}
