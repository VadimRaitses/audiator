import { MusicLink } from './MusicLink'
import { useEffect, useRef } from 'react'
import type { FileInfo } from '../model'

export function FileInfoDialog({info,close}:{info:FileInfo,close:()=>void}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(()=>{dialog.current?.showModal()},[])
  const seconds = Math.round(info.duration || 0)
  const details = [
    ['Size', (info.size/1048576).toFixed(2)+' MiB ('+info.size.toLocaleString()+' bytes)'],
    ['Duration', seconds ? Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0') : undefined],
    ['Bitrate',info.bitrate && Math.round(info.bitrate/1000)+' kbps'],
    ['Sample rate',info.sampleRate && info.sampleRate.toLocaleString()+' Hz'],
    ['Bit depth',info.bits && info.bits+' bit'],
    ['Channels',info.channels===2?'Stereo':info.channels===1?'Mono':info.channels],
    ['Format',[info.container,info.codec].filter(Boolean).join(' · ')],
    ['Tags',info.tags],['Artist',info.artist],['Album',info.album],['Track',info.track],
    ['Year',info.year],['Genre',info.genre],['Modified',new Date(info.modified).toLocaleString()]
  ]
  return <dialog className="error-dialog file-info" ref={dialog} onClose={close} aria-labelledby="file-heading">
    <h2 id="file-heading">File information</h2>
    <div className="file-details">
      {info.title && <strong>{info.title}</strong>}
      <small>{info.path}</small>
      <dl>{details.filter(([,value])=>value).map(([key,value])=>
        <div key={key}><dt>{key}</dt><dd>{key==='Artist' || key==='Album' ?
          <MusicLink artist={info.artist} album={key==='Album' ? info.album : undefined}/> : value}</dd></div>)}</dl>
      {info.warning && <small>{info.warning}</small>}
    </div>
    <form method="dialog"><button autoFocus>OK</button></form>
  </dialog>
}
