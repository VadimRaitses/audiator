import type { AlbumMove, LibraryView } from './model'

export const organizationDefaults = {
  folderTemplate:'{Artist}/{Year} - {Album}',
  fileTemplate:'{TrackNumber} - {Title}.{Extension}',
  albumTemplate:'{Year} - {Album}'
}

export const organizationFields = ['Artist','Album','Year','Title','TrackNumber','Genre','Filename','Extension'] as const
export type OrganizationMode = 'files'|'folders'

export type OrganizationRequest =
  | {kind:'preview',mode?:OrganizationMode,ids:string[],folderTemplate:string,fileTemplate:string}
  | {kind:'apply',token:string,ids:string[]}

export type OrganizationResult =
  | {kind:'preview',token:string,moves:(AlbumMove & {contents?:string[]})[],skipped:{name:string,reason:string}[]}
  | {kind:'applied',library:LibraryView,moved:number,errors:string[]}
