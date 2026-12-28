import { genres, standardGenre } from '../genres'
import { fields, type Patch, type Track, type Suggestions } from '../model'
import { compare } from './browse'

import { pendingEdits, sharedMetadata } from './metadata'

const genreOptions = [...new Set(genres)].sort(compare)

interface Props {
  readOnly:boolean
  rows:Track[]
  count:number
  titleDraft?:string
  editTitle:(value:string)=>void
  draft:Patch
  suggestions?:Suggestions
  change:(draft:Patch)=>void
  save:(edits:Patch)=>void
}

export function TagEditor({readOnly,rows,count,titleDraft,editTitle,draft,suggestions,change,save}:Props) {
  const shared = sharedMetadata(rows)
  const edits = pendingEdits(draft,rows)
  const legacy = count > 0 && rows.some(row=>row.legacy)
  const genre = draft.genre ?? shared.genre ?? ''
  const standard = standardGenre(genre)
  const invalid = legacy && !!edits.genre && !standard
  if (legacy && edits.genre && standard) edits.genre = standard
  const track = count === 1 ? rows[0] : undefined
  const title = titleDraft?.trim()
  if (track && title && title !== track.title) edits.title = title
  return <footer>
    <strong>{count} selected</strong>
    <label>Track title
      <input disabled={!track || readOnly} placeholder={track ? 'Keep current' : 'Select one track'}
        value={track ? titleDraft ?? track.title ?? '' : ''} maxLength={500}
        className={edits.title ? 'modified' : undefined} onChange={e=>editTitle(e.target.value)}/>
    </label>
    {fields.map(key=>key === 'genre' && legacy ? <label key={key}>
      Genre · ID3v1
      <select disabled={readOnly} value={standard ?? genre} aria-invalid={invalid}
        className={edits.genre ? 'modified' : undefined}
        onChange={e=>change({...draft,genre:e.target.value})}>
        <option value="">Keep current</option>
        {genre && !standard && <option disabled value={genre}>{genre} (unsupported)</option>}
        {genreOptions.map(value=><option key={value}>{value}</option>)}
      </select>
      {invalid && <span role="alert">Choose a listed genre or Keep current.</span>}
    </label> : <label key={key}>
      {key[0].toUpperCase()+key.slice(1)}
      <input disabled={readOnly} list={key+'Options'} maxLength={500} placeholder="Keep current"
        value={draft[key] ?? shared[key] ?? ''}
        className={edits[key] ? 'modified' : undefined} onChange={e=>change({...draft,[key]:e.target.value})}/>
      <datalist id={key+'Options'}>
        {suggestions?.[key].slice().sort(compare).map(value=><option key={value} value={value}/>)}
      </datalist>
    </label>)}
    <button disabled={invalid || readOnly || !count || !Object.keys(edits).length} onClick={()=>save(edits)}>Review changes</button>
  </footer>
}
