# Audiator development status

<!-- release-status:start -->
Package version `0.6.0`. Latest reachable release tag `v0.6.0`.
<!-- release-status:end -->

See the [changelog](CHANGELOG.md), [roadmap](ROADMAP.MD), and [release process](RELEASING.md).

## Released features

- Duplicate Manager supports side-by-side review, playback switching, intentional duplicate groups, and confirmed single-copy removal.
- Collections remembers drives, browses and searches cached tracks offline, compares libraries both ways, estimates original file sizes, and edits playlists offline. **Index** starts a background scan of unopened folders. Collections refreshes its own catalog with **Reindex**. Library health watches scanned roots for external file changes.
- Tag cleanup reviews folder metadata, suggests genres from MusicBrainz, and previews MP3 and FLAC tag edits. M0 Pura playlist export uses card-root paths. See the [user guide](README.md) for library browsing, playback, artwork, conversion, and MP3 repair.

## Added in v0.6.0

- **Tag cleanup → Discover metadata** infers artist and album search terms and finds MusicBrainz release editions. Review track matches with evidence and confidence scores, select individual title, artist, album, year, and track number changes, and preview and save release artwork separately.
- Optional AcoustID recognition identifies a recording using a local Chromaprint fingerprint. Install `fpcalc` and configure AcoustID keys as described in the [setup guide](README.md#discover-missing-metadata).
- Album genre search falls back to Apple iTunes Store and provides a manual Google search. MP3 tag saves now handle file-alter preservation flags while keeping audio and unedited frames intact.

## Prepared for v0.7.0

- Smart playlists support indexed metadata rules, limits, random selection, playback, and M3U export. [Playlists](README.md#playlists)
- Configurable templates preview file moves and flat album folder renames. Music library has an artwork grid and copies dropped audio files and folders into a selected destination. [Naming templates](README.md#rename-with-templates) · [Audio import](README.md#folder-browsing)
- Tag cleanup includes folder playback and saves selected fields in both verified ID3 tags on supported MP3s. Duplicate Manager opens real folders and keeps the review in place after removal or reconnect.

## Unreleased

- Audio Analysis scans MP3 and FLAC separately and caches waveforms for
  scrubbing and RMS review. Physical USB and Windows desktop verification
  remain open. [Audio Analysis guide](README.md#audio-analysis)

## Open work

- **USB synchronization** is planned. Collections supplies comparison and size estimates. Transfer previews, confirmed file transfers, device profiles, and direct M0 Pura playlist sync remain open. [Roadmap](ROADMAP.MD#3-usb-synchronization)
- Verify Duplicate Manager playback on both platforms and Collections with a mounted NAS and physical cards, including reconnects and low free space. Automatic Collections refresh on reconnect, full-index search from the main Library tab, and indexing pause and folder prioritization remain open.
- Compare exported paths and encoding against a playlist from a physical M0 Pura and verify import on the player. Verify interactive desktop launch, Windows publishing, and device access before distribution. [Windows workflow](.github/workflows/windows.yml)

## Verification

The release checks include the Node.js suite, Mac bundle signature verification, and Chrome smoke tests for the artwork grid, drag-and-drop copying, smart playlists, rename previews, and duplicate removal. Native desktop drag-and-drop and Windows file operations still need platform verification. Bulk saves on copies of the three reported Breaking Benjamin tracks preserved unrelated frames, audio, and ID3v1 footers.

Live MusicBrainz release search and Apple album genre lookup returned results. Metadata review, selected-field saves, and artwork passed with simulated providers. Genre edits preserved audio and unrelated frames on disposable copies of all nine Mobius tracks. Live AcoustID recognition, artwork retrieval, and real-library fingerprint accuracy still need verification.
