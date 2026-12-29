import { useEffect, useRef } from 'react'

interface Props {
  roots:string[]
  busy:boolean
  choose:(root?:string)=>void
  close:()=>void
}

export function LibraryPicker({roots,busy,choose,close}:Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(()=>{dialog.current?.showModal()},[])
  return <dialog ref={dialog} className="error-dialog library-picker" aria-labelledby="known-libraries" onCancel={close}>
    <h2 id="known-libraries">Known drives and folders</h2>
    <p>No saved library is available. Connect a drive to reopen it automatically, or select a path to retry.</p>
    <div className="library-paths">
      {roots.map(root=><button key={root} disabled={busy} onClick={()=>choose(root)}>{root}</button>)}
    </div>
    <div className="library-actions">
      <button disabled={busy} onClick={()=>choose()}>Choose another folder or drive</button>
      <button onClick={close}>Close</button>
    </div>
  </dialog>
}
