import { useState } from 'react'

export function ThemePicker() {
  const [theme,setTheme] = useState(() =>
    typeof document === 'undefined' ? 'system' : document.documentElement.dataset.theme || 'system')

  function change(value:string) {
    document.documentElement.dataset.theme = value
    setTheme(value)
    // The local server uses a different port on each launch. Cookies span ports.
    document.cookie = 'audiator_theme='+value+'; Path=/; Max-Age=31536000; SameSite=Strict'
  }

  return <label className="theme-picker">Theme
    <select value={theme} onChange={event=>change(event.target.value)}>
      <option value="system">System</option>
      <option value="light">Light</option>
      <option value="dark">Dark</option>
    </select>
  </label>
}
