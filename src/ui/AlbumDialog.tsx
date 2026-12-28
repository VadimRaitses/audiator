import { useEffect, useRef, useState } from 'react'
import type { AlbumMove, AlbumPlan } from '../model'

interface Props {
  plan:AlbumPlan
  root:string
  cancel:()=>void
  confirm:(moves:AlbumMove[])=>void
}

export function AlbumDialog({plan,root,cancel,confirm}:Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(()=>{dialog.current?.showModal()},[])
  const groups = new Map<string,AlbumMove[]>()
  for (const move of plan.moves) {
    const folder = move.destination.slice(0,move.destination.lastIndexOf('/'))
    if (!groups.has(folder)) groups.set(folder,[])
    groups.get(folder)!.push(move)
  }
  const [chosen,setChosen] = useState(()=>new Set(groups.keys()))
  const selected = [...chosen].flatMap(key=>groups.get(key) || [])
  return <dialog ref={dialog} className="error-dialog album-dialog" onCancel={cancel} aria-labelledby="album-title">
    <h2 id="album-title">Organize by album</h2>
    <div>{[root,plan.relative].filter(Boolean).join('/')}<small>Only loose tracks in this folder will move. Uses saved album tags. Existing files are never replaced.</small></div>
    <div className="album-list">
      {[...groups].map(([folder,moves])=><div key={folder}>
        <label><input type="checkbox" checked={chosen.has(folder)} onChange={e=>{
          const next = new Set(chosen)
          if (e.target.checked) next.add(folder)
          else next.delete(folder)
          setChosen(next)
        }}/> {folder}/ ({moves.length})</label>
        <ul>{moves.map(move=><li key={move.id}>{move.source.split('/').pop()}</li>)}</ul>
      </div>)}
      {!!plan.skipped.length && <details>
        <summary>Staying in place ({plan.skipped.length})</summary>
        <ul>{plan.skipped.map(item=><li key={item.name}>{item.name.split('/').pop()} — {item.reason}</li>)}</ul>
      </details>}
      {!plan.moves.length && <p>No eligible tracks. Check album tags or sync the folder.</p>}
    </div>
    <div className="delete-actions">
      <button autoFocus onClick={cancel}>Cancel</button>
      <button disabled={!selected.length} onClick={()=>confirm(selected)}>Move {selected.length} {selected.length===1 ? 'track' : 'tracks'}</button>
    </div>
  </dialog>
}
