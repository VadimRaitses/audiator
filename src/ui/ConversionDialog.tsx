import { audioMime } from '../formats'
import { useEffect, useRef, useState } from 'react'
import type { OtherFile } from '../model'
import { api } from './api'

interface Props {
  scope?:'inventory'|'folder'|'selected'
  session:string
  folder:string
  files:OtherFile[]
  readOnly:boolean
  close:(refresh:boolean)=>void
}

export function ConversionDialog({scope='inventory',session,folder,files,readOnly,close}:Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const eligible = files.filter(file=>file.id)
  const [chosen,setChosen] = useState(()=>new Set(eligible.filter(file=>scope!=='inventory' || !audioMime(file.name)).map(file=>file.id!)))
  const [replace,setReplace] = useState(false)
  const [running,setRunning] = useState(false)
  const [done,setDone] = useState(false)
  const [progress,setProgress] = useState('')
  const [results,setResults] = useState<Record<string,string>>({})
  useEffect(()=>{dialog.current?.showModal()},[])

  async function convert() {
    const selected = eligible.filter(file=>chosen.has(file.id!))
    if (replace && !confirm('Permanently delete each original after its MP3 passes verification?\n'+
      selected.length+' files in '+folder+'\nThis bypasses Trash. Audio quality, artwork and some tags may be lost.')) return
    setRunning(true)
    let converted = 0, removed = 0
    for (const [i,file] of selected.entries()) {
      setProgress('Converting '+(i+1)+' of '+selected.length+' · '+file.name)
      let status:string
      try {
        const result = await api.convert(session,file.id!,replace)
        converted++
        if (result.removed) removed++
        status = result.warning || (result.removed ? 'Verified · original removed' : 'Verified · original kept')
      } catch (error) {
        status = error instanceof Error ? error.message : String(error)
      }
      setResults(previous=>({...previous,[file.id!]:status}))
    }
    setProgress(converted+' converted · '+removed+' originals removed · '+(selected.length-converted)+' failed')
    setRunning(false)
    setDone(true)
  }

  return <dialog ref={dialog} className="error-dialog album-dialog conversion" aria-labelledby="convert-title"
    onCancel={e=>{e.preventDefault(); if (!running) close(done)}}>
    <h2 id="convert-title">{scope==='inventory' ? 'Non-MP3 files' : 'Convert to MP3 · 320 kbps'}</h2>
    {scope!=='inventory' && <small>{scope==='folder' ? 'This folder and all subfolders' : 'Selected tracks'} · Existing MP3s are skipped. New files go beside the originals.</small>}
    <div>{folder}<small>{files.length} files · {eligible.length} eligible for MP3 conversion</small></div>
    <div className="album-list">
      {!files.length && <p>No matching non-MP3 files found.</p>}
      {!readOnly && !done && eligible.length>0 && <label>
        <input type="checkbox" disabled={running} checked={chosen.size===eligible.length}
          onChange={e=>setChosen(new Set(e.target.checked ? eligible.map(file=>file.id!) : []))}/>
        Select all eligible audio
      </label>}
      {files.map(file=><div className="convert-file" key={file.name}>
        {file.id && !readOnly && !done && <input type="checkbox" aria-label={file.name} disabled={running}
          checked={chosen.has(file.id)} onChange={e=>{
            const next = new Set(chosen)
            if(e.target.checked) next.add(file.id!)
            else next.delete(file.id!)
            setChosen(next)
          }}/>}
        <div>{file.name}<small>{file.output ? '→ '+file.output : file.reason}</small>
          {file.id && results[file.id] && <small>{results[file.id]}</small>}
        </div>
      </div>)}
    </div>
    {readOnly ? <strong>This drive is read-only.</strong> : !done && eligible.length>0 && <div>
      <label><input type="checkbox" disabled={running} checked={replace}
        onChange={e=>setReplace(e.target.checked)}/> Replace originals after verification</label>
      <small>{scope==='inventory' && 'Library formats start unchecked. '}320 kbps MP3 · Lossy conversion. Converting cannot restore lost quality. Artwork and some tags may be lost. Keep this tab open and the drive connected.</small>
    </div>}
    <div role="status">{progress}</div>
    <div className="delete-actions">
      <button disabled={running} onClick={()=>close(done)}>{done?'Done':'Close'}</button>
      {!readOnly && !done && eligible.length>0 && <button disabled={running || !chosen.size}
        className={replace?'danger':''} onClick={convert}>{replace?'Replace':'Convert'} {chosen.size} {chosen.size===1?'file':'files'}</button>}
    </div>
  </dialog>
}
