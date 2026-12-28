# Audiator architecture

Audiator runs a React interface and a local Node.js server on macOS. Run `make start` to bundle the UI and launch the server. The browser sends requests to the server, which owns filesystem access and SQLite.

## Where to make changes

| Area | Entry points and responsibilities |
| --- | --- |
| Browser | `src/ui/main.tsx` mounts `App.tsx`. The app coordinates selection, dialogs and operations. `app.css` controls layout and themes. |
| API | `src/ui/api.ts` calls routes in `src/server/http.ts`. Shared request and result types live in `src/model.ts`. |
| Browsing | `src/server/library.ts` discovers files and reconciles syncs. UI modules `browse.ts` and `session.ts` derive visible tracks and manage navigation and drafts. |
| Persistence | `src/server/catalog.ts` owns the SQLite schema and catalog updates. `state.ts` tracks registered files and their identity in memory. |
| Editing | `TagEditor.tsx` and `metadata.ts` prepare changes. Server modules `save.ts` and `tag-file.ts` coordinate writes using `tags.ts`, `id3v1.ts` and `mpeg.ts`. Native FLAC comment edits use `flac.ts`. |
| Playback | `Player.tsx` and `queue.ts` control playback order. `src/server/audio.ts` streams registered audio. `src/formats.ts` maps file types. `src/server/media.ts` provides metadata and FFmpeg fallback playback. |
| Playlists | `Playlists.tsx` handles the picker, editor and M3U download. `import-playlist.ts` resolves loaded tracks for import. `src/server/playlists.ts` stores ordered paths and resolves them for playback. |
| File operations | Server modules `organize.ts`, `delete-track.ts` and `convert.ts` handle moves, deletion and FFmpeg conversion. `volume.ts` checks mount status. |

## Data lifetime

- **On the drive** MP3 tags and physical paths are authoritative. Sync a common parent after external moves.
- **In SQLite** the selected absolute root separates folder state, catalog entries, update markers and playlists. Development uses `audiator.sqlite` in the project root.
- **In memory** the active session maps track IDs to files. A new library session invalidates previous registrations.
- **In the browser** session storage restores selections and drafts on refresh. Theme preference persists separately.

For a save, follow the request from the editor through the API to the file writer. Successful file changes update SQLite in a batch. The UI reconciles per-track results and retains failures for review.
