import type { SmartPlaylistDefinition, SmartPlaylistPreview } from './smart-playlist'

export const fields = ['artist', 'album', 'genre'] as const
export type Field = typeof fields[number]
export type Patch = Partial<Record<Field | 'title' | 'year' | 'trackNumber', string>>
export type Track = Patch & {
  id?: string
  name: string
  title?: string
  titleMissing?: boolean
  duration?: number
  bitrate?: number
  bytes?: number
  hasArtwork?: boolean
  hasEmbeddedArtwork?: boolean
  legacy?: boolean
  repairHint?: 'padding'|'counter'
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
  smart?:SmartPlaylistDefinition
}
export type PlaylistAction =
  | {kind:'create',name:string,tracks:string[]}
  | {kind:'create-smart',name:string,smart:SmartPlaylistDefinition,seed?:string}
  | {kind:'update-smart',id:string,smart:SmartPlaylistDefinition,seed?:string}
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

export interface FileInfo {
  path:string
  size:number
  modified:number
  title?:string
  artist?:string
  album?:string
  genre?:string
  year?:number
  track?:number
  container?:string
  codec?:string
  bitrate?:number
  sampleRate?:number
  bits?:number
  channels?:number
  duration?:number
  tags?:string
  warning?:string
}

export interface Artwork {
  folder:string
  images:string[]
  cover?:string
  version:string|null
  readOnly:boolean
}

export type HealthIssue = 'artist'|'album'|'genre'|'generic'|'encoding'|'duplicate'|'low'|'art'|'space'|'unreadable'
export interface HealthRow {
  path:string
  title:string
  artist?:string
  album?:string
  genre?:string
  duration?:number
  bitrate?:number
  lossless?:boolean
  bytes:number
  issues:HealthIssue[]
  matches:string[]
  group?:number
  recommendation?:string
  error?:string
}
export interface HealthReport {
  scannedAt?:number
  updatedAt?:number
  acoustic?:boolean
  volumes:{root:string,total:number,free:number}[]
  rows:HealthRow[]
  albums:number
  artists:number
  score:number|null
  recoverable:number
  warnings:string[]
}
export interface HealthProgress {
  updating?:boolean
  notice?:string
  phase:string
  done:number
  total:number
  report?:HealthReport
  error?:string
}

export interface DuplicateGroup {
  key:string
  intentional:boolean
  rows:HealthRow[]
}
export interface DuplicateCopy {
  path:string
  audio?:string
  stale?:boolean
  drive:string
  playlists:string[]
  linked:boolean
  readOnly:boolean
  year?:number
  trackNo?:number
  sampleRate?:number
  bits?:number
  embedded?:boolean
}
export type DuplicateAction =
  | {kind:'list',known?:number}
  | {kind:'inspect',key:string}
  | {kind:'open-folder',key:string,copy:string}
  | {kind:'mark',key:string,intentional:boolean}
  | {kind:'preview',key:string,remove:string,keep:string}
  | {kind:'remove',token:string}
export interface DuplicateResult {
  opened?:boolean
  updating?:boolean
  notice?:string
  playlists?:string[]
  groups?:DuplicateGroup[]
  updated?:number
  copies?:DuplicateCopy[]
  token?:string
  library?:LibraryView
  warning?:string
}

export type CollectionTrack = Pick<Track,'name'|'title'|'artist'|'album'|'genre'|'duration'|'error'> & {
  bytes?:number
  bitrate?:number
  lossless?:boolean
}
export interface CollectionInfo {
  root:string
  online:boolean
  updated?:number
  partial:boolean
  count:number
  free?:number
}
export type CollectionAction =
  | {kind:'list'|'choose'|'cancel'}
  | {kind:'progress',offset?:number}
  | {kind:'remember',source:string,target:string}
  | {kind:'index'|'read',root:string}
  | {kind:'playlist',root:string,edit:PlaylistAction}
  | {kind:'preview-smart',root:string,smart:SmartPlaylistDefinition,seed:string}
  | {kind:'verify',root:string,id:string}
export interface CollectionResult {
  libraries?:CollectionInfo[]
  pair?:{source:string,target:string}
  root?:string
  rows?:CollectionTrack[]
  lists?:Playlist[]
  id?:string
  missing?:string[]
  preview?:SmartPlaylistPreview
  progress?:{root:string,done:number,running:boolean,warning?:string}
}

export interface GenreMatch {
  id:string
  type:'artist'|'release-group'
  label:string
}

export interface AppleGenreMatch {
  id:number
  label:string
  genre:string
}

export interface DiscoveryRelease {
  id:string
  title:string
  artist?:string
  date?:string
  country?:string
  trackCount?:number
  score?:number
}

export interface DiscoveryRecording {
  id:string
  title:string
  artist?:string
  score:number
  releases:DiscoveryRelease[]
}

export interface DiscoveryTrackMatch {
  id:string
  patch:Patch
  score:number
  evidence:string[]
}

export interface DiscoveryPreview {
  release:DiscoveryRelease
  cover?:string
  tracks:DiscoveryTrackMatch[]
}

export type DiscoveryAction =
  | {kind:'search',artist:string,album:string}
  | {kind:'recognize',id:string,clientKey?:string,userKey?:string}
  | {kind:'release',id:string,ids:string[],recording?:{trackId:string,id:string}}

export interface DiscoveryResult {
  releases?:DiscoveryRelease[]
  recordings?:DiscoveryRecording[]
  preview?:DiscoveryPreview
}

export interface DiscoveryEdit {
  id:string
  patch:Patch
  before:Patch
}
