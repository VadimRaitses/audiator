import seed from './theme-schemes.json'

export const defaultTheme = seed.defaultPreference
export const presets = seed.themes
export const layout = seed.layout
export const typography = seed.typography
export type Colors = (typeof presets)[number]['colors']
export type ColorRole = keyof Colors
export const roles = Object.keys(presets[0].colors) as ColorRole[]

export function cssName(role:string) {
  return '--'+role.replace(/[A-Z]/g, letter=>'-'+letter.toLowerCase())
}

export function preset(id:string) {
  return presets.find(theme=>theme.id===id)
}

function validHex(role:ColorRole,value:unknown): value is string {
  return typeof value==='string' && (role==='overlay' || role==='shadow'
    ? /^#[0-9a-f]{8}$/i : /^#[0-9a-f]{6}$/i).test(value)
}

function luminance(hex:string) {
  const rgb = [1,3,5].map(offset=>{
    const value = parseInt(hex.slice(offset,offset+2),16)/255
    return value<=0.04045 ? value/12.92 : ((value+0.055)/1.055)**2.4
  })
  return rgb[0]*0.2126+rgb[1]*0.7152+rgb[2]*0.0722
}

export function contrast(first:string,second:string) {
  const a=luminance(first), b=luminance(second)
  return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05)
}

const backgrounds:ColorRole[] = ['canvas','navigation','surface','raised','field','hover']
const statuses = ['positive','warning','danger','info'] as const
const textPairs:[ColorRole,ColorRole][] = [
  ...backgrounds.flatMap(bg=>(['text','muted','accent'] as const).map(fg=>[fg,bg] as [ColorRole,ColorRole])),
  ['onAccent','accent'],['onAccent','accentHover'],['selectedText','selection'],
  ['text','selection'],['muted','selection'],
  ...statuses.flatMap(role=>[
    [role,role+'Surface'],['text',role+'Surface'],
    ...[...backgrounds,'selection'].map(bg=>[role,bg])
  ] as [ColorRole,ColorRole][]),
  ['disabledText','raised']
]
const graphicPairs:[ColorRole,ColorRole][] = [
  ...[...backgrounds,'selection',...statuses.map(role=>role+'Surface')].map(bg=>['focus',bg] as [ColorRole,ColorRole]),
  ['waveformPeak','raised'],['waveformRms','raised'],['waveformCursor','raised']
]

export function themeErrors(colors:Colors) {
  const errors = roles.filter(role=>!validHex(role,colors[role])).map(role=>cssName(role).slice(2)+' has an invalid hex value.')
  if (errors.length) return errors
  for (const [pairs,min] of [[textPairs,4.5],[graphicPairs,3]] as const)
    for (const [fg,bg] of pairs) {
      const ratio = contrast(colors[fg],colors[bg])
      if (ratio<min) errors.push(cssName(fg).slice(2)+' on '+cssName(bg).slice(2)+' needs '+min+':1 contrast (currently '+ratio.toFixed(2)+':1).')
    }
  return errors
}

export interface CustomTheme {
  version:1
  base:string
  overrides:Partial<Colors>
}

export function decodeCustom(value:string) {
  if (!value || value.length>1800) return
  try {
    const data = JSON.parse(decodeURIComponent(value)) as CustomTheme
    if (!data || data.version!==seed.schemaVersion || typeof data.base!=='string' ||
      !data.overrides || typeof data.overrides!=='object' || Array.isArray(data.overrides)) return
    const base = preset(data.base)
    if (!base || Object.keys(data).some(key=>!['version','base','overrides'].includes(key))) return
    for (const [key,color] of Object.entries(data.overrides))
      if (!roles.includes(key as ColorRole) || !validHex(key as ColorRole,color)) return
    const colors = {...base.colors,...data.overrides}
    if (!themeErrors(colors).length) return {data,colors,mode:base.mode}
  } catch { /* An unreadable cookie falls back to the default preset. */ }
}

export function readCookie(cookie:string,name:string) {
  return cookie.split(/;\s*/).find(part=>part.startsWith(name+'='))?.slice(name.length+1) ?? ''
}

export function resolveTheme(preference:string,cookie:string,dark:boolean) {
  if (preference==='custom') {
    const custom = decodeCustom(readCookie(cookie,'audiator_custom_theme'))
    if (custom) return {...custom,id:preference}
  }
  const theme = (preference==='system'
    ? preset(seed.systemAppearance[dark ? 'dark' : 'light']) : preset(preference)) ?? presets[0]
  return {...theme,id:preference==='system' ? preference : theme.id}
}

export function paintTheme(element:HTMLElement,colors:Colors,mode:string) {
  element.style.colorScheme = mode
  for (const role of roles) element.style.setProperty(cssName(role),colors[role])
}

export function applyTheme(preference=readCookie(document.cookie,'audiator_theme')) {
  const theme = resolveTheme(preference,document.cookie,matchMedia('(prefers-color-scheme: dark)').matches)
  const element = document.documentElement
  paintTheme(element,theme.colors,theme.mode)
  for (const [key,value] of Object.entries({...layout,...typography}))
    if (typeof value==='number') element.style.setProperty(cssName(key),value+'px')
  element.style.setProperty('--font-family',typography.family)
  element.style.setProperty('--font-mono',typography.mono)
  element.dataset.theme = theme.id
  element.dataset.density = readCookie(document.cookie,'audiator_density')==='compact' ? 'compact' : 'standard'
  return theme.id
}

export function writeCookie(name:string,value:string) {
  document.cookie = name+'='+value+'; Path=/; Max-Age=31536000; SameSite=Strict'
}
