import type { HTMLAttributes, KeyboardEvent } from 'react'

export function TreePanel({className,children,...props}:HTMLAttributes<HTMLDivElement>) {
  function navigate(event:KeyboardEvent<HTMLDivElement>) {
    const keys = ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End']
    if (!keys.includes(event.key) || !(event.target instanceof HTMLButtonElement)) return
    const row = event.target.closest<HTMLElement>('[data-tree-row]')
    const list = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-tree-choice]:enabled')]
    const position = list.findIndex(button=>button.closest('[data-tree-row]')===row)
    if (position < 0) return
    const expand = row?.querySelector<HTMLButtonElement>('button[aria-expanded]')
    if (event.key==='ArrowRight' || event.key==='ArrowLeft') {
      const opening = event.key==='ArrowRight'
      const isOpen = expand?.getAttribute('aria-expanded')==='true'
      if (expand && opening!==isOpen) expand.click()
      else if (opening && row?.parentElement?.contains(list[position+1])) list[position+1]?.focus()
      else if (!opening) row?.parentElement?.parentElement?.closest('[data-tree-branch]')
        ?.querySelector<HTMLButtonElement>('button[data-tree-choice]')?.focus()
    } else {
      const target = event.key==='Home' ? 0 : event.key==='End' ? list.length-1 :
        position+(event.key==='ArrowUp' ? -1 : 1)
      list[target]?.focus()
    }
    event.preventDefault()
  }
  return <div {...props} className={['tree-panel',className].filter(Boolean).join(' ')} onKeyDown={navigate}>
    {children}
  </div>
}

export function TreeRow({className,...props}:HTMLAttributes<HTMLDivElement>) {
  return <div {...props} className={['tree-row',className].filter(Boolean).join(' ')} data-tree-row=""/>
}
