const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const { handle } = require('../scripts/session-docs.cjs')

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'audiator-docs-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' })
  const write = (file, content) => fs.writeFileSync(path.join(root, file), content)
  git('init', '-q')
  git('config', 'user.name', 'Audiator test')
  git('config', 'user.email', 'audiator-test@example.invalid')
  git('config', 'commit.gpgsign', 'false')
  write('.gitignore', '.audiator-usage/\n')
  write('package.json', '{"version":"0.6.0"}\n')
  write('source.txt', 'original\n')
  git('add', '.')
  git('commit', '-qm', 'Create fixture')
  return { root, git, write }
}

test('documentation review runs once for a changed turn and skips read-only work', t => {
  const { root, git, write } = fixture(t)
  const event = (hook, turn, extra) => handle({ hook_event_name: hook, session_id: 'session', turn_id: turn, ...extra }, root)

  event('UserPromptSubmit', 'read')
  assert.equal(event('Stop', 'read'), undefined)

  write('source.txt', 'existing edit\n')
  event('UserPromptSubmit', 'edit')
  write('source.txt', 'edit continued during this turn\n')
  event('UserPromptSubmit', 'edit')
  assert.equal(event('Stop', 'edit').decision, 'block')
  assert.equal(event('Stop', 'edit', { stop_hook_active: true }), undefined)
  assert.equal(event('Stop', 'edit'), undefined)

  event('UserPromptSubmit', 'commit')
  git('add', 'source.txt')
  git('commit', '-qm', 'Commit from a turn')
  assert.equal(event('Stop', 'commit').decision, 'block')

  event('UserPromptSubmit', 'plan', { permission_mode: 'plan' })
  write('source.txt', 'changed during planning\n')
  assert.equal(event('Stop', 'plan', { permission_mode: 'plan' }), undefined)
})

test('session close only refreshes marked release facts from the checkout', t => {
  const { root, git, write } = fixture(t)
  const state = '# Status\n\n<!-- release-status:start -->\nOld facts.\n<!-- release-status:end -->\n\nKeep these notes.\n'
  write('STATE.md', state)
  write('README.md', 'User guide.\n')
  git('tag', 'v0.5.0')
  git('tag', 'v0.7.0-beta.1')
  git('switch', '-qc', 'other')
  git('commit', '--allow-empty', '-qm', 'Unrelated future release')
  git('tag', 'v1.0.0')
  git('switch', '-q', '-')

  const event = { session_id: 'session', turn_id: 'turn' }
  handle({ ...event, hook_event_name: 'UserPromptSubmit' }, root)
  handle({ ...event, hook_event_name: 'SessionEnd' }, root)
  assert.equal(fs.readFileSync(path.join(root, 'STATE.md'), 'utf8'), state.replace('Old facts.',
    'Package version `0.6.0`. Latest reachable release tag `v0.5.0`.'))
  assert.equal(fs.readFileSync(path.join(root, 'README.md'), 'utf8'), 'User guide.\n')
  assert.equal(fs.existsSync(path.join(root, '.audiator-usage', 'docs-session.json')), false)

  const statePath = path.join(root, 'STATE.md')
  const oldTime = new Date('2026-01-01T00:00:00Z')
  fs.utimesSync(statePath, oldTime, oldTime)
  handle({ ...event, hook_event_name: 'SessionEnd' }, root)
  assert.equal(fs.statSync(statePath).mtimeMs, oldTime.getTime())
})
