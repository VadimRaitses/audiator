import { TreePanel, TreeRow } from './TreePanel'
import { GenreLookup, genreQuery } from './GenreLookup'
import { MetadataDiscovery } from './MetadataDiscovery'
import { genres, standardGenre } from '../genres'
import { fields as keys } from '../model'
import {useEffect,useMemo,useState} from 'react'
import type {DiscoveryEdit,LibraryView,Patch,SaveResult,Track} from '../model'
import {editableTags} from '../formats'
import {api} from './api'
import {compare} from './browse'

const genreOptions=[...new Set(genres)].sort(compare)
type Field=typeof keys[number]
const parent=(name:string)=>name.slice(0,Math.max(0,name.lastIndexOf('/')))
const label=(dir:string)=>dir.split('/').pop() || 'Library root'
const fold=(s:string)=>s.normalize().toLowerCase()
const editable=(r:Track)=>!!r.id && editableTags(r.name)
export function variants(rows:Track[],key:Field){
  const values=new Map<string,number>()
  for(const row of rows){
    const value=row[key]?.trim() ? row[key]! : ''
    values.set(value,(values.get(value)||0)+1)
  }
  return [...values].sort(([a,n],[b,m])=>m-n || compare(a,b))
}
interface Node {
  dir:string
  rows:Track[]
  children:Node[]
  issues:Field[]
  flagged:number
}
export function cleanupTree(library:LibraryView,index:Track[]){
  const nodes=new Map<string,Node>()
  function ensure(dir:string):Node {
    const found=nodes.get(dir)
    if(found) return found
    const node:Node={dir,rows:[],children:[],issues:[],flagged:0}
    nodes.set(dir,node)
    if(dir) ensure(parent(dir)).children.push(node)
    return node
  }
  const root=ensure('')
  const loaded=new Set(library.loaded)
  for(const [dir] of library.folders) ensure(dir)
  for(const t of index) if(!loaded.has(parent(t.name))) ensure(parent(t.name)).rows.push(t)
  for(const t of library.rows) ensure(parent(t.name)).rows.push(t)
  function count(node:Node):number {
    const rows=node.rows.filter(t=>!t.error && editableTags(t.name))
    node.issues=keys.filter(key=>{
      const values=variants(rows,key)
      return values.length>1 || values[0]?.[0]===''
    })
    node.children.sort((a,b)=>compare(label(a.dir),label(b.dir)))
    node.flagged=Number(!!node.issues.length)+node.children.reduce((n,child)=>n+count(child),0)
    return node.flagged
  }
  count(root)
  return {root,nodes}
}

export function cleanupChanges(rows:Track[],selected:Set<string>,draft:Patch){
  const patch:Patch={}
  for(const key of keys) if(draft[key]?.trim()) patch[key]=draft[key]!.trim()
  const legacy=rows.some(t=>editable(t) && selected.has(t.id!) && t.legacy)
  const standard=patch.genre && legacy ? standardGenre(patch.genre) : undefined
  const invalidGenre=legacy && !!patch.genre && !standard
  if(standard) patch.genre=standard
  const changed=rows.filter(t=>editable(t) && selected.has(t.id!) && keys.some(k=>patch[k] && patch[k]!==t[k]))
  return {patch,changed,legacy,invalidGenre}
}

interface Props {
  library:LibraryView
  open:(dir:string)=>Promise<void>
  save:(ids:string[],patch:Patch)=>Promise<void>
  saveDiscovery:(edits:DiscoveryEdit[])=>Promise<SaveResult>
  status:string
  report:(error:string)=>void
  play?:(rows:Track[])=>void
}

