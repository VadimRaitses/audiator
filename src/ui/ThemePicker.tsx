import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { applyTheme, cssName, decodeCustom, defaultTheme, preset, presets, readCookie, resolveTheme,
  roles, themeErrors, writeCookie, type ColorRole, type Colors, type CustomTheme } from './theme'

const basic:ColorRole[] = ['accent','canvas','navigation','surface','raised','text','muted','selection',
  'positive','warning','danger','info']
const advanced = roles.filter(role=>!basic.includes(role))
const swatches:ColorRole[] = ['canvas','navigation','surface','text','accent']

export function ThemePicker() {
  const [preference,setPreference] = useState(()=>typeof document==='undefined' ? defaultTheme :
    document.documentElement.dataset.theme || defaultTheme)
  const [opened,setOpened] = useState(false)
  const [choice,setChoice] = useState(preference)
  const [custom,setCustom] = useState<CustomTheme>({version:1,base:defaultTheme,overrides:{}})
  const [density,setDensity] = useState('standard')
  const [editing,setEditing] = useState(false)
  const [lastPreview,setLastPreview] = useState<Colors>(presets[0].colors)
  const dialog = useRef<HTMLDialogElement>(null)
  const base = preset(custom.base) ?? presets[0]
  const colors = {...base.colors,...custom.overrides}
  const errors = editing ? themeErrors(colors) : []
  const preview = editing
    ? {colors:errors.length ? lastPreview : colors,mode:base.mode}
    : resolveTheme(choice,typeof document==='undefined' ? '' : document.cookie,
      typeof matchMedia!=='undefined' && matchMedia('(prefers-color-scheme: dark)').matches)

  useEffect(()=>{
    if (opened && !dialog.current?.open) dialog.current?.showModal()
  },[opened])

  function show() {
    const saved = decodeCustom(readCookie(document.cookie,'audiator_custom_theme'))
    setDensity(readCookie(document.cookie,'audiator_density')==='compact' ? 'compact' : 'standard')
    setChoice(preference)
    setCustom(saved?.data ?? {version:1,base:preset(preference)?.id ?? defaultTheme,overrides:{}})
    setLastPreview(saved?.colors ?? (preset(preference) ?? presets[0]).colors)
    setEditing(preference==='custom' && !!saved)
    setOpened(true)
  }

  function resetBase(id:string) {
    const next = preset(id) ?? presets[0]
    setCustom({version:1,base:next.id,overrides:{}})
    setLastPreview(next.colors)
  }

  function edit(role:ColorRole,value:string) {
    const overrides = {...custom.overrides,[role]:value}
    const updated = {...base.colors,...overrides}
    setCustom({...custom,overrides})
    if (!themeErrors(updated).length) setLastPreview(updated)
  }

  function apply() {
    if (errors.length) return
    if (editing) {
      const encoded = encodeURIComponent(JSON.stringify(custom))
      if (!decodeCustom(encoded)) return
      writeCookie('audiator_custom_theme',encoded)
    }
    const id = editing ? 'custom' : choice
    writeCookie('audiator_density',density)
    writeCookie('audiator_theme',id)
    setPreference(applyTheme(id))
    setOpened(false)
  }

  function fields(list:ColorRole[]) {
    return <div className="theme-fields">{list.map(role=>{
      const label = cssName(role).slice(2).replaceAll('-',' ')
      const value = colors[role]
      const alpha = role==='overlay' || role==='shadow'
      return <div className="theme-field" key={role}>
        <label htmlFor={'theme-'+role}>{label}</label>
        <input type="color" aria-label={label+' color picker'} value={/^#[a-f0-9]{6}$/i.test(value.slice(0,7)) ?
          value.slice(0,7) : base.colors[role].slice(0,7)}
          onChange={event=>edit(role,event.currentTarget.value+(alpha ? value.slice(7,9) : ''))}/>
        <input id={'theme-'+role} value={value} maxLength={alpha ? 9 : 7} spellCheck={false}
          onChange={event=>edit(role,event.currentTarget.value)}/>
      </div>
    })}</div>
  }

  const previewStyle = Object.fromEntries(roles.map(role=>[cssName(role),preview.colors[role]])) as CSSProperties
  return <div className="theme-picker">
    <button type="button" aria-haspopup="dialog" onClick={show}>Appearance</button>
    {opened && <dialog ref={dialog} className="theme-dialog error-dialog" aria-labelledby="appearance-heading"
      onCancel={event=>{event.preventDefault();setOpened(false)}}>
      <h2 id="appearance-heading">Appearance</h2>
      <div className="theme-dialog-body">
        <label className="theme-density">Table density <select value={density} onChange={event=>setDensity(event.currentTarget.value)}>
          <option value="standard">Standard</option><option value="compact">Compact</option>
        </select></label>
        <div className="theme-options" role="group" aria-label="Color scheme">
          {presets.map(theme=><button type="button" key={theme.id} aria-pressed={!editing && choice===theme.id}
            onClick={()=>{setChoice(theme.id);setEditing(false)}}>
            <span className="theme-swatches" aria-hidden="true">{swatches.map(role=><i key={role}
              style={{background:theme.colors[role]}}/>)}</span>
            <strong>{theme.label}</strong><small>{theme.mode}</small>
          </button>)}
          <button type="button" aria-pressed={!editing && choice==='system'}
            onClick={()=>{setChoice('system');setEditing(false)}}>System</button>
          <button type="button" aria-pressed={editing} onClick={()=>setEditing(true)}>Customize scheme</button>
        </div>
        <div className="theme-preview" style={{...previewStyle,colorScheme:preview.mode}} aria-label="Scheme preview">
          <strong>Preview</strong><small>Secondary text</small>
          <span className="theme-selected">Selected row</span><span className="theme-warning">⚠ Review required</span>
          <span className="theme-preview-action">Primary action</span>
        </div>
        {editing && <>
          <div className="theme-base">
            <label>Base preset <select value={custom.base} onChange={event=>resetBase(event.currentTarget.value)}>
              {presets.map(theme=><option key={theme.id} value={theme.id}>{theme.label}</option>)}
            </select></label>
            <button type="button" onClick={()=>resetBase(custom.base)}>Reset to base</button>
          </div>
          {fields(basic)}
          <details><summary>Advanced color roles</summary>{fields(advanced)}</details>
          {!!errors.length && <ul role="alert" className="theme-errors">{errors.map(error=><li key={error}>{error}</li>)}</ul>}
        </>}
      </div>
      <div className="theme-actions">
        <button type="button" onClick={()=>{setChoice(defaultTheme);setEditing(false);resetBase(defaultTheme)}}>Reset to default</button>
        <button type="button" onClick={()=>setOpened(false)}>Cancel</button>
        <button type="button" disabled={!!errors.length} onClick={apply}>Apply</button>
      </div>
    </dialog>}
  </div>
}
