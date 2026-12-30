import { displayLegacyTags } from './id3v1'
import { healthIdentity } from './volume'
import { HealthWatch } from './health-watch'
import { beginScan, cachedEntries, checkpoint, clearScan, pendingScan, members, publish, settings, savedReport, offlineReport, reusableHealthLocation } from './health-store'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import type { HealthProgress, HealthReport, HealthRow } from '../model'
import { audioMime } from '../formats'
import { active, library, databasePath } from './library'
import { backupRoot, directPath, message, stamp, type Library } from './state'
import { readMetadata } from './tag-file'
import { probeAudio } from './media'
import { fingerprint, similar } from './fingerprint'
import { chooseFolder } from './platform'
import { coverName } from './artwork'

const fold = (s?:string)=>s?.normalize().trim().toLowerCase().replace(/\s+/g,' ') || ''
export interface Entry {
  file:string
  bytes:number
  key:string
  folderArt:boolean
  linked:boolean
  data?:Facts
  hash?:string
  print?:string
}
interface Facts {
  title?:string
  artist?:string
  album?:string
  genre?:string
  duration?:number
  bitrate?:number
  lossless?:boolean
  embedded?:boolean
  error?:string
}

async function facts(file:string):Promise<Facts> {
  try {
    const {common,format} = await readMetadata(file,false)
    const info:Facts = {title:common.title,artist:common.artist,album:common.album,
      genre:common.genres?.join(', '),duration:format.duration,bitrate:format.bitrate,
      lossless:format.lossless,embedded:!!common.picture?.length}
    if (!info.duration || !info.bitrate) {
      const probe = await probeAudio(file).catch(()=>null)
      info.duration ||= Number(probe?.format?.duration) || undefined
      info.bitrate ||= Number(probe?.streams?.[0]?.bit_rate || probe?.format?.bit_rate) || undefined
    }
    return info
  } catch (error) {
    const probe = await probeAudio(file).catch(()=>null)
    if (!probe?.streams?.[0]) return {error:message(error)}
    const tags = probe.format?.tags || {}
    return {artist:tags.artist,album:tags.album,title:tags.title,genre:tags.genre,
      bitrate:Number(probe.streams[0].bit_rate || probe.format?.bit_rate) || undefined,
      duration:Number(probe.format?.duration) || undefined}
  }
}

function describe(entry:Entry) {
  const {file,bytes,folderArt,data={}} = entry
  const {title,artist,album,genre,duration,bitrate,lossless,error} = data
  const row:HealthRow = {path:file,title:title || path.basename(file),bytes,artist,album,genre,
    duration,bitrate,lossless,error,issues:[],matches:[]}
  if (error) row.issues.push('unreadable')
  else {
    if (!fold(artist)) row.issues.push('artist')
    if (!fold(album)) row.issues.push('album')
    if (!fold(genre)) row.issues.push('genre')
    if (!fold(title) || /^(?:(?:(?:audio\s*)?track|song)[\s_.-]*\d+|untitled[\s_.-]*\d*|track)$/i.test(fold(title))) row.issues.push('generic')
    if ([title,artist,album,genre].some(s=>s && /\uFFFD|[À-ÿ]{3}|(?:[ÐÑÃÂ][\u0080-\u00bf]){2}/.test(s))) row.issues.push('encoding')
    if (!lossless && bitrate && Math.round(bitrate/1000)<192) row.issues.push('low')
    if (!folderArt && !data.embedded) row.issues.push('art')
  }
  displayLegacyTags(row)
  return row
}

