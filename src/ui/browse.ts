import type { Track, LibraryView } from '../model'
export interface TreeNode {
  label:string
  relative?:string
  open?:boolean
  children:Map<string,TreeNode>
  items:Track[]
}
export const compare = new Intl.Collator(undefined,{numeric:true,sensitivity:'base'}).compare
export function buildTree(list:Track[], saved:LibraryView["folders"]=[]){
  const root:TreeNode={label:'Loaded tracks',children:new Map(),items:[]}
  function ensurePath(relative:string, row?:Track) {
    let node = root
    let path = ''
    for (const label of relative.split('/').filter(Boolean)) {
      path = path ? path+'/'+label : label
      const key = JSON.stringify(['folder',label])
      if (!node.children.has(key)) {
        node.children.set(key,{label,relative:path,open:false,children:new Map(),items:[]})
      }
      node = node.children.get(key)!
      if (row) node.items.push(row)
    }
    return node
  }
  for (const [relative,open] of saved) ensurePath(relative).open = open
  for (const row of list) {
    root.items.push(row)
    ensurePath(row.name.split('/').slice(0,-1).join('/'),row)
  }
  return root
}
export function browse(list:Track[],artist:string,genre:string,sort:string){
  const filtered=list.filter(r=>(!artist || r.artist===artist) && (!genre || r.genres?.includes(genre)))
  const [key,direction]=sort.split('-')
  return filtered.sort((a,b)=>(compare(String(a[key as keyof Track] ?? "")||'',String(b[key as keyof Track] ?? "")||'')*(direction==='desc'?-1:1)) || compare(a.name,b.name))
}
