import { useRef, useState, type DragEvent } from 'react'
import { audioMime } from '../formats'

export interface TrackImportFile {name:string,file:File}

async function tracksIn(entry:FileSystemEntry, parent:string):Promise<TrackImportFile[]> {
  const name = parent+entry.name
  if (entry.isFile) {
    if (!audioMime(name)) return []
    const file = await new Promise<File>((resolve,reject)=>(entry as FileSystemFileEntry).file(resolve,reject))
    return [{name,file}]
  }
  if (!entry.isDirectory || entry.name.startsWith('.')) return []
  const reader = (entry as FileSystemDirectoryEntry).createReader()
  const tracks:TrackImportFile[] = []
  while (true) {
    const entries = await new Promise<FileSystemEntry[]>((resolve,reject)=>reader.readEntries(resolve,reject))
    if (!entries.length) return tracks
    for (const child of entries) for (const track of await tracksIn(child,name+'/')) tracks.push(track)
  }
}

function fromFiles(files:File[]) {
  return files.filter(file=>audioMime(file.name)).map(file=>({file,name:file.webkitRelativePath || file.name}))
}

export function TrackImport({folder,disabled,submit}:{folder:string,disabled:boolean,submit:(files:TrackImportFile[])=>void}) {
  const input = useRef<HTMLInputElement>(null)
  const [pending,setPending] = useState<TrackImportFile[]>([])
  const [message,setMessage] = useState('')
  const [hover,setHover] = useState(false)
  const [reading,setReading] = useState(false)

  function review(files:TrackImportFile[], hadErrors=false) {
    setPending(files)
    setMessage(!files.length ? 'No supported audio files could be read.' : hadErrors ? 'Some dropped items could not be read.' : '')
  }

  async function drop(event:DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes('Files')) return
    event.preventDefault()
    setHover(false)
    if (disabled || reading) return
    setReading(true)
    try {
      // These handles must be collected while the browser dispatches the drop event.
      const items = Array.from(event.dataTransfer.items).filter(item=>item.kind==='file').map(item=>
        ({entry:item.webkitGetAsEntry?.(),file:item.getAsFile()}))
      const fallback = fromFiles(Array.from(event.dataTransfer.files))
      if (!items.some(item=>item.entry || item.file)) return review(fallback)
      const dropped = await Promise.allSettled(items.map(({entry,file})=>entry ? tracksIn(entry,'') : file ? fromFiles([file]) : []))
      review(dropped.flatMap(item=>item.status==='fulfilled' ? item.value : []),dropped.some(item=>item.status==='rejected'))
    } finally { setReading(false) }
  }

  return <div className="track-import" data-over={hover || undefined}
    onDragOver={event=>{
      if (!event.dataTransfer.types.includes('Files')) return
      event.preventDefault()
      event.dataTransfer.dropEffect=disabled || reading ? 'none' : 'copy'
      if (!disabled && !reading) setHover(true)
    }} onDragLeave={event=>{
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setHover(false)
    }}
    onDrop={event=>void drop(event)}>
    <input ref={input} type="file" multiple hidden disabled={disabled || reading}
      onChange={event=>{review(fromFiles(Array.from(event.currentTarget.files ?? [])));event.currentTarget.value=''}}/>
    <button type="button" disabled={disabled || reading} onClick={()=>input.current?.click()}>Choose audio files</button>
    <div aria-live="polite">
      <span>{reading ? 'Reading dropped items…' : pending.length ?
        `${pending.length} ${pending.length===1?'file':'files'} ready to copy into ${folder || 'the library root'}.` :
        `Drop audio files or folders here to import into ${folder || 'the library root'}.`}</span>
      {message && <small>{message}</small>}
    </div>
    {!!pending.length && <div className="track-import-actions">
      <button type="button" disabled={disabled || reading} onClick={()=>{submit(pending);setPending([]);setMessage('')}}>Import</button>
      <button type="button" disabled={reading} onClick={()=>{setPending([]);setMessage('')}}>Cancel</button>
    </div>}
  </div>
}
