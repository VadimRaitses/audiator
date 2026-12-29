const fs = require('node:fs')
const {execFileSync} = require('node:child_process')
const run = (cmd,...args)=>execFileSync(cmd,args,{encoding:'utf8',maxBuffer:100*1024*1024}).trim()
const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/

function section(body,name) {
  const lines = body.replace(/<!--[\s\S]*?-->/g,'').split(/\r?\n/)
  const start = lines.findIndex(line=>line.trim().toLowerCase()==='## '+name)
  if (start<0) return ''
  const rest = lines.slice(start+1)
  const end = rest.findIndex(line=>/^#{1,2}\s/.test(line))
  return rest.slice(0,end<0 ? undefined : end).join('\n').trim()
}

function mergedNotes(pulls,commits,base) {
  const merged = pulls.filter(p=>p.merged_at && p.base.ref===base && commits.has(p.merge_commit_sha))
  const entries = new Map()
  for (const p of merged.sort((a,b)=>a.number-b.number)) {
    const body = p.body || ''
    const notes = section(body,'release notes') || section(body,'changes')
    const details = notes ? '\n'+notes.split('\n').map(line=>'  '+line).join('\n') : ''
    entries.set(p.number,'- '+p.title.replace(/[\r\n]+/g,' ')+' ([#'+p.number+']('+p.html_url+'))'+details)
  }
  return [...entries.values()].join('\n')
}

function updateChangelog(text,version,notes) {
  if (!versionPattern.test(version) || !notes) throw Error('Expected a numeric version and merged pull requests')
  const blocks = text.replace(/\r\n/g,'\n').split(/^## /m)
  if (!blocks[1]?.startsWith('Unreleased\n')) throw Error('Missing Unreleased heading')
  const heading = version+'\n'
  const existing = blocks.findIndex(b=>b.startsWith(heading))
  if (existing!==-1 && existing!==2) throw Error('Cannot change a historical release')
  const pending = blocks[1].slice('Unreleased'.length).trim()
  const previous = existing===2 ? blocks[2].slice(heading.length).trim() : ''
  const manual = previous.split(/^<!-- merged-pull-requests -->$/m)[0].trim()
  const generated = '<!-- merged-pull-requests -->\n### Merged pull requests\n\n'+notes
  blocks[1]='Unreleased\n\n'
  blocks.splice(2,existing===2 ? 1 : 0,heading+'\n'+[pending,manual,generated].filter(Boolean).join('\n\n')+'\n\n')
  return blocks.join('## ').trimEnd()+'\n'
}

function main() {
  const {VERSION,BASE,GITHUB_REPOSITORY} = process.env
  if (!versionPattern.test(VERSION)) throw Error('Enter MAJOR.MINOR.PATCH without v')
  const tags = run('git','tag','--merged','HEAD','--sort=-version:refname').split('\n')
  const previous = tags.find(tag=>tag.startsWith('v') && versionPattern.test(tag.slice(1)))
  if (!previous) throw Error('No previous release tag on this branch')
  const compare = (a,b)=>a.split('.').reduce((result,n,i)=>result || Number(n)-Number(b.split('.')[i]),0)
  if (compare(VERSION,previous.slice(1))<=0 || compare(VERSION,require('../package.json').version)<0 ||
      run('git','tag','--list','v'+VERSION)) throw Error('Choose a newer, untagged release version')
  const commits = new Set(run('git','rev-list',previous+'..HEAD').split('\n'))
  const pulls = JSON.parse(run('gh','api','--paginate','--slurp',
    'repos/'+GITHUB_REPOSITORY+'/pulls?state=closed&base='+encodeURIComponent(BASE)+'&per_page=100')).flat()
  const notes = mergedNotes(pulls,commits,BASE)
  if (!notes) throw Error('No merged pull requests since '+previous)
  const file = 'CHANGELOG.md'
  fs.writeFileSync(file,updateChangelog(fs.readFileSync(file,'utf8'),VERSION,notes))
  run('npm','version',VERSION,'--allow-same-version','--no-git-tag-version','--ignore-scripts')
  run('node','desktop/check-release.cjs','v'+VERSION)
  console.log('Prepared v'+VERSION+' from '+previous+'..HEAD')
}

if (require.main===module) main()
module.exports = {mergedNotes,updateChangelog}
