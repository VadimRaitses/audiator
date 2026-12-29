import fs from 'node:fs/promises'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

// Use the closest mount point so nested volumes override the parent mount.
export function readOnlyMount(root:string, mounts:string):boolean {
  let length = -1
  let readOnly = false
  for (const line of mounts.split('\n')) {
    const match = line.match(/^.*? on (.+) \(([^()]*)\)$/)
    if (!match) continue
    const [,dir,flags] = match
    // macOS overlays writable Data directories on the sealed system root.
    if (dir === '/' && root !== '/') continue
    if (dir.length <= length) continue
    if (root !== dir && !root.startsWith(dir === '/' ? '/' : dir+'/')) continue
    length = dir.length
    readOnly = flags.split(/,\s*/).includes('read-only')
  }
  return readOnly
}

export async function isReadOnly(root:string) {
  if (process.platform !== 'darwin') return false
  try {
    const {stdout} = await promisify(execFile)('/sbin/mount',[])
    return readOnlyMount(root,stdout)
  } catch {
    // The write operation still handles EROFS if mount information is unavailable.
    return false
  }
}

// A volume name is mutable. Never reuse analysis just because two folders look alike.
export async function healthIdentity(root:string) {
  const stat=await fs.stat(root)
  if (process.platform==='darwin' && path.dirname(root)==='/Volumes') {
    try {
      const {stdout}=await promisify(execFile)('/usr/sbin/diskutil',['info','-plist',root],{timeout:4000})
      const uuid=stdout.match(/<key>VolumeUUID<\/key>\s*<string>([\da-f-]+)<\/string>/i)?.[1]
      if (uuid) return 'uuid:'+uuid
    } catch { /* Fall back to the current mount identity. */ }
  }
  return stat.ino ? 'folder:'+stat.dev+','+stat.ino : undefined
}
