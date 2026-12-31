import { useEffect, useMemo, useState } from 'react'
import type { Playlist, PlaylistAction } from '../model'
import { maxSmartRules, maxSmartTracks, smartPresets, type SmartPlaylistDefinition,
  type SmartPlaylistPreview, type SmartPlaylistRule } from '../smart-playlist'
import { api } from './api'

const mebibyte = 1024 ** 2

const labels = {
  genre:'Genre',artist:'Artist',year:'Release year',bitrate:'Bitrate (kbps)',dateAdded:'Date first indexed',artwork:'Artwork',
}

const defaults:Record<SmartPlaylistRule['field'],SmartPlaylistRule> = {
  genre:{field:'genre',op:'is',value:''},
  artist:{field:'artist',op:'is',value:''},
  year:{field:'year',op:'is',value:0},
  bitrate:{field:'bitrate',op:'at-least',value:0},
  dateAdded:{field:'dateAdded',op:'on-or-after',value:''},
  artwork:{field:'artwork',op:'missing'},
}

function RuleFields({rule,change}:{rule:SmartPlaylistRule,change:(rule:SmartPlaylistRule)=>void}) {
  if (rule.field==='artwork') return <label>Artwork <select value={rule.op} onChange={e=>change({...rule,op:e.target.value==='present'?'present':'missing'})}>
    <option value="missing">Missing</option><option value="present">Present</option>
  </select></label>
  if (rule.field==='dateAdded') return <>
    <label>Condition <select value={rule.op} onChange={e=>change({...rule,op:e.target.value==='on-or-after'?'on-or-after':'on-or-before'})}>
      <option value="on-or-after">On or after</option><option value="on-or-before">On or before</option>
    </select></label>
    <label>Date <input required type="date" value={rule.value} onChange={e=>change({...rule,value:e.target.value})}/></label>
  </>
  if (rule.field==='artist' || rule.field==='genre') return <>
    <label>Condition <select value={rule.op} onChange={e=>{
      const op = e.target.value
      if (op==='in-branch' && rule.field==='genre') change({...rule,op})
      else if (op==='is' || op==='contains') change({...rule,op})
    }}>
      <option value="is">{rule.field==='genre'?'Is (including aliases)':'Is'}</option><option value="contains">Contains</option>
      {rule.field==='genre' && <option value="in-branch">Includes subgenres</option>}
    </select></label>
    <label>{rule.field==='artist'?'Artists, one per line':'Genres, one per line'}
      <textarea required rows={2} maxLength={1000} value={rule.value} onChange={e=>change({...rule,value:e.target.value})}/></label>
  </>
  if (rule.field==='year' || rule.field==='bitrate') return <>
    <label>Condition <select value={rule.op} onChange={e=>{
      const value = e.target.value
      if (value==='is' || value==='at-least' || value==='at-most') change({...rule,op:value})
    }}>
      <option value="is">Is</option><option value="at-least">At least</option><option value="at-most">At most</option>
    </select></label>
    <label>{labels[rule.field]} <input required type="number" min={1} max={rule.field==='year'?9999:100000}
      value={rule.value || ''} onChange={e=>change({...rule,value:Number(e.target.value)})}/></label>
  </>
  return null
}

type EditorProps = {list?:Playlist,save:(action:PlaylistAction)=>void,cancel:()=>void} &
  ({session:string,root?:never}|{root:string,session?:never})

function durationLabel(total:number) {
  const seconds = Math.round(total)
  const minutes = Math.floor(seconds/60)
  return `${minutes}m ${String(seconds%60).padStart(2,'0')}s`
}

function sizeLabel(bytes:number) {
  return (bytes/mebibyte).toLocaleString(undefined,{maximumFractionDigits:2})+' MiB'
}

