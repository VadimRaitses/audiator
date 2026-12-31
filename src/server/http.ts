import { genreLookup, genreSearch } from './genre-search'
import { appleGenreSearch } from './apple-genre'
import { discoverMetadata } from './metadata-discovery'
import { collections } from './collections'
import { duplicates } from './duplicates'
import { health, latestHealth } from './health'
import { artwork, picture, saveCover } from './artwork'
import { searchCovers, onlinePicture } from './cover-search'
import { chooseFolder } from './platform'
import { fileInfo, openFolder } from './file-info'
import { managePlaylist, previewPlaylist } from './playlists'
import { organizeTracks } from './organization'
import { planAlbums, moveAlbums } from './organize'
import { importTrack } from './import-tracks'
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
import { tryFix, library, scan, folder, folderTree, syncFolder, findOtherFolders, restoreLibrary, refreshLibraryDirectories } from './library'
import { message } from './state'
import { save, saveDiscovery } from './save'
import { tagMigration } from './tag-migration'
import { audioAnalysisAction, hasAnalysisFrameWarning } from './audio-analysis'
import { recoverAudio } from './recover-audio'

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
    if (req.method==='GET' && req.url?.startsWith('/cover/')) {
      try {
        const url = new URL(req.url,'http://'+host)
        const id = url.pathname.slice(7)
        const image = url.searchParams.has('online') ? await onlinePicture(id) :
          await picture(id,url.searchParams.get('image') ?? undefined)
        res.setHeader('Content-Type',image.type)
        res.setHeader('X-Content-Type-Options','nosniff')
        res.setHeader('Cross-Origin-Resource-Policy','same-origin')
        return res.end(image.bytes)
      } catch { return res.writeHead(404).end() }
    }
    if (req.method !== 'POST' || req.headers['x-token'] !== token || req.headers.origin !== 'http://' + host)
      return res.writeHead(403).end()
    res.setHeader('Content-Type','application/json')
    if (req.url === '/audio-analysis') {
      try {
        let body = '', bytes = 0
        for await (const chunk of req.setEncoding('utf8')) {
          bytes += Buffer.byteLength(chunk)
          if (bytes>16*1024*1024) return res.writeHead(413).end()
          body += chunk
        }
        const data = JSON.parse(body)
        if (!library || data?.session!==library.session) throw Error('Library changed. Choose the folder again.')
        return res.end(JSON.stringify(await audioAnalysisAction(library,data.action)))
      } catch (error) { return res.end(JSON.stringify({error:message(error)})) }
    }
    if (busy) return res.end(JSON.stringify({busy:true,error:'Another operation is running'}))
    busy = true
    try {
      if (req.url?.startsWith('/import-track?')) {
        const params = new URL(req.url,'http://'+host).searchParams
        if (!library || params.get('session')!==library.session) throw Error('Library changed. Choose the folder again.')
        const imported = await importTrack(library,params.get('relative') ?? '',params.get('name') ?? '',
          Number(params.get('size')),req)
        return res.end(JSON.stringify(imported))
      }
      let body = ''
      for await (const chunk of req.setEncoding('utf8')) body += chunk
      const migration = req.url?.match(/^\/api\/tag-migration\/(list|preview|apply|undo)$/)?.[1]
      if (!migration && !['/genre-search','/genre-lookup','/apple-genre-search','/discover-metadata','/save-discovery','/collections','/duplicates','/health','/artwork','/save-cover','/cover-search','/info','/open-folder','/repair','/scan','/restore','/folder','/save','/delete','/sync','/albums','/move-albums','/organize','/import-refresh','/other','/find-other','/convert','/playlist','/smart-playlist-preview','/recover-audio'].includes(req.url || '')) throw Error('Unknown endpoint')
      const data = JSON.parse(body || '{}')
      if (req.url === '/collections') return res.end(JSON.stringify(await collections(data.action)))
      if (req.url === '/health' && data.action==='latest' && (!library || data.session===library.session))
        return res.end(JSON.stringify(latestHealth(data.known)))
      if (req.url === '/restore') return res.end(JSON.stringify(await restoreLibrary(undefined,data.root)))
      if (req.url !== '/scan' && (!library || data.session !== library.session))
        throw Error('Library changed. Choose the folder again.')
      if (migration) return res.end(JSON.stringify(await tagMigration(migration,data)))
      if (req.url==='/smart-playlist-preview' && library)
        return res.end(JSON.stringify(previewPlaylist(library,data.smart,data.seed)))
      if (req.url==='/recover-audio' && library) {
        const current = library
        const result = await recoverAudio(current,data.action,(name,key)=>hasAnalysisFrameWarning(current,name,key))
        if (result.output) {
          try {
            const folder = path.posix.dirname(result.output)
            result.library = await refreshLibraryDirectories([folder==='.' ? '' : folder])
          } catch {
            result.warning = 'The copy was saved. Refresh the library to find it.'
          }
        }
        return res.end(JSON.stringify(result))
      }
      const result = req.url === '/scan'
        ? await scan(await chooseFolder())
        : req.url === '/duplicates' ? await duplicates(data.action)
        : req.url === '/health' ? await health(data.action,data.deep,data.compare)
        : req.url === '/artwork' ? await artwork(data.id)
        : req.url === '/save-cover' ? await saveCover(data.id,data.version,data.jpeg)
        : req.url === '/genre-search' ? await genreSearch(data.artist,data.album)
        : req.url === '/genre-lookup' ? await genreLookup(data.type,data.id)
        : req.url === '/apple-genre-search' ? await appleGenreSearch(data.artist,data.album)
        : req.url === '/discover-metadata' ? await discoverMetadata(data.action)
        : req.url === '/save-discovery' ? await saveDiscovery(data.edits)
        : req.url === '/cover-search' ? await searchCovers(data.query)
        : req.url === '/info' ? await fileInfo(data.name)
        : req.url === '/open-folder' ? await openFolder(data.relative)
        : req.url === '/repair' ? await tryFix(data.name,data.applyId)
        : req.url === '/playlist' ? await managePlaylist(library!,data.action)
        : req.url === '/folder' ? (data.treeOnly===true ? folderTree(data.relative,data.open) : await folder(data.relative,data.open))
        : req.url === '/find-other' ? await findOtherFolders()
        : req.url === '/other' ? await listOther(data.relative,data.scope,data.ids)
        : req.url === '/convert' ? await convertFile(data.id,data.replace)
        : req.url === '/albums' ? await planAlbums(data.relative)
        : req.url === '/move-albums' ? await moveAlbums(data.relative,data.moves)
        : req.url === '/organize' ? await organizeTracks(data.action)
        : req.url === '/import-refresh' ? await refreshLibraryDirectories(data.directories)
        : req.url === '/sync' ? await syncFolder(data.relative)
        : req.url === '/delete' ? await deleteTrack(data.id)
        : await save(data)
      res.end(JSON.stringify(result))
    } catch (e) { res.end(JSON.stringify({error:message(e).includes('-128')?'Folder selection cancelled':message(e)})) }
    finally { busy = false }
  })
  return server.listen(0,'127.0.0.1',()=>{
    host = '127.0.0.1:' + (server.address() as AddressInfo).port
    console.log('http://' + host)
    if (process.env.AUDIATOR_DESKTOP!=='1') {
      const url = 'http://' + host
      if (process.platform==='win32') void run('explorer.exe',[url]).catch(()=>{})
      else void run('open',[url]).catch(()=>{})
    }
  })
}
