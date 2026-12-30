# Audiator development status

The latest release tag is `v0.5.0`. Metadata discovery is ready for the `v0.6.0` release. See the [changelog](CHANGELOG.md), [roadmap](ROADMAP.MD), and [requirements](REQUIREMENTS.md).

## Released features

- Duplicate Manager supports side-by-side review, playback switching, intentional duplicate groups, and confirmed single-copy removal.
- Collections remembers drives, browses and searches cached tracks offline, compares libraries both ways, estimates original file sizes, and edits playlists offline. **Index** starts a background scan of unopened folders. Collections refreshes its own catalog with **Reindex**. Library health watches scanned roots for external file changes.
- Tag cleanup reviews folder metadata, suggests genres from MusicBrainz, and previews MP3 and FLAC tag edits. M0 Pura playlist export uses card-root paths. See the [user guide](README.md) for library browsing, playback, artwork, conversion, and MP3 repair.

## Prepared for v0.6.0

- **Tag cleanup → Discover metadata** infers artist and album search terms and finds MusicBrainz release editions. Review track matches with evidence and confidence scores, select individual title, artist, album, year, and track number changes, and preview and save release artwork separately.
- Optional AcoustID recognition identifies a recording using a local Chromaprint fingerprint. Install `fpcalc` and configure AcoustID keys as described in the [setup guide](README.md#discover-missing-metadata).
- Album genre search falls back to Apple iTunes Store and provides a manual Google search. MP3 tag saves now handle file-alter preservation flags while keeping audio and unedited frames intact.

## Open work

- **v0.7 USB synchronization** is still planned. Collections supplies comparison and size estimates. Transfer previews, confirmed file transfers, device profiles, and direct M0 Pura playlist sync remain open. [Roadmap](ROADMAP.MD#3-usb-synchronization)
- Verify Duplicate Manager playback on both platforms and Collections with a mounted NAS and physical cards, including reconnects and low free space. Automatic Collections refresh on reconnect, full-index search from the main Library tab, and indexing pause and folder prioritization remain open.
- Compare exported paths and encoding against a playlist from a physical M0 Pura and verify import on the player. Verify interactive desktop launch, Windows publishing, and device access before distribution. [Windows workflow](.github/workflows/windows.yml)

## Verification

All 118 tests and Mac bundle signature verification passed. Live MusicBrainz release search and Apple album genre lookup returned results. The review, selected-field save, and artwork flow passed with simulated providers. Genre edits saved on disposable copies of all nine Mobius tracks with identical audio and unrelated frames. Live AcoustID recognition, artwork retrieval, and real-library fingerprint accuracy still need verification.