function Preview({result,error,pending,ready}:{result?:SmartPlaylistPreview,error?:string,pending:boolean,ready:boolean}) {
  return <div className="smart-playlist-preview">
    <h3>Live preview</h3>
    {!ready && <p>Complete the rules to preview matching tracks.</p>}
    {pending && <p role="status">Updating preview…</p>}
    {error && <p role="alert">{error}</p>}
    {result && <>
      <p role="status">{result.count} {result.count===1?'track':'tracks'} · {durationLabel(result.duration)}
        {result.unknownDuration ? ' known' : ''} · {sizeLabel(result.bytes)}{result.unknownSize ? ' known' : ''}</p>
      {!!(result.unknownDuration || result.unknownSize) && <small>
        Missing measurements in the preview · {result.unknownDuration} duration · {result.unknownSize} size
      </small>}
      {!!(result.skippedUnknownDuration || result.skippedUnknownSize) && <small>
        Skipped because a cap needs a measurement · {result.skippedUnknownDuration} duration · {result.skippedUnknownSize} size
      </small>}
      {!!result.tracks.length && <ol aria-label="Matching tracks">
        {result.tracks.map(track=><li key={track.name}>
          <strong title={track.name}>{track.title || track.name.split('/').at(-1)}</strong>
          <small>{[track.artist, track.duration!==undefined && durationLabel(track.duration),
            track.bytes!==undefined && sizeLabel(track.bytes)].filter(Boolean).join(' · ')}</small>
        </li>)}
      </ol>}
      {result.count>result.tracks.length && <small>Showing the first {result.tracks.length} tracks.</small>}
    </>}
  </div>
}

