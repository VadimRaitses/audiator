# Changelog

## Unreleased

### Release documentation

- Create draft notes from the version's changelog and GitHub's merged pull request summary before desktop validation starts.
- Allow maintainers to backfill a missing draft for an existing tag without rebuilding or retagging.
- Attach both desktop downloads and SHA-256 checksums after successful builds. Publication remains manual.

## 0.3.0

### Library and playback

- Browse local folders and USB drives, restore selections and unsaved edits, and sync folders after external changes.
- Play tracks with seeking, previous, next and shuffle controls. Inspect file details and open folders in Finder or File Explorer.
- Manage playlists per library and import or download M3U files.

### Metadata and organization

- Edit MP3 and FLAC tags in bulk, derive MP3 titles from filenames and organize tracks by album.
- Search for artist discographies and album artwork. Preview and save a folder cover.
- Convert selected audio files or folders to 320 kbps MP3 with FFmpeg.

### Library health

- Track missing metadata, artwork, low bitrates and possible duplicates in an incremental SQLite index.
- Compare collections using file contents, track metadata and optional acoustic matching. Review results without automatic deletion.

### Desktop and distribution

- Add macOS and Windows desktop builds, pull request checks and a tagged release workflow with macOS notarization support.

### Known limitations

- Direct tag writes do not create backups. Verify edits on disposable files first.
- Windows builds are unsigned. Shanling M0 Pura playlist import still needs device verification.
