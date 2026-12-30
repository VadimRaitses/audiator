import { audioMime } from '../formats'
import { previewAudio } from './media'
import { playlistAudio } from './playlists'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { pipeline } from 'node:stream/promises'
import { stamp, tracks, comparisonAudio, analysisAudio } from './state'

export function audioRange(header:string | undefined, size:number) {
  if (!size) return null
  if (!header) return {start:0,end:size-1}
  const parts = /^bytes=(\d*)-(\d*)$/.exec(header)
  if (!parts || (!parts[1] && !parts[2])) return null
  const start = parts[1] ? Number(parts[1]) : Math.max(0,size-Number(parts[2]))
  const end = parts[1] && parts[2] ? Math.min(Number(parts[2]),size-1) : size-1
  return start <= end ? {start,end} : null
}

export async function streamAudio(req:IncomingMessage,res:ServerResponse,id:string) {
  const preview = id.endsWith('/preview')
  if (preview) id = id.slice(0,-8)
  const track = tracks.get(id) ?? playlistAudio.get(id) ?? comparisonAudio.get(id) ?? analysisAudio.get(id)
  if (!track) return res.writeHead(404).end()
  try {
    const file = await open(track.file,constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const stat = await file.stat()
      const key = [stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join()
      if (key !== track.before.key || (await stamp(track.file)).key !== key)
        return res.writeHead(409).end()
      if (preview) {
        if (req.method==='HEAD') return res.writeHead(200,{'Content-Type':'audio/mpeg'}).end()
        return await previewAudio(track.file,res)
      }
      const range = audioRange(req.headers.range,stat.size)
      res.setHeader('Accept-Ranges','bytes')
      res.setHeader('Cross-Origin-Resource-Policy','same-origin')
      if (!range) return res.writeHead(416,{'Content-Range':'bytes */'+stat.size}).end()
      const {start,end} = range
      res.setHeader('Content-Type',audioMime(track.file) || 'application/octet-stream')
      res.setHeader('Content-Length',end-start+1)
      if (req.headers.range) {
        res.statusCode = 206
        res.setHeader('Content-Range',`bytes ${start}-${end}/${stat.size}`)
      }
      if (req.method === 'HEAD') return res.end()
      await pipeline(file.createReadStream({start,end,autoClose:false}),res)
    } finally {
      await file.close()
    }
  } catch {
    if (!res.headersSent && !res.destroyed) res.writeHead(404).end()
    else res.destroy()
  }
}
