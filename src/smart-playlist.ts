export type SmartPlaylistRule =
  | {field:'artist',op:'is'|'contains',value:string}
  | {field:'genre',op:'is'|'contains'|'in-branch',value:string}
  | {field:'year'|'bitrate',op:'is'|'at-least'|'at-most',value:number}
  | {field:'dateAdded',op:'on-or-after'|'on-or-before',value:string}
  | {field:'artwork',op:'missing'|'present'}

export interface SmartPlaylistDefinition {
  match:'all'|'any'
  rules:SmartPlaylistRule[]
  order:'path'|'random'
  limit?:number
  excludeGenres?:string[]
  durationLimitSeconds?:number
  sizeLimitBytes?:number
}

export interface SmartPlaylistPreview {
  tracks:{name:string,title?:string,artist?:string,duration?:number,bytes?:number}[]
  count:number
  duration:number
  bytes:number
  unknownDuration:number
  unknownSize:number
  skippedUnknownDuration:number
  skippedUnknownSize:number
}

function eraPreset(genres:string[],start:number,end:number):SmartPlaylistDefinition {
  return {match:'all',order:'path',rules:[
    {field:'genre',op:'is',value:genres.join('\n')},
    {field:'year',op:'at-least',value:start},
    {field:'year',op:'at-most',value:end},
  ]}
}

export const smartPresets = [
  {id:'nu-alt-metal',name:'Nu & Alt Metal (1994–2008)',
    definition:eraPreset(['Nu Metal','Alternative Metal','Post-Grunge'],1994,2008)},
  {id:'classic-metal',name:'Classic Metal (1970–1992)',
    definition:eraPreset(['Heavy Metal','Thrash Metal','NWOBHM'],1970,1992)},
]

export const maxSmartRules = 20
export const maxSmartTracks = 10000
