import type { ReactNode } from 'react'
import { ThemePicker } from './ThemePicker'

const groups = [
  {label:'Music',items:[['library','Music library','♫'],['lists','Playlists','≡']]},
  {label:'Maintenance',items:[['health','Library health','♡'],['cleanup','Tag cleanup','✎'],
    ['analysis','Audio Analysis','∿'],['duplicates','Duplicates','▣']]},
  {label:'Storage',items:[['collections','Collections','▤'],['usb','Devices & USB','▱']]}
] as const

export type Workspace = (typeof groups)[number]['items'][number][0]

interface Props {
  active:Workspace
  root:string
  knownRoots:string[]
  readOnly:boolean
  busy:boolean
  session:string
  actions:Record<Workspace,()=>void>
  choose:()=>void
  children:ReactNode
  playback?:ReactNode
  search?:ReactNode
  breadcrumb?:string
}

export function AppShell({active,root,knownRoots,readOnly,busy,session,actions,choose,children,playback,search,breadcrumb}:Props) {
  const title = groups.flatMap(group=>[...group.items]).find(([id])=>id===active)?.[1]
  return <div className="shell">
    <div className="app-brand"><b className="logo"><i aria-hidden="true">♫</i><span>Audiator</span></b></div>
    <nav className="workspace-rail" aria-label="Workspaces">
      {groups.map(group=><div className="workspace-nav-group" key={group.label}>
        <span className="workspace-nav-label">{group.label}</span>
        {group.items.map(([id,label,icon])=><button key={id} type="button" aria-current={id===active ? 'page' : undefined}
          title={label} aria-label={label} disabled={busy || (!session && ['lists','cleanup','analysis','duplicates'].includes(id))}
          onClick={actions[id]}><span aria-hidden="true">{icon}</span><span className="workspace-nav-text">{label}</span></button>)}
      </div>)}
    </nav>
    <header className="app-header">
      <div className="app-location">
        <h1>{title}</h1>
        <span className="volume-path" title={[root || knownRoots[0],breadcrumb].filter(Boolean).join('/')}>
          {root ? [root,breadcrumb].filter(Boolean).join(' / ') : knownRoots.length ? 'Saved drive offline' : 'No folder selected'}
        </span>
      </div>
      {search}
      {readOnly && <span className="read-only-badge">⚠ Read-only</span>}
      <ThemePicker/>
      <button disabled={busy} onClick={choose}>Choose folder or USB drive</button>
    </header>
    <fieldset className="shell-content" disabled={busy} aria-busy={busy}>{children}</fieldset>
    {playback && <div className="shell-playback">{playback}</div>}
  </div>
}
