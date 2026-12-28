import { compare, type TreeNode } from './browse'

interface Props {
  root: TreeNode
  otherFolders:[string,number,number][]
  findOther:()=>void
  showOther:(relative:string)=>void
  updatedFolders: string[]
  loaded: string[]
  branch: string[]
  convert?:(relative:string)=>void
  organize?: (relative:string)=>void
  sync: (path:string) => void
  select: (keys:string[]) => void
  toggle: (path:string, open:boolean, keys?:string[]) => void
}

export function FolderTree({root,loaded,branch,sync,organize,convert,select,toggle,updatedFolders,otherFolders=[],findOther,showOther}:Props) {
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
    const active = keys.every((key,i) => branch[i] === key)
    const unloaded = relative && !loaded.includes(relative)
    const children = () => [...node.children]
      .sort(([,a],[,b]) => compare(a.label,b.label))
      .map(([key,child]) => <div key={key}>{render(child,[...keys,key])}</div>)

    function choose() {
      if (relative && (!open || unloaded)) toggle(relative,true,keys)
      else select(keys)
    }
    const prefix = relative ? '📁 ' : ''
    const path = node === root ? '' : relative
    const extra = counts.get(relative || '')
    const descendant = nestedFiles.get(relative || '')
    const marked = path !== undefined && updated.has(path)
    const nested = relative && parents.has(relative)
    const hint = marked ? 'Tags saved in this folder' : nested ? 'Tags saved in a subfolder' : undefined
    const button = <button className={marked ? 'updated' : nested ? 'updated-child' : undefined}
      title={hint} aria-current={active && keys.length===branch.length || undefined}
      onClick={choose}>{marked ? '✓ ' : nested ? '● ' : ''}{prefix}{label}{unloaded ? ' …' : ' ('+node.items.length+')'}</button>
    return <>
      <div className="folder-row" data-files={extra ? (extra.audio?'audio':'other') : undefined}>
        {relative && (node.children.size > 0 ? <button aria-expanded={open} aria-label={(open?'Collapse ':'Expand ')+label}
          onClick={()=>toggle(relative,!open)}>{open?'▾':'▸'}</button> : <span className="leaf-space"/>)}
        {button}
        {descendant && !open && <span className={descendant==='audio'?'audio-key':'other-key'}
          title="Expand to see non-MP3 files in subfolders">◆</span>}
        {extra && <button className="file-count" onClick={()=>showOther(relative || '')}
          title={extra.total+' non-MP3 files · '+extra.audio+' audio candidates. Review and convert'}
          aria-label={'Review non-MP3 files in '+(relative || 'library root')}>{extra.total}</button>}
        {convert && <button className="sync-folder folder-mp3" title="Convert folder and subfolders to 320 kbps MP3"
          aria-label={'Convert to MP3 in '+(relative || 'library root')} onClick={()=>convert(relative || '')}>MP3</button>}
        {organize && loaded.includes(relative || '') &&
          <button className="sync-folder organize" aria-label={'Organize by album in '+(relative || 'library root')}
            title="Organize by album" onClick={()=>organize(relative || '')}>⊞</button>}
        {loaded.length>0 && <button className="sync-folder" onClick={()=>sync(relative || '')}
          title={relative ? 'Sync this folder and subfolders' : 'Sync entire library'}
          aria-label={'Sync '+(relative || 'entire library')}>↻</button>}
      </div>
      {relative ? open && node.children.size > 0 && <div style={{paddingLeft:14}}>{children()}</div> : children()}
    </>
  }
  return <aside>
    <div className="folder-heading"><strong>Folders</strong>
      {loaded.length>0 && <button onClick={findOther} title="Check filenames across the library">Find non-MP3</button>}
    </div>
    <small>Hover for MP3 conversion, ⊞ Organize by album or ↻ Sync.</small>
    {counts.size>0 && <small>Click a count to review files. <b className="audio-key">Amber</b> includes convertible audio. <b className="other-key">Purple</b> means other files.</small>}
    {updated.size > 0 && <small>✓ Updated here · ● Updated in a subfolder</small>}
    <div id="tree">{render(root,[])}</div>
  </aside>
}
