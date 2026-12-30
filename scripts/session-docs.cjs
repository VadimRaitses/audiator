const { execFileSync } = require('node:child_process')
const fs = require('node:fs')
const path = require('node:path')

const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/
const releaseBlock = /^(<!-- release-status:start -->)(\r?\n)[\s\S]*?^<!-- release-status:end -->$/m
const review = 'Review the documentation for the Audiator changes made in this turn. Update only what the verified changes warrant. Keep STATE.md brief, update AGENTS.md for changes to contributor or Codex guidance, REQUIREMENTS.md for behavior changes, README.md for user-facing instructions, and the changelog or other relevant docs as needed. Respect the user’s scope. If the docs already reflect the work, finish without edits.'

function git(root, ...args) {
  return execFileSync('git', ['--no-optional-locks', ...args], { cwd: root, encoding: 'utf8' })
}

function snapshot(root) {
  const head = git(root, 'rev-parse', 'HEAD').trim()
  const changes = git(root, 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all')
    .split('\0').filter(Boolean).map(entry => {
      const stat = fs.lstatSync(path.join(root, entry.slice(3)), { throwIfNoEntry: false })
      return [entry, stat?.mtimeMs ?? null, stat?.size ?? null]
    })
  return { head, changes }
}

function refreshReleaseStatus(root) {
  const statePath = path.join(root, 'STATE.md')
  if (!fs.lstatSync(statePath, { throwIfNoEntry: false })?.isFile()) return
  const state = fs.readFileSync(statePath, 'utf8')
  if (!releaseBlock.test(state)) return

  const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'))
  if (!stableVersion.test(version)) throw Error('Expected a stable Audiator package version')
  const tag = git(root, 'tag', '--merged', 'HEAD', '--sort=-version:refname', '--list', 'v*')
    .split('\n').find(value => value.startsWith('v') && stableVersion.test(value.slice(1)))
  const release = tag ? ` Latest reachable release tag \`${tag}\`.` : ''
  const updated = state.replace(releaseBlock, (_, start, newline) => [start,
    `Package version \`${version}\`.${release}`, '<!-- release-status:end -->'].join(newline))
  if (updated === state) return

  const directory = path.join(root, '.audiator-usage')
  fs.mkdirSync(directory, { recursive: true })
  const temporary = fs.mkdtempSync(path.join(directory, 'state-'))
  try {
    const replacement = path.join(temporary, 'STATE.md')
    fs.writeFileSync(replacement, updated, { mode: fs.statSync(statePath).mode & 0o777 })
    if (fs.readFileSync(statePath, 'utf8') === state) fs.renameSync(replacement, statePath)
  } finally {
    fs.rmSync(temporary, { recursive: true, force: true })
  }
}

function handle(event, root) {
  const { hook_event_name: hook, session_id: session, turn_id: turn } = event
  if (typeof session !== 'string' || !/^[a-z0-9_-]+$/i.test(session)) return
  const directory = path.join(root, '.audiator-usage')
  const baselineFile = path.join(directory, `docs-${session}.json`)

  if (hook === 'SessionEnd') {
    fs.rmSync(baselineFile, { force: true })
    refreshReleaseStatus(root)
    return
  }

  if (!turn || event.permission_mode === 'plan' || event.stop_hook_active) return
  const baseline = fs.existsSync(baselineFile) ? JSON.parse(fs.readFileSync(baselineFile, 'utf8')) : undefined
  if (hook === 'UserPromptSubmit' && baseline?.turn !== turn) {
    fs.mkdirSync(directory, { recursive: true })
    fs.writeFileSync(baselineFile, JSON.stringify({ turn, snapshot: snapshot(root) }))
  }
  if (hook === 'Stop' && baseline?.turn === turn) {
    fs.rmSync(baselineFile, { force: true })
    if (JSON.stringify(snapshot(root)) !== JSON.stringify(baseline.snapshot)) {
      return { decision: 'block', reason: review }
    }
  }
}

if (require.main === module) {
  const response = handle(JSON.parse(fs.readFileSync(0, 'utf8')), path.resolve(__dirname, '..'))
  if (response) console.log(JSON.stringify(response))
}
module.exports = { handle }
