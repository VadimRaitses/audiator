# Changelog

## Unreleased

## 0.8.1

- Use a shared workspace rail, adjustable library panels and a persistent player with waveform and duplicate audition.
- Preview and customize a shared palette in Appearance, with Reference Copper as the default for new users.

- Build smart playlists from era presets, match genre aliases and subgenres, exclude genre branches, and preview duration and storage limits before saving.
- Filter Audio Analysis results for playback problems or legacy MP3 tags. Review tag migration from the inspector or save a verified recovered copy of an MP3 with recoverable frame errors.
- Recover Audio Analysis waveforms from MP3s with isolated frame errors and show clearer messages for unreadable tracks.

<!-- merged-pull-requests -->
### Merged pull requests

-  Unify Audiator workspaces and improve playback, playlists, and audio recovery ([#15](https://github.com/VadimRaitses/audiator/pull/15))

## 0.8.0

- Keep Music library folder navigation responsive by prioritizing folder reads and using smaller responses for loaded folder toggles.
- Analyze MP3 and FLAC waveforms in a separate workspace with local caching, the shared folder tree, disk-wide genre filters, playback scrubbing, and an RMS loudness overlay.
- Preview and migrate indexed MP3 tags to ID3v2.3 in Library health, with Unicode or ISO-8859-1 encoding and undo for the latest batch.

<!-- merged-pull-requests -->
### Merged pull requests

- Add Audio Analysis and safe MP3 tag migration ([#13](https://github.com/VadimRaitses/audiator/pull/13))
  - Inspect MP3 and FLAC tracks offline with a scrubbable waveform and an optional RMS loudness overlay.
  - Analyze a track, folder, or drive in batches. Filter by genre, band name, or regex and review matching tracks alongside the folder tree.
  - Pause, resume, or cancel analysis. Audiator saves completed results locally and reuses them for unchanged tracks.
  - In Library health, preview and migrate supported MP3 tags to ID3v2.3 with Unicode or ISO-8859-1. Migration preserves audio bytes and supports undo for the latest batch.
  - Keep Music library responsive by prioritizing folder reads over background analysis and avoiding catalog reloads when toggling folders that are already loaded.

## 0.7.0

- Restore duplicate playback and keep selection while a remounted drive’s matches are rechecked.
- Open duplicate copies’ folders, review groups that share a folder, and keep the review there after removing a copy.
- Play tracks from the current folder directly in Tag cleanup.
- Save selected MP3 tag edits when two verified ID3 tags precede the audio. Keep both tags and preserve unrelated frames.
- Create rule-based smart playlists with saved filters, optional random selection and M3U export.
- Preview and apply metadata-based naming templates for checked tracks and entire album folders.
- Browse loaded albums in an artwork grid that opens their tracks in Music library.
- Drag audio files or folders into Music library to copy them into the selected folder without replacing existing files.

<!-- merged-pull-requests -->
### Merged pull requests

- Tag Audiator releases when release PRs merge ([#10](https://github.com/VadimRaitses/audiator/pull/10))
- Add smart playlists and library organization for Audiator v0.7.0 ([#11](https://github.com/VadimRaitses/audiator/pull/11))
  - Create smart playlists from artist, genre, release year, bitrate, date first indexed, and artwork rules. Set optional track limits, reshuffle matches, and export the results as M3U.
  - Preview and apply configurable naming templates for selected tracks and album folders. Whole-folder renames carry artwork and sidecar files together and update Audiator playlist references.
  - Browse loaded albums in an artwork grid. Drop audio files or folders into the selected library folder to copy them without replacing existing files.
  - Play the current folder from Tag cleanup. Save selected MP3 fields in both supported ID3 tags while preserving unrelated frames and audio.
  - Open duplicate copy folders in Finder or File Explorer and review groups that share a folder. Stay in the current review after removal, and keep listening while a remounted drive’s matches are rechecked.

## 0.6.0

- Discover MusicBrainz releases from album folders and recognize individual songs with AcoustID. Review match evidence and approve individual tags, including release year and track number. Preview matched release artwork and save it as a folder cover.
- Save MP3 tag edits when existing ID3 frames carry the file-alter preservation flag. Preserve unrelated frames and audio bytes.
- Fall back to Apple iTunes Store for album genre suggestions when MusicBrainz has no result or is unavailable. Show the matched album and allow a manual Google search.

<!-- merged-pull-requests -->
### Merged pull requests

-  Add metadata discovery and album genre fallback for Audiator v0.6.0 ([#8](https://github.com/VadimRaitses/audiator/pull/8))
  - Find MusicBrainz release editions from an album folder, review track matches, and save selected title, artist, album, year, and track number changes.
  - Preview matched release artwork and save it separately as `cover.jpg`.
  - Recognize individual recordings with AcoustID when Chromaprint and AcoustID keys are configured.
  - Fall back to the Apple iTunes Store when MusicBrainz cannot suggest an album genre, with a manual Google search option.
  - Save MP3 tag edits when existing ID3 frames carry the file-alter preservation flag while preserving audio and unrelated frames.

## 0.5.0

- Suggest genres from MusicBrainz in Tag cleanup by artist or album.

- Export M0 Pura playlists with card-root paths and import them back into Audiator.

- Review missing or inconsistent artist, album and genre tags in a folder tree and preview selected changes before saving.

- Compare mounted NAS folders and SD cards in Collections, including missing artists, albums, tracks, quality differences and original-size estimates.
- Browse and search cached tracks offline, prepare playlists locally and check for missing files before M3U export.

<!-- merged-pull-requests -->
### Merged pull requests

- Add Collections, offline playlists, tag cleanup and MusicBrainz genre search ([#6](https://github.com/VadimRaitses/audiator/pull/6))
  ### Collections
  - Compare music collections across NAS folders and SD cards.
  - Identify missing artists, albums and tracks.
  - Compare metadata, file paths and audio quality.
  - Estimate original storage requirements.
  - Browse and search indexed collections while offline.
  
  ### Tag cleanup
  - Review missing or inconsistent artist, album and genre tags
    across a folder tree.
  - Preview metadata changes before saving.
  - Apply selected changes to MP3 and FLAC files.
  - Search MusicBrainz by artist or album for genre suggestions.
  
  ### Playlists
  - Create and edit playlists using offline collections.
  - Check for missing files before exporting playlists.
  - Export M3U playlists with Shanling M0 Pura card-root paths.
  - Import compatible playlists back into Audiator.
  
  ### Improvements
  - Provide clearer error messages when an outdated Audiator
    service does not support newly introduced features.

## 0.4.0

- Browse duplicate groups in a compact artist and track tree.
- Compare duplicate groups side by side, switch playback between copies and review quality and metadata differences.
- Remember intentional copies and preview playlist impact before confirming individual removals.
- Decode legacy Cyrillic MP3 tags in saved health reports and new duplicate comparisons.

- Run validation on Linux and publish Windows builds only. Local macOS builds remain available.

<!-- merged-pull-requests -->
### Merged pull requests

- Add Duplicate Manager with cross-drive playback and confirmed removal ([#4](https://github.com/VadimRaitses/audiator/pull/4))
  - Review duplicate recordings across drives in a searchable artist and track tree.
  - Compare file paths, audio quality and metadata side by side. Switch between copies at the same playback position when supported.
  - Keep intentional duplicates out of the review list and restore them later.
  - Preview playlist impact and possible metadata or quality loss before permanently deleting a single copy.
  - Read legacy Cyrillic MP3 tags in cached health reports without rescanning.

## 0.3.1

### MP3 editing

- Show a Fix badge on affected MP3 tracks and preview repairs for extra padding or an empty second ID3 tag.
- Support ID3v2.3 duration frames with the file-alter flag. Preserve empty secondary ID3 tags and zero padding before audio, verifying three MP3 frames after gaps up to 64 KiB.

### Library selection

- Reopen the most recently used available library on startup. List known drives and folders when all saved paths are unavailable.
- Keep long folder names on one line when hover controls appear. Hover over a truncated name to see it in full.

### Library health

- Resume interrupted scans when reopening a library and show background progress. Restore a provisional dashboard from older cached tracks while verifying files.
- Preserve the last completed report and reuse analysis for verified unchanged files after a library rename.

### Playback

- Drag the progress slider or click the timeline to seek forward and backward during playback.

### Release documentation

- Run **Prepare release** after merging feature PRs to collect their release notes and open a changelog and version update PR.

- Create draft notes from the version's changelog and GitHub's merged pull request summary before desktop validation starts.
- Allow maintainers to backfill a missing draft for an existing tag without rebuilding or retagging.
- Attach both desktop downloads and SHA-256 checksums after successful builds. Publication remains manual.

<!-- merged-pull-requests -->
### Merged pull requests

- release automation usb management state, know drives health, recover … ([#2](https://github.com/VadimRaitses/audiator/pull/2))
  ### Library management
  - Automatically reopen the most recently available USB drive.
  - Display a known drives dialog when saved libraries are unavailable.
  - Preserve Library Health results across application restarts.
  - Resume interrupted health scans.
  - Recover health reports from existing SQLite cache.
  
  ### Metadata management
  - Detect malformed MP3 metadata and display repair indicators.
  - Repair empty secondary ID3 tags and excessive padding.
  - Preserve existing audio data during repairs.
  
  ### Playback and UI
  - Add interactive playback seeking.
  - Prevent folder tree rows from expanding on hover.
  - Display full folder names through tooltips.
  
  ### Release automation
  - Introduce automated release preparation through GitHub Actions.
  - Generate changelog entries from merged PR descriptions.
  - Automatically update package versions.
  - Create release preparation pull requests.
  - Generate release documentation independently of desktop builds.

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