export function summarize(entries:Entry[],volumes:HealthReport['volumes'],warnings:string[]):HealthReport {
  const rows = entries.map(describe)
  const albums = new Set<string>(), artists = new Set<string>()
  const exact = new Map<string,number>(), seconds = new Map<number,number[]>()
  const prints = entries.map(e=>Buffer.from(e.print || '','base64'))
  const parents = rows.map((_,i)=>i)
  let recoverable = 0
  function leader(i:number) {
    while (parents[i]!==i) { parents[i]=parents[parents[i]]; i=parents[i] }
    return i
  }
  function match(i:number,j:number,kind:string) {
    parents[leader(i)] = leader(j)
    for (const n of [i,j]) if (!rows[n].matches.includes(kind)) rows[n].matches.push(kind)
  }
  rows.forEach((row,i)=>{
    const artist = fold(row.artist)
    if (artist) artists.add(artist)
    if (fold(row.album)) albums.add(artist+'\0'+fold(row.album))
    const {hash,linked} = entries[i]
    if (hash) {
      const prior = exact.get(hash)
      if (prior===undefined) exact.set(hash,i)
      else {
        match(i,prior,'Identical bytes')
        if (!linked) { recoverable+=row.bytes; row.issues.push('space') }
      }
    }
    if (!row.duration) return
    const s = Math.floor(row.duration)
    for (let k=s-2;k<=s+2;k++) {
      for (const j of seconds.get(k) || []) {
        const other = rows[j]
        if (Math.abs(row.duration-other.duration!)>2) continue
        if (artist && !row.issues.includes('generic') && artist===fold(other.artist) &&
            fold(row.title)===fold(other.title)) match(i,j,'Tags + duration')
        if (prints[i].length && similar(prints[i],prints[j])) match(i,j,'Acoustic')
      }
    }
    if (!seconds.has(s)) seconds.set(s,[])
    seconds.get(s)!.push(i)
  })
  const groups = new Map<number,HealthRow[]>()
  rows.forEach((row,i)=>{
    if (!row.matches.length) return
    row.issues.push('duplicate')
    const key = leader(i)
    if (!groups.has(key)) groups.set(key,[])
    groups.get(key)!.push(row)
  })
  let number = 0
  for (const group of groups.values()) {
    number++
    const best = group.some(r=>r.lossless) ? 0 : Math.max(...group.map(r=>r.bitrate || 0))
    for (const row of group) {
      row.group = number
      row.recommendation = row.lossless ? 'Prefer lossless' : best && row.bitrate===best ? 'Highest bitrate' : 'Review'
    }
  }
  return {rows,volumes,albums:albums.size,artists:artists.size,recoverable,warnings,
    score:rows.length ? Math.round(100*rows.filter(r=>!r.issues.length).length/rows.length) : null}
}

async function hashFile(file:string,signal:AbortSignal) {
  const digest = createHash('sha256')
  for await (const chunk of createReadStream(file,{signal})) digest.update(chunk)
  return digest.digest('hex')
}

interface Changes {
  directories:Set<string>
  branches:Set<string>
  files:Set<string>
  reconnect:boolean
}

function within(root:string,file:string) {
  const relative = path.relative(root,file)
  return !path.isAbsolute(relative) && relative.split(path.sep)[0]!=='..'
}

function sameStampAfterRemount(before:string,after:string) {
  return before.slice(before.indexOf(','))===after.slice(after.indexOf(','))
}

