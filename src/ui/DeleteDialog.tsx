import { useEffect, useRef } from 'react'

interface Props {
  path:string
  playlists?:string[]
  cancel:()=>void
  confirm:()=>void
}

export function DeleteDialog({path,playlists,cancel,confirm}:Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(()=>{dialog.current?.showModal()},[])
  return <dialog ref={dialog} className="error-dialog" onCancel={cancel}
    aria-labelledby="delete-title" aria-describedby="delete-path delete-warning">
    <h2 id="delete-title">Permanently delete this track?</h2>
    <strong id="delete-path">{path}</strong>
    <div id="delete-warning">The audio file will be removed from the drive immediately. It will skip Trash and cannot be restored in Audiator.</div>
    {!!playlists?.length && <div>Audiator playlists affected · {playlists.join(', ')}</div>}
    <div className="delete-actions">
      <button autoFocus onClick={cancel}>Cancel</button>
      <button className="danger" onClick={confirm}>Delete permanently</button>
    </div>
  </dialog>
}
