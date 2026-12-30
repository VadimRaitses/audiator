# Repository Guidelines

## Project documentation

Read the first two documents at the start of each session. Reuse any content
already supplied in context. Consult the others only as needed.

| File | Purpose | When to read |
|---|---|---|
| [AGENTS.md](AGENTS.md) | Development rules and commands | Every session |
| [STATE.md](STATE.md) | Current version and outstanding work | Every session |
| [ARCHITECTURE.md](ARCHITECTURE.md) | Source code navigation | When needed |
| [REQUIREMENTS.md](REQUIREMENTS.md) | Detailed feature behavior | Relevant sections only |
| [DECISIONS.md](DECISIONS.md) | Previous design decisions | When needed |

Update the relevant document when its subject changes. Keep STATE.md brief
and link to details instead of duplicating them.

## Documentation at the end of a session

The Codex hooks in `.codex/hooks.json` run a single documentation review
before a turn finishes if it changed the working tree or committed changes.
Update only the documents affected by the work. Use README.md for user-facing
instructions, REQUIREMENTS.md for feature behavior, and AGENTS.md for
contributor guidance. The SessionEnd hook refreshes the package version and
latest locally reachable stable tag inside the marked block in STATE.md.
Review and commit any resulting documentation changes with the related work.
Codex requires project hooks to be trusted before it runs them. Use `/hooks`
to review any new or changed entries.

## Model routing and delegation

Use Sol for routine work. Handle small tasks directly. Automatically delegate
complex or high-risk work to core when the main model is Sol. When already
using Astra, handle core work directly. Delegate independent routine work
when it saves time or avoids keeping large context in the main conversation.

- `ui` (GPT-6.2 Sol, low) handles styling, themes, icons and layout.
- `developer` (GPT-6.2 Sol, medium) handles straightforward features, simple
  fixes, documentation and tests.
- `core` (GPT-6.3 Astra, high) handles architecture, complex debugging,
  database design and migrations, metadata repair and file integrity,
  including deletion and conversion.

Use the roles in `.codex/config.toml` or explicitly select the listed model
and effort if named roles are unavailable. Use fresh worker context and give
each worker a concise goal, relevant paths, constraints and acceptance checks.
Limit delegation to two concurrent workers with separate edit scopes. Workers
report back to the parent instead of delegating further. Respect explicit user
model and delegation choices.

Read only relevant sections of files. Keep tool output and reports concise.
Run focused checks during development. The parent verifies integration and
runs `make test` once for significant changes. Use disposable files for write tests.

## Project structure and style

Keep the React interface in `src/ui/`, Node.js filesystem and SQLite code in
`src/server/`, and shared TypeScript modules in `src/`. Keep file discovery
separate from tag extraction. Keep `node_modules/` out of version control.

Use two-space indentation, descriptive kebab-case module names, PascalCase
React components and types, and camelCase functions and variables.

## Development commands

- `make install` installs locked dependencies with `npm ci`.
- `make start` builds the UI and starts the local development server.
- `npm run check` checks TypeScript without emitting files.
- `node --import tsx --test test/formats.test.js` runs one test file.
- `make test` checks types and runs all `test/*.test.js` files.
- `make build` bundles the UI. `make desktop` builds the host desktop app.

## Testing and contributions

Add Node.js tests in `test/*.test.js` and small audio samples in
`test/fixtures/`. For metadata work, cover successful extraction, empty
directories, missing tags and unreadable files as applicable.

Use short imperative commit subjects. In pull requests, describe behavior
changes, link related issues and list verification commands and results.
Include sample input and expected output for metadata changes.

## Local session metrics

Codex's SessionEnd hook updates the Git-ignored `.audiator-usage/sessions.md`.
Use a descriptive session title for the feature. The report uses the local
Codex thread title as a label and counts main-thread tokens only. Resuming
the same session updates its row. Never commit the report or its database.
