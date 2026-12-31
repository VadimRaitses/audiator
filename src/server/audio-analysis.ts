import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { setImmediate } from 'node:timers/promises'
import type { AnalysisAction, AnalysisInventory, AnalysisIssue, AnalysisResponse, AnalysisTrack, Waveform } from '../audio-analysis'
import { audioMime, editableTags } from '../formats'
import { AnalysisStore, type AnalysisSource, type StoredAnalysisJob } from './analysis-store'
import { waitForLibraryRead } from './library-io'
import { probeAudio } from './media'
import { libraryPath } from './platform'
import { analysisAudio, backupRoot, directPath, message, stamp, type Library } from './state'
import { readMetadata } from './tag-file'
import { inspectId3, openMp3 } from './tag-migration-file'
import { healthIdentity } from './volume'
import { analyzeWaveform, AudioDecodeError } from './waveform'

const offlineMessage = 'Library disconnected. Reconnect the original folder or drive to resume.'
const maxBatch = 50_000
const inventoryInterestMs = 2500
type Decoder = (file:string,signal:AbortSignal)=>Promise<Waveform>
type ActiveJob = {id:string,root:string,controller:AbortController,task:Promise<void>}
type Inventory = Required<Pick<AnalysisResponse,'tracks'|'folders'|'genres'>>
type InventoryTask = {
  status:AnalysisInventory,sources:Map<string,AnalysisSource>,folders:Set<string>,
  interestedUntil:number,waiting:Set<()=>void>
}
const compare = new Intl.Collator(undefined,{numeric:true}).compare

function fileIn(root:string, name:unknown) {
  if (typeof name!=='string' || !editableTags(name) || path.isAbsolute(name) ||
    name.includes('\0') || name.split('/').some(part=>!part || part.startsWith('.')))
    throw Error('Select MP3 or FLAC tracks in the current library.')
  const file = path.resolve(root,name)
  if (libraryPath(root,file)!==name || name.startsWith('../')) throw Error('Track is outside the library.')
  return file
}

async function mounted(root:string) {
  try {
    const info = await fs.lstat(root)
    if (info.isDirectory() && await directPath(root)) return {dev:info.dev,ino:info.ino}
  } catch { /* The saved analysis remains available while the source is offline. */ }
}

async function isMounted(root:string, expected:NonNullable<Awaited<ReturnType<typeof mounted>>>) {
  const current = await mounted(root)
  return current?.dev===expected.dev && current?.ino===expected.ino
}

async function mp3Versions(file:string) {
  if (!/\.mp3$/i.test(file)) return undefined
  try {
    const source = await openMp3(file)
    try { return (await inspectId3(source,(await source.stat()).size)).versions }
    finally { await source.close() }
  } catch { return [] }
}

async function tags(file:string):Promise<AnalysisSource['metadata']> {
  try {
    const {common,format} = await readMetadata(file)
    const genres = common.genres ?? []
    return {artist:common.artist,albumArtist:common.albumArtist,album:common.album,title:common.title,
      genres,genre:genres.join(', ') || undefined,
      tagVersions:/\.mp3$/i.test(file) ? format.tagTypes?.filter(type=>/^ID3v/i.test(type)) ?? [] : undefined}
  } catch {
    const tagVersions = await mp3Versions(file)
    const data = await probeAudio(file).catch(()=>undefined)
    if (!data) return {tagVersions,genres:[]}
    const tags = Object.fromEntries(Object.entries(data.format?.tags ?? {})
      .map(([name,value])=>[name.toLowerCase(),String(value)]))
    return {artist:tags.artist,albumArtist:tags.album_artist,album:tags.album,title:tags.title,
      genres:tags.genre ? [tags.genre] : [],genre:tags.genre,tagVersions}
  }
}

function inventoryView(sources:Iterable<AnalysisSource>, folders:string[]):Inventory {
  const tracks:AnalysisTrack[] = []
  const genreNames = new Map<string,string>()
  for (const {path,metadata,cached,issue} of sources) {
    if (editableTags(path)) tracks.push({path,...metadata,cached,issue})
    for (const value of metadata.genres ?? metadata.genre?.split(/[,;]/) ?? []) {
      const genre = value.trim().normalize()
      const key = genre.toLowerCase()
      const known = genreNames.get(key)
      if (genre && (!known || genre<known)) genreNames.set(key,genre)
    }
  }
  tracks.sort((a,b)=>compare(a.path,b.path))
  return {tracks,folders:folders.sort(compare),genres:[...genreNames.values()].sort(compare)}
}

