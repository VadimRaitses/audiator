import { queueHealth } from './health'
import { readMetadata } from './tag-file'
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { active } from './library'
import { cacheFolderArtwork } from './catalog'
import { stamp, tracks, directPath } from './state'
import { playlistAudio } from './playlists'
import { isReadOnly } from './volume'
import { moveExclusive } from './platform'
import type { Artwork } from '../model'

async function albumFolder(id:string) {
  const track = tracks.get(id) ?? playlistAudio.get(id)
  if (!track || (await stamp(track.file)).key!==track.before.key)
    throw Error('Track unavailable or changed. Sync the folder first.')
  return path.dirname(track.file)
}

const imageName = /^(?!\.)[^/\\]+\.(jpe?g|png|webp)$/i
const priority = ['cover.jpg','cover.jpeg','cover.png','folder.jpg','folder.jpeg','folder.png','front.jpg','front.png','cover.webp']

export function coverName(images:string[]) {
  return priority.map(key=>images.find(n=>n.toLowerCase()===key)).find(Boolean)
}

export async function artwork(id:string):Promise<Artwork> {
  const folder = await albumFolder(id)
  const files = await fs.readdir(folder,{withFileTypes:true})
  const images = files.filter(f=>f.isFile() && imageName.test(f.name)).map(f=>f.name)
  const cover = coverName(images)
  const target = files.find(f=>f.name.toLowerCase()==='cover.jpg')
  if (target && !target.isFile()) throw Error('The cover.jpg path is not a regular file.')
  const version = target ? (await stamp(path.join(folder,target.name))).key : null
  return {folder,images,cover,version,readOnly:active().readOnly}
}

export async function picture(id:string,name?:string) {
  const folder = await albumFolder(id)
  const image = name ?? (await artwork(id)).cover
  if (!image && !name) {
    const track = tracks.get(id) ?? playlistAudio.get(id)
    if (!track) throw Error('Track unavailable')
    const {common} = await readMetadata(track.file,false)
    const embedded = common.picture?.find(p=>['image/jpeg','image/png','image/webp'].includes(p.format))
    if (embedded && embedded.data.length<=16*1024*1024) return {bytes:embedded.data,type:embedded.format}
  }
  if (!image || !imageName.test(image) || path.basename(image)!==image) throw Error('Image unavailable')
  const file = path.join(folder,image)
  await stamp(file)
  if ((await fs.stat(file)).size>16*1024*1024) throw Error('Image exceeds 16 MiB')
  return {bytes:await fs.readFile(file),type:/\.png$/i.test(image)?'image/png':/\.webp$/i.test(image)?'image/webp':'image/jpeg'}
}

export async function saveCover(id:string,version:string|null,jpeg:string) {
  const current = active()
  const preview = await artwork(id)
  if (current.readOnly || await isReadOnly(current.root)) throw Error('Drive is read-only.')
  if (version!==preview.version) throw Error('Cover changed. Reopen artwork to review it.')
  if (typeof jpeg!=='string' || jpeg.length>6*1024*1024 || !jpeg.startsWith('data:image/jpeg;base64,'))
    throw Error('Choose a JPEG cover under 4 MiB.')
  const bytes = Buffer.from(jpeg.slice(23),'base64')
  if (bytes.length<32 || bytes.length>4*1024*1024 || bytes.readUIntBE(0,3)!==0xffd8ff ||
      bytes.readUInt16BE(bytes.length-2)!==0xffd9) throw Error('Invalid JPEG cover.')
  const folder = preview.folder
  const target = path.join(folder,preview.images.find(n=>n.toLowerCase()==='cover.jpg') ?? 'cover.jpg')
  const temp = path.join(folder,'.audiator-'+randomUUID()+'.jpg')
  const handle = await fs.open(temp,'wx')
  try {
    try { await handle.writeFile(bytes); await handle.sync() } finally { await handle.close() }
    if (!await directPath(folder) || (await artwork(id)).version!==version)
      throw Error('Album folder or cover changed. Reopen artwork.')
    if (version) await fs.rename(temp,target)
    else await moveExclusive(temp,target)
    await stamp(target)
    if ((await fs.stat(target)).size!==bytes.length || !(await fs.readFile(target)).equals(bytes))
      throw Error('Could not verify cover.jpg.')
    if (!version) {
      const relative = path.relative(current.root,folder).split(path.sep).join('/')
      const count = current.other.get(relative)
      if (count) current.other.set(relative,[count[0]+1,count[1]])
    }
  } finally { await fs.rm(temp,{force:true}) }
  queueHealth(current,{directory:folder})
  try { cacheFolderArtwork(current,path.relative(current.root,folder).split(path.sep).join('/')) }
  catch (error) { throw Error('Cover saved. Sync the folder to refresh smart playlists.',{cause:error}) }
  return {saved:true}
}
