import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import type { HealthReport } from '../model'
import type { Library } from './state'
import type { Entry } from './health'

export function initHealth(db:DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS health_cache(file TEXT PRIMARY KEY, stamp TEXT, facts TEXT, hash TEXT, fingerprint TEXT);
    CREATE TABLE IF NOT EXISTS health_members(
      root TEXT, file TEXT, stamp TEXT, bytes INTEGER, linked INTEGER, art INTEGER, problem TEXT,
      PRIMARY KEY(root,file));
    CREATE TABLE IF NOT EXISTS health_reports(
      root TEXT PRIMARY KEY, updated INTEGER, deep INTEGER, volumes TEXT, scanned INTEGER, report TEXT);
  `)
}

export function settings({db,root}:Library) {
  const saved = db.prepare('SELECT deep,volumes,scanned,updated FROM health_reports WHERE root=?').get(root)
  if (!saved) return
  return {updated:Number(saved.updated),deep:!!saved.deep,volumes:JSON.parse(String(saved.volumes)) as HealthReport['volumes'],scanned:Number(saved.scanned)}
}

export function savedReport(db:DatabaseSync,root?:string):HealthReport | undefined {
  const saved = root ? db.prepare('SELECT report FROM health_reports WHERE root=?').get(root) :
    db.prepare('SELECT report FROM health_reports ORDER BY updated DESC LIMIT 1').get()
  if (saved) return JSON.parse(String(saved.report))
}

export function offlineReport(file:string) {
  if (!existsSync(file)) return
  const db = new DatabaseSync(file,{readOnly:true})
  try {
    if (db.prepare("SELECT 1 FROM sqlite_schema WHERE name='health_reports'").get()) return savedReport(db)
  } finally { db.close() }
}

export function members({db,root}:Library) {
  const entries = new Map<string,Entry>()
  for (const item of db.prepare(`SELECT m.*,c.facts,c.hash,c.fingerprint FROM health_members m
      LEFT JOIN health_cache c ON c.file=m.file AND c.stamp=m.stamp WHERE m.root=?`).iterate(root)) {
    const file = String(item.file)
    entries.set(file,{file,key:String(item.stamp),bytes:Number(item.bytes),linked:!!item.linked,folderArt:!!item.art,
      data:item.problem ? {error:String(item.problem)} : item.facts ? JSON.parse(String(item.facts)) : undefined,
      hash:item.hash as string|undefined,print:item.fingerprint as string|undefined})
  }
  return entries
}

// Publish the snapshot and its membership together. A cancelled scan keeps the previous report.
export function publish(current:Library,prior:Map<string,Entry>,entries:Entry[],report:HealthReport,deep:boolean) {
  const {db,root} = current
  const retain = new Set(entries.map(e=>e.file))
  const member = db.prepare('INSERT OR REPLACE INTO health_members VALUES (?,?,?,?,?,?,?)')
  const remove = db.prepare('DELETE FROM health_members WHERE root=? AND file=?')
  const prune = db.prepare('DELETE FROM health_cache WHERE file=? AND NOT EXISTS (SELECT 1 FROM health_members WHERE file=?)')
  db.exec('BEGIN')
  try {
    for (const entry of entries) {
      const old = prior.get(entry.file)
      if (old && old.key===entry.key && old.folderArt===entry.folderArt && old.linked===entry.linked &&
          old.data?.error===entry.data?.error) continue
      member.run(root,entry.file,entry.key,entry.bytes,+entry.linked,+entry.folderArt,entry.data?.error ?? null)
    }
    for (const file of prior.keys()) if (!retain.has(file)) {
      remove.run(root,file)
      prune.run(file,file)
    }
    db.prepare('INSERT OR REPLACE INTO health_reports VALUES (?,?,?,?,?,?)')
      .run(root,report.updatedAt!,+deep,JSON.stringify(report.volumes),report.scannedAt!,JSON.stringify(report))
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
}