export async function scanHealth(current:Library,roots:string[],deep:boolean,status:HealthProgress,signal:AbortSignal,changes?:Changes) {
  const {db} = current
  const prior = members(current)
  const previous = settings(current)
  const volumes:HealthReport['volumes'] = []
  const index = changes ? new Map(prior) : new Map<string,Entry>()
  const sizes = new Map<number,number>()
  const warnings:string[] = []
  let skipped=0, printErrors=0, missingFfmpeg=false
  function check() {
    signal.throwIfAborted()
    if (library?.session!==current.session) throw Error('Library changed. Start a new scan.')
  }
  check()
  if (!changes) beginScan(current,roots,deep)
  const staged:Entry[]=[]
  const locations=new Map<string,{identity:string,device:number,old?:string}>()
  const branches = new Set(changes?.branches)
  const directories = new Set(changes?.directories)
  for (const root of roots) {
    check()
    try {
      const stats = await fs.statfs(root)
      if (!changes || changes.reconnect) {
        const mount=await fs.lstat(root)
        const identity=await healthIdentity(root)
        const currentMount=await fs.lstat(root)
        check()
        if (identity && mount.dev===currentMount.dev && mount.ino===currentMount.ino) {
          locations.set(root,{identity,device:mount.dev,old:reusableHealthLocation(db,root,identity)})
        }
      }
      volumes.push({root,total:stats.blocks*stats.bsize,free:stats.bfree*stats.bsize})
      if (!changes || changes.reconnect) branches.add(root)
    } catch (error) {
      const old = previous?.volumes.find(v=>v.root===root)
      if (!changes || !old || root===current.root) throw error
      volumes.push(old)
      warnings.push(root+' is offline. Showing its last indexed tracks.')
    }
  }
  const pending = new Set([...branches,...directories])
  const visited = new Set<string>()
  const seen = new Map<string,number>()
  const listed = new Set<string>()
  const known = new Set<string>()
  if (directories.size) for (const file of prior.keys()) {
    let dir = path.dirname(file)
    while (!known.has(dir) && dir!==path.dirname(dir)) {
      known.add(dir)
      dir=path.dirname(dir)
    }
  }
  const exists = new Set<string>()
  const inspect = async(file:string,folderArt:boolean)=>{
    const stat = await fs.lstat(file)
    if (!stat.isFile()) return
    const key = [stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join()
    const old = prior.get(file)
    const same = old?.key===key && !old.data?.error
    const entry={...(same ? old : {}),file,bytes:stat.size,key,folderArt,linked:stat.nlink>1}
    index.set(file,entry)
    if (!changes) {
      staged.push(entry)
      if (staged.length>=256) check()
    }
    exists.add(file)
    status.total=exists.size
  }
  for (const dir of pending) {
    check()
    try {
      if (!await directPath(dir)) throw Error('Folder changed')
      const modified = (await fs.lstat(dir)).mtimeMs
      const contents = await fs.readdir(dir,{withFileTypes:true})
      seen.set(dir,modified)
      visited.add(dir)
      const art = !!coverName(contents.filter(f=>f.isFile()).map(f=>f.name))
      for (const item of contents) {
        if (item.name.startsWith('.')) continue
        const file = path.join(dir,item.name)
        if (item.isDirectory() && file!==backupRoot) {
          listed.add(file)
          if (branches.has(dir) || !known.has(file)) {
            branches.add(file)
            pending.add(file)
          }
        }
        if (!item.isFile() || !audioMime(item.name)) continue
        try { await inspect(file,art) }
        catch { check(); skipped++; exists.add(file) }
        if (staged.length>=256) checkpoint(current,staged)
      }
    } catch (error) {
      if (roots.includes(dir) || changes?.branches.has(dir) || staged.length>=256) throw error
      skipped++
    }
  }
  check()
  checkpoint(current,staged)
  if (changes) {
    // A missing subtree is removed only when a parent listing confirms its absence.
    for (const file of prior.keys()) {
      const dir = path.dirname(file)
      if (visited.has(dir) && !exists.has(file)) index.delete(file)
      else if (!visited.has(dir) && visited.size) {
        let child=dir
        while (child!==path.dirname(child)) {
          const parent=path.dirname(child)
          if (visited.has(parent)) {
            if (!listed.has(child)) index.delete(file)
            break
          }
          child=parent
        }
      }
    }
    for (const file of changes.files) {
      check()
      const dir = path.dirname(file)
      if (visited.has(dir)) continue
      try {
        if (!await directPath(dir)) throw Error('Folder changed')
        const art = prior.get(file)?.folderArt ?? !!coverName(await fs.readdir(dir))
        await inspect(file,art)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code==='ENOENT') index.delete(file)
        else throw error
      }
    }
  }
  check()
  // Own writes also generate filesystem events. Avoid republishing an unchanged snapshot.
  if (changes && !changes.reconnect && !skipped && !warnings.length && index.size===prior.size &&
      [...index.values()].every(entry=>{
        const old=prior.get(entry.file)
        return entry.data && old?.key===entry.key && old.folderArt===entry.folderArt && old.linked===entry.linked
      })) {
    watcher?.observe(roots,seen,false)
    return
  }
  const entries = Array.from(index.values()).sort((a,b)=>a.file<b.file ? -1 : a.file>b.file ? 1 : 0)
  for (const entry of entries) sizes.set(entry.bytes,(sizes.get(entry.bytes) || 0)+1)
  check()
  const get = db.prepare('SELECT * FROM health_cache WHERE file=? AND stamp=?')
  const previousFile=db.prepare('SELECT * FROM health_cache WHERE file=?')
  const put = db.prepare('INSERT OR REPLACE INTO health_cache VALUES (?,?,?,?,?)')
  status.phase = 'Reading tags and comparing files'
  const work = entries.filter(e=>!e.data || (!e.hash && !e.data.error && (sizes.get(e.bytes) || 0)>1))
  // Background updates keep existing fingerprint coverage for unchanged files.
  // An explicit deep scan can still fill gaps in an older report.
  const unchanged=changes && new Set(entries.filter(entry=>{
    const old=prior.get(entry.file)
    if (!old || old.data?.error) return false
    if (old.key===entry.key) return true
    return sameStampAfterRemount(old.key,entry.key) && [...locations].some(([root,location])=>
      location.old===root && location.identity.startsWith('uuid:') && entry.key.startsWith(location.device+',') && within(root,entry.file))
  }).map(entry=>entry.file))
  status.total=work.length
  status.done=0
  for (const entry of work) {
    check()
    const {file,key,bytes} = entry
    let cached = get.get(file,key)
    const exact=!!cached
    if (!cached) for (const [root,{identity,old,device}] of locations) {
      if (!old || !within(root,file)) continue
      const candidate=previousFile.get(path.join(old,path.relative(root,file)))
      if (!candidate) continue
      // A remount can change the device number. Require the same volume UUID
      // and all remaining stamp fields before trusting the cached recording.
      const priorKey=String(candidate.stamp)
      if (priorKey===key || (identity.startsWith('uuid:') && key.startsWith(device+',') && sameStampAfterRemount(priorKey,key))) cached=candidate
    }
    try {
      if (exact && cached?.facts && (cached.hash || sizes.get(bytes)===1)) {
        entry.data=JSON.parse(String(cached.facts))
        entry.hash=cached.hash as string|undefined
        entry.print=cached.fingerprint as string|undefined
        status.done++
        continue
      }
      if ((await stamp(file)).key!==key) throw Error('Track changed during scan')
      entry.data = cached?.facts ? JSON.parse(String(cached.facts)) : await facts(file)
      entry.hash = cached?.hash as string | undefined
      entry.print = cached?.fingerprint as string | undefined
      if ((sizes.get(bytes) || 0)>1 && !entry.hash) entry.hash = await hashFile(file,signal)
      if ((await stamp(file)).key!==key) throw Error('Track changed during scan')
      check()
      if (!entry.data?.error && (!exact || !cached?.facts || cached.hash!==entry.hash)) put.run(file,key,JSON.stringify(entry.data),entry.hash || null,entry.print ?? null)
    } catch (error) {
      check()
      entry.data={error:message(error)}
      entry.print=entry.hash=undefined
    }
    status.done++
  }
  if (deep) {
    const byTime = entries.filter(e=>e.data?.duration).sort((a,b)=>a.data!.duration!-b.data!.duration!)
    const candidates = byTime.filter((e,i)=>e.print==null && !unchanged?.has(e.file) &&
      [byTime[i-1],byTime[i+1]].some(n=>n && Math.abs(n.data!.duration!-e.data!.duration!)<=2))
    status.phase='Comparing acoustic fingerprints'
    status.done=0
    status.total=candidates.length
    const update = db.prepare('UPDATE health_cache SET fingerprint=? WHERE file=? AND stamp=?')
    for (const entry of candidates) {
      check()
      try {
        const print = await fingerprint(entry.file,entry.data!.duration!,signal)
        check()
        if ((await stamp(entry.file)).key!==entry.key) throw Error('File changed')
        entry.print = print
        update.run(print,entry.file,entry.key)
      } catch (error) {
        check()
        if ((error as NodeJS.ErrnoException).code==='ENOENT' && (error as NodeJS.ErrnoException).path==='ffmpeg') { missingFfmpeg=true; break }
        printErrors++
      }
      status.done++
    }
  } else for (const entry of entries) entry.print=undefined
  check()
  if (skipped) warnings.push(skipped+' files or folders could not be accessed.')
  if (missingFfmpeg) warnings.push('Install FFmpeg to enable acoustic matching.')
  if (printErrors) warnings.push(printErrors+' acoustic fingerprints unavailable.')
  for (const root of branches) {
    if (roots.includes(root) && !await directPath(root)) throw Error('Drive disconnected during scan')
  }
  check()
  const report = summarize(entries,volumes,warnings)
  report.acoustic = deep
  report.updatedAt = Math.max(Date.now(),(previous?.updated || 0)+1)
  report.scannedAt = changes && previous ? previous.scanned : report.updatedAt
  publish(current,prior,entries,report,deep,!changes)
  for (const [root,{identity}] of locations)
    db.prepare('INSERT OR REPLACE INTO health_locations VALUES (?,?)').run(identity,root)
  provisional=undefined
  watcher?.observe(roots,seen,!changes || changes.reconnect)
  notice=undefined
  status.phase = 'Complete'
  status.report = report
}

