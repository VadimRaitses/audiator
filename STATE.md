# Audiator v0.5 development status

The package version is still 0.4.0. This snapshot covers work toward v0.5 as of 2026-12-29. See [requirements](REQUIREMENTS.md) for detailed behavior, [architecture](ARCHITECTURE.md) for code locations and [decisions](DECISIONS.md) for design constraints.

## Working features

- Open Library health beside the volume path to compare one or two collections. After an initial scan, the SQLite dashboard updates as files change. Use Sync for missed USB events or to refresh the separate music tree. Saved reports remain available offline.
- Preview and save folder artwork from the player. Search Google using artist and album links or the folder discography icon.

- Inspect technical details from the track row and open folders in the system file manager.

- **Try fix** retries individual unreadable tracks and offers confirmed repair of the empty Helium2 counter. The Fix badge also offers confirmed repair of verified gaps and empty secondary ID3 tags.

- Browse local folders and USB volumes, restore library state, sync branches, search and filter loaded tracks.
- Review and save MP3 and FLAC tags individually or in batches. **Titles from filenames** previews a distinct title for each selected MP3.
- Play mixed-format tracks, manage per-library playlists and import or download relative-path M3U files. Optional FFmpeg previews handle additional codecs.
- Organize tracks by album, delete confirmed tracks, inspect non-MP3 files and convert selected tracks or folder trees to 320 kbps MP3.
- Switch themes and use the macOS USB troubleshooting guide.

## Next requested work

Duplicate Manager supports side-by-side review, shared playback, intentional groups and single-copy removal. Verify the interface and playback switching on both platforms with disposable libraries.

Collections supports offline catalogs, two-way comparisons, original-size estimates and offline playlist editing. Test with a mounted NAS and physical cards, including reconnects and low free space. File transfer remains deferred to v0.6.

## Open and deferred work

- Decide whether to refresh automatically on reconnect and whether indexing needs folder prioritization, progress, pause or cancellation.
- Verify exported paths and encoding against a Shanling M0 Pura playlist and test import on the player. Automatic device sync remains unimplemented.
- The macOS desktop app builds and passes local signature verification. Verify interactive launch, Windows publishing and device access before distribution. See the manual Windows workflow in `.github/workflows/windows.yml`.

## Verification

Run `make test` for type checks and automated tests, then `make start` for interactive checks. Use disposable audio files for write tests. All 93 tests passed, including FFprobe verification of 320 kbps MP3 output. Both affected KINO albums loaded successfully in a read-only check. A read-only check recovered the tags on Sweet Leaf. Browser interaction, live online artwork search, device import and real-library fingerprint accuracy still need manual verification.

Update this snapshot when priorities, verification results or outstanding limitations change.
