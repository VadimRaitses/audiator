import { useEffect, useRef, useState } from 'react'
import { organizationDefaults, organizationFields, type OrganizationMode, type OrganizationResult } from '../organization'
import { api } from './api'

interface Props {
  session:string
  root:string
  ids:string[]
  cancel:()=>void
  complete:(result:Extract<OrganizationResult,{kind:'applied'}>)=>void
}

const preference = 'audiator.organization'
function readTemplates() {
  try {
    const saved = JSON.parse(localStorage.getItem(preference) || 'null')
    if (saved && Object.keys(organizationDefaults).every(key=>typeof saved[key]==='string')) {
      return saved as typeof organizationDefaults
    }
  } catch { /* Use defaults if storage is unavailable. */ }
  return organizationDefaults
}

export function OrganizationDialog({session,root,ids,cancel,complete}:Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(()=>{dialog.current?.showModal()},[])
  const [templates,setTemplates] = useState(readTemplates)
  const [mode,setMode] = useState<OrganizationMode>('files')
  const [plan,setPlan] = useState<Extract<OrganizationResult,{kind:'preview'}>>()
  const [chosen,setChosen] = useState(new Set<string>())
  const [busy,setBusy] = useState('')
  const [error,setError] = useState('')
  const folders = mode==='folders'
  const folderKey = folders ? 'albumTemplate' : 'folderTemplate'
  function edit(patch:Partial<typeof templates>) {
    setTemplates({...templates,...patch})
    setPlan(undefined)
    setError('')
  }
  async function submit() {
    setBusy(plan ? 'Moving files… Keep the drive connected.' : 'Checking paths…')
    setError('')
    try {
      const result = await api.organize(session,plan ? {kind:'apply',token:plan.token,ids:[...chosen]} :
        {kind:'preview',mode,ids,folderTemplate:templates[folderKey],fileTemplate:templates.fileTemplate})
      if (result.kind==='applied') return complete(result)
      try { localStorage.setItem(preference,JSON.stringify(templates)) } catch { /* Optional preference. */ }
      setPlan(result)
      setChosen(new Set(result.moves.map(move=>move.id)))
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : String(problem))
      setPlan(undefined)
    } finally { setBusy('') }
  }
  const label = folders ? 'folder' : 'file'
  return <dialog ref={dialog} aria-labelledby="organization-title" className="error-dialog album-dialog"
    onCancel={event=>{if (busy) event.preventDefault(); else cancel()}}>
    <h2 id="organization-title">Organize {ids.length} checked {ids.length===1 ? 'track' : 'tracks'}</h2>
    <div className="album-list">
      <label>Action <select value={mode} disabled={!!busy} onChange={event=>{
        setMode(event.target.value as OrganizationMode)
        edit({})
      }}>
        <option value="files">Move and rename files</option>
        <option value="folders">Rename album folders</option>
      </select></label>
      <p>{folders ? 'Check every track in each album folder. Artwork and other files move with the folder. Folders with links or subfolders stay in place.' :
        'Paths start at '+root+'. Separate folders with / or leave blank for the library root. Only checked audio files move.'}</p>
      <label>{folders ? 'New folder name' : 'Folder template'}
        <input style={{width:'100%'}} value={templates[folderKey]} disabled={!!busy}
          onChange={event=>edit({[folderKey]:event.target.value})}/>
      </label>
      {!folders && <label>Filename template
        <input style={{width:'100%'}} value={templates.fileTemplate} disabled={!!busy}
          onChange={event=>edit({fileTemplate:event.target.value})}/>
      </label>}
      <p>Uses saved tags. {organizationFields.filter(field=>!folders || field!=='Extension').map(field=>'{'+field+'}').join(' ')}
        {!folders && ' • Keep .{Extension} at the end. {Filename} keeps the original name without its extension.'}</p>
      {error && <p role="alert">{error}</p>}
      {plan && <>
        <strong>{plan.moves.length ? 'Review paths under '+root : 'No eligible moves.'}</strong>
        {plan.moves.map(move=><div key={move.id}>
          <label><input type="checkbox" disabled={!!busy} checked={chosen.has(move.id)} onChange={event=>{
            const next = new Set(chosen)
            if (event.target.checked) next.add(move.id)
            else next.delete(move.id)
            setChosen(next)
          }}/> {move.source} → {move.destination}</label>
          {move.contents && <details><summary>All {move.contents.length} files</summary>
            <ul>{move.contents.map(name=><li key={name}>{name}</li>)}</ul>
          </details>}
        </div>)}
        {!!plan.skipped.length && <details open={!plan.moves.length}>
          <summary>Staying in place ({plan.skipped.length})</summary>
          <ul>{plan.skipped.map(item=><li key={item.name}>{item.name} — {item.reason}</li>)}</ul>
        </details>}
      </>}
    </div>
    {busy && <div role="status">{busy}</div>}
    <div className="delete-actions">
      <button autoFocus disabled={!!busy} onClick={cancel}>Cancel</button>
      {plan && <button disabled={!!busy} onClick={()=>setPlan(undefined)}>Edit plan</button>}
      <button disabled={!!busy || (!!plan && !chosen.size)} onClick={submit}>
        {plan ? (folders ? 'Rename ' : 'Move ')+chosen.size+' '+label+(chosen.size===1 ? '' : 's') : 'Preview paths'}
      </button>
    </div>
  </dialog>
}
