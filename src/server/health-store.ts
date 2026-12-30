import { displayLegacyTags } from './id3v1'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import type { HealthReport } from '../model'
import type { Library } from './state'
import type { Entry } from './health'

export function initHealth(db:DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS health_cancelled(root TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS health_pending(root TEXT PRIMARY KEY,roots TEXT,deep INTEGER);
    CREATE TABLE IF NOT EXISTS health_staging(root TEXT,file TEXT,stamp TEXT,bytes INTEGER,linked INTEGER,art INTEGER,PRIMARY KEY(root,file));
    CREATE TABLE IF NOT EXISTS health_locations(identity TEXT PRIMARY KEY,root TEXT);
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

export function reusableHealthLocation(db:DatabaseSync,root:string,identity:string) {
  const previous=db.prepare('SELECT root FROM health_locations WHERE identity=?').get(identity)
  if (!previous) return
  const old=String(previous.root)
  if (old!==root) return old
  // A new device ID at the same path may be a different disk. Reuse a
  // same-path cache only when it belongs to one known volume UUID.
  if (identity.startsWith('uuid:') &&
      !db.prepare('SELECT 1 FROM health_locations WHERE root=? AND identity<>?').get(root,identity)) return old
}

export function savedReport(db:DatabaseSync,root?:string):HealthReport | undefined {
  const saved = root ? db.prepare('SELECT report FROM health_reports WHERE root=?').get(root) :
    db.prepare('SELECT report FROM health_reports ORDER BY updated DESC LIMIT 1').get()
  if (saved) {
    const report:HealthReport=JSON.parse(String(saved.report))
    for (const row of report.rows) displayLegacyTags(row)
    return report
  }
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
export function publish(current:Library,prior:Map<string,Entry>,entries:Entry[],report:HealthReport,deep:boolean,full=true) {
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
    if (full) clearScan(current)
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
}

// Pending membership is separate so a partial scan never replaces the published snapshot.
export function beginScan({db,root}:Library,roots:string[],deep:boolean) {
  db.prepare('INSERT OR REPLACE INTO health_pending VALUES (?,?,?)').run(root,JSON.stringify(roots),+deep)
}

export function pendingScan({db,root}:Library) {
  const row=db.prepare('SELECT roots,deep FROM health_pending WHERE root=?').get(root)
  if (row) return {roots:JSON.parse(String(row.roots)) as string[],deep:!!row.deep}
}

export function clearScan({db,root}:Library) {
  db.prepare('DELETE FROM health_pending WHERE root=?').run(root)
  db.prepare('DELETE FROM health_staging WHERE root=?').run(root)
}

export function checkpoint({db,root}:Library,entries:Entry[]) {
  if (!entries.length) return
  const save=db.prepare('INSERT OR REPLACE INTO health_staging VALUES (?,?,?,?,?,?)')
  db.exec('BEGIN')
  try {
    for (const e of entries) save.run(root,e.file,e.key,e.bytes,+e.linked,+e.folderArt)
    db.exec('COMMIT')
    entries.length=0
  } catch(error) { db.exec('ROLLBACK'); throw error }
}

export function cachedEntries({db,root}:Library,roots:string[]) {
  const entries:Entry[]=[]
  const query=db.prepare(`SELECT c.*,s.linked,s.art FROM health_cache c
    LEFT JOIN health_staging s ON s.root=? AND s.file=c.file AND s.stamp=c.stamp
    WHERE c.facts IS NOT NULL AND substr(c.file,1,length(?))=?`)
  for (const dir of roots) {
    const prefix=dir.endsWith(path.sep) ? dir : dir+path.sep
    for (const row of query.iterate(root,prefix,prefix)) {
      const key=String(row.stamp)
      entries.push({file:String(row.file),key,bytes:Number(key.split(',')[2]),linked:row.linked!==0,
        folderArt:!!row.art,data:JSON.parse(String(row.facts)),hash:row.hash as string|undefined,
        print:row.fingerprint as string|undefined})
    }
  }
  return entries
}