export class AudioAnalysis {
  private readonly store:AnalysisStore
  private active?:ActiveJob
  private playback?:{session:string,file:string,key:string,id:string}
  private readonly lists = new Map<string,InventoryTask>()
  private inventoryVersion = 0

  constructor(database:string,private readonly decode:Decoder=analyzeWaveform,private readonly readTags=tags) {
    this.store = new AnalysisStore(database)
  }

  private updateInventory(task:InventoryTask, progress:Partial<AnalysisInventory> = {}) {
    Object.assign(task.status,progress,{version:++this.inventoryVersion})
  }

  private async inventoryTurn(task:InventoryTask) {
    do {
      while (Date.now()>=task.interestedUntil)
        await new Promise<void>(resolve=>task.waiting.add(resolve))
      await waitForLibraryRead()
    } while (Date.now()>=task.interestedUntil)
  }

  private async inventory(root:string, saved:Map<string,AnalysisSource>, task:InventoryTask) {
    const mount = await mounted(root)
    if (!mount) {
      this.updateInventory(task,{state:'offline',message:'Reconnect the selected drive to refresh folders and genres.'})
      return
    }

    const pending = [root], folders = new Set<string>(), files = new Map<string,string>(), updates:AnalysisSource[] = []
    let unreadable = 0
    while (pending.length) {
      await this.inventoryTurn(task)
      const dir = pending.pop()!
      if (!await directPath(dir).catch(()=>false)) continue
      const stat = await fs.lstat(dir).catch(()=>undefined)
      if (!stat?.isDirectory() || stat.dev!==mount.dev) continue
      const entries = await fs.readdir(dir,{withFileTypes:true}).catch(error=>{
        if (dir===root) throw error
        unreadable++
        return []
      })
      for (const entry of entries) {
        if (entry.name.startsWith('.')) continue
        const child = path.join(dir,entry.name)
        const name = libraryPath(root,child)
        if (entry.isDirectory() && child!==backupRoot) {
          pending.push(child)
          folders.add(name)
          task.folders.add(name)
        }
        if (entry.isFile() && audioMime(entry.name)) {
          files.set(name,child)
          if (editableTags(name) && !task.sources.has(name))
            task.sources.set(name,{path:name,stamp:'',metadata:{},cached:false})
        }
      }
      this.updateInventory(task,{total:files.size})
    }
    const offline = () => {
      this.updateInventory(task,{state:'offline',message:'The drive disconnected while reading folders or genres. Reconnect it and refresh.'})
    }
    if (!await isMounted(root,mount)) return offline()

    task.folders = folders
    for (const name of task.sources.keys()) if (!files.has(name)) task.sources.delete(name)
    this.updateInventory(task,{state:'reading',total:files.size})
    const queue = files.entries()
    await Promise.all(Array.from({length:Math.min(2,files.size)},async()=>{
      while (true) {
        await this.inventoryTurn(task)
        const item = queue.next()
        if (item.done) break
        const [name,file] = item.value
        const before = await stamp(file).catch(()=>undefined)
        const old = saved.get(name)
        const mp3 = /\.mp3$/i.test(name)
        if (before && old?.stamp===before.key && old.metadata.genres && (!mp3 || old.metadata.tagVersions)) {
          task.sources.set(name,{...old,cached:this.store.hasWaveform(root,name,before.key),
            issue:this.store.issue(root,name,before.key)})
        } else if (before) {
          const metadata = await this.readTags(file)
          if (mp3 && !metadata.tagVersions) metadata.tagVersions = []
          if ((await stamp(file).catch(()=>undefined))?.key===before.key) {
            const source = {path:name,stamp:before.key,metadata,cached:this.store.hasWaveform(root,name,before.key),
              issue:this.store.issue(root,name,before.key)}
            updates.push(source)
            task.sources.set(name,source)
          } else task.sources.delete(name)
        } else task.sources.delete(name)
        this.updateInventory(task,{done:task.status.done+1})
      }
    }))
    if (!await isMounted(root,mount)) return offline()
    const removed = [...saved.keys()].filter(name=>!task.sources.has(name))
    this.store.updateInventory(root,[...folders],updates,removed)
    this.updateInventory(task,{state:'ready',message:unreadable ?
      `${unreadable} ${unreadable===1 ? 'folder could' : 'folders could'} not be read.` : undefined})
  }

