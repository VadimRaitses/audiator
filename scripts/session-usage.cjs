const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { DatabaseSync } = require('node:sqlite')

function records(file) {
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(line => {
    try { return JSON.parse(line) } catch { return null }
  }).filter(Boolean)
}

function save({ session_id: id, transcript_path: file }, root, title) {
  if (!id || !file) throw Error('Missing Codex session ID or transcript')
  let usage, timestamp, model
  const models = new Set()
  for (const { type, payload, timestamp: time } of records(file)) {
    if (type === 'session_meta' && payload.id !== id) return
    if (type === 'turn_context') model = payload.model
    if (type === 'event_msg' && payload.type === 'token_count' && payload.info?.total_token_usage) {
      usage = payload.info.total_token_usage
      timestamp = time
      if (model) models.add(model)
    }
  }
  if (!usage) return
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex')
  const index = path.join(home, 'session_index.jsonl')
  const name = fs.existsSync(index) && records(index).findLast(row => row.id === id)?.thread_name
  const dir = path.join(root, '.audiator-usage')
  fs.mkdirSync(dir, { recursive: true })
  const db = new DatabaseSync(path.join(dir, 'sessions.sqlite'))
  try {
    db.exec('PRAGMA busy_timeout=3000; BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, updated, feature, models, uncached, cached, output, total)')
    const previous = db.prepare('SELECT feature FROM sessions WHERE id=?').get(id)
    const feature = title || previous?.feature || name || 'Untitled'
    const cached = usage.cached_input_tokens ?? 0
    db.prepare('INSERT OR REPLACE INTO sessions VALUES (?,?,?,?,?,?,?,?)').run(
      id, timestamp, feature, [...models].join(', '), usage.input_tokens - cached,
      cached, usage.output_tokens, usage.total_tokens)
    const rows = db.prepare('SELECT * FROM sessions ORDER BY updated DESC').all()
    const lines = ['| Last usage (UTC) | Feature | Models | Uncached input | Cached input | Output | Total | Session |',
      '|---|---|---|---:|---:|---:|---:|---|']
    for (const r of rows) {
      const label = r.feature.replace(/[|\r\n]/g, ' ').replaceAll('<', '&lt;')
      lines.push('| ' + [r.updated, label, r.models, r.uncached, r.cached, r.output, r.total, r.id].join(' | ') + ' |')
    }
    const report = path.join(dir, 'sessions.md')
    fs.writeFileSync(report + '.tmp', lines.join('\n') + '\n')
    fs.renameSync(report + '.tmp', report)
    db.exec('COMMIT')
  } finally { db.close() }
}

if (require.main === module) {
  save(JSON.parse(fs.readFileSync(0, 'utf8')), path.resolve(__dirname, '..'), process.argv[2])
}
module.exports = { save }
