import { TreePanel, TreeRow } from './TreePanel'
import { compare, type TreeNode } from './browse'
import { googleSearch } from './MusicLink'

function discographyArtist(node:TreeNode) {
  let artist = ''
  for (const track of node.items) {
    const name = track.artist?.trim().normalize()
    if (!name) continue
    if (artist && artist.toLowerCase() !== name.toLowerCase()) return node.label
    artist ||= name
  }
  return artist && !/^various artists$/i.test(artist) ? artist : node.label
}

interface TreeProps {
  root: TreeNode
  branch: string[]
  select: (keys:string[]) => void
  toggle: (path:string, open:boolean, keys?:string[]) => void
}

interface LibraryProps {
  mode?: 'library'
  otherFolders:[string,number,number][]
  findOther:()=>void
  showOther:(relative:string)=>void
  updatedFolders: string[]
  loaded: string[]
  openFolder:(relative:string)=>void
  convert?:(relative:string)=>void
  organize?: (relative:string)=>void
  sync: (path:string) => void
}

type Props = TreeProps & (LibraryProps | {mode:'scan'})

export function FolderTree(props:Props) {
  const {root,branch,select,toggle} = props
  const library = props.mode==='scan' ? undefined : props
  const {loaded=[],updatedFolders=[],otherFolders=[],convert,organize} = library ?? {}
  const loadedFolders = new Set(loaded)
  const heading = library ? 'Folders' : 'Folder or drive'
  const manager = typeof navigator!=='undefined' && /Windows/.test(navigator.userAgent) ? 'File Explorer' : 'Finder'
  const counts = new Map(otherFolders.map(([dir,total,audio])=>[dir,{total,audio}]))
  const nestedFiles = new Map<string,string>()
  for (const [dir,,audio] of otherFolders) {
    const parts = dir.split('/')
    while (parts.length>1) {
      parts.pop()
      const parent = parts.join('/')
      if (audio || !nestedFiles.has(parent)) nestedFiles.set(parent,audio?'audio':'other')
    }
  }
  const updated = new Set(updatedFolders)
  const parents = new Set<string>()
  for (const folder of updated) {
    const parts = folder.split('/')
    while (parts.length > 1) {
      parts.pop()
      parents.add(parts.join('/'))
    }
  }
  function render(node:TreeNode, keys:string[]):React.ReactNode {
    const {relative, open, label} = node
    const query = library && relative ? discographyArtist(node)+' discography' : ''
    const active = keys.every((key,i) => branch[i] === key)
    const unloaded = library && relative && !loadedFolders.has(relative)
    const children = () => [...node.children]
      .sort(([,a],[,b]) => compare(a.label,b.label))
      .map(([key,child]) => <div key={key} data-tree-branch="">{render(child,[...keys,key])}</div>)

    function choose() {
      if (relative && (!open || unloaded)) toggle(relative,true,keys)
      else select(keys)
    }
    const path = node === root ? '' : relative
    const extra = counts.get(relative || '')
    const descendant = nestedFiles.get(relative || '')
    const marked = path !== undefined && updated.has(path)
    const nested = relative && parents.has(relative)
    const hint = marked ? 'Tags saved in this folder' : nested ? 'Tags saved in a subfolder' : undefined
    const button = <button data-tree-choice="" className={marked ? 'updated' : nested ? 'updated-child' : undefined}
      title={(relative || label)+(hint ? ' · '+hint : '')} aria-current={active && keys.length===branch.length || undefined}
      onClick={choose}><span>{marked ? '✓ ' : nested ? '● ' : ''}{label}</span>
      <small title={unloaded ? 'Folder not loaded' : node.items.length+' tracks'}>{unloaded ? '…' : node.items.length}</small>
    </button>
    return <>
      <TreeRow className="folder-row" data-files={extra ? (extra.audio?'audio':'other') : undefined}>
        {relative && (node.children.size > 0 ? <button aria-expanded={open} aria-label={(open?'Collapse ':'Expand ')+label}
          onClick={()=>toggle(relative,!open)}>{open?'▾':'▸'}</button> : <span className="leaf-space"/>)}
        {button}
        {descendant && !open && <span className={descendant==='audio'?'audio-key':'other-key'}
          title="Expand to see non-MP3 files in subfolders">◆</span>}
        {library && extra && <button className="file-count" onClick={()=>library.showOther(relative || '')}
          title={extra.total+' non-MP3 files · '+extra.audio+' audio candidates. Review and convert'}
          aria-label={'Review non-MP3 files in '+(relative || 'library root')}>{extra.total}</button>}
        {library && (query || loaded.length>0 || convert) && <details className="folder-more">
          <summary aria-label={'Folder actions for '+label} title={'Folder actions for '+label}>⋯</summary>
          <div className="folder-actions">
        {query && <a className="sync-folder discography" href={googleSearch(query)}
          target="_blank" rel="noopener noreferrer" title={'Search Google for '+query}
          aria-label={'Search Google for '+query}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="2.5"/>
            <path d="M5.5 11A7 7 0 0 1 11 5.5M18.5 13a7 7 0 0 1-5.5 5.5"/>
          </svg> Find discography
        </a>}
        {library && loaded.length>0 && <button className="sync-folder open-folder" title={'Open in '+manager}
          aria-label={'Open '+(relative || 'library root')+' in '+manager} onClick={()=>library.openFolder(relative || '')}>
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M3 19V5h7l2 3h9v3M3 19l3-8h16l-3 8H3Z"/>
          </svg> Open in {manager}
        </button>}
        {convert && <button className="sync-folder folder-mp3" title="Convert folder and subfolders to 320 kbps MP3"
          aria-label={'Convert to MP3 in '+(relative || 'library root')} onClick={()=>convert(relative || '')}>Convert to MP3</button>}
        {organize && loadedFolders.has(relative || '') &&
          <button className="sync-folder organize" aria-label={'Organize by album in '+(relative || 'library root')}
            title="Organize by album" onClick={()=>organize(relative || '')}>Organize by album</button>}
        {library && loaded.length>0 && <button className="sync-folder" onClick={()=>library.sync(relative || '')}
          title={relative ? 'Sync this folder and subfolders' : 'Sync entire library'}
          aria-label={'Sync '+(relative || 'entire library')}>Sync folder</button>}
          </div>
        </details>}
      </TreeRow>
      {relative ? open && node.children.size > 0 && <div style={{paddingLeft:18}}>{children()}</div> : children()}
    </>
  }
  return <aside className={library ? undefined : 'analysis-folder-tree'} aria-label={library ? undefined : heading}>
    <div className="folder-heading"><strong>{heading}</strong>
      {library && loaded.length>0 && <button onClick={library.findOther} title="Check filenames across the library">Find non-MP3</button>}
    </div>
    {counts.size>0 && <small>Click a count to review files. Counts distinguish audio candidates and other files in their tooltips.</small>}
    {updated.size > 0 && <small>✓ Updated here · ● Updated in a subfolder</small>}
    <TreePanel className="folder-tree" aria-label={heading} id={library ? 'tree' : undefined}>{render(root,[])}</TreePanel>
  </aside>
}