export function TagCleanup({library,open,save,saveDiscovery,status,report,play}:Props){
  const [lookup,showLookup]=useState(false)
  const [suggestion,suggest]=useState<{dir:string,value:string}>()
  const [index,setIndex]=useState<Track[]>([])
  const [dir,pick]=useState('')
  const [expanded,setExpanded]=useState(new Set<string>())
  const [query,search]=useState('')
  const [issuesOnly,filter]=useState(false)
  useEffect(()=>{
    let closed=false
    api.collections({kind:'read',root:library.root}).then(r=>{
      if(!closed) setIndex(r.rows || [])
    }).catch(e=>{if(!closed) report(e.message)})
    return ()=>{closed=true}
  },[library.root])
  const {root,nodes}=useMemo(()=>cleanupTree(library,index),[library,index])
  const active=nodes.get(dir) || root
  const loaded=library.loaded.includes(active.dir)
  const q=fold(query.trim())
  const matches=new Set<string>()
  for(const node of nodes.values()) {
    if(issuesOnly && !node.issues.length) continue
    if(q && !fold(node.dir).includes(q) && !node.rows.some(r=>fold([r.artist,r.album,r.genre,r.title].join(' ')).includes(q))) continue
    let path=node.dir
    while(!matches.has(path)){
      matches.add(path)
      if(!path) break
      path=parent(path)
    }
  }
  function branch(node:Node):React.ReactNode{
    if(!matches.has(node.dir)) return null
    const {dir,children,rows}=node
    const shown=children.filter(c=>matches.has(c.dir))
    const unfolded=!dir || expanded.has(dir) || !!q
    return <div key={dir} data-tree-branch="">
      {(dir || !!rows.length) && <TreeRow className="cleanup-node">
        {dir && !!shown.length && !q ? <button aria-expanded={unfolded} aria-label={'Toggle '+dir} onClick={()=>{
          const next=new Set(expanded)
          if(unfolded) next.delete(dir);else next.add(dir)
          setExpanded(next)
        }}>{unfolded?'▾':'▸'}</button> : <span/>}
        <button data-tree-choice="" title={dir || library.root} aria-current={active.dir===dir} onClick={async()=>{
          if(dir) setExpanded(old=>new Set(old).add(dir))
          if(!library.loaded.includes(dir)) await open(dir)
          pick(dir)
        }}>
          <span>{label(dir)}</span>
          {!!node.flagged && <b title="Folders to review">⚠ {node.flagged}</b>}
          <small>{rows.length || (library.loaded.includes(dir)?'':'…')}</small>
        </button>
      </TreeRow>}
      {unfolded && <div style={{paddingLeft:dir?18:0}}>{shown.map(branch)}</div>}
    </div>
  }
  return <div className="cleanup">
    <div className="cleanup-side">
      <strong>Tag cleanup · {root.flagged} folders to review</strong>
      <input type="search" placeholder="Folder, artist, album or genre" aria-label="Search folder review" value={query} onChange={e=>search(e.target.value)}/>
      <label><input type="checkbox" checked={issuesOnly} onChange={e=>filter(e.target.checked)}/> Only missing or mixed tags</label>
      <TreePanel className="cleanup-tree" aria-label="Folder review">{branch(root)}{!matches.size && <p>No matching folders.</p>}</TreePanel>
      <small>Based on loaded and indexed tracks. Index the drive in Collections for full coverage.</small>
    </div>
    <div className="cleanup-detail">
      <div className="folder-review-heading">
        <strong title={active.dir || library.root}>{active.dir || library.root}</strong>
        <button disabled={!loaded || !active.rows.some(row=>row.id)} onClick={()=>play?.(active.rows)}>Play folder</button>
      </div>
      {status && <small role="status">{status}</small>}
      {!loaded ? <p>Open this folder to load its current tags.</p> :
        !active.rows.length ? <>
          <p>Choose a folder containing music. Changes apply only to tracks directly inside that folder.</p>
          <div className="dup-tools"><button onClick={()=>showLookup(true)}>Suggest genre online</button></div>
          {suggestion?.dir===dir && <small>Suggested genre · {suggestion.value}. Open an album below this folder to use it.</small>}
          {lookup && <GenreLookup session={library.session} initial={genreQuery(dir || library.root,[],{},true)}
            legacy={false} close={()=>showLookup(false)} choose={value=>{suggest({dir,value});showLookup(false)}}/>}
        </> :
        <FolderEditor key={active.dir} node={active} library={library} save={save} saveDiscovery={saveDiscovery}
          suggestion={suggestion && (!suggestion.dir || dir.startsWith(suggestion.dir+'/')) ? suggestion.value : undefined}/>}
    </div>
  </div>
}

