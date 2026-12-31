import { applyTheme } from './theme'

applyTheme()
const systemAppearance = matchMedia('(prefers-color-scheme: dark)')
systemAppearance.addEventListener('change',()=>{
  if (document.documentElement.dataset.theme==='system') applyTheme('system')
})
