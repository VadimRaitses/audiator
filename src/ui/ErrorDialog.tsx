import { useEffect, useRef } from 'react'

export function ErrorDialog({message, dismiss}:{message:string, dismiss:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(()=>{
    dialog.current?.showModal()
  },[])

  return <dialog ref={dialog} className="error-dialog" role="alertdialog"
    aria-labelledby="error-title" aria-describedby="error-message" onClose={dismiss}>
    <h2 id="error-title">Audiator error</h2>
    <div id="error-message" tabIndex={0}>{message}</div>
    <form method="dialog"><button autoFocus>OK</button></form>
  </dialog>
}
