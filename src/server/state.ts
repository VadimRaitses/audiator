import type { DatabaseSync } from 'node:sqlite'
import type { Track } from '../model'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'

export const backupRoot = path.join(os.homedir(), 'Music', 'Audiator Backups')
export interface Library {
  db: DatabaseSync
  readOnly: boolean
  root: string
  session: string
  folders: Map<string,boolean>
  loaded: Set<string>
  other:Map<string,[number,number]>
  rows: Track[]
}
export const tracks = new Map<string, {file:string, name:string, legacy:boolean, untagged:boolean, footerTitle:boolean, before:Awaited<ReturnType<typeof stamp>>}>()
// macOS can decompose accents in directory listings while realpath returns NFC.
// Keep the original spelling for SQLite keys and reject redirected components.
export async function directPath(file:string) {
  const resolved = await fs.realpath(file)
  if (resolved===file) return true
  if (resolved.normalize('NFC')!==file.normalize('NFC')) return false
  for (let part=file; part!==path.dirname(part); part=path.dirname(part)) {
    if ((await fs.lstat(part)).isSymbolicLink()) return false
  }
  const original = await fs.lstat(file)
  const actual = await fs.lstat(resolved)
  return original.dev===actual.dev && original.ino===actual.ino
}

export async function stamp(file:string) {
  const s = await fs.lstat(file)
  if (!s.isFile() || !await directPath(file)) throw Error('File path changed')
  return { key: [s.dev,s.ino,s.size,s.mtimeMs,s.ctimeMs].join(), mode: s.mode, bytes: s.size }
}
export function message(error:unknown) {
  return error instanceof Error ? error.message : String(error)
}

// Comparison streams never register tracks for ordinary edit or delete endpoints.
export const comparisonAudio = new Map<string,{file:string,before:Awaited<ReturnType<typeof stamp>>}>()
export const analysisAudio = new Map<string,{file:string,before:Awaited<ReturnType<typeof stamp>>}>()
