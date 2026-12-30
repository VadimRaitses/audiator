export type SmartPlaylistRule =
  | {field:'genre'|'artist',op:'is'|'contains',value:string}
  | {field:'year'|'bitrate',op:'is'|'at-least'|'at-most',value:number}
  | {field:'dateAdded',op:'on-or-after'|'on-or-before',value:string}
  | {field:'artwork',op:'missing'|'present'}

export interface SmartPlaylistDefinition {
  match:'all'|'any'
  rules:SmartPlaylistRule[]
  order:'path'|'random'
  limit?:number
}

export const maxSmartRules = 20
export const maxSmartTracks = 10000
