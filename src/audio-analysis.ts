export interface Waveform {
  duration: number
  peaks: [number,number][]
  loudness: number[]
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
}

export interface AnalysisDetail {
  path: string
  audio?: string
  waveform?: Waveform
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
