import { DatabaseSync } from 'node:sqlite'
import type { AnalysisIssue, AnalysisJob, AnalysisTrack, Waveform } from '../audio-analysis'

// Increment when decoding, peak aggregation or loudness measurement changes.
const analyzerVersion = 1
type Metadata = Omit<AnalysisTrack,'path'|'cached'|'issue'>
export type AnalysisSource = {path:string,stamp:string,metadata:Metadata,cached:boolean,issue?:AnalysisIssue}
export type StoredAnalysisJob = {
  id:string, root:string, volume:string, paths:string[], progress:AnalysisJob
}

export class AnalysisStore {
  private readonly db:DatabaseSync

  constructor(database:string) {
    this.db = new DatabaseSync(database)
    this.db.exec(`PRAGMA busy_timeout=3000;
      CREATE TABLE IF NOT EXISTS analysis_sources (
        root TEXT, path TEXT, stamp TEXT NOT NULL, metadata TEXT NOT NULL, PRIMARY KEY(root,path)
      );
      CREATE TABLE IF NOT EXISTS analysis_folders (
        root TEXT PRIMARY KEY, folders TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS analysis_waveforms (
        root TEXT, path TEXT, stamp TEXT NOT NULL, version INTEGER NOT NULL, waveform TEXT NOT NULL, PRIMARY KEY(root,path)
      );
      CREATE TABLE IF NOT EXISTS analysis_issues (
        root TEXT, path TEXT, stamp TEXT NOT NULL, version INTEGER NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL,
        PRIMARY KEY(root,path)
      );
      CREATE TABLE IF NOT EXISTS analysis_jobs (
        root TEXT PRIMARY KEY, id TEXT NOT NULL, volume TEXT NOT NULL, paths TEXT NOT NULL, progress TEXT NOT NULL
      )`)
  }

  sources(root:string) {
    const rows = new Map<string,AnalysisSource>()
    for (const row of this.db.prepare(`
      SELECT s.path,s.stamp,s.metadata,w.stamp IS NOT NULL AS cached,i.kind,i.message FROM analysis_sources s
      LEFT JOIN analysis_waveforms w ON w.root=s.root AND w.path=s.path AND w.stamp=s.stamp AND w.version=?
      LEFT JOIN analysis_issues i ON i.root=s.root AND i.path=s.path AND i.stamp=s.stamp AND i.version=?
      WHERE s.root=? ORDER BY s.path`).iterate(analyzerVersion,analyzerVersion,root)) {
      const path = String(row.path)
      const issue:AnalysisIssue|undefined = row.kind==='failed' || row.kind==='warning' ?
        {kind:row.kind,message:String(row.message)} : undefined
      rows.set(path,{path,stamp:String(row.stamp),metadata:JSON.parse(String(row.metadata)),cached:!!row.cached,issue})
    }
    return rows
  }

  folders(root:string):string[]|undefined {
    const row = this.db.prepare('SELECT folders FROM analysis_folders WHERE root=?').get(root)
    if (row) return JSON.parse(String(row.folders))
  }

  updateInventory(root:string, folders:string[], sources:AnalysisSource[], removed:string[]) {
    const set = this.db.prepare('INSERT OR REPLACE INTO analysis_sources VALUES (?,?,?,?)')
    this.db.exec('BEGIN')
    try {
      for (const source of sources) set.run(root,source.path,source.stamp,JSON.stringify(source.metadata))
      const remove = this.db.prepare('DELETE FROM analysis_sources WHERE root=? AND path=?')
      for (const name of removed) remove.run(root,name)
      this.db.prepare('INSERT OR REPLACE INTO analysis_folders VALUES (?,?)').run(root,JSON.stringify(folders))
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  waveform(root:string, path:string, stamp?:string):Waveform|undefined {
    const row = this.db.prepare(`SELECT waveform FROM analysis_waveforms
      WHERE root=? AND path=? AND version=? AND (? IS NULL OR stamp=?)`)
      .get(root,path,analyzerVersion,stamp ?? null,stamp ?? null)
    return row && JSON.parse(String(row.waveform))
  }

  hasWaveform(root:string, path:string, stamp:string) {
    return !!this.db.prepare('SELECT 1 FROM analysis_waveforms WHERE root=? AND path=? AND stamp=? AND version=?')
      .get(root,path,stamp,analyzerVersion)
  }

  saveWaveform(root:string, path:string, stamp:string, waveform:Waveform) {
    this.db.exec('BEGIN')
    try {
      this.db.prepare('INSERT OR REPLACE INTO analysis_waveforms VALUES (?,?,?,?,?)')
        .run(root,path,stamp,analyzerVersion,JSON.stringify(waveform))
      if (waveform.warning) this.saveIssue(root,path,stamp,{kind:'warning',message:waveform.warning})
      else this.db.prepare('DELETE FROM analysis_issues WHERE root=? AND path=?').run(root,path)
      this.db.exec('COMMIT')
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  issue(root:string, path:string, stamp?:string):AnalysisIssue|undefined {
    const row = this.db.prepare(`SELECT kind,message FROM analysis_issues
      WHERE root=? AND path=? AND version=? AND (? IS NULL OR stamp=?)`)
      .get(root,path,analyzerVersion,stamp ?? null,stamp ?? null)
    if (row?.kind==='failed' || row?.kind==='warning') return {kind:row.kind,message:String(row.message)}
  }

  saveIssue(root:string, path:string, stamp:string, issue:AnalysisIssue) {
    this.db.prepare('INSERT OR REPLACE INTO analysis_issues VALUES (?,?,?,?,?,?)')
      .run(root,path,stamp,analyzerVersion,issue.kind,issue.message)
  }

  job(root:string):StoredAnalysisJob|undefined {
    const row = this.db.prepare('SELECT id,volume,paths,progress FROM analysis_jobs WHERE root=?').get(root)
    if (row) return {root,id:String(row.id),volume:String(row.volume),
      paths:JSON.parse(String(row.paths)),progress:JSON.parse(String(row.progress))}
  }

  progress(root:string) {
    const row = this.db.prepare('SELECT id,progress FROM analysis_jobs WHERE root=?').get(root)
    return row && {id:String(row.id),progress:JSON.parse(String(row.progress)) as AnalysisJob}
  }

  saveJob({root,id,volume,paths,progress}:StoredAnalysisJob) {
    this.db.prepare('INSERT OR REPLACE INTO analysis_jobs VALUES (?,?,?,?,?)')
      .run(root,id,volume,JSON.stringify(paths),JSON.stringify(progress))
  }

  isCurrent({root,id}:StoredAnalysisJob) {
    return !!this.db.prepare('SELECT 1 FROM analysis_jobs WHERE root=? AND id=?').get(root,id)
  }

  updateJob({root,id,progress}:Pick<StoredAnalysisJob,'root'|'id'|'progress'>) {
    return this.db.prepare('UPDATE analysis_jobs SET progress=? WHERE root=? AND id=?')
      .run(JSON.stringify(progress),root,id).changes!==0
  }
}
