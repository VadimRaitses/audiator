# Audiator decisions

These decisions explain the constraints behind the [functional requirements](REQUIREMENTS.md). Update this record when an agreed decision changes.

## Local library and state

- Use React and TypeScript with separate UI and server modules. Keep filesystem operations on the local Mac.
- Identify libraries by absolute root path. Keep SQLite in the project during development so browsing and playlist management work with read-only media. A changed mount path can create a separate library.
- Show physical folders and load direct contents on demand for fast startup. Keep metadata grouping in filters. Explicit sync reconciles external changes.
- Preserve drafts across same-tab refreshes and isolate them by session. Never save edits merely because the user navigates or refreshes.

## File safety

- Write metadata directly without backup copies, temporary MP3s or reading entire tracks into memory. Reject edits that would move audio. Direct writes can be interrupted, so require review and warn users to keep the drive connected.
- Verify file writes before batching catalog updates. Surface partial failures so users can retry individual tracks.
- Keep title edits independent of filenames. Album organization moves files only after review. Permanent deletion requires separate confirmation.
- Conversion needs temporary output for verification. Keep the source by default and require explicit replacement approval.
- Store playlists as ordered relative paths per library. Removing a playlist entry leaves the MP3 intact. Export M3U on request.

## Interface and maintenance

- Keep the player and editing controls visible on desktop. Scroll the tree and table independently and show errors in a dismissible dialog.
- Update functional requirements alongside feature changes and document Make targets in the README. Keep the [architecture map](ARCHITECTURE.md) and [development status](STATE.md) focused on their respective purposes.
