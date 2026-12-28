# Contributing to Audiator

## Set up a development copy

Fork the repository and clone your fork. On macOS, install Node.js 24, npm, Make and FFmpeg. Run these commands from the repository root.

```sh
make install
make start
```

Use a disposable music folder. Audiator writes tags directly and permanently deletes files when you confirm deletion. It can automatically reopen a previously selected library.

## Make a change

- Keep file access and SQLite operations in `src/server/`, React components in `src/ui/` and shared types in `src/model.ts`.
- Use two spaces for indentation. Follow nearby TypeScript conventions and keep changes focused.
- Add regression tests in `test/*.test.js`. Generate temporary MP3 fixtures instead of committing music or personal library data.
- Update [functional requirements](REQUIREMENTS.md) and the [README](README.md) when behavior changes.

## Verify and submit

Run `npm run build` and `make test`. The test command checks TypeScript and runs the Node.js test suite. FFmpeg-dependent tests skip if FFmpeg is missing.

Use a short imperative commit subject such as `Preserve slashes in artist tags`. In your pull request, describe the change, link relevant issues and list checks run, including skipped tests. Include screenshots for visual changes with personal paths and track names removed.

For sensitive reports, follow the [security policy](SECURITY.md).
