import { MusicLink } from './MusicLink'
import { editableTags } from '../formats'
import { filenameTitle } from '../filename-title'
export { filenameTitle }
import { fields, type Track } from '../model'

interface Props {
  rows:Track[]
  ids:string[]
  select:(ids:string[])=>void
  readOnly:boolean
  useTitle:(id:string,title:string)=>void
  showInfo:(track:Track)=>void
  tryFix:(track:Track)=>void
  remove:(track:Track)=>void
  addToPlaylist:(tracks:Track[],anchor:HTMLElement)=>void
}

export function TrackTable({rows,ids,select,readOnly,useTitle,remove,tryFix,showInfo,addToPlaylist}:Props) {
  const selected = new Set(ids)
  const available = rows.flatMap(row=>row.id ? [row.id] : [])
  const all = available.length > 0 && available.every(id=>selected.has(id))
  function toggle(id:string) {
    if (selected.has(id)) selected.delete(id)
    else selected.add(id)
    select([...selected])
  }
  return <section>
    <table>
      <thead><tr>
        <th><input type="checkbox" aria-label="Select visible tracks" checked={all}
          ref={el=>{if(el) el.indeterminate = !all && ids.length>0}}
          onChange={()=>select(all ? [] : available)}/></th>
        <th>Track / File</th><th>Artist</th><th>Album</th><th>Genre</th><th className="actions-cell" aria-label="Track actions"/>
      </tr></thead>
      <tbody>{rows.map(row=><tr key={row.name}>
        <td><input type="checkbox" aria-label={row.name} disabled={!row.id}
          checked={!!row.id && selected.has(row.id)} onChange={()=>row.id && toggle(row.id)}/></td>
        <td>{row.repairHint && <button className="repair-hint" onClick={()=>tryFix(row)}
          title={row.repairHint==='padding' ? 'Extra ID3 padding · Try fix' : 'Invalid play counter · Try fix'}
          aria-label={'Review tag repair for '+row.name}>⚠ Fix</button>}{row.title || row.error}<small>{row.name}</small></td>
        {fields.map(k=><td key={k}>{!row[k] ? '—' : k==='genre' ? row.genre :
          <MusicLink artist={row.artist} album={k==='album' ? row.album : undefined}/>}</td>)}
        <td className="actions-cell">
          <div className="row-actions">
            <button title="File information" aria-label={'File information: '+row.name} aria-haspopup="dialog"
              onClick={()=>showInfo(row)}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 5 2.2Q12 12.5 12 14M12 16v1"/>
              </svg>
            </button>
            {(!row.id || /\.mp3$/i.test(row.name)) && <button title="Try fix"  aria-label={'Try fix: '+row.name} onClick={()=>tryFix(row)}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M14 6a6 6 0 0 0-1 6L4 20l-2-2 8-9a6 6 0 0 1 8-7l-4 4 4 4 4-4a6 6 0 0 1-9 6"/>
              </svg>
            </button>}
            {row.id && <>
            <button title="Add to playlist" aria-label={'Add to playlist: '+row.name} aria-haspopup="dialog"
              onMouseEnter={e=>addToPlaylist([row],e.currentTarget)}
              onClick={e=>addToPlaylist([row],e.currentTarget)}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 5h16M3 10h10M3 15h7M17 13v8m-4-4h8"/>
              </svg>
            </button>
            <button disabled={readOnly || !editableTags(row.name)} title={'Use filename as title: '+filenameTitle(row.name)}
              aria-label={'Use filename as title for '+row.name}
              onClick={()=>useTitle(row.id!,filenameTitle(row.name))}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M14 3H5v18h14V8l-5-5Zm0 0v5h5M9 12h6m-3 0v6"/>
              </svg>
            </button>
            <button className="row-delete" disabled={readOnly} title="Delete track" aria-label={'Delete '+row.name}
              onClick={()=>remove(row)}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/>
              </svg>
            </button>
            </>}
          </div>
        </td>
      </tr>)}</tbody>
    </table>
    {!rows.length && <p id="empty">Choose a folder to load tracks, or clear filters.</p>}
  </section>
}
