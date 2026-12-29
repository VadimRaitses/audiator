import { watch, type FSWatcher } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { audioMime } from '../formats'
import { directPath } from './state'

// Watchers are hints. Some removable volumes lose events, so rotate through
// known directory timestamps and check root identities separately.
export class HealthWatch {
  private watchers = new Map<string,FSWatcher>()
  private roots = new Map<string,string>()
  private directories = new Map<string,number>()
  private cursor = 0
  private pending = new Set<string>()
  private quiet?:NodeJS.Timeout
  private poll?:NodeJS.Timeout
  private stopped = false
  private checking = false

  constructor(private changed:(dir:string)=>void,private reconnect:()=>void,
    private availability:(root:string,offline:boolean)=>void) {}

  close() {
    this.stopped=true
    clearInterval(this.poll)
    clearTimeout(this.quiet)
    for (const watcher of this.watchers.values()) watcher.close()
    this.watchers.clear()
  }

  private schedule(dir:string) {
    if (this.stopped) return
    this.pending.add(dir)
    clearTimeout(this.quiet)
    this.quiet=setTimeout(()=>{
      for (const name of this.pending) this.changed(name)
      this.pending.clear()
    },1500)
    this.quiet.unref()
  }

  private listen(root:string) {
    try {
      const watcher = watch(root,{recursive:true,persistent:false},(event,filename)=>{
        if (!filename) return this.schedule(root)
        const parts = filename.split(path.sep)
        if (parts.some(part=>part.startsWith('.')) || path.isAbsolute(filename)) return
        const name = parts[parts.length-1]
        if (/\.sqlite(?:-wal|-shm|-journal)?$/i.test(name)) return
        if (event==='rename' || audioMime(name) || /\.(png|jpe?g|webp)$/i.test(name))
          this.schedule(path.dirname(path.join(root,filename)))
      })
      watcher.on('error',()=>{watcher.close();this.watchers.delete(root)})
      this.watchers.set(root,watcher)
    } catch { /* Directory polling remains active on volumes without notifications. */ }
  }

  observe(roots:string[],seen:Map<string,number>,full:boolean) {
    if (this.stopped) return
    for (const [root,watcher] of this.watchers) if (!roots.includes(root)) {
      watcher.close()
      this.watchers.delete(root)
    }
    for (const root of this.roots.keys()) if (!roots.includes(root)) {
      this.roots.delete(root)
      this.availability(root,false)
    }
    for (const root of roots) {
      if (!this.roots.has(root)) this.roots.set(root,'')
      if (!this.watchers.has(root)) this.listen(root)
    }
    if (full) this.directories.clear()
    for (const [dir,mtime] of seen) this.directories.set(dir,mtime)
    if (!this.poll) {
      this.poll=setInterval(()=>void this.check(),5000)
      this.poll.unref()
      void this.check()
    }
  }

  async check() {
    if (this.checking || this.stopped) return
    this.checking=true
    try {
      for (const [root,previous] of this.roots) {
        try {
          const stat = await fs.lstat(root)
          if (!stat.isDirectory() || !await directPath(root)) throw Error('Unavailable drive')
          if (this.stopped || !this.roots.has(root)) return
          this.availability(root,false)
          const identity = stat.dev+':'+stat.ino
          if (previous && previous!==identity && !this.stopped) {
            this.watchers.get(root)?.close()
            this.listen(root)
            this.reconnect()
          }
          this.roots.set(root,identity)
        } catch {
          if (this.stopped || !this.roots.has(root)) return
          this.roots.set(root,'offline')
          this.availability(root,true)
        }
      }
      const dirs = [...this.directories.keys()]
      for (let i=0;i<Math.min(dirs.length,12);i++) {
        const dir = dirs[this.cursor++ % dirs.length]
        try {
          const {mtimeMs} = await fs.lstat(dir)
          if (this.directories.get(dir)!==mtimeMs) this.schedule(dir)
        } catch {
          this.directories.delete(dir)
          if (!this.roots.has(dir)) this.schedule(path.dirname(dir))
        }
      }
    } finally { this.checking=false }
  }
}
