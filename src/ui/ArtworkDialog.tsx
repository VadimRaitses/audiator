import { MusicLink } from './MusicLink'
import { useEffect, useRef, useState } from 'react'
import type { Artwork, Track } from '../model'
import { api } from './api'

interface Props {
  session:string
  track:Track
  close:(saved:boolean)=>void
}

export async function toJpeg(source:string|HTMLImageElement) {
  const image = typeof source==='string' ? new Image() : source
  if (typeof source==='string') image.src = source
  await image.decode()
  const scale = Math.min(1,1000/Math.max(image.naturalWidth,image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1,Math.round(image.naturalWidth*scale))
  canvas.height = Math.max(1,Math.round(image.naturalHeight*scale))
  const context = canvas.getContext('2d')!
  context.fillStyle = '#fff'
  context.fillRect(0,0,canvas.width,canvas.height)
  context.drawImage(image,0,0,canvas.width,canvas.height)
  return canvas.toDataURL('image/jpeg',0.92)
}

export function ArtworkDialog({session,track,close}:Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const [data,setData] = useState<Artwork>()
  const [query,setQuery] = useState([track.artist,track.album].filter(Boolean).join(' ') || track.name.split('/').at(-2) || '')
  const [options,setOptions] = useState<Awaited<ReturnType<typeof api.searchCovers>>>([])
  const [missing,setMissing] = useState(false)
  const [preview,setPreview] = useState('')
  const [busy,setBusy] = useState('')
  const [error,setError] = useState('')
  const id = track.id!
  const local = (name:string)=>'/cover/'+id+'?image='+encodeURIComponent(name)
  useEffect(()=>{
    dialog.current?.showModal()
    api.artwork(session,id).then(setData).catch(e=>setError(e.message))
  },[session,id])
  async function run(label:string,action:()=>Promise<void>) {
    setBusy(label)
    setError('')
    try { await action() }
    catch (e) { setError(e instanceof Error ? e.message : 'Unable to load artwork.') }
    finally { setBusy('') }
  }
  function select(url:string) {
    setPreview('')
    return run('Preparing preview…',async()=>{
      try { setPreview(await toJpeg(url)) }
      finally { if (url.startsWith('blob:')) URL.revokeObjectURL(url) }
    })
  }
  const src = preview || (!missing && (data?.cover ? local(data.cover) : '/cover/'+id))
  return <dialog ref={dialog} className="error-dialog art-dialog" aria-labelledby="art-heading"
    onCancel={e=>{e.preventDefault(); if (!busy) close(false)}}>
    <h2 id="art-heading">Album artwork</h2>
    <div className="art-body">
      <div>
        <div className="art-preview">{src ? <img src={src} alt="Album cover" onError={()=>setMissing(true)}/> : 'No cover'}</div>
        <strong>{track.album ? <MusicLink artist={track.artist} album={track.album}/> : track.title}</strong>
        <small><MusicLink artist={track.artist}/></small>
        {data && <small>{data.folder}</small>}
        {data && <small>{preview ? 'Preview · cover.jpg' : data.cover || (missing ? 'No folder artwork' : 'Embedded artwork')}</small>}
      </div>
      {data && !data.readOnly && <fieldset disabled={!!busy} className="art-picker">
        <button onClick={()=>input.current?.click()}>Browse photos…</button>
        <input ref={input} type="file" hidden accept="image/jpeg,image/png,image/webp" onChange={e=>{
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (!file) return
          if (file.size>16*1024*1024) return setError('Choose an image up to 16 MiB.')
          void select(URL.createObjectURL(file))
        }}/>
        {!!data.images.length && <>
          <strong>In this folder</strong>
          <div className="art-grid">{data.images.map(name=><button key={name} title={name} onClick={()=>select(local(name))}>
            <img loading="lazy" src={local(name)} alt={name}/><small>{name}</small>
          </button>)}</div>
        </>}
        <form onSubmit={e=>{
          e.preventDefault()
          void run('Searching…',async()=>{
            setOptions([])
            const hits = await api.searchCovers(session,query)
            setOptions(hits)
            if (!hits.length) setError('No matches. Try another artist or album.')
          })
        }}>
          <input aria-label="Artist or album" placeholder="Artist or album" maxLength={250}
            value={query} onChange={e=>setQuery(e.target.value)}/>
          <button disabled={!query.trim()}>Search online</button>
        </form>
        <small>Search sends this text to MusicBrainz. Images come from Cover Art Archive.</small>
        <div className="art-grid">{options.map(hit=>{
          const url = '/cover/'+hit.id+'?online=1'
          const title = [hit.artist,hit.title,hit.year].filter(Boolean).join(' · ')
          return <button key={hit.id} title={title} onClick={()=>select(url)}>
            <img loading="lazy" src={url} alt={hit.title} onError={e=>{
              e.currentTarget.hidden=true
              const button = e.currentTarget.closest('button')!
              button.disabled=true
              button.title='No cover available'
            }}/><small>{title}</small>
          </button>
        })}</div>
      </fieldset>}
      {data?.readOnly && <p>Drive is read-only. Artwork can be viewed here.</p>}
    </div>
    <small role="status">{busy || error || 'One cover applies to every track in this folder. Audio files stay unchanged.'}</small>
    <div className="delete-actions">
      <button disabled={!!busy} onClick={()=>close(false)}>Close</button>
      {data && !data.readOnly && <button disabled={!!busy || !preview} onClick={()=>{
        if (data.version && !confirm('Replace the existing cover.jpg in '+data.folder+'?')) return
        void run('Saving cover…',async()=>{
          await api.saveCover(session,id,data.version,preview)
          close(true)
        })
      }}>{data.version ? 'Replace cover.jpg' : 'Save cover.jpg'}</button>}
    </div>
  </dialog>
}