function FolderEditor({node,library,save,saveDiscovery,suggestion}:{node:Node,suggestion?:string}&Pick<Props,'library'|'save'|'saveDiscovery'>){
  const [lookup,showLookup]=useState(false)
  const [discovery,showDiscovery]=useState(false)
  const {dir,rows}=node
  const [selected,select]=useState(()=>new Set(rows.filter(editable).map(r=>r.id!)))
  const [draft,setDraft]=useState<Patch>({})
  const [review,preview]=useState(false)
  const {changed,patch,legacy,invalidGenre}=cleanupChanges(rows,selected,draft)
  const writable=rows.filter(editable)
  const discoverable=rows.filter((row):row is Track & {id:string}=>!!row.id && !row.error && editableTags(row.name))
  const set=(key:Field,value:string)=>setDraft(old=>({...old,[key]:value}))
  const options={genre:'',artist:parent(dir)?label(parent(dir)):'',album:dir?label(dir):''}
  return <>
    <div className="cleanup-review-work">
      <div className="cleanup-rows">
            <div className="dup-tools">
      <label><input type="checkbox" disabled={!writable.length} checked={!!writable.length && writable.length===selected.size}
        onChange={e=>select(new Set(e.target.checked?writable.map(t=>t.id!):[]))}/> {selected.size} of {rows.length} selected</label>
      <button onClick={()=>select(new Set(writable.filter(t=>keys.some(k=>!t[k]?.trim())).map(t=>t.id!)))}>Select missing tags</button>

          </div>
    <div className="cleanup-table"><table><thead><tr><th/><th>Track</th><th>Artist</th><th>Album</th><th>Genre</th></tr></thead>
      <tbody>{rows.map(t=><tr key={t.name}>
        <td><input type="checkbox" aria-label={t.name} disabled={!editable(t)} checked={!!t.id && selected.has(t.id)} onChange={()=>{
          const next=new Set(selected)
          if(next.has(t.id!)) next.delete(t.id!);else next.add(t.id!)
          select(next)
        }}/></td>
        <td>{t.title || t.name.split('/').pop()}<small>{t.error || (!editable(t)?'View only':t.name.split('/').pop())}</small></td>
        {keys.map(key=><td key={key}>{t[key] || <b>Missing</b>}
          {t.id && selected.has(t.id) && patch[key] && patch[key]!==t[key] && <small>→ {patch[key]}</small>}</td>)}
      </tr>)}</tbody>
    </table></div>

      </div>
      <aside className="cleanup-inspector" aria-label="Batch tag editor">
        <strong>Batch tag editor</strong>
        {!!discoverable.length && <button onClick={()=>showDiscovery(true)}>Discover metadata</button>}
    <div className="cleanup-fields">
      {keys.map(key=><div key={key}>
        <label>{key[0].toUpperCase()+key.slice(1)}{node.issues.includes(key) && <b> · Review</b>}
          {key==='genre' && legacy ? <select disabled={library.readOnly} value={patch.genre || ''} aria-invalid={invalidGenre} onChange={e=>set(key,e.target.value)}>
            <option value="">Keep current</option>
            {invalidGenre && <option disabled value={patch.genre}>{patch.genre} (unsupported)</option>}
            {genreOptions.map(value=><option key={value}>{value}</option>)}
          </select> : <input disabled={library.readOnly} maxLength={500} placeholder="Keep current" list={'cleanup-'+key}
            value={draft[key] || ''} onChange={e=>set(key,e.target.value)}/>}
        </label>
        {key==='genre' && invalidGenre && <small role="alert">ID3v1 requires a listed genre or Keep current.</small>}
        <datalist id={'cleanup-'+key}>{library.suggestions[key].map(value=><option key={value} value={value}/>)}</datalist>
        <div className="cleanup-values">
          {key==='genre' && <button onClick={()=>showLookup(true)}>Suggest genre online</button>}
          {key==='genre' && suggestion && <button disabled={library.readOnly || (legacy && !standardGenre(suggestion))}
            onClick={()=>set(key,suggestion)}>Artist suggestion · {suggestion}</button>}
          {options[key] && <button disabled={library.readOnly} onClick={()=>set(key,options[key])}>From folder · {options[key]}</button>}
          {variants(writable,key).map(([value,n])=><button key={value} disabled={library.readOnly}
            title={value?'Use this '+key:'Select tracks missing '+key}
            onClick={()=>value ? set(key,value) : select(new Set(writable.filter(t=>!t[key]?.trim()).map(t=>t.id!)))}>
            {value || 'Select missing'} ({n})</button>)}
        </div>
      </div>)}
    </div>

        <div className="dup-tools">
          <button onClick={()=>setDraft({})}>Reset fields</button>
          <button disabled={library.readOnly || invalidGenre || !changed.length} onClick={()=>preview(true)}>Review {changed.length} changes</button>
        </div>
        <small>{library.readOnly?'Read-only drive.':'Blank fields stay unchanged. Multiple artists can be intentional on compilations.'}</small>
      </aside>
    </div>
    {lookup && <GenreLookup session={library.session} legacy={legacy}
      initial={genreQuery(dir || library.root.split(/[\\/]/).pop() || '',writable.filter(r=>selected.has(r.id!)),draft)}
      close={()=>showLookup(false)} choose={value=>{set('genre',value);showLookup(false)}}/>}
    {discovery && <MetadataDiscovery session={library.session} folder={dir || library.root} tracks={discoverable}
      readOnly={library.readOnly} close={()=>showDiscovery(false)} save={saveDiscovery}/>}
    {review && <dialog className="error-dialog" aria-label="Review tag changes" ref={el=>{if(el && !el.open) el.showModal()}} onCancel={()=>preview(false)}>
      <h2>Update {changed.length} tracks?</h2><strong>{dir || library.root}</strong>
      <div className="cleanup-preview">{changed.map(t=><p key={t.id}><strong>{t.name.split('/').pop()}</strong>
        {keys.map(k=>patch[k] && patch[k]!==t[k] && <small key={k}>{k} · {t[k] || 'Missing'} → {patch[k]}</small>)}</p>)}</div>
      <small>Writes tags directly without backups. Keep the drive connected.</small>
      <div className="dup-tools"><button autoFocus onClick={()=>preview(false)}>Cancel</button>
        <button onClick={async()=>{preview(false);await save(changed.map(t=>t.id!),patch)}}>Save tags</button></div>
    </dialog>}
  </>
}
