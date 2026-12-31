import { TreePanel, TreeRow } from './TreePanel'
import { useState } from 'react'

function Command({text}:{text:string}) {
  const [status,setStatus] = useState('Copy')
  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setStatus('Copied')
    } catch {
      setStatus('Select text to copy')
    }
    setTimeout(()=>setStatus('Copy'),2000)
  }
  return <div className="command">
    <code>{text}</code>
    <button onClick={copy} aria-live="polite">{status}</button>
  </div>
}

export function UsbGuide({root,readOnly,collections,library,playlists,knownRoots=[],reconnect}:{
  root?:string,readOnly?:boolean,collections?:()=>void,library?:()=>void,playlists?:()=>void,
  knownRoots?:string[],reconnect?:(root:string)=>void
}) {
  const [device,setDevice] = useState('')
  const volume = <div className="device-volume">
    <strong>{root || 'No active drive'}</strong>
    <small>{root ? readOnly ? '⚠ Read-only · Capacity unknown' : 'Selected library · Capacity unknown' : 'Choose a folder or mounted USB drive above.'}</small>
    {!!knownRoots.length && <TreePanel className="device-roots" aria-label="Remembered drives">
      {knownRoots.map(path=><TreeRow key={path}>
        <button type="button" data-tree-choice="" title={path} onClick={()=>reconnect?.(path)}>
          {path}<small>Unavailable · Retry connection</small>
        </button>
      </TreeRow>)}
    </TreePanel>}
    <div className="device-actions">
      {root && <button type="button" onClick={library}>Open music library</button>}
      <button type="button" onClick={collections}>Compare collections</button>
      {playlists && <button type="button" onClick={playlists}>Open playlist export</button>}
    </div>
  </div>
  if (typeof navigator!=='undefined' && /Windows/.test(navigator.userAgent)) return <article className="usb">
    {volume}
    <p>In File Explorer, check the drive letter and confirm your music folder is accessible.
      If you cannot save, check the SD adapter’s LOCK switch and your folder permissions.</p>
    <p>Finish all writes before safely ejecting. After reconnecting, use Choose folder or USB drive
      if the drive letter changed. Choosing again clears unsaved drafts.</p>
  </article>
  const valid = /^disk\d+(s\d+)*$/.test(device)
  const path = '/dev/'+(valid ? device : 'disk7')
  return <article className="usb">
    {volume}
    <p>When macOS mounts a drive read-only, Audiator can browse tracks but cannot save edits.
      Run these commands one at a time in Terminal. Copying a command does not run it.</p>
    <h2>1. Find your music volume</h2>
    <Command text="diskutil list external"/>
    <p>Match the name and size. Use the volume identifier, such as disk7s1.
      Use disk7 only if the volume itself is disk7. Identifiers can change after reconnecting.</p>
    <label>Volume identifier <input placeholder="disk7" value={device} spellCheck={false}
      onChange={e=>setDevice(e.target.value.trim().replace(/^\/dev\//,''))}/></label>
    {device && !valid && <p role="alert">Enter an identifier like disk7 or disk7s1.</p>}
    {!valid && <p>Example only. Enter your volume identifier above to enable copying the remaining commands.</p>}
    <fieldset disabled={!valid}>
      <h2>2. Check the mount point and write protection</h2>
      <Command text={'diskutil info '+path+' | grep -E "Read-Only|Mount Point|Personality"'}/>
      <p>Confirm the mount point matches your music folder. If the media is read-only, eject it,
        check the SD adapter’s LOCK switch, then reconnect and check the identifier again.
        A remount cannot override hardware protection.</p>
      <h2>3. Request a writable mount</h2>
      <p>Only continue if the media is writable and the volume is read-only. Finish all transfers and close
        files on the drive. If unmount fails, stop and close any apps using the volume.</p>
      <Command text={'diskutil unmount '+path}/>
      <Command text={'diskutil mount -mountOptions rw '+path}/>
    </fieldset>
    <h2>4. Verify before saving</h2>
    <p>Repeat step 2. If the volume is writable, return to Music library and choose the folder again.
      Reselecting clears drafts. If it stays read-only, check filesystem support and back up important files
      before using Disk Utility’s First Aid.</p>
  </article>
}