let job:{session:string,controller:AbortController,status:HealthProgress}|undefined
export async function health(action:string,deep:boolean,compare:boolean) {
  const current = active()
  if (action==='start') {
    const roots = [current.root]
    if (compare) {
      const other = await fs.realpath(await chooseFolder())
      if (within(other,current.root) || within(current.root,other)) throw Error('Choose a separate drive or folder.')
      roots.push(other)
    }
    recovery=undefined
    await flushHealth(current)
    current.db.prepare('DELETE FROM health_cancelled WHERE root=?').run(current.root)
    job?.controller.abort()
    const controller = new AbortController()
    const status:HealthProgress = {phase:'Finding tracks',done:0,total:0}
    job = {session:current.session,controller,status}
    manual = scanHealth(current,roots,deep,status,controller.signal).catch(error=>{status.error=message(error)})
  }
  if (!job || job.session!==current.session) throw Error('Start a new health scan.')
  if (action==='cancel') {
    job.controller.abort()
    clearScan(current)
    current.db.prepare('INSERT OR IGNORE INTO health_cancelled VALUES (?)').run(current.root)
  }
  return job.status
}

// Batch bursts of writes and serialize refreshes with full scans.
let provisional:HealthReport|undefined
let progress:HealthProgress|undefined
let recovery:{roots:string[],deep:boolean}|undefined
let manual:Promise<void> = Promise.resolve()
let automatic:Promise<void>|undefined
let pendingChanges:Changes|undefined
let timer:ReturnType<typeof setTimeout>|undefined
let watcher:HealthWatch|undefined
let notice:string|undefined
let backgroundSession:string|undefined
const offline = new Set<string>()