export function SmartPlaylistEditor({list,save,cancel,session,root}:EditorProps) {
  const [name,setName] = useState(list?.name || '')
  const [match,setMatch] = useState(list?.smart?.match || 'all')
  const [order,setOrder] = useState(list?.smart?.order || 'path')
  const [limit,setLimit] = useState(list?.smart?.limit?.toString() || '')
  const [exclusions,setExclusions] = useState(list?.smart?.excludeGenres?.join('\n') || '')
  const [minutes,setMinutes] = useState(list?.smart?.durationLimitSeconds===undefined ? '' :
    String(list.smart.durationLimitSeconds/60))
  const [mebibytes,setMebibytes] = useState(list?.smart?.sizeLimitBytes===undefined ? '' :
    String(list.smart.sizeLimitBytes/mebibyte))
  const [rules,setRules] = useState((list?.smart?.rules || [defaults.genre]).map((rule,key)=>({rule,key})))
  const [nextKey,setNextKey] = useState(rules.length)
  const [seed] = useState(()=>crypto.randomUUID())
  const scope = session ?? root
  const [preview,setPreview] = useState<{scope:string,draft:SmartPlaylistDefinition,result?:SmartPlaylistPreview,error?:string}>()
  const smart = useMemo<SmartPlaylistDefinition|undefined>(()=>{
    if (rules.some(({rule})=>'value' in rule && (typeof rule.value==='string' ? !rule.value.trim() : !rule.value))) return
    const excludeGenres = exclusions.split(/\r?\n/).map(line=>line.trim()).filter(Boolean)
    const durationLimitSeconds = minutes ? Math.round(Number(minutes)*60) : undefined
    const sizeLimitBytes = mebibytes ? Math.round(Number(mebibytes)*mebibyte) : undefined
    const trackLimit = limit ? Number(limit) : undefined
    if ([durationLimitSeconds,sizeLimitBytes,trackLimit].some(value=>value!==undefined &&
        (!Number.isSafeInteger(value) || value<1))) return
    return {match,order,rules:rules.map(({rule})=>rule),limit:trackLimit,durationLimitSeconds,sizeLimitBytes,
      excludeGenres:excludeGenres.length ? excludeGenres : undefined}
  },[match,order,rules,limit,minutes,mebibytes,exclusions])

  useEffect(()=>{
    if (!smart) return
    const controller = new AbortController()
    const timer = setTimeout(async()=>{
      try {
        const result = root===undefined ? await api.smartPlaylistPreview(session,smart,seed,controller.signal) :
          await api.collectionSmartPlaylistPreview(root,smart,seed,controller.signal)
        if (!controller.signal.aborted) setPreview({scope,draft:smart,result})
      } catch (error) {
        if (!controller.signal.aborted) setPreview({scope,draft:smart,error:error instanceof Error ? error.message : 'Could not preview these rules.'})
      }
    },250)
    return ()=>{clearTimeout(timer);controller.abort()}
  },[smart,session,root,scope,seed])

  const currentPreview = preview?.draft===smart && preview?.scope===scope ? preview : undefined
  return <form aria-label="Smart playlist rules" className="smart-playlist-editor" onSubmit={e=>{
    e.preventDefault()
    if (!name.trim() || !smart) return
    save(list ? {kind:'update-smart',id:list.id,smart,seed} : {kind:'create-smart',name,smart,seed})
  }}>
    <div className="smart-playlist-layout">
      <div className="smart-playlist-form">
        <div className="smart-playlist-settings">
          {!list && <label>Name <input required maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label>}
          <label>Apply era preset <select value="" onChange={e=>{
            const preset = smartPresets.find(item=>item.id===e.target.value)
            if (!preset) return
            setMatch(preset.definition.match)
            setRules(preset.definition.rules.map((rule,key)=>({rule,key})))
            setNextKey(preset.definition.rules.length)
          }}>
            <option value="">Choose a preset</option>
            {smartPresets.map(preset=><option key={preset.id} value={preset.id}>{preset.name}</option>)}
          </select></label>
          <label>Match <select value={match} onChange={e=>setMatch(e.target.value==='any'?'any':'all')}>
            <option value="all">All rules</option><option value="any">Any rule</option>
          </select></label>
          <label>Order <select value={order} onChange={e=>setOrder(e.target.value==='random'?'random':'path')}>
            <option value="path">Track path</option><option value="random">Random</option>
          </select></label>
          <label>Track limit <input type="number" min={1} max={maxSmartTracks} placeholder="No limit"
            value={limit} onChange={e=>setLimit(e.target.value)}/></label>
          <label>Duration cap (minutes) <input type="number" min={0} step="any" placeholder="No cap"
            value={minutes} onChange={e=>setMinutes(e.target.value)}/></label>
          <label>Size cap (MiB) <input type="number" min={0} step="any" placeholder="No cap"
            value={mebibytes} onChange={e=>setMebibytes(e.target.value)}/></label>
        </div>
        <label>Exclude genres and their subgenres, one per line <textarea rows={2} maxLength={1000}
          value={exclusions} onChange={e=>setExclusions(e.target.value)}/></label>
        <div className="smart-playlist-rules">
          {rules.map(({rule,key},index)=>{
            const change = (next:SmartPlaylistRule)=>setRules(current=>current.map(item=>item.key===key?{rule:next,key}:item))
            return <fieldset key={key} className="smart-playlist-rule">
              <legend>Rule {index+1}</legend>
              <div className="smart-playlist-rule-fields">
                <label>Field <select value={rule.field} onChange={e=>change(defaults[e.target.value as SmartPlaylistRule['field']])}>
                  {Object.entries(labels).map(([field,label])=><option key={field} value={field}>{label}</option>)}
                </select></label>
                <RuleFields rule={rule} change={change}/>
                {rules.length>1 && <button type="button" className="playlist-secondary remove-smart-rule"
                  onClick={()=>setRules(current=>current.filter(item=>item.key!==key))}>Remove rule</button>}
              </div>
            </fieldset>
          })}
        </div>
        <div className="smart-playlist-actions">
          <button type="button" className="playlist-secondary" disabled={rules.length===maxSmartRules} onClick={()=>{
            setRules(current=>[...current,{rule:defaults.genre,key:nextKey}])
            setNextKey(nextKey+1)
          }}>Add rule</button>
          <div>
            <button type="button" className="playlist-secondary" onClick={cancel}>Cancel</button>
            <button disabled={!smart}>{list?'Save rules':'Create smart playlist'}</button>
          </div>
        </div>
      </div>
      <Preview result={currentPreview?.result} error={currentPreview?.error} pending={!!smart && !currentPreview} ready={!!smart}/>
    </div>
  </form>
}
