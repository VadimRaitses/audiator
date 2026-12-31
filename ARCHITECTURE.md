# Audiator architecture

Audiator runs a React interface and a local Node.js server on macOS. Run `make start` to bundle the UI and launch the server. The browser sends requests to the server, which owns filesystem access and SQLite.

## Desktop entry points

`mac/main.m` hosts WebKit and `windows/Program.cs` hosts WebView2. Each launcher starts its bundled Node service with `AUDIATOR_DESKTOP=1` and a per-user `AUDIATOR_DATA_DIR`. The service prints its loopback URL to stdout. The launcher loads it in the embedded view. `desktop/stage.cjs` prepares shared runtime assets and `src/server/platform.ts` handles platform-specific folder selection and file moves.

## Where to make changes

| Area | Entry points and responsibilities |
| --- | --- |
| Browser | `src/ui/main.tsx` mounts `App.tsx`. The app coordinates selection, dialogs and operations. `AppShell.tsx` owns workspace navigation and layout. `SplitWorkspace.tsx` manages the library panels, and `TreePanel.tsx` shares list presentation and keyboard movement without changing the domain trees. |
| API | `src/ui/api.ts` calls routes in `src/server/http.ts`. Shared request and result types live in `src/model.ts`. |
| Collections | `src/server/collections.ts` reads saved health data or partial catalog entries, indexes mounted folders in a temporary SQLite table and publishes complete snapshots transactionally. `src/ui/Collections.tsx` handles browsing, offline playlist editing and storage estimates. `compareCollections.ts` pairs tracks in memory without filesystem writes. |
| Browsing | `src/server/library.ts` discovers files and reconciles syncs. UI modules `browse.ts` and `session.ts` derive visible tracks and manage navigation and drafts. |
| Persistence | `src/server/catalog.ts` owns the SQLite schema and catalog updates. `state.ts` tracks registered files and their identity in memory. |
| Editing | `TagEditor.tsx` and `metadata.ts` prepare changes. Server modules `save.ts` and `tag-file.ts` coordinate writes using `tags.ts`, `id3v1.ts` and `mpeg.ts`. Native FLAC comment edits use `flac.ts`. |
| Playback | `Player.tsx` and `queue.ts` own the persistent main queue. `PlaybackBoundary.tsx` and `audition.ts` coordinate the main audio element and audition sources. `src/server/audio.ts` streams registered audio. `src/formats.ts` maps file types. `src/server/media.ts` provides metadata and FFmpeg fallback playback. |
| Playlists | `Playlists.tsx` handles the picker, editor and M3U download. `import-playlist.ts` resolves loaded tracks for M3U import. `playlists.ts` resolves manual and smart playlists for playback. `smart-playlists.ts` matches rules against the catalog and Collections indexes. |
| File operations | `organize.ts` groups tracks by album. `organization.ts` previews and applies naming templates, then reconciles local playlist references and the library. `import-tracks.ts` stages drag-and-drop audio uploads and publishes them without overwriting existing paths. `delete-track.ts` and `convert.ts` handle deletion and conversion. |

## Artwork and health

- Audio Analysis runs its own resumable scan and stores waveform results in
  `audiator.sqlite-analysis` beside the main catalog. `audio-analysis.ts`
  coordinates the scan and checks source identity. `waveform.ts` streams
  decoded samples through bounded peak and RMS aggregation. The inspector
  uses the regular range-capable audio stream.

- `ArtworkDialog.tsx` prepares JPEG previews in the UI. `AlbumArtworkGrid.tsx` groups loaded tracks and requests covers through their registered IDs. `artwork.ts` resolves folder and embedded images. `cover-search.ts` limits cover requests to MusicBrainz results and archive hosts.
- The Library health workspace in `HealthDialog.tsx` polls the cancellable job in `health.ts`. It traverses roots separately from the active folder tree. `health-watch.ts` coalesces external changes and checks for reconnects. Audiator writes enqueue scoped updates through `queueHealth` and `tagsChanged`. `health-store.ts` publishes the report and membership together in `health_reports` and `health_members`. The SQLite `health_cache` table stores per-file facts, hashes and sampled fingerprints. `fingerprint.ts` uses local FFmpeg audio spectra.
- `MusicLink.tsx` builds user-initiated artist and album searches. Desktop shells send Google search links to the system browser.

## Data lifetime

- **On the drive** MP3 tags and physical paths are authoritative. Sync a common parent after external moves.
- **In SQLite** the selected absolute root separates folder state, catalog entries, update markers and playlists. Development uses `audiator.sqlite` in the project root.
- **In memory** the active session maps track IDs to files. A new library session invalidates previous registrations.
- **In the browser** session storage restores selections and drafts on refresh. Theme, table density and panel widths use port-independent localhost cookies.
- **Appearance** uses the palette registry in `src/ui/theme-schemes.json`. `src/ui/theme.ts` validates schemes and maps the 32 roles to CSS properties. The build inlines `theme-startup.ts` before the stylesheet so the selected palette is applied before React mounts.

For a save, follow the request from the editor through the API to the file writer. Successful file changes update SQLite in a batch. The UI reconciles per-track results and retains failures for review.