export function queueHealth(current:Library,change:Partial<{directory:string,branch:string,files:string[],reconnect:boolean}>) {
  if (current.session!==library?.session || (!settings(current) && !recovery && job?.session!==current.session)) return
  const pending = pendingChanges ??= {directories:new Set(),branches:new Set(),files:new Set(),reconnect:false}
  if (change.directory) pending.directories.add(change.directory)
  if (change.branch) pending.branches.add(change.branch)
  for (const file of change.files || []) pending.files.add(file)
  if (change.reconnect) pending.reconnect=true
  if (!timer) timer=setTimeout(()=>void flushHealth(current),300)
}

// Called only after a verified tag-only write. File bytes changed, audio did not.
export function tagsChanged(current:Library,changes:{file:string,before:string,after:string}[]) {
  if (!changes.length) return
  const {db} = current
  const update = db.prepare('UPDATE health_cache SET stamp=?,facts=NULL,hash=NULL WHERE file=? AND stamp=?')
  db.exec('BEGIN')
  try {
    for (const {file,before,after} of changes) update.run(after,file,before)
    db.exec('COMMIT')
  } catch (error) { db.exec('ROLLBACK'); throw error }
  queueHealth(current,{files:changes.map(item=>item.file)})
}

export async function flushHealth(current:Library) {
  if (current.session!==library?.session) return
  if (timer) clearTimeout(timer)
  timer=undefined
  if (automatic) return automatic
  if (!pendingChanges && !recovery) return
  const run = async()=>{
    await manual
    if (current.session!==library?.session) return
    if (recovery) {
      const {roots,deep}=recovery
      const status={phase:'Finding tracks',done:0,total:0}
      progress=status
      try {
        await scanHealth(current,roots,deep,status,new AbortController().signal)
        if (current.session===library?.session) recovery=undefined
      } catch(error) {
        if (current.session===library?.session) {
          pendingChanges=undefined
          notice='Recovery paused. Reconnect the original drives or start a new scan. '+message(error)
        }
        return
      } finally { if (progress===status) progress=undefined }
    }
    while (pendingChanges && current.session===library?.session) {
      const changes = pendingChanges
      pendingChanges=undefined
      const saved = settings(current)
      if (!saved) continue
      const status = {phase:'Updating index',done:0,total:0}
      progress=status
      try {
        await scanHealth(current,saved.volumes.map(v=>v.root),saved.deep,status,new AbortController().signal,changes)
        if (current.session===library?.session) notice=undefined
      } catch (error) {
        if (current.session===library?.session) notice='Health update incomplete. '+message(error)
      } finally { if (progress===status) progress=undefined }
    }
  }
  automatic=run().finally(()=>{if (backgroundSession===current.session) automatic=undefined})
  return automatic
}

