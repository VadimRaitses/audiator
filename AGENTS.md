# Repository Guidelines

## Project Structure

Audiator is a CommonJS Node.js package with TypeScript tooling. The root contains `package.json` and `package-lock.json`. The declared entry point, `index.js`, does not yet exist. There are no source, test, or asset directories yet.

When adding the first implementation, place modules in `src/`, tests in `test/`, and small audio samples in `test/fixtures/`. Keep file discovery with `fast-glob` separate from tag extraction with `music-metadata` so each can be tested independently. Keep generated dependencies in `node_modules/` out of version control.

## Development Commands

- Run `npm ci` from the project root to install the locked dependencies.
- Run `npx tsx src/index.ts` to execute a TypeScript entry point once that file exists.
- Run `npx tsc --noEmit` to check types once a `tsconfig.json` is in place.

No build or start script is configured. When adding one, align the package’s `main` field with the file consumers will load.

## Coding Style and Naming

No formatter or linter is configured. For new files, use two-space indentation to match `package.json`. Prefer descriptive kebab-case filenames such as `read-tags.ts`, camelCase for functions and variables, and PascalCase for types.

## Testing

`npm test` currently prints an error and exits with status 1. No test framework or coverage threshold is configured. When adding tests, use `*.test.ts` filenames and replace the placeholder script with the test runner command. Cover empty directories, missing tags, and unreadable files alongside successful metadata extraction.

## Commits and Pull Requests

This checkout has no Git history to establish a commit convention. Use short imperative subjects such as `Handle missing artist tags`. In pull requests, describe the behavior change, link related issues, and list verification commands and results. For metadata changes, include a sample input and expected output.
