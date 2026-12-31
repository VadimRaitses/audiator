import { ReviewDialog } from './ReviewDialog'
import { TagCleanup } from './TagCleanup'
import { Collections } from './Collections'
import { AudioAnalysis } from './AudioAnalysis'
import { DuplicateManager } from './DuplicateManager'
import { LibraryPicker } from './LibraryPicker'
import { HealthDialog } from './HealthDialog'
import { FileInfoDialog } from './FileInfoDialog'
import { convertible, editableTags } from '../formats'
import { filenameTitle } from '../filename-title'
import { TitleDialog } from './TitleDialog'
import { Playlists, PlaylistPicker, type Picker } from './Playlists'
import { ConversionDialog } from './ConversionDialog'
import { AlbumDialog } from './AlbumDialog'
import { AlbumArtworkGrid } from './AlbumArtworkGrid'
import { OrganizationDialog } from './OrganizationDialog'
import type { OrganizationResult } from '../organization'
import { TrackImport, type TrackImportFile } from './TrackImport'
import { DeleteDialog } from './DeleteDialog'
import { Player, type PlaybackActions } from './Player'
import { PlaybackBoundary } from './PlaybackBoundary'
import { AppShell, type Workspace } from './AppShell'
import { SplitWorkspace } from './SplitWorkspace'
import { ErrorDialog } from './ErrorDialog'
import { UsbGuide } from './UsbGuide'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { DiscoveryEdit, HealthReport, FileInfo, LibraryView, Patch, Track, AlbumPlan, AlbumMove, OtherFile, PlaylistAction } from '../model'
import { api } from './api'
import { buildTree } from './browse'
import { defaults, navigate, remember, restore, visibleTracks, type Selection } from './session'
import { Filters } from './Filters'
import { FolderTree } from './FolderTree'
import { TagEditor } from './TagEditor'
import { TrackTable } from './TrackTable'

const empty:LibraryView = {
  playlists:[],otherFolders:[], updatedFolders:[], readOnly:false, root:'', session:'', rows:[], folders:[], loaded:[],
  suggestions:{artist:[],album:[],genre:[]}
}

