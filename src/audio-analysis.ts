import type { LibraryView } from './model'

export interface Waveform {
  duration: number
  peaks: [number,number][]
  loudness: number[]
  warning?: string
}

export interface AnalysisTrack {
  path: string
  artist?: string
  albumArtist?: string
  genre?: string
  genres?: string[]
  album?: string
  title?: string
  cached: boolean
  issue?: AnalysisIssue
  tagVersions?: string[]
}

export interface AnalysisDetail {
  path: string
  audio?: string
  waveform?: Waveform
  issue?: AnalysisIssue
}

export interface AnalysisIssue {
  kind: 'warning'|'failed'
  message: string
}

export function hasLegacyMp3Tags(versions?:string[]):boolean {
  return !!versions?.some(version=>version.toLowerCase()==='id3v2.2') ||
    (versions?.length===1 && /^ID3v1(?:\.1)?$/i.test(versions[0]))
}

export type AudioRecoveryAction = {kind:'preview',path:string}|{kind:'apply',token:string}
export interface AudioRecoveryResult {
  preview?: {token:string,source:string,destination:string}
  output?: string
  library?: LibraryView
  warning?: string
}

export interface AnalysisJob {
  state: 'running'|'paused'|'completed'|'cancelled'
  done: number
  total: number
  failed: number
  reused: number
  message?: string
}

export interface AnalysisInventory {
  state: 'finding'|'reading'|'ready'|'offline'|'error'
  done: number
  total: number
  version: number
  message?: string
}

export type AnalysisAction =
  | {kind: 'list',refresh?: boolean,known?: number}
  | {kind: 'status'|'pause'|'resume'|'cancel'|'idle'}
  | {kind: 'inspect',path: string}
  | {kind: 'scan',paths: string[]}

export interface AnalysisResponse {
  tracks?: AnalysisTrack[]
  folders?: string[]
  genres?: string[]
  inventory?: AnalysisInventory
  detail?: AnalysisDetail
  job?: AnalysisJob
}