export function latestHealth(known?:number):HealthProgress {
  const unchanged = library && known && library.db.prepare('SELECT updated FROM health_reports WHERE root=?').get(library.root)?.updated===known
  const report = unchanged ? undefined : library ? savedReport(library.db,library.root) : offlineReport(databasePath)
  const ongoing=progress || (job && !job.status.error && !job.status.report ? job.status : undefined)
  const offlineNote = offline.size ? [...offline].join(', ')+' disconnected. Showing saved results.' : undefined
  return {phase:ongoing?.phase || 'Saved report',done:ongoing?.done || 0,total:ongoing?.total || 0,
    report:report ?? (!unchanged && provisional && provisional.updatedAt!==known ? provisional : undefined),
    notice:offlineNote || notice,updating:!!(pendingChanges || automatic || ongoing)}
}

export async function watchHealth(current:Library) {
  job?.controller.abort()
  job=undefined
  backgroundSession=current.session
  if (timer) clearTimeout(timer)
  pendingChanges=undefined
  automatic=undefined
  timer=undefined
  notice=undefined
  watcher?.close()
  offline.clear()
  watcher = new HealthWatch(
    directory=>queueHealth(current,{directory}),
    ()=>queueHealth(current,{reconnect:true}),
    (root,missing)=>{ if (missing) offline.add(root); else offline.delete(root) }
  )
  const saved = settings(current)
  progress=undefined
  provisional=undefined
  recovery=pendingScan(current)
  if (!saved && !current.db.prepare('SELECT 1 FROM health_cancelled WHERE root=?').get(current.root)) {
    if (!recovery && current.db.prepare('SELECT 1 FROM health_locations LIMIT 1').get()) {
      const identity=await healthIdentity(current.root).catch(()=>undefined)
      if (current.session!==library?.session) return
      const old=identity && current.db.prepare('SELECT root FROM health_locations WHERE identity=?').get(identity)?.root
      if (old && old!==current.root) {
        const previous=settings({...current,root:String(old)})
        if (previous) recovery={roots:[current.root],deep:previous.deep}
      }
    }
    const roots=recovery?.roots || [current.root]
    const entries=cachedEntries(current,roots)
    if (entries.length) {
      const deep=recovery?.deep ?? entries.some(e=>e.print!=null)
      recovery={roots,deep}
      // The old cache has no trustworthy folder artwork or completeness information.
      provisional=summarize(entries.map(e=>({...e,print:undefined})),roots.map(root=>({root,total:0,free:0})),
        ['Partial cache. Artwork, duplicate matches and counts may change after verification.'])
      provisional.updatedAt=-1
      provisional.acoustic=deep
    }
  }
  if (recovery) {
    watcher.observe(recovery.roots,new Map(),true)
    void flushHealth(current)
  } else if (saved) {
    watcher.observe(saved.volumes.map(v=>v.root),new Map(),true)
    queueHealth(current,{reconnect:true})
  }
}
