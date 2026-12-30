const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const { save } = require('../scripts/session-usage.cjs')

test('session report replaces cumulative totals and retains the feature', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'audiator-usage-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const file = path.join(root, 'session.jsonl')
  const event = { session_id: 'example', transcript_path: file }
  for (const input of [30, 50]) {
    const usage = { input_tokens: input, cached_input_tokens: 20, output_tokens: 5, total_tokens: input + 5 }
    fs.appendFileSync(file, JSON.stringify({ type: 'event_msg', timestamp: 'now',
      payload: { type: 'token_count', info: { total_token_usage: usage } } }) + '\n')
    save(event, root, input === 30 ? 'Artwork' : undefined)
  }
  const report = fs.readFileSync(path.join(root, '.audiator-usage/sessions.md'), 'utf8')
  assert.equal(report.trim().split('\n').length, 3)
  assert.match(report, /Artwork .* 30 \| 20 \| 5 \| 55 \| example/)
})