export function App() {
  const playback = useRef<PlaybackActions>(null)
  const [tab,selectTab] = useState<Workspace>('library')
  const [visited,setVisited] = useState<Workspace[]>(['library'])
  function setTab(next:Workspace) {
    selectTab(next)
    setVisited(old=>old.includes(next) ? old : [...old,next])
  }
  const [libraryView,setLibraryView] = useState<'tracks'|'artwork'>('tracks')
  const [organizing,setOrganizing] = useState(false)
  const [picker,setPicker] = useState<Picker|null>(null)
  const [playlistId,setPlaylistId] = useState<string>()
  const [playlistRows,setPlaylistRows] = useState<Track[]>([])
  const [knownRoots,setKnownRoots] = useState<string[]>([])
  const [dismissedRoots,dismissRoots] = useState(false)
  const [library,setLibrary] = useState(empty)
  const [selection,setSelection] = useState(defaults)
  const [busy,setBusy] = useState(true)
  const [other,setOther] = useState<{relative:string,files:OtherFile[],scope:'inventory'|'folder'|'selected'} | null>(null)
  const [plan,setPlan] = useState<AlbumPlan | null>(null)
  const [tagReview,reviewTags] = useState<{session:string,rows:Track[],patch:Patch}>()
  const [inspected,setInspected] = useState<string>()
  const [deleting,setDeleting] = useState<Track | null>(null)
  const [duplicateTarget,setDuplicateTarget]=useState<{group:number,updated?:number}>()
  const [healthReport,setHealthReport] = useState<HealthReport>()
  const [info,setInfo] = useState<FileInfo | null>(null)
  const [sampleRates,setSampleRates] = useState<Record<string,number>>({})
  const [problem,setProblem] = useState('')
  const [status,setStatus] = useState('')
  const {session,root,rows,folders,loaded,suggestions} = library
  const tree = useMemo(()=>buildTree(rows,folders),[rows,folders])
  const visible = useMemo(()=>visibleTracks(tree,selection),[tree,selection])
  const available = new Set(visible.map(row=>row.id))
  const ids = selection.ids.filter(id=>available.has(id))

  const checked = new Set(ids)
  const selected = visible.filter(row => row.id && checked.has(row.id))
  const selectedFolder = selection.branch.reduce((node,key)=>node?.children.get(key),tree as typeof tree | undefined)?.relative ?? ''

  const inspectedTrack = rows.find(row=>row.name===inspected && visible.includes(row))
  const unsupportedTags = selected.some(row=>!editableTags(row.name))

  function change(patch:Partial<Selection>) {
    const next = navigate(selection,patch)
    const valid = new Set(visibleTracks(tree,next).map(row=>row.id))
    next.ids = next.ids.filter(id=>valid.has(id))
    setSelection(next)
  }

  async function run(label:string, task:()=>Promise<void>) {
    setBusy(true)
    setStatus(label)
    try {
      await task()
    } catch (error) {
      setStatus('')
      const message = error instanceof Error ? error.message : String(error)
      if (message !== 'Folder selection cancelled') setProblem(message || 'Operation failed.')
    } finally {
      setBusy(false)
    }
  }

  function open(restorePage:boolean, requested?:string) {
    return run(restorePage?'Restoring library…':'Choosing folder…', async()=>{
      const data = await (restorePage ? api.restore(requested) : api.choose())
      setStatus('')
      if (!data?.session) {
        if (data && 'knownRoots' in data) {setKnownRoots(data.knownRoots);dismissRoots(false)}
        return
      }
      setKnownRoots([])
      setLibrary(data)
      setHealthReport(undefined)
      setDuplicateTarget(undefined)
      setPlaylistId(undefined)
      setTab('library')
      setInspected(undefined)
      setSampleRates({})
      setSelection(restorePage ? restore(data.session,sessionStorage) : defaults)
    })
  }

  useEffect(()=>{void open(true)},[])
  // An app launched with all saved drives disconnected can recover in place.
  useEffect(()=>{
    if (session || busy) return
    let stopped=false
    let retry:ReturnType<typeof setTimeout>
    async function reconnect() {
      try {
        const data = await api.restore()
        if (stopped) return
        if (data?.session) {
          setKnownRoots([])
          setLibrary(data)
          setHealthReport(undefined)
          setSelection(restore(data.session,sessionStorage))
          return
        }
      } catch { /* Keep manual selection available while the volume is offline. */ }
      if (!stopped) retry=setTimeout(reconnect,8000)
    }
    retry=setTimeout(reconnect,8000)
    return ()=>{stopped=true;clearTimeout(retry)}
  },[session,busy])
  useEffect(()=>{
    if (!session) return
    try { remember(session,selection,sessionStorage) }
    catch { setProblem('Browser storage unavailable. Drafts cannot survive refresh.') }
  },[session,selection])

  async function playlist(action:PlaylistAction) {
    setPicker(null)
    let saved = false
    await run('Updating playlists…',async()=>{
      const result = await api.playlist(session,action)
      setLibrary(previous=>({...previous,playlists:result.lists}))
      setStatus('')
      if (action.kind==='add' || action.kind==='create') {
        const list = result.lists.find(item=>item.id===result.id)
        setStatus('Saved to '+list?.name)
        setPlaylistId(result.id)
        if (tab==='lists') {
          const added = new Set(action.tracks)
          setPlaylistRows(rows.filter(row=>row.id && added.has(row.id)))
        }
      } else if (action.kind==='open' || action.kind==='create-smart' || action.kind==='update-smart') {
        setPlaylistRows(result.rows || [])
        setPlaylistId(result.id)
      } else if (action.kind==='delete') {
        setPlaylistId(undefined)
        setPlaylistRows([])
      }
      saved = true
    })
    return saved
  }

  function openPlaylists() {
    setTab('lists')
    const item = library.playlists.find(p=>p.id===playlistId) ?? library.playlists[0]
    if (item && tab!=='lists') void playlist({kind:'open',id:item.id})
  }

  function toggle(relative:string, expand:boolean, keys?:string[]) {
    return run('Updating folder…',async()=>{
      if (!expand || loaded.includes(relative)) {
        const {folders} = await api.folderTree(session,relative,expand)
        setLibrary(previous=>({...previous,folders}))
      } else {
        const result = await api.folder(session,relative,expand)
        setLibrary({...result,rows:rows.concat(result.rows)})
      }
      const path = relative.split('/').map(name=>JSON.stringify(['folder',name]))
      if (keys) change({branch:keys})
      else if (!expand && path.every((key,i)=>selection.branch[i]===key)) change({branch:path})
      setStatus('')
    })
  }

  const [repair,setRepair] = useState<Track | null>(null)

  function tryFix(row:Track,apply=false) {
    setRepair(null)
    return run(apply?'Repairing tag…':'Checking track…',async()=>{
      const result = await api.repair(session,row.name,apply ? row.id : undefined)
      setLibrary(result.library)
      setStatus('')
      if (result.outcome==='counter' || result.outcome==='padding') setRepair({...row,repairHint:result.outcome})
      else if (result.outcome==='none') setRepair({...row,error:'No supported tag defect found. The file was left unchanged.'})
      else setStatus(result.outcome==='fixed'?'Repaired MP3 tag.':'Track reloaded. No file changes.')
    })
  }

  function sync(relative:string) {
    return run('Syncing '+(relative || 'library')+'…',async()=>{
      const result = await api.sync(session,relative)
      adoptLibrary(result)
      setStatus('Synced '+(relative || 'library'))
    })
  }

  function adoptLibrary(result:LibraryView) {
    const updatedTree = buildTree(result.rows,result.folders)
    const valid = new Set(result.rows.map(row=>row.id))
    for (const row of rows) if (row.id && !valid.has(row.id)) playback.current?.remove(row.id)
    setSelection(current=>{
      let node = updatedTree
      const branch:string[] = []
      for (const key of current.branch) {
        const child = node.children.get(key)
        if (!child) break
        branch.push(key)
        node = child
      }
      const titles = Object.fromEntries(Object.entries(current.titles).filter(([id])=>valid.has(id)))
      return navigate(current,{branch,titles,ids:current.ids.filter(id=>valid.has(id))})
    })
    setLibrary(result)
  }

  function importTracks(files:TrackImportFile[]) {
    return run('Copying audio into the library…',async()=>{
      const directories = new Set<string>()
      const errors:string[] = []
      let imported = 0
      for (const {file,name} of files) {
        setStatus(`Copying ${imported+errors.length+1} of ${files.length} · ${name}`)
        try {
          const result = await api.importTrack(session,selectedFolder,name,file)
          directories.add(result.directory)
          imported++
        } catch (error) { errors.push(`${name}: ${error instanceof Error ? error.message : String(error)}`) }
      }
      if (directories.size) {
        try { adoptLibrary(await api.refreshImported(session,[...directories])) }
        catch (error) { errors.push(`Files copied. Sync the destination folder to reload them. ${error instanceof Error ? error.message : String(error)}`) }
        setHealthReport(undefined)
      }
      setStatus(`Imported ${imported} of ${files.length} ${files.length===1?'file':'files'}.`)
      if (errors.length) setProblem(errors.join('\n'))
    })
  }

  function finishOrganization(result:Extract<OrganizationResult,{kind:'applied'}>) {
    setOrganizing(false)
    adoptLibrary(result.library)
    setHealthReport(undefined)
    setStatus(`${result.moved} ${result.moved===1?'track':'tracks'} organized.`)
    if (result.errors.length) setProblem(result.errors.join('\n'))
  }

  function showInfo(row:Track) {
    return run('Reading file information…',async()=>{
      const details = await api.info(session,row.name)
      if (details.sampleRate) setSampleRates(old=>({...old,[row.name]:details.sampleRate!}))
      setInfo(details)
      setStatus('')
    })
  }

  function openFolder(relative:string) {
    return run('Opening folder…',async()=>{
      await api.openFolder(session,relative)
      setStatus('')
    })
  }

  function findOther() {
    return run('Checking folders for non-MP3 files…',async()=>{
      const result = await api.findOther(session)
      setLibrary(result.library)
      setStatus(result.library.otherFolders.length+' folders with non-MP3 files · '+result.skipped+' folders skipped')
    })
  }

  const candidates = selected.filter(row=>convertible(row.name))
  function convertSelected() {
    const parts = candidates[0].name.split('/').slice(0,-1)
    while (parts.length && !candidates.every(row=>row.name.startsWith(parts.join('/')+'/'))) parts.pop()
    return showOther(parts.join('/'),'selected')
  }

  function showOther(relative:string,scope:'inventory'|'folder'|'selected'='inventory') {
    return run('Checking files…',async()=>{
      const files = await api.other(session,relative,scope,scope==='selected' ? candidates.map(row=>row.id!) : [])
      setOther({relative,scope,files})
      setStatus('')
    })
  }

  function previewAlbums(relative:string) {
    return run('Checking album folders…',async()=>{
      setPlan(await api.albums(session,relative))
      setStatus('')
    })
  }

  function moveAlbums(moves:AlbumMove[]) {
    if (!plan) return
    setPlan(null)
    return run('Moving tracks… Keep your drive connected.',async()=>{
      const result = await api.moveAlbums(session,plan.relative,moves)
      setLibrary(result.library)
      const valid = new Set(result.library.rows.map(row=>row.id))
      change({ids:ids.filter(id=>valid.has(id))})
      setStatus(result.moved+' tracks moved.')
      if (result.errors.length) setProblem([result.moved+' moved.',...result.errors].join('\n'))
    })
  }

  const [reviewTitles,setReviewTitles] = useState(false)

  function loadCleanupFolder(dir:string) {
    return run('Loading folder…',async()=>{
      let current=library
      let relative=''
      for (const part of dir.split('/')) {
        relative=relative ? relative+'/'+part : part
        if (current.loaded.includes(relative)) continue
        const result=await api.folder(session,relative,true)
        current={...result,rows:current.rows.concat(result.rows)}
        setLibrary(current)
      }
      setStatus('')
    })
  }

  function save(patch:Patch,fromNames=false,cleanupIds?:string[],reviewedIds?:string[]) {
    const ids=cleanupIds ?? reviewedIds ?? selection.ids.filter(id=>available.has(id))
    if (!ids.length || library.readOnly) return
    return run('Saving changes… Keep your drive connected.',async()=>{
      const result = await api.save(session,ids,patch,fromNames)
      const byId = new Map(result.results.map(item=>[item.id,item]))
      const errors:string[] = []
      const updated = rows.map(row=>{
        const item = row.id && byId.get(row.id)
        if (!item) return row
        if (item.error) {
          if (!result.batchReadOnly || item.error !== result.warning) errors.push(row.name+' — '+item.error)
          return row
        }
        return {...row,...(fromNames ? {title:filenameTitle(row.name)} : patch),
          titleMissing:!item.unchanged && (fromNames || patch.title) ? false : row.titleMissing,genres:item.genres}
      })
      setLibrary({...library,readOnly:!!result.batchReadOnly,rows:updated,updatedFolders:result.updatedFolders,suggestions:result.suggestions})
      const failed = ids.filter(id=>byId.get(id)?.error)
      const titles = {...selection.titles}
      if (patch.title || fromNames) {
        for (const item of result.results) if (!item.error) delete titles[item.id]
      }
      if (!cleanupIds) change({ids:failed,titles,draft:fromNames || failed.length ? selection.draft : {}})
      const unchanged = result.results.filter(item=>item.unchanged).length
      const count = ids.length-failed.length-unchanged
      const summary = [count+' saved.',unchanged && unchanged+' unchanged.',
        failed.length && failed.length+' failed.'].filter(Boolean).join(' ')
      if (errors.length || result.warning) {
        setStatus('')
        setProblem([summary,result.warning,...errors].filter(Boolean).join('\n'))
      } else {
        setStatus(summary)
      }
    })
  }

  async function saveDiscovery(edits:DiscoveryEdit[]) {
    const result=await api.saveDiscovery(session,edits)
    const saved=new Set(result.results.filter(item=>!item.error && !item.unchanged).map(item=>item.id))
    const patches=new Map(edits.filter(edit=>saved.has(edit.id)).map(({id,patch})=>[id,patch]))
    setLibrary(current=>current.session!==session ? current : {...current,readOnly:!!result.batchReadOnly,
      rows:current.rows.map(row=>{
        const patch=row.id ? patches.get(row.id) : undefined
        return patch ? {...row,...patch,titleMissing:patch.title ? false : row.titleMissing} : row
      }),
      updatedFolders:result.updatedFolders,suggestions:result.suggestions})
    setSelection(current=>{
      const titles={...current.titles}
      for (const [id,patch] of patches) if (patch.title) delete titles[id]
      return {...current,titles}
    })
    return result
  }

  function removeTrack() {
    const id = deleting?.id
    setDeleting(null)
    if (!id || library.readOnly) return
    return run('Deleting track…',async()=>{
      const result = await api.deleteTrack(session,id)
      setLibrary({...library,playlists:library.playlists.map(list=>({...list,paths:list.paths.filter(name=>name!==deleting?.name)})),rows:rows.filter(row=>row.id!==id),suggestions:result.suggestions ?? suggestions})
      const titles = {...selection.titles}
      delete titles[id]
      change({ids:ids.filter(key=>key!==id),titles})
      playback.current?.remove(id,deleting?.name)
      setStatus('Track deleted.')
      if (result.warning) setProblem(result.warning)
    })
  }

  return <main onDragOver={event=>{if (event.dataTransfer.types.includes('Files')) event.preventDefault()}}
    onDrop={event=>{if (event.dataTransfer.types.includes('Files')) event.preventDefault()}}>
      <PlaybackBoundary session={session} workspace={tab}>
      <AppShell active={tab} root={root} knownRoots={knownRoots} readOnly={library.readOnly} busy={busy} session={session}
        playback={<Player session={session} key={session} rows={tab==='library' ? visible : []}
          startId={ids.length===1 ? ids[0] : undefined} report={setProblem} actions={playback} sampleRates={sampleRates}/>}
        search={tab==='library' && session ? <input type="search" id="search" aria-label="Search loaded tracks"
          placeholder="Search loaded tracks" value={selection.search} disabled={busy}
          onChange={event=>change({search:event.currentTarget.value})}/> : undefined}
        breadcrumb={tab==='library' ? selectedFolder : undefined} choose={()=>open(false)}
        actions={{
          library:()=>setTab('library'),lists:openPlaylists,cleanup:()=>{setStatus('');setTab('cleanup')},
          collections:()=>setTab('collections'),analysis:()=>setTab('analysis'),
          duplicates:()=>setTab('duplicates'),
          health:()=>setTab('health'),usb:()=>setTab('usb')
        }}>
        {visited.includes('usb') && <div className="workspace-page" hidden={tab!=='usb'}>
          <UsbGuide root={root} readOnly={library.readOnly} knownRoots={knownRoots}
            reconnect={path=>open(true,path)} library={()=>setTab('library')}
            playlists={session ? openPlaylists : undefined} collections={()=>setTab('collections')}/>
        </div>}
        {session && visited.includes('cleanup') && <div className="workspace-page" hidden={tab!=='cleanup'}>
          <TagCleanup key={session} library={library} open={loadCleanupFolder}
            save={async(ids,patch)=>{await save(patch,false,ids)}} saveDiscovery={saveDiscovery} status={status} report={setProblem}
            play={tracks=>playback.current?.play(tracks)}/>
        </div>}
        {visited.includes('collections') && <div className="workspace-page" hidden={tab!=='collections'}>
          <Collections active={root} report={setProblem} onLists={(path,playlists)=>{
            setLibrary(old=>old.root===path ? {...old,playlists} : old)
            if (path===root) {setPlaylistId(undefined);setPlaylistRows([])}
          }}/>
        </div>}
        {session && visited.includes('analysis') && <div className="workspace-page" hidden={tab!=='analysis'}>
          <AudioAnalysis key={session} session={session} visible={tab==='analysis'} changed={adoptLibrary} openHealth={()=>setTab('health')}/>
        </div>}
        {session && visited.includes('duplicates') && <div className="workspace-page" hidden={tab!=='duplicates'}>
          <DuplicateManager key={session} session={session} target={duplicateTarget}
            health={()=>setTab('health')} report={setProblem} visible={tab==='duplicates'}
            removed={path=>{
              const prefix=root.replace(/[/\\]$/,'')+(/^[A-Za-z]:/.test(root) ? '\\' : '/')
              if (path.startsWith(prefix)) playback.current?.remove(undefined,path.slice(prefix.length).replaceAll('\\','/'))
            }} changed={data=>{
              adoptLibrary(data)
              setHealthReport(undefined)
            }}/>
        </div>}
        {session && visited.includes('lists') && <div className="workspace-page" hidden={tab!=='lists'}>
          <Playlists key={session} session={session} loaded={rows} lists={library.playlists} activeId={playlistId} tracks={playlistRows}
            send={playlist} report={setProblem} play={(tracks,id)=>playback.current?.play(tracks,id)}/>
        </div>}
        {visited.includes('health') && <div className="workspace-page" hidden={tab!=='health'}>
          <HealthDialog key={session} duplicates={session ? group=>{
            setDuplicateTarget(group ? {group,updated:healthReport?.updatedAt} : undefined)
            setTab('duplicates')
          } : undefined} session={session} root={root} active={tab==='health'} report={healthReport} setReport={setHealthReport} changed={adoptLibrary}/>
        </div>}
        <div className="workspace" hidden={tab!=='library'}>
          {library.readOnly && <small role="alert"><strong>Read-only drive.</strong> Saving disabled. See USB management for help.</small>}
          {tab==='library' && session && !library.readOnly && <TrackImport key={JSON.stringify([session,selectedFolder])}
            folder={selectedFolder} disabled={busy} submit={importTracks}/>}
          <div className="track-tools">
            <Filters rows={rows} count={visible.length} value={selection} change={change}/>
            <div className="selection-tools">
            <div className="library-view-switch" role="group" aria-label="Library display">
              <button type="button" aria-pressed={libraryView==='tracks'} onClick={()=>setLibraryView('tracks')}>Tracks</button>
              <button type="button" aria-pressed={libraryView==='artwork'} onClick={()=>setLibraryView('artwork')}>Album artwork</button>
            </div>
            {!!selected.length && <div className="selection-tools" role="group" aria-label="Checked track actions">
              <span>{selected.length} checked</span>
            {candidates.length>0 && <button disabled={library.readOnly} title="Convert selected non-MP3 tracks to 320 kbps MP3"
              onClick={convertSelected}>To MP3 ({candidates.length})</button>}
            <button disabled={!selected.length || library.readOnly || unsupportedTags} onClick={()=>setReviewTitles(true)}>Titles from filenames</button>
            <button disabled={!selected.length || library.readOnly} onClick={()=>setOrganizing(true)}>Organize files and folders</button>
            <button disabled={!selected.length} onClick={e=>setPicker({tracks:selected,anchor:e.currentTarget})}>+ Playlist</button>
            <button className="delete-track" disabled={ids.length!==1 || library.readOnly}
              title="Select one track to delete it from the drive" onClick={()=>setDeleting(selected[0])}>Delete track</button>
            </div>}
            </div>
          </div>
          <SplitWorkspace context={<FolderTree openFolder={openFolder} convert={library.readOnly ? undefined : relative=>showOther(relative,'folder')} otherFolders={library.otherFolders} showOther={showOther} findOther={findOther} updatedFolders={library.updatedFolders} root={tree} loaded={loaded} branch={selection.branch}
              select={branch=>change({branch})} toggle={toggle} sync={sync} organize={library.readOnly ? undefined : previewAlbums}/>} inspector={<>
            {inspectedTrack && <div className="inspected-track">
              <strong>{inspectedTrack.title || filenameTitle(inspectedTrack.name)}</strong>
              <small>{inspectedTrack.name}</small>
              <button type="button" onClick={()=>showInfo(inspectedTrack)}>File information</button>
            </div>}
            <TagEditor readOnly={library.readOnly || unsupportedTags} rows={selected.length ? selected : visible} count={ids.length} draft={selection.draft} suggestions={suggestions}
            titleDraft={ids.length===1 ? selection.titles[ids[0]] : undefined}
            editTitle={title=>change({titles:{...selection.titles,[ids[0]]:title}})}
            change={draft=>change({draft})} save={patch=>reviewTags({session,rows:selected,patch})}/>
          <small className="editor-note" role="status">{status || (unsupportedTags ? 'Tag editing is available for MP3 and FLAC only. Select those formats to edit.' :
            (selected.length ? selected : visible).some(row=>row.legacy)
            ? 'ID3v1 · 30 bytes per text field · Standard genres · Windows-1251 for Cyrillic'
            : 'Only edited fields are saved. Blank fields stay unchanged. No backups are created.')}</small>
          </>}>
            {!session ? <section className="library-empty" aria-label="Library status">
              <p>{busy ? 'Restoring library…' : knownRoots.length ? 'Reconnect a saved drive or choose another folder.' : 'Choose a folder or mounted USB drive to browse music.'}</p>
            </section> : <>
            {libraryView==='artwork' && <AlbumArtworkGrid rows={visible} open={(folder,album)=>{
              const branch = folder ? folder.split('/').map(name=>JSON.stringify(['folder',name])) : []
              change({branch,album:album || '',ids:[]})
              setLibraryView('tracks')
            }}/>}
            {libraryView==='tracks' && <TrackTable showInfo={showInfo} tryFix={row=>tryFix(row)} rows={visible} ids={ids}
              empty={rows.length && (selection.search || selection.artist || selection.album || selection.genre || selection.missing)
                ? 'No loaded tracks match these filters.' : loaded.includes(selectedFolder) ? 'No tracks in this folder.' : 'Choose a folder to load tracks.'}
              select={ids=>change({ids})}
              addToPlaylist={(tracks,anchor)=>setPicker({tracks,anchor})}
              readOnly={library.readOnly} remove={setDeleting} inspect={row=>setInspected(row.name)} play={row=>playback.current?.play(visible,row.id)}
              useTitle={(id,title)=>change({ids:[id],titles:{...selection.titles,[id]:title}})}/>}
            </>}
          </SplitWorkspace>
        </div>
      </AppShell>
      </PlaybackBoundary>
    {repair && <dialog className="error-dialog title-review" ref={el=>{if (el && !el.open) el.showModal()}}
      onCancel={()=>setRepair(null)} aria-labelledby="repair-heading">
      <h2 id="repair-heading">Try fix</h2>
      <strong style={{overflowWrap:'anywhere'}}>{repair.name}</strong>
      <div>{repair.error || (repair.repairHint==='padding'
        ? 'Empty space or a second empty ID3 tag separates the metadata from the audio. Include this space in the main tag as padding? The audio stays in place and existing tag values are preserved.'
        : 'An empty Helium2 play counter blocks some tag readers. Remove its invalid header and keep the other tags and audio in place?')}</div>
      {!repair.error && <small>{library.readOnly ? 'Read-only drive. Reconnect with write access to repair.' :
        'This writes directly to the MP3 without a backup. Keep the drive connected.'}</small>}
      <div className="delete-actions">
        <button autoFocus onClick={()=>setRepair(null)}>{repair.error || library.readOnly ? 'OK' : 'Cancel'}</button>
        {!repair.error && !library.readOnly && <button onClick={()=>tryFix(repair,true)}>Repair tag</button>}
      </div>
    </dialog>}
    {tagReview && <ReviewDialog title={'Update '+tagReview.rows.length+(tagReview.rows.length===1 ? ' track?' : ' tracks?')} close={()=>reviewTags(undefined)}
      action="Save tags" confirm={()=>{
        reviewTags(undefined)
        if (!library.readOnly && tagReview.session===session) {
          const targets=tagReview.rows.flatMap(row=>row.id && available.has(row.id) ? [row.id] : [])
          if (targets.length===tagReview.rows.length) void save(tagReview.patch,false,undefined,targets)
          else setProblem('The selected tracks changed. Review the update again.')
        }
      }}>
      <strong>{root}</strong>
      {tagReview.rows.map(row=><div className="tag-review-row" key={row.name}>
        <strong>{row.name}</strong>
        {(Object.keys(tagReview.patch) as (keyof Patch)[]).filter(key=>row[key]!==tagReview.patch[key]).map(key=>
          <small key={key}>{key} · {row[key] || 'Missing'} → {tagReview.patch[key]}</small>)}
      </div>)}
      <small>This updates the files directly. No backup will be created. Keep the drive connected.</small>
    </ReviewDialog>}
    {reviewTitles && <TitleDialog rows={selected} cancel={()=>setReviewTitles(false)}
      apply={()=>{setReviewTitles(false); save({},true)}}/>}
    {picker && <PlaylistPicker picker={picker} lists={library.playlists} close={()=>setPicker(null)} send={playlist}/>}
    {other && <ConversionDialog scope={other.scope} session={session} folder={[root,other.relative].filter(Boolean).join('/')}
      files={other.files} readOnly={library.readOnly} close={refresh=>{
        setOther(null)
        if (refresh) sync(other.relative)
      }}/>}
    {plan && <AlbumDialog plan={plan} root={root} cancel={()=>setPlan(null)} confirm={moveAlbums}/>}
    {organizing && <OrganizationDialog session={session} root={root} ids={ids}
      cancel={()=>setOrganizing(false)} complete={finishOrganization}/>}
    {deleting && <DeleteDialog path={root.replace(/\/$/,'')+'/'+deleting.name}
      playlists={library.playlists.filter(list=>!list.smart && list.paths.includes(deleting.name)).map(list=>list.name)}
      cancel={()=>setDeleting(null)} confirm={removeTrack}/>}
    {info && <FileInfoDialog info={info} close={()=>setInfo(null)}/>}
    {!!knownRoots.length && !session && !dismissedRoots && <LibraryPicker roots={knownRoots} busy={busy}
      choose={path=>open(path!==undefined,path)} close={()=>dismissRoots(true)}/>}
    {problem && <ErrorDialog message={problem} dismiss={()=>setProblem('')}/>}
  </main>
}
