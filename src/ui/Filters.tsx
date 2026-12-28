import type { Track } from '../model'
import type { Selection } from './session'
import { defaults } from './session'
import { compare } from './browse'

const sorts = {
  name:'Folder and filename', artist:'Artist A–Z', 'artist-desc':'Artist Z–A',
  genre:'Genre A–Z', 'genre-desc':'Genre Z–A', album:'Album A–Z', title:'Title A–Z'
}
interface Props {
  rows:Track[]
  count:number
  value:Selection
  change:(patch:Partial<Selection>)=>void
}

export function Filters({rows,count,value,change}:Props) {
  const artists = rows.flatMap(row => row.artist ? [row.artist] : [])
  const albums = rows.flatMap(row => row.album && (!value.artist || row.artist===value.artist) ? [row.album] : [])
  const genres = rows.flatMap(row => row.genres || [])
  const options = (values:string[]) => [...new Set(values)].sort(compare)
    .map(option => <option key={option}>{option}</option>)
  return <>
    <nav>
      <input type="search" id="search" placeholder="Search loaded tracks" value={value.search}
        onChange={e=>change({search:e.target.value})}/>
      <label><input type="checkbox" checked={value.missing}
        onChange={e=>change({missing:e.target.checked})}/> Missing tags only</label>
      <strong>{count} of {rows.length} loaded tracks</strong>
    </nav>
    <div className="filters">
      <select aria-label="Filter by artist" value={value.artist} onChange={e=>change({artist:e.target.value,album:''})}>
        <option value="">All artists</option>{options(artists)}
      </select>
      <select aria-label="Filter by album" value={value.album} onChange={e=>change({album:e.target.value})}>
        <option value="">All albums</option>{options(albums)}
      </select>
      <select aria-label="Filter by genre" value={value.genre} onChange={e=>change({genre:e.target.value})}>
        <option value="">All genres</option>{options(genres)}
      </select>
      <select aria-label="Sort tracks" value={value.sort} onChange={e=>change({sort:e.target.value})}>
        {Object.entries(sorts).map(([key,label])=><option key={key} value={key}>{label}</option>)}
      </select>
      <button id="reset" onClick={()=>change({...defaults,titles:value.titles,ids:value.ids,draft:value.draft,drafts:value.drafts})}>Clear filters</button>
    </div>
  </>
}
