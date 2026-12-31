import { TreePanel, TreeRow } from './TreePanel'
import { MusicLink } from './MusicLink'
import { matchPlaylist } from './import-playlist'
import { useEffect, useRef, useState } from 'react'
import type { Playlist, PlaylistAction, Track } from '../model'
import { clock } from './Player'
import { SmartPlaylistEditor } from './SmartPlaylistEditor'

type Send = (action:PlaylistAction)=>void
export interface Picker {
  tracks:Track[]
  anchor:HTMLElement
}

function NewList({create,label}:{create:(name:string)=>void,label:string}) {
  const [name,setName] = useState('')
  return <form className="new-list" onSubmit={e=>{
    e.preventDefault()
    if (name.trim()) create(name.trim())
  }}>
    <input placeholder="New playlist" aria-label="New playlist name" maxLength={100}
      value={name} onChange={e=>setName(e.target.value)}/>
    <button disabled={!name.trim()}>{label}</button>
  </form>
}

export function PlaylistPicker({picker,lists,close,send}:{
  picker:Picker, lists:Playlist[], close:()=>void, send:Send
}) {
  const panel = useRef<HTMLDivElement>(null)
  const {anchor,tracks} = picker
  const ids = tracks.map(track=>track.id!)
  const rect = anchor.getBoundingClientRect()
  const width = Math.min(310,window.innerWidth-20)
  const left = Math.max(10,Math.min(rect.right-width,window.innerWidth-width-10))
  const above = rect.bottom > window.innerHeight/2
  const position = above ? {bottom:window.innerHeight-rect.top} : {top:rect.bottom}
  useEffect(()=>{
    function outside(event:Event) {
      const target = event.target as Node
      if (!panel.current?.contains(target) && !anchor.contains(target)) close()
    }
    function escape(event:KeyboardEvent) {
      if (event.key==='Escape') {close(); anchor.focus()}
    }
    function leave(event:MouseEvent) {
      if (!panel.current?.contains(document.activeElement) && document.activeElement!==anchor) outside(event)
    }
    document.addEventListener('mousemove',leave)
    document.addEventListener('pointerdown',outside)
    document.addEventListener('focusin',outside)
    document.addEventListener('keydown',escape)
    window.addEventListener('resize',close)
    if (document.activeElement===anchor) panel.current?.querySelector<HTMLElement>('button:not(:disabled),input')?.focus()
    return ()=>{
      document.removeEventListener('mousemove',leave)
      document.removeEventListener('pointerdown',outside)
      document.removeEventListener('focusin',outside)
      document.removeEventListener('keydown',escape)
      window.removeEventListener('resize',close)
    }
  },[anchor])
  return <div className="playlist-picker" ref={panel} role="dialog" aria-label="Add to playlist"
    style={{width,left,...position,maxHeight:above?rect.top-8:window.innerHeight-rect.bottom-8}}>
    <strong>Add to playlist</strong>
    <small>{tracks.length===1 ? tracks[0].title || tracks[0].name : tracks.length+' selected tracks'}</small>
    <div className="list-choices">
      {lists.filter(list=>!list.smart).map(list=>{
        const existing = new Set(list.paths)
        const added = tracks.every(track=>existing.has(track.name))
        return <button key={list.id} disabled={added} onClick={()=>send({kind:'add',id:list.id,tracks:ids})}>
          <span>{list.name}</span><span>{added?'✓ Added':list.paths.length}</span>
        </button>
      })}
    </div>
    <NewList label="Create & add" create={name=>send({kind:'create',name,tracks:ids})}/>
  </div>
}

export function m3u(list:Playlist,pura=false) {
  if (pura) return list.paths.map(name=>'A:/'+name.replace(/[\r\n]/g,'')).join('\r\n')+'\r\n'
  return '#EXTM3U\r\n'+list.paths.map(name=>'./'+name.replace(/[\r\n]/g,'')).join('\r\n')+'\r\n'
}

