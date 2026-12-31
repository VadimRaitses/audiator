import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { layout, readCookie, writeCookie } from './theme'

const limits = {
  context:[layout.contextMinWidth,layout.contextMaxWidth,layout.contextWidth],
  inspector:[layout.inspectorMinWidth,layout.inspectorMaxWidth,layout.inspectorWidth]
} as const
type Pane = keyof typeof limits

function clamp(pane:Pane,width:number) {
  const [min,max] = limits[pane]
  return Math.max(min,Math.min(max,width))
}

function usePane(pane:Pane) {
  const [width,setWidth] = useState(()=>{
    if (typeof document!=='undefined') {
      const saved = Number(readCookie(document.cookie,'audiator_pane_'+pane))
      if (saved>0 && Number.isFinite(saved)) return clamp(pane,saved)
    }
    return limits[pane][2]
  })
  useEffect(()=>{
    writeCookie('audiator_pane_'+pane,String(width))
  },[pane,width])
  return [width,(next:number)=>setWidth(clamp(pane,next))] as const
}

export function SplitWorkspace({context,children,inspector}:{context:ReactNode,children:ReactNode,inspector:ReactNode}) {
  const narrow = '(max-width: 1120px)'
  const [openContext,setContext] = useState(true)
  const [openInspector,setInspector] = useState(()=>typeof matchMedia==='undefined' || !matchMedia(narrow).matches)
  const [contextWidth,setContextWidth] = usePane('context')
  const [inspectorWidth,setInspectorWidth] = usePane('inspector')
  const inspectorToggle = useRef<HTMLButtonElement>(null)
  const origin = useRef<{x:number,width:number}|undefined>(undefined)
  useEffect(()=>{
    const query = matchMedia(narrow)
    const closeAtNarrow = ()=>{if (query.matches) setInspector(false)}
    query.addEventListener('change',closeAtNarrow)
    return ()=>query.removeEventListener('change',closeAtNarrow)
  },[])

  function closeInspector() {
    setInspector(false)
    inspectorToggle.current?.focus()
  }

  function handle(pane:Pane,width:number,resize:(width:number)=>void) {
    const direction = pane==='context' ? 1 : -1
    const [min,max] = limits[pane]
    return <div className={'pane-handle pane-handle-'+pane} role="separator" aria-label={'Resize '+pane}
      aria-orientation="vertical" aria-valuemin={min} aria-valuemax={max} aria-valuenow={width} tabIndex={0}
      onPointerDown={event=>{
        origin.current={x:event.clientX,width}
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event=>{
        if (origin.current && event.currentTarget.hasPointerCapture(event.pointerId))
          resize(origin.current.width+(event.clientX-origin.current.x)*direction)
      }}
      onLostPointerCapture={()=>{origin.current=undefined}}
      onKeyDown={event=>{
        const widths:Record<string,number> = {ArrowLeft:width-8*direction,ArrowRight:width+8*direction,Home:min,End:max}
        if (!(event.key in widths)) return
        event.preventDefault()
        resize(widths[event.key])
      }}/>
  }

  return <div className="split-workspace" style={{'--active-context':openContext ? contextWidth+'px' : '0px',
    '--active-inspector':openInspector ? inspectorWidth+'px' : '0px'} as CSSProperties}>
    <div className="pane-controls" role="group" aria-label="Workspace panels">
      <button type="button" aria-expanded={openContext} aria-controls="library-context" onClick={()=>setContext(!openContext)}>Folders</button>
      <button ref={inspectorToggle} type="button" aria-expanded={openInspector} aria-controls="library-inspector" onClick={()=>setInspector(!openInspector)}>Inspector</button>
    </div>
    <div className="split-body" data-context={openContext} data-inspector={openInspector}>
      <div id="library-context" className="split-context" hidden={!openContext}>{context}</div>
      {openContext && handle('context',contextWidth,setContextWidth)}
      <div className="split-main">{children}</div>
      {openInspector && handle('inspector',inspectorWidth,setInspectorWidth)}
      <aside id="library-inspector" className="split-inspector" aria-label="Track inspector" hidden={!openInspector}
        onKeyDown={event=>{if (event.key==='Escape' && matchMedia(narrow).matches) closeInspector()}}>
        <div className="inspector-heading"><strong>Track inspector</strong>
          <button type="button" aria-label="Close inspector" onClick={closeInspector}>×</button></div>
        {inspector}
      </aside>
    </div>
  </div>
}
