import { useLayoutEffect, useRef, type ReactNode } from 'react'

export function ReviewDialog({title,children,close,confirm,action,danger=false}:{
  title:string,children:ReactNode,close:()=>void,confirm:()=>void,action:string,danger?:boolean
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)

  useLayoutEffect(()=>{
    const trigger = document.activeElement
    const modal = dialog.current
    if (modal && !modal.open) modal.showModal()
    cancel.current?.focus()
    return ()=>{
      modal?.close()
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus()
    }
  },[])

  return <dialog className="error-dialog review-dialog" aria-label={title} ref={dialog}
    onCancel={event=>{event.preventDefault();close()}}>
    <h2>{title}</h2>
    <div className="review-content">{children}</div>
    <div className="delete-actions">
      <button type="button" ref={cancel} onClick={close}>Cancel</button>
      <button type="button" className={danger ? 'danger' : undefined} onClick={confirm}>{action}</button>
    </div>
  </dialog>
}
