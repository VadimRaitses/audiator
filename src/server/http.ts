import { managePlaylist } from './playlists'
import { planAlbums, moveAlbums } from './organize'
import { listOther, convertFile } from './convert'
import { deleteTrack } from './delete-track'
import { streamAudio } from './audio'
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { tryFix, library, scan, folder, syncFolder, findOtherFolders, restoreLibrary } from './library'
import { message } from './state'
import { save } from './save'

const run = promisify(execFile)
const token = randomUUID()
let busy = false, host: string
export function start() {
  const server = createServer(async (req,res) => {
    res.setHeader('Cache-Control','no-store')
    if (req.headers.host !== host) return res.writeHead(403).end()
    if (req.method === 'GET' && req.url === '/') {
      res.setHeader('Content-Type','text/html; charset=utf-8')
      return res.end((await fs.readFile(path.resolve('build/index.html'),'utf8')).replace('TOKEN',token))
    }
    if (req.method === 'GET' && ['/app.js','/app.css'].includes(req.url || '')) {
      res.setHeader('Content-Type',req.url === '/app.js' ? 'text/javascript' : 'text/css')
      return res.end(await fs.readFile('build'+req.url))
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && req.url?.startsWith('/audio/'))
      return streamAudio(req,res,req.url.slice('/audio/'.length))
    if (req.method !== 'POST' || req.headers['x-token'] !== token || req.headers.origin !== 'http://' + host)
      return res.writeHead(403).end()
    res.setHeader('Content-Type','application/json')
    if (busy) return res.end(JSON.stringify({busy:true,error:'Another operation is running'}))
    busy = true
    try {
      let body = ''
      for await (const chunk of req.setEncoding('utf8')) body += chunk
      if (!['/repair','/scan','/restore','/folder','/save','/delete','/sync','/albums','/move-albums','/other','/find-other','/convert','/playlist'].includes(req.url || '')) throw Error('Unknown endpoint')
      const data = JSON.parse(body || '{}')
      if (req.url === '/restore') return res.end(JSON.stringify(await restoreLibrary()))
      if (req.url !== '/scan' && (!library || data.session !== library.session))
        throw Error('Library changed. Choose the folder again.')
      const result = req.url === '/scan'
        ? await scan((await run('osascript',['-e','POSIX path of (choose folder with prompt "Choose a music folder or mounted player")'])).stdout.trimEnd())
        : req.url === '/repair' ? await tryFix(data.name,data.applyId)
        : req.url === '/playlist' ? await managePlaylist(library!,data.action)
        : req.url === '/folder' ? await folder(data.relative, data.open)
        : req.url === '/find-other' ? await findOtherFolders()
        : req.url === '/other' ? await listOther(data.relative,data.scope,data.ids)
        : req.url === '/convert' ? await convertFile(data.id,data.replace)
        : req.url === '/albums' ? await planAlbums(data.relative)
        : req.url === '/move-albums' ? await moveAlbums(data.relative,data.moves)
        : req.url === '/sync' ? await syncFolder(data.relative)
        : req.url === '/delete' ? await deleteTrack(data.id)
        : await save(data)
      res.end(JSON.stringify(result))
    } catch (e) { res.end(JSON.stringify({error:message(e).includes('-128')?'Folder selection cancelled':message(e)})) }
    finally { busy = false }
  }).listen(0,'127.0.0.1',()=>{
    host = '127.0.0.1:' + (server.address() as AddressInfo).port
    console.log('http://' + host)
    run('open',['http://' + host]).catch(()=>{})
  })
}