  private list(root:string, refresh:boolean, known?:number):AnalysisResponse {
    let task = this.lists.get(root)
    if (!task || refresh && task.status.state!=='finding' && task.status.state!=='reading') {
      const saved = this.store.sources(root)
      const next:InventoryTask = {
        status:{state:'finding',done:0,total:saved.size,version:++this.inventoryVersion},
        folders:new Set(this.store.folders(root)),sources:new Map(saved),
        interestedUntil:Date.now()+inventoryInterestMs,waiting:new Set()
      }
      this.lists.set(root,next)
      task = next
      void this.inventory(root,saved,next).catch(error=>{
        this.updateInventory(next,{state:'error',message:'Could not read the selected drive. '+message(error)})
      })
    }
    task.interestedUntil = Date.now()+inventoryInterestMs
    for (const wake of task.waiting) wake()
    task.waiting.clear()
    const inventory = {...task.status}
    if (known===inventory.version) return {inventory}
    return {inventory,...inventoryView(task.sources.values(),[...task.folders])}
  }

  private markOutcome(root:string, name:string, stamp:string, cached:boolean, issue?:AnalysisIssue) {
    const task = this.lists.get(root)
    const source = task?.sources.get(name)
    if (task && source?.stamp===stamp &&
        (source.cached!==cached || source.issue?.kind!==issue?.kind || source.issue?.message!==issue?.message)) {
      task.sources.set(name,{...source,cached,issue})
      this.updateInventory(task)
    }
  }

  private savedDetail(root:string,name:string,stamp?:string) {
    const waveform = this.store.waveform(root,name,stamp)
    let issue = this.store.issue(root,name,stamp)
    if (!issue && waveform?.warning) {
      issue = {kind:'warning',message:waveform.warning}
      if (stamp) {
        this.store.saveIssue(root,name,stamp,issue)
        this.markOutcome(root,name,stamp,true,issue)
      }
    }
    return {waveform,issue}
  }

  hasFrameWarning(root:string,name:string,stamp:string) {
    const issue = this.store.issue(root,name,stamp)
    return issue ? issue.kind==='warning' : !!this.store.waveform(root,name,stamp)?.warning
  }

  private async inspect(root:string, session:string, name:string):Promise<AnalysisResponse> {
    const file = fileIn(root,name)
    if (!await mounted(root)) return {detail:{path:name,...this.savedDetail(root,name)}}
    const before = await stamp(file)
    if (this.playback?.session!==session || this.playback.file!==file || this.playback.key!==before.key ||
        !analysisAudio.has(this.playback.id)) {
      if (this.playback) analysisAudio.delete(this.playback.id)
      this.playback = {session,file,key:before.key,id:randomUUID()}
      analysisAudio.set(this.playback.id,{file,before})
    }
    return {detail:{path:name,audio:this.playback.id,...this.savedDetail(root,name,before.key)}}
  }

  private status(root:string) {
    const job = this.store.progress(root)
    if (job?.progress.state==='running' && this.active?.id!==job.id) {
      job.progress.state = 'paused'
      job.progress.message = 'Previous analysis stopped. Resume to continue.'
    }
    return job
  }

  private async start(job:StoredAnalysisJob) {
    if (this.active) throw Error('An analysis scan is already running. Pause it before starting another.')
    const {root,volume} = job
    const controller = new AbortController()
    // Reserve the worker before checking the disk, so overlapping starts cannot race.
    const work:ActiveJob = {id:job.id,root,controller,task:Promise.resolve()}
    this.active = work
    try {
      const mount = await mounted(root)
      if (!mount || volume!==await healthIdentity(root).catch(()=>undefined) || !await isMounted(root,mount))
        throw Error(offlineMessage)
      controller.signal.throwIfAborted()
      job.progress.state = 'running'
      job.progress.message = undefined
      this.store.saveJob(job)
      work.task = this.run(job,mount,controller).finally(()=>{
        if (this.active===work) this.active = undefined
      })
      // Report operational errors through the job even if the worker fails unexpectedly.
      void work.task.catch(()=>{})
      return {job:{...job.progress}}
    } catch (error) {
      if (this.active===work) this.active = undefined
      throw error
    }
  }

