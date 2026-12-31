import { useEffect, useMemo, useRef, useState } from 'react'
import { hasLegacyMp3Tags } from '../audio-analysis'
import type { LibraryView } from '../model'
import { api, type TagMigrationEncoding, type TagMigrationList, type TagMigrationPreview, type TagMigrationResult } from './api'

const pageSize = 100
const encodingLabel:Record<TagMigrationEncoding,string> = {
  unicode:'16-bit Unicode with BOM',
  latin1:'ISO-8859-1 (Latin-1)'
}
const resultLabel = {ready:'Ready', saved:'Migrated', restored:'Restored', skipped:'Skipped'}

export function TagMigration({session,close,changed,initialPath,openHealth}:{
  session:string,close:()=>void,changed:(library:LibraryView)=>void,initialPath?:string,openHealth?:()=>void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [list,setList] = useState<TagMigrationList>()
  const [selected,setSelected] = useState(new Set<string>())
  const [search,setSearch] = useState(initialPath ?? '')
  const [version,setVersion] = useState(initialPath ? 'legacy' : '')
  const [limit,setLimit] = useState(pageSize)
  const [encoding,setEncoding] = useState<TagMigrationEncoding>('unicode')
  const [plan,setPlan] = useState<TagMigrationPreview>()
  const [result,setResult] = useState<TagMigrationResult>()
  const [confirmUndo,setConfirmUndo] = useState(false)
  const [busy,setBusy] = useState('Loading indexed MP3 tracks…')
  const [error,setError] = useState('')

  function loadList() {
    return api.tagMigrationList(session,initialPath).then(next=>setList(next))
  }
  useEffect(()=>{
    dialog.current?.showModal()
    void run('Loading indexed MP3 tracks…',async()=>{
      const next = await api.tagMigrationList(session,initialPath)
      setList(next)
      if (initialPath && next.tracks.some(track=>track.path===initialPath && hasLegacyMp3Tags(track.versions)))
        setSelected(new Set([initialPath]))
    })
  },[session])

  async function run(message:string,task:()=>Promise<void>) {
    setBusy(message)
    setError('')
    try { await task() }
    catch (problem) { setError(problem instanceof Error ? problem.message : String(problem)) }
    finally { setBusy('') }
  }

  const versions = useMemo(()=>[...new Set(list?.tracks.flatMap(track=>track.versions) ?? [])].sort(),[list])
  const query = search.trim().toLocaleLowerCase()
  const matching = useMemo(()=>list?.tracks.filter(track=>{
    if (!track.path.toLocaleLowerCase().includes(query)) return false
    if (version==='legacy') return hasLegacyMp3Tags(track.versions)
    if (version==='id3v1-only') return track.versions.length===1 && track.versions[0]==='ID3v1'
    return !version || track.versions.includes(version)
  }) ?? [],[list,query,version])
  const visible = matching.slice(0,limit)
  const remaining = (list?.maxBatchSize ?? 0)-selected.size
  const available = visible.filter(track=>!selected.has(track.path)).slice(0,remaining)
  const ready = plan?.tracks.filter(track=>track.status==='ready').length ?? 0
  const outcome = result?.tracks ?? plan?.tracks
  const picking = !plan && !result && !confirmUndo

  function toggle(path:string,checked:boolean) {
    const next = new Set(selected)
    if (checked) next.add(path)
    else next.delete(path)
    setSelected(next)
  }

  function preview() {
    void run('Checking selected tags…',async ()=>{
      setPlan(await api.tagMigrationPreview(session,[...selected],encoding))
    })
  }

  function apply() {
    if (!plan) return
    void run('Migrating tags… Keep the drive connected.',async ()=>{
      const applied = await api.tagMigrationApply(session,plan.token)
      setPlan(undefined)
      setSelected(new Set())
      setResult(applied)
      if (applied.library) changed(applied.library)
      await loadList()
    })
  }

  function undo() {
    void run('Restoring tags… Keep the drive connected.',async ()=>{
      const restored = await api.tagMigrationUndo(session)
      setConfirmUndo(false)
      setResult(restored)
      if (restored.library) changed(restored.library)
      await loadList()
    })
  }

  return <dialog ref={dialog} className="error-dialog album-dialog tag-migration" aria-labelledby="tag-migration-title"
    onCancel={event=>{
      event.preventDefault()
      event.stopPropagation()
      if (!busy) close()
    }}>
    <h2 id="tag-migration-title">Migrate MP3 tags</h2>
    <div className="album-list">
      {picking && list && <div className="tag-migration-picker">
        {initialPath && !list.tracks.some(track=>track.path===initialPath) && <p role="status">
          Scan the current library in Library health to make this track available for migration.
          {openHealth && <> <button onClick={openHealth}>Open Library health</button></>}
        </p>}
        {list.readOnly && <p role="status">This library is read-only. You can preview changes and apply them after reconnecting with write access.</p>}
        <div className="health-options">
          <label>Find tracks <input type="search" value={search} disabled={!!busy} onChange={event=>{
            setSearch(event.target.value)
            setLimit(pageSize)
          }}/></label>
          <label>Existing version <select value={version} disabled={!!busy} onChange={event=>{
            setVersion(event.target.value)
            setLimit(pageSize)
          }}>
            <option value="">All versions</option>
            <option value="legacy">Legacy MP3 tags</option>
            {versions.map(value=><option key={value}>{value}</option>)}
            {versions.includes('ID3v1') && <option value="id3v1-only">ID3v1 only</option>}
          </select></label>
        </div>
        <label>ID3v2.3 text encoding <select value={encoding} disabled={!!busy}
          onChange={event=>setEncoding(event.target.value as TagMigrationEncoding)}>
          <option value="unicode">{encodingLabel.unicode}</option>
          <option value="latin1">{encodingLabel.latin1}</option>
        </select></label>
        <div className="health-options">
          <small aria-live="polite">{selected.size} selected · Up to {list.maxBatchSize} per batch</small>
          {!!selected.size && <button disabled={!!busy} onClick={()=>setSelected(new Set())}>Clear selection</button>}
          {!!available.length && <button disabled={!!busy} onClick={()=>
            setSelected(new Set([...selected,...available.map(track=>track.path)]))}>Select {available.length} shown</button>}
        </div>
        {visible.length ? <div className="health-list">
          <table aria-label="Indexed MP3 tracks">
            <thead><tr><th>Track</th><th>Existing version</th></tr></thead>
            <tbody>{visible.map(track=><tr key={track.path}>
              <td><label><input type="checkbox" checked={selected.has(track.path)}
                disabled={!!busy || (!remaining && !selected.has(track.path))}
                onChange={event=>toggle(track.path,event.target.checked)}/> {track.path}</label></td>
              <td>{track.versions.join(' · ')}</td>
            </tr>)}</tbody>
          </table>
        </div> : <p>{list.tracks.length ? 'No tracks match these filters.' : 'No indexed MP3s with readable ID3 tags in this library.'}</p>}
        {limit<matching.length && <button disabled={!!busy} onClick={()=>setLimit(limit+pageSize)}>Show more</button>}
      </div>}
      {plan && <p>{ready} ready · {plan.tracks.length-ready} skipped · Target ID3v2.3, {encodingLabel[encoding]}</p>}
      {confirmUndo && <p>Restore the original tags from the last migration batch. Tracks changed since migration will stay as they are.</p>}
      {result && <p role="status">{result.tracks.filter(track=>track.status==='saved').length} migrated · {result.tracks.filter(track=>track.status==='restored').length} restored · {result.tracks.filter(track=>track.status==='skipped').length} skipped</p>}
      {result?.warning && <p role="alert">{result.warning}</p>}
      {outcome && <div className="health-list">
        <table aria-label={plan ? 'Migration preview' : 'Migration results'}>
          <thead><tr><th>Track</th><th>Outcome</th></tr></thead>
          <tbody>{outcome.map(track=><tr key={track.path}>
            <td>{track.path}{'versions' in track && !!track.versions.length && <small>{track.versions.join(' · ')}</small>}</td>
            <td><strong>{resultLabel[track.status]}</strong>{track.message && <small>{track.message}</small>}</td>
          </tr>)}</tbody>
        </table>
      </div>}
      {error && <p role="alert">{error}</p>}
    </div>
    {busy && <div role="status">{busy}</div>}
    <div className="delete-actions">
      <button disabled={!!busy} onClick={close}>Close</button>
      {!list && !busy && <button onClick={()=>void run('Loading indexed MP3 tracks…',loadList)}>Retry</button>}
      {picking && list?.canUndo && <button disabled={!!busy || list.readOnly} onClick={()=>setConfirmUndo(true)}>Undo last migration</button>}
      {picking && list && <button disabled={!!busy || !selected.size} onClick={preview}>Preview migration</button>}
      {plan && <button disabled={!!busy} onClick={()=>{setPlan(undefined);setError('')}}>Change selection</button>}
      {plan && <button disabled={!!busy || !ready || list?.readOnly} onClick={apply}>Migrate {ready} {ready===1 ? 'track' : 'tracks'}</button>}
      {confirmUndo && <button disabled={!!busy} onClick={()=>{setConfirmUndo(false);setError('')}}>Back</button>}
      {confirmUndo && <button disabled={!!busy || list?.readOnly} onClick={undo}>Restore original tags</button>}
      {result && <button disabled={!!busy} onClick={()=>{setResult(undefined);setError('')}}>Back to tracks</button>}
    </div>
  </dialog>
}
