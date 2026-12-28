import { useEffect, useRef } from 'react'
import { filenameTitle } from '../filename-title'
import type { Track } from '../model'

export function TitleDialog({rows,cancel,apply}:{rows:Track[],cancel:()=>void,apply:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(()=>{dialog.current?.showModal()},[])
  const changes = rows.filter(row=>row.title!==filenameTitle(row.name))
  return <dialog ref={dialog} className="error-dialog title-review" onCancel={cancel} aria-labelledby="title-heading">
    <h2 id="title-heading">Titles from filenames</h2>
    <div>{changes.length} of {rows.length} selected titles will change. Filenames and other tags stay the same.
      Saving replaces title drafts for these tracks and writes directly to the audio files without backups.</div>
    <div className="title-changes">
      {changes.map(row=><div key={row.name}>
        <small>{row.name}</small>
        {row.title || 'Untitled'} → <strong>{filenameTitle(row.name)}</strong>
      </div>)}
    </div>
    <div className="delete-actions">
      <button autoFocus onClick={cancel}>Cancel</button>
      <button disabled={!changes.length} onClick={apply}>Save titles</button>
    </div>
  </dialog>
}