  private async run(job:StoredAnalysisJob, mount:NonNullable<Awaited<ReturnType<typeof mounted>>>, controller:AbortController) {
    const {root,paths,progress} = job
    const {signal} = controller
    let checking = false
    const watch = setInterval(async()=>{
      if (checking || signal.aborted) return
      checking = true
      try {
        if (!await isMounted(root,mount)) controller.abort(offlineMessage)
      } finally { checking = false }
    },500)
    watch.unref()
    try {
      while (progress.done<paths.length) {
        await setImmediate(undefined,{signal})
        await waitForLibraryRead(signal)
        if (!await isMounted(root,mount)) throw Error(offlineMessage)
        if (!this.store.isCurrent(job)) return
        const name = paths[progress.done], file = fileIn(root,name)
        let reused = false, originalStamp:string|undefined
        try {
          const before = await stamp(file)
          originalStamp = before.key
          if (before.key.split(',')[0]!==String(mount.dev)) throw Error('Track is on a different volume.')
          signal.throwIfAborted()
          reused = this.store.hasWaveform(root,name,before.key)
          if (!reused) {
            const waveform = await this.decode(file,signal)
            signal.throwIfAborted()
            if (!await isMounted(root,mount)) throw Error(offlineMessage)
            if (!this.store.isCurrent(job)) return
            const after = await stamp(file)
            if (before.key!==after.key) throw Error('Track changed during analysis.')
            this.store.saveWaveform(root,name,before.key,waveform)
          }
          this.markOutcome(root,name,before.key,true,this.store.issue(root,name,before.key))
        } catch (error) {
          signal.throwIfAborted()
          if (!await isMounted(root,mount)) throw Error(offlineMessage)
          const code = (error as NodeJS.ErrnoException).code
          if (error instanceof Error && error.message===offlineMessage || code==='ENODEV' || code==='ESTALE')
            throw Error(offlineMessage)
          if (code==='FFMPEG_MISSING')
            throw Error('FFmpeg is required for audio analysis. Install it and resume.')
          if (error instanceof AudioDecodeError && originalStamp && this.store.isCurrent(job) &&
              (await stamp(file).catch(()=>undefined))?.key===originalStamp) {
            signal.throwIfAborted()
            const issue:AnalysisIssue = {kind:'failed',message:error.message}
            this.store.saveIssue(root,name,originalStamp,issue)
            this.markOutcome(root,name,originalStamp,false,issue)
          }
          progress.failed++
          progress.message = name+' · '+message(error)
        }
        signal.throwIfAborted()
        progress.done++
        if (reused) progress.reused++
        if (!this.store.updateJob(job)) return
      }
      progress.state = 'completed'
      this.store.updateJob(job)
    } catch (error) {
      progress.state = signal.reason==='cancel' ? 'cancelled' : 'paused'
      progress.message = signal.reason==='pause' || signal.reason==='cancel' ? undefined :
        signal.aborted ? String(signal.reason) : message(error)
      this.store.updateJob(job)
    } finally { clearInterval(watch) }
  }

  async handle({root,session}:Pick<Library,'root'|'session'>, action:AnalysisAction):Promise<AnalysisResponse> {
    if (!action || typeof action!=='object') throw Error('Choose an audio analysis action.')
    switch (action.kind) {
      case 'list': {
        return this.list(root,action.refresh===true,action.known)
      }
      case 'idle': {
        const task = this.lists.get(root)
        if (task) task.interestedUntil = 0
        return {}
      }
      case 'status': return {job:this.status(root)?.progress}
      case 'inspect': return this.inspect(root,session,action.path)
      case 'scan': {
        const {paths} = action
        if (!Array.isArray(paths) || !paths.length || paths.length>maxBatch)
          throw Error('Choose 1 to '+maxBatch+' MP3 or FLAC tracks.')
        const names = [...new Set(paths)]
        for (const name of names) fileIn(root,name)
        if (this.status(root)?.progress.state==='paused') throw Error('Resume or cancel the paused scan first.')
        const volume = await healthIdentity(root).catch(()=>undefined)
        if (!volume) throw Error(offlineMessage)
        return this.start({id:randomUUID(),root,volume,paths:names,
          progress:{state:'running',done:0,total:names.length,failed:0,reused:0}})
      }
      case 'resume': {
        const job = this.store.job(root)
        if (!job || this.status(root)?.progress.state!=='paused') throw Error('There is no paused scan to resume.')
        return this.start({...job,id:randomUUID()})
      }
      case 'pause':
      case 'cancel': {
        if (this.active?.root===root) {
          const work = this.active
          work.controller.abort(action.kind)
          await work.task
        }
        const job = this.status(root)
        if (action.kind==='cancel' && job?.progress.state==='paused') {
          job.progress.state = 'cancelled'
          job.progress.message = undefined
          this.store.updateJob({root,...job})
        }
        return {job:job?.progress}
      }
      default: throw Error('Unknown audio analysis action.')
    }
  }
}

const services = new Map<string,AudioAnalysis>()
function serviceFor(library:Library) {
  const main = library.db.location()
  const database = main ? main+'-analysis' : ':memory:'
  let service = services.get(database)
  if (!service) {
    service = new AudioAnalysis(database)
    services.set(database,service)
  }
  return service
}

export function audioAnalysisAction(library:Library, action:AnalysisAction) {
  return serviceFor(library).handle(library,action)
}

export function hasAnalysisFrameWarning(library:Library,name:string,stamp:string) {
  return serviceFor(library).hasFrameWarning(library.root,name,stamp)
}
