import { useState } from 'react'
import type { Playlist, PlaylistAction } from '../model'
import { maxSmartRules, maxSmartTracks, type SmartPlaylistRule } from '../smart-playlist'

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
    <label>Condition <select value={rule.op} onChange={e=>change({...rule,op:e.target.value==='contains'?'contains':'is'})}>
      <option value="is">Is</option><option value="contains">Contains</option>
    </select></label>
    <label>{rule.field==='artist'?'Artists, one per line':'Genre'} {rule.field==='artist' ?
      <textarea required rows={2} maxLength={1000} value={rule.value} onChange={e=>change({...rule,value:e.target.value})}/> :
      <input required maxLength={1000} value={rule.value} onChange={e=>change({...rule,value:e.target.value})}/>}</label>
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

export function SmartPlaylistEditor({list,save,cancel}:{list?:Playlist,save:(action:PlaylistAction)=>void,cancel:()=>void}) {
  const [name,setName] = useState(list?.name || '')
  const [match,setMatch] = useState(list?.smart?.match || 'all')
  const [order,setOrder] = useState(list?.smart?.order || 'path')
  const [limit,setLimit] = useState(list?.smart?.limit?.toString() || '')
  const [rules,setRules] = useState((list?.smart?.rules || [defaults.genre]).map((rule,key)=>({rule,key})))
  const [nextKey,setNextKey] = useState(rules.length)
  return <form aria-label="Smart playlist rules" className="smart-playlist-editor" onSubmit={e=>{
    e.preventDefault()
    if (!name.trim() || rules.some(({rule})=>'value' in rule && typeof rule.value==='string' && !rule.value.trim())) return
    const smart = {match,order,rules:rules.map(({rule})=>rule),limit:limit ? Number(limit) : undefined}
    save(list ? {kind:'update-smart',id:list.id,smart} : {kind:'create-smart',name,smart})
  }}>
    <div className="smart-playlist-settings">
      {!list && <label>Name <input required maxLength={100} value={name} onChange={e=>setName(e.target.value)}/></label>}
      <label>Match <select value={match} onChange={e=>setMatch(e.target.value==='any'?'any':'all')}>
        <option value="all">All rules</option><option value="any">Any rule</option>
      </select></label>
      <label>Order <select value={order} onChange={e=>setOrder(e.target.value==='random'?'random':'path')}>
        <option value="path">Track path</option><option value="random">Random</option>
      </select></label>
      <label>Track limit <input type="number" min={1} max={maxSmartTracks} placeholder="No limit"
        value={limit} onChange={e=>setLimit(e.target.value)}/></label>
    </div>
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
        <button>{list?'Save rules':'Create smart playlist'}</button>
      </div>
    </div>
  </form>
}