export function download(list:Playlist,pura=false) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([m3u(list,pura)],{type:'audio/x-mpegurl;charset=utf-8'}))
  link.download = list.name.replace(/[\\/:*?"<>|]/g,'-')+'.m3u'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(link.href),1000)
}

export function Playlists({session,lists,activeId,tracks,loaded,send,report,play}:{
  session:string,lists:Playlist[],activeId?:string,tracks:Track[],loaded:Track[],send:(action:PlaylistAction)=>Promise<boolean>,report:(message:string)=>void,play?:(rows:Track[],id?:string)=>void
}) {
  const picker = useRef<HTMLInputElement>(null)
  const [editor,setEditor] = useState<'create'|'edit'>()
  async function importList(file:File) {
    try {
      if (file.size>4*1024*1024) throw Error('Choose a playlist under 4 MiB.')
      const result = matchPlaylist(await file.text(),loaded)
      if (!result.tracks.length) throw Error('No matching loaded tracks. Sync the library and check that paths start at the library root.')
      if (result.skipped && !confirm('Import '+result.tracks.length+' tracks? '+result.skipped+
          ' unmatched entries will be skipped. Cancel and sync the library to load more tracks.')) return
      const name = prompt('Imported playlist name',file.name.replace(/\.m3u8?$/i,''))
      if (name?.trim()) send({kind:'create',name,tracks:result.tracks})
    } catch (error) { report(error instanceof Error ? error.message : 'Cannot read playlist.') }
  }
  const list = lists.find(item=>item.id===activeId)
  const byPath = new Map(tracks.map(row=>[row.name,row]))
  const queue = list?.paths.map(name=>byPath.get(name) ?? {name,error:'Unavailable'}) ?? []
  return <div className="workspace playlists">
    <div className="library playlist-work" data-rules={!!editor}>
      <aside className="playlist-sidebar" aria-label="Playlists">
        <div className="playlist-sidebar-actions">
          <button onClick={()=>setEditor('create')}>New smart playlist</button>
          <button className="playlist-secondary" onClick={()=>picker.current?.click()}>Import M3U</button>
        </div>
        <input hidden ref={picker} type="file" accept=".m3u,.m3u8" onChange={e=>{
          const file = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (file) void importList(file)
        }}/>
        <NewList label="Create" create={name=>send({kind:'create',name,tracks:[]})}/>
        <TreePanel className="list-choices" aria-label="Manual and smart playlists">
          {lists.map(item=><TreeRow key={item.id}><button data-tree-choice="" title={item.name} aria-current={item.id===activeId}
            onClick={()=>{setEditor(undefined);void send({kind:'open',id:item.id})}}>
            <span>{item.name}</span><span>{item.smart && 'Smart · '}{item.paths.length}</span>
          </button></TreeRow>)}
        </TreePanel>
      </aside>
      <section>
        {!list ? <p id="empty">Create a playlist or choose one on the left.</p> : <>
          <div className="playlist-tools">
            <strong>{list.name}</strong>
            <small>{queue.length} tracks{queue.length>0 && queue.every(row=>row.duration!==undefined) &&
              ' · '+clock(queue.reduce((sum,row)=>sum+(row.duration ?? 0),0))}
              {queue.length>0 && queue.every(row=>row.bytes!==undefined) &&
                ' · '+(queue.reduce((sum,row)=>sum+(row.bytes ?? 0),0)/1e6).toFixed(2)+' MB'}</small>
            <button disabled={!queue.some(row=>row.id)} onClick={()=>play?.(queue)}>Play playlist</button>
            <button onClick={()=>{
              const name = prompt('Playlist name',list.name)
              if (name?.trim()) send({kind:'rename',id:list.id,name})
            }}>Rename</button>
            {list.smart && <>
              <button onClick={()=>setEditor('edit')}>Edit rules</button>
              <button onClick={()=>send({kind:'open',id:list.id})}>Refresh matches</button>
              {list.smart.order==='random' && <button onClick={()=>send({kind:'update-smart',id:list.id,smart:list.smart!})}>Reshuffle</button>}
            </>}
            <button disabled={!queue.length} onClick={()=>download(list)}>Download M3U</button>
            <button disabled={!queue.length || queue.some(row=>!row.id)} title="Select the card root as your library before exporting" onClick={()=>download(list,true)}>M0 Pura M3U</button>
            <button className="delete-track" onClick={()=>{
              if (confirm('Delete playlist “'+list.name+'”? Your audio files will stay on disk.'))
                send({kind:'delete',id:list.id})
            }}>Delete playlist</button>
          </div>
          {!queue.length && <p id="empty">{list.smart ? 'No indexed tracks match these rules.' :
            'In Music library, choose a track’s playlist action to add it here.'}</p>}
          {queue.map((row:Track,index)=><div className="playlist-track" key={row.name}>
            <span>{index+1}</span>
            <div onDoubleClick={()=>{if(row.id) play?.(queue,row.id)}}>{row.title || row.name}<small>{row.error || <MusicLink artist={row.artist}/>} {row.album && <MusicLink artist={row.artist} album={row.album}/>} {row.name}</small></div>
            {!list.smart && <>
              {([-1,1] as const).map(step=><button key={step} disabled={!list.paths[index+step]}
                aria-label={'Move '+row.name+(step===1?' down':' up')}
                onClick={()=>send({kind:'move',id:list.id,path:row.name,step})}>{step===1?'↓':'↑'}</button>)}
              <button title="Remove from playlist only" onClick={()=>send({kind:'remove',id:list.id,path:row.name})}>Remove</button>
            </>}
          </div>)}
        </>}
      </section>
      {editor && <aside className="playlist-rule-panel" aria-label="Smart playlist rules">
        <SmartPlaylistEditor key={editor==='edit' ? list?.id : 'create'} session={session} list={editor==='edit' ? list : undefined}
          cancel={()=>setEditor(undefined)} save={async action=>{if (await send(action)) setEditor(undefined)}}/>
      </aside>}

    </div>
    <small>Playlists are saved on this Mac for the current library. M0 Pura imports .m3u files from _explaylist_data at the card root. Select the card root as your library and use M0 Pura M3U for A:/ paths. Standard downloads use relative paths.</small>
  </div>
}
