# Audiator functional requirements

## Implemented

### Audio formats

- Include MP3, FLAC, WAV, ALAC in M4A, AAC, APE, Ogg, Opus, AIFF, WMA, MP2, AC3, DTS and DSD tracks in DSF or DFF files in the normal track table. Support browsing, filtering, playback, album organization and playlists across formats. Exclude disc images and CUE sheets.
- Serve original bytes using the matching audio MIME type. For unsupported codecs, allow FFprobe metadata fallback and FFmpeg streaming previews at 320 kbps without saving converted files.
- Allow MP3 and native FLAC tag writes together. Block the whole edit if a selection includes another format. Preserve FLAC audio offsets and unrelated metadata, verify updated comments and reject insufficient padding.
- Leave recognized library formats unchecked by default when reviewing the general non-MP3 inventory. Follow confirmed replacements in local playlists.

### Library selection and persistence

- Select a local music folder or mounted USB player on macOS. Read only the top level initially.
- Store discovered folders and expansion states in project-local `audiator.sqlite`, keyed by selected root path. Restore the tree without rescanning descendants.
- On startup, try saved paths in most-recently-opened order and skip unavailable folders. If none are accessible, show known paths with retry and browse actions and check for reconnection every eight seconds. Keep the normal chooser on first launch. Refreshes reuse the active session.
- On same-tab refresh, restore the active drive, loaded tracks, selection, filters, sorting and unsaved tag fields without writing files. Keep drafts separate between library sessions.
- Maintain a SQLite catalog of discovered tracks by root path. Offer editable artist, album and genre dropdowns from this catalog and update suggestions after saves.
- Keep libraries separate by absolute path. The development database lives in the project root on the Mac. A different mount path identifies a separate library.
- Refresh catalog entries when their folder loads. Suggestions from unopened folders may be stale.
- Keep the active branch, checkboxes and drafts in browser session storage. Choosing a folder again starts a fresh session. Never apply drafts automatically.

### Folder browsing and sync

- Accept canonically equivalent Unicode path spellings when they identify the same filesystem object without symbolic links. Preserve the listed spelling for catalog and tree keys.

- Expand and collapse folders independently. Load direct contents on demand and retain loaded tracks for the session.
- Show only physical folders in the tree. Display expansion arrows only for known subfolders. Search loaded tracks, filter by artist, album, genre or missing tags, and sort by artist, genre, album, title or filename.
- Offer folder sync on hover and keyboard focus. Reconcile moved, removed, changed and new files recursively within the chosen branch, preserving unaffected tracks and updating SQLite and playback paths.
- Mark folders with successfully saved tags in blue and indicate changed subfolders on parent branches. Persist markers per library in SQLite.
- Ignore hidden entries, including macOS system folders such as `.Trashes`, and skip symbolic links. Display unreadable tracks with an error and exclude them from selection.
- Sync the common parent after moving files between folders outside Audiator. Sync **Loaded tracks** to refresh the entire root. Sync must leave music files untouched.

### Search, filters and selection

- Search the current branch’s loaded tracks by relative path, title, artist, album or genre, ignoring case. Show matching and loaded counts.
- Narrow album choices by artist and reset the album when the artist changes. **Missing tags only** includes tracks missing artist, album or genre.
- Offer ascending and descending artist and genre order, ascending album and title order, and folder and filename order. Provide **Clear filters**.
- Show title and relative path together. Use the filename when no title is available. Allow individual selection and select-all for visible, readable tracks. Restrict bulk actions to visible checked tracks.

### Metadata review

- Pre-fill artist, album and genre from the current tree branch or selected tracks. Ignore missing tags and leave conflicting values blank. Keep drafts per branch and submit only explicit edits.
- Edit artist, album and genre for one or multiple selected MP3 or FLAC files. Preserve blank fields, confirm changes, save without retaining copies of original files and report per-file failures. Reject files changed since loading.
- Edit track titles for a single selected MP3 or FLAC file without renaming files. Keep title drafts separate per track.
- Offer only standard genres when the selection includes ID3v1 tracks. Keep free-text genre editing for ID3v2 selections.
- Highlight pending edits. Allow up to 500 characters per text field, subject to the tag’s byte limits. Show the target library, track count and proposed edits before writing.
- Report saved, unchanged and failed counts. Keep failed tracks selected for correction. Report catalog failures separately from file write failures.

### Track shortcuts

- Provide a **?** action on hover and keyboard focus. Read file details on demand and show available audio properties, tags, size, modification time and full path in a dismissible dialog. Retain basic details for unreadable audio.
- Open known library folders in Finder on macOS or File Explorer on Windows. Support read-only volumes and reject paths outside the library or through symbolic links.

- Flag recognized MP3 tag problems beside the track title. Preview padding repairs through the badge or wrench. After confirmation, absorb only verified empty space into the primary tag, preserving all audio and metadata frames.
- Offer **Try fix** on all track rows, including load failures. Retry unreadable files individually. Check for the known empty Helium2 counter and validate the frame layout and MPEG boundary. Require confirmation before removing the invalid header. Allow inspection on read-only drives and reject changed files.

- Reveal row actions on hover or keyboard focus. Preview the filename without its MP3 or FLAC extension as a single-track title draft. Confirm deletion against the targeted row independently of checkbox selection.

### Batch title editing

- Preview each selected track’s current title and proposed filename-based title before saving. Strip only the final MP3 or FLAC extension and preserve punctuation and case.
- Skip matching titles, preserve filenames and other metadata, and report individual write failures.
- Apply **Titles from filenames** only after **Save titles** confirmation. This can replace meaningful titles as well as placeholders. For example, `Back in the U.K.mp3` supplies `Back in the U.K.`. Leave pending artist, album and genre edits unsaved.

### Tag writing and compatibility

- Save directly inside the existing ID3 area without loading the full MP3 or creating temporary files. Skip unchanged tracks and report insufficient tag space. Verify writes and batch successful catalog updates in one SQLite transaction after file processing.
- Support in-place ID3v1 footer edits, preview likely Windows-1251 Cyrillic, and reject oversized fields or unsupported genres without truncation.
- Decode likely Windows-1251 text inherited from an ID3v1 footer when ID3v2 supplies only some fields. Preserve the original files during scanning.
- Preserve literal slashes in ID3v2.3 artist names such as AC/DC during scanning and save verification.
- Append one ID3v1 footer on the first edit of an untagged MP3. Preserve every existing audio byte and reuse the footer for later edits.
- Support standard ID3v2.3 and ID3v2.4 tags up to 32 MiB. Reuse padding, preserve unrelated frames and report additional space required when an edit cannot fit. Never shift the audio for a tag edit.
- Allow the file-alter preservation flag on ID3v2.3 and ID3v2.4 frames during tag-only saves. Preserve the flag and unrelated frames.
- For verified adjacent, populated ID3v2.3 and ID3v2.4 tags, update only the selected fields in both tags. Validate the MPEG frame boundary and verify the combined tags before committing the edit. Keep both headers, unrelated frames, and all audio in place.
- For ID3v1, limit title, artist and album to 30 bytes each in the 128-byte footer. Restrict genre to supported standard names. Treat legacy Cyrillic decoding as an estimate.
- Warn users to keep the drive connected. Interrupting a direct write can damage metadata.
- Recover ID3v2.3 tags with an empty Helium2 play counter immediately followed by a HeliumID private frame. Validate the remaining frames and preserve the counter header, private data and audio when editing.

### Delayed MP3 audio

- Preserve empty secondary ID3 tags and zero padding before audio, verifying three MP3 frames after gaps up to 64 KiB.

- When a legacy or untagged file starts with unrelated bytes, verify three consecutive MPEG Layer III frames within a bounded scan before editing the footer. Preserve leading bytes and audio. This does not restore missing audio.
- Search for the first valid frame sequence within the first 4 MiB. Reject footer edits when MPEG audio cannot be verified.

### Playback

- Place Previous, Play, Stop, Next and Shuffle above the library in place of the large heading. Follow visible folder tracks in table order, starting with the single checked track if present. Advance automatically, stopping at the end. Shuffle without repeats and keep navigation independent of edit checkboxes. Show title, artist, progress, elapsed time and duration. Stop resets playback. Changing selection must stop the previous track.
- Allow forward and backward seeking by dragging the progress thumb, clicking the timeline or using arrow keys during playback when the duration is known.
- Stream audio on demand from registered tracks, including read-only drives.
- Wrap manual Previous and Next at queue boundaries. Keep the current track when enabling shuffle during playback. Skip unavailable entries and show a playback error if streaming fails.

### Playlists

- Import UTF-8 M3U and M3U8 paths relative to the selected root. Match loaded tracks in order, deduplicate and confirm partial imports. Never fetch URLs or open arbitrary paths from a playlist.

- Store named, ordered playlists in SQLite for each library root. Prevent duplicate tracks.
- Open the playlist picker from a track’s hover action or the checked selection. Allow creating a playlist while adding tracks.
- Support playback, renaming, reordering, removal and deletion. Removing playlist entries must leave audio files unchanged.
- Follow album moves and track deletions made in Audiator. Mark missing files unavailable and skip them during playback.
- Download standard UTF-8 M3U files with relative paths or M0 Pura playlists with A:/ paths from a card-root library. Import either form only against registered tracks.
- Trim names, require 1–100 characters, reject control characters and prevent duplicate names regardless of case. Show playlist counts and indicate when all targeted tracks are already present.
- Open saved playlists without scanning every parent folder. Use the playlist order for playback. Confirm list deletion and keep audio files intact.
- Keep lists local until the user downloads an M3U. Place the downloaded file at the selected library root for relative paths to resolve. Downloads do not automatically sync to the player.
- Store smart playlist rules per library in SQLite. Match all or any artist, genre, year, bitrate, date first indexed, and artwork predicates against the indexed catalog. Support path order, a repeatable random selection with explicit reshuffle, and an optional track limit. Resolve smart playlists for playback and export their current membership without manual reordering.

### Track deletion

- Allow permanent deletion of one checked or directly targeted audio file after confirmation showing its full path. Default to Cancel. Reject read-only drives and changed or unknown files. Remove the deleted track from playback, the library and SQLite.

### Organize by album

- Preview moves for direct audio file children of a loaded writable folder using saved album tags. Let the user choose album groups before confirmation.
- Preserve file contents and names. Skip missing tags, unsafe destinations and conflicts. Leave nested tracks untouched. Refresh the tree, playback paths and SQLite after moves.
- Create or reuse album folders, group capitalization variants and replace reserved characters with hyphens. Show skip reasons. External playlists may require manual updates.
- Preview configurable metadata-based paths for checked files. Support renaming a flat, checked album folder together with its artwork and sidecars. Require confirmation, keep extensions and audio intact, reject unsafe or changed paths without replacing existing files, and update Audiator playlists and indexes.

### Audio import

- Accept dragged audio files and folders or files chosen from disk. Confirm the target in the writable active library before copying. Retain dropped folder structure, skip unsupported audio extensions, and protect existing files from replacement. Refresh the changed directories and report failures without losing successful imports.

### Non-MP3 files and conversion

- Offer **To MP3** for checked convertible tracks across folders and **MP3** on folder hover or keyboard focus for recursive conversion. Preselect eligible sources in these explicit workflows. Show relative output paths, skipped conflicts and a final selection before encoding. Never re-encode existing MP3s.

- Mark folders containing non-MP3 audio candidates separately from those containing only other non-MP3 files. Offer a filename inventory on demand and open a per-folder review dialog from the count.
- Convert selected or all eligible audio to MP3 with progress and per-file results. Preserve originals by default. Only remove a source after explicit replacement confirmation, successful decoding and verification of the output, and a source identity check.
- Protect existing MP3s and non-audio files. Allow inspection on read-only volumes. Sync the folder after conversion.
- Allow a recursive inventory without loading every MP3. Report skipped folders. Distinguish direct matches from matches in descendants.
- Recognize MPC, MPP, MP+, OGG, OGA, Opus, FLAC, WAV, WAVE, AIFF, AIF, M4A, AAC, WMA, APE, WV, ALAC, TTA, DSF, DFF, MP2, AC3 and DTS candidates. Actual decoding depends on FFmpeg.
- Use FFmpeg with libmp3lame and FFprobe. Produce 320 kbps, 44.1 kHz stereo MP3s beside their sources. Use temporary output during conversion and leave conflicting destinations untouched.

### USB management

- Provide a macOS read-only troubleshooting tab with copyable commands for a user-specified volume. Never run disk commands automatically.
- Warn when the selected macOS volume is mounted read-only. Allow browsing and disable saving.
- Allow playback and inspection on read-only mounts. Block file writes, moves, conversion and deletion.
- Provide external disk listing, volume inspection, unmount and writable remount commands. Validate identifiers such as `disk7s1` before enabling volume-specific copy buttons.
- Explain hardware write protection, changing identifiers, closing open files, verifying the mount and reselecting the library after remounting.

### Interface and local access

- Fit the desktop interface to the viewport. Display the selected volume path beside the view tabs. Keep playback, filters and metadata controls visible while the folder tree and track list scroll independently. Keep USB help scrollable within the available window.
- Display operation errors in a centered modal with scrollable details and a centered OK button. Keep the page height stable.
- Offer System, Light and Dark themes across all tabs. Default to system appearance and remember the choice in the browser.
- Present **Music library**, **Playlists** and **USB management** as separate tabs. Keep theme selection available across tabs.
- Serve the interface locally. Validate the request origin and token for operations, reject stale library sessions and prevent overlapping mutations.

### Album artwork and music links

- Show a clickable player thumbnail in the library and playlists. Prefer recognized folder artwork and use embedded pictures as a fallback.
- Offer an album artwork grid for the loaded tracks in Music library. Apply the current filters, show a placeholder when artwork is unavailable, and open an album’s track list from its cover.
- Preview local JPEG, PNG and WebP photos, album-folder images or optional MusicBrainz and Cover Art Archive results. Show the destination before writing. Save a proportional JPEG up to 1000 pixels per side as `cover.jpg` beside the track. Confirm replacement, reject stale previews and protect read-only volumes. Never edit audio for this action.
- Offer a discography search on folder hover or keyboard focus. Use the shared known artist or fall back to the folder name. Only open Google on activation.
- Link artist and album names to Google from track lists, playback, file information and health results. Include the artist in album searches when known. Leave Audiator open.

### Library health

- Put **Library health** after the selected volume path. Scan all folders on demand, support cancellation and optionally compare a second non-overlapping root. Show used and total space per volume and combined artist, album and track counts.
- Calculate the percentage of scanned tracks without flags. Filter the results immediately by missing artist, album, genre or artwork, generic or absent title, likely text corruption, unreadable tracks, low bitrate, duplicate candidates or recoverable space.
- Check for identical content using streamed SHA-256, compare normalized artist and non-generic title within two seconds of duration, and optionally compare local audio fingerprints from FFmpeg. Cache results against file identity in SQLite.
- Group candidates with paths, evidence, quality and review recommendations. Estimate recoverable bytes from extra exact copies only. Never delete or alter music during scans.
- Offer a separate confirmed MP3 tag migration from Library health. Scope selections to indexed MP3s in the current library and filter by source tag version. Preview ID3v2.3 with 16-bit Unicode and a byte-order mark or ISO-8859-1. Skip unrecognized or conflicting metadata and text that cannot be represented. Retain any ID3v1 footer. Verify the staged tag and unchanged audio before replacing the original file. Keep original tag bytes in the local catalog for undo of the latest batch. Require migrated tag bytes and audio to match before restoration, and refresh Library health and the catalog after changes.

### Incremental health indexing

- Enable maintenance after the first completed health scan. Persist the complete report and its file membership in SQLite per selected library, including comparison paths, scan settings, last full scan and latest update times. Keep the last published snapshot available offline and during interrupted updates.
- Batch verified tag edits, invalidate stale byte hashes, retain acoustic fingerprints for metadata-only changes and recompute scores and duplicate groups. Update affected entries after repairs, artwork changes, album moves, conversion, deletion and folder sync.
- Observe external additions, removals and renames in indexed roots. Coalesce events and check directory timestamps in batches. Include newly copied subtrees. Reconcile the index on reconnect while reusing unchanged analysis. Retain manual folder sync and a full rescan.
- Keep browsing independent from the health index. Avoid scanning unrelated folders after individual edits. Preserve separate health reports for different library paths.

- Persist pending roots, acoustic settings and staged track membership separately from the last completed report. Resume interrupted scans on library selection, including two-drive comparisons. Respect deliberate cancellation.
- Display background progress and distinguish provisional cache results from completed scans. Verify files before publishing a recovered report. Reuse fingerprints across renamed roots only with matching identity and unchanged file stamps.

### Audio Analysis

- Provide a separate Audio Analysis workspace for MP3 and FLAC in the selected library. Reuse the Music library folder tree to select the entire source or any folder and its descendants, including unopened and empty folders. List distinct readable genre tags across supported audio formats on the selected source, regardless of the folder selection. Filter analysis tracks by selected genres or a list of band names or regular expressions.
- Show folder discovery and tag-reading progress separately. Make discovered folders, track paths, and genre choices available during inventory. Show a folder or drive batch action and its track count above the tree without requiring a selected track. Include subfolders in folder batches and apply active filters. Unfiltered batches can start after file discovery. Filtered batches wait for tag reading to complete. Show a reconnect or retry message when the source cannot be read.
- Suspend automatic inventory when leaving Audio Analysis and continue it when the view reopens. Give interactive Music library folder reads priority over background inventory and waveform decoding. Expand or collapse loaded folders without rebuilding the catalog response.
- Decode locally with FFmpeg and keep a separate SQLite index of waveform peaks and RMS in dBFS. Reuse valid results by file stamp and analyzer version, and discard results for files that change during analysis. Never write to source media.
- Analyze one track at a time in the background. Save per-track progress, allow pause, resume and cancellation, and pause if the source goes away. Resume only against the original source identity. Keep completed results when a scan is interrupted or cancelled.
- Stream playback independently of analysis. Show the waveform, a playback cursor, an optional RMS overlay, and a seek control that works with the pointer and keyboard.

### Desktop builds

- Provide a macOS app with WebKit and a Windows x64 executable with WebView2. Open the UI in one desktop window and stop the bundled local service on exit. Keep the browser development command available.
- Keep each desktop catalog in per-user application data outside build outputs. Preserve it across rebuilds. Use the host folder chooser and keep library-relative paths consistent across platforms.
- Document host-specific build and rebuild targets in the README and Make help.

### Folder-based tag cleanup

- Offer opt-in MusicBrainz genre suggestions by artist or album. Fall back to Apple iTunes Store for a matching artist and album if MusicBrainz has no suggestion or is unavailable. Show the source and album with Apple suggestions and offer a manual Google search. Let users edit search terms, choose among matches and review a genre before saving. Allow reuse in child albums and disable unsupported ID3v1 choices.

- Group loaded and indexed tracks by physical folder. Show counts for missing or mixed artist, album and genre values and provide search and filtering. Prefer loaded rows over cached entries.
- Place the player above the Tag cleanup editor. Play tracks directly in the current folder, independently of checkboxes for tag changes. Reset playback when switching folders.
- Show value frequencies and folder suggestions. Let users select tracks missing a particular field and review individual changes. Leave blank fields untouched and exclude subfolders, unsupported formats and unreadable tracks. Use the existing confirmed in-place tag writer.

### Metadata discovery

- Infer search terms from a selected folder and its current tags. Let the user choose a MusicBrainz release edition. Compare its track list with the folder and show match evidence and confidence. Leave ambiguous tracks unmatched.
- Offer opt-in song recognition with Chromaprint and AcoustID. Send the fingerprint, duration and API credentials. Offer recording title and artist and let the user choose an associated release.
- Show current and suggested values for title, artist, album, release year and track number. Apply only fields the user selects. Verify writes and preserve audio and unrelated metadata. Show artwork from the selected release when available and let the user save it separately using the folder artwork workflow.

### Duplicate management

- Group duplicates by artist in a collapsible tree. Show each group once, under Mixed artists for conflicting tags or Unknown artist for missing tags. Expand the selected group’s artist when opening from Library health.
- Open a duplicate group from Library health. Compare drive, path, format, bitrate, size, duration and tags side by side.
- Play each available copy from the comparison view. Switching copies stops the previous preview. Identify disconnected or missing files.
- After a remount, allow playback through a fresh read-only file registration and permit selecting a retained copy while rechecking the index. Refresh the comparison when the updated report arrives. Require the current indexed file identities for removal.
- Open an available copy’s verified folder in Finder or File Explorer. Show when multiple duplicate groups have a copy in the same folder and allow reviewing those groups together.
- Explain why the tracks matched and why a version is preferred. Show quality evidence and allow the user to choose when evidence is inconclusive.
- Mark copies as intentional, remember that choice across scans and allow users to reverse it. Exclude intentional groups from the manager’s review list while keeping raw matches visible in health reports.
- Preview selected paths, affected playlists and estimated space recovery. Require confirmation, recheck file identities and ensure a retained copy still exists. Skip unsafe removals and report failures. Update playlists, catalog and health after successful deletions. Never delete automatically. Confirm one removal at a time and reject expired or reused confirmation tokens.
- After removal, stay on the surviving group when it still matches the current view. Otherwise keep reviewing the current folder, or the removed copy’s folder when no folder was selected.

### Collections and offline browsing

- Accept mounted NAS music folders and SD cards through the host picker. Remember the comparison pair, connection status, free space and last indexed time. Reuse a moved collection snapshot when its stored identity matches.
- Compare one copy at a time by path without extension, then by artist and title. Reject known durations more than two seconds apart. Show a size estimate for selected source files without transferring them.
- Browse cached folders, tracks and metadata while disconnected. Label offline data and disable playback and file operations for unavailable tracks.
- Compare two indexed collections in both directions. Show missing artists, albums and tracks separately from differences in quality or tags. Flag incomplete indexes.
- Create, edit and reorder playlists offline in SQLite. Check references on reconnect and report missing tracks before export.
- Gradually load the entire selected library without requiring the user to open every folder. Show the top level first and keep browsing responsive while remaining tracks appear.
- Include newly indexed tracks in search and filters as they become available. Once indexing completes, unopened folders must also be searchable.

## Proposed for discussion

- Consider refreshing the visible music tree automatically on reconnect in addition to the health index.
- Prioritize the folder being viewed. Show indexing progress and allow pause and cancellation.

## Deferred

- Verify Shanling M0 Pura import paths against a playlist exported by the device.
- Verify Windows builds and both desktop interfaces on their target systems before public distribution.

## Release documentation and distribution

- Provide a manual release preparation workflow on the default branch. Collect merged PR titles, links and release notes since the previous stable tag. Fall back to Changes or the title. Preserve manual notes and propose the changelog and npm version changes in a separate PR for review.

- Maintain user-facing changes under Unreleased. Give each release one nonempty version section in CHANGELOG.md and keep release instructions in RELEASING.md.
- When a same-repository `changelog/vMAJOR.MINOR.PATCH` PR merges into the default branch, verify the version change and create an annotated tag at the merged commit. Continue to draft and build in the same workflow run. Reuse an existing tag only if it already points at that commit.
- For a version tag on the default branch history, verify both npm manifests and extract only the matching changelog section. Append GitHub-generated notes only when a merged PR list is absent.
- Create a draft before desktop validation so runner or build failures leave the release description available for review.
- Allow a maintainer to backfill a missing draft from the default branch for an existing tag without changing the tag or starting desktop builds.
- Preserve edited draft notes on retries. Run tests on Linux and attach only the Windows executable and SHA-256 checksum after a successful build. Allow manual retries from the tagged commit. Never publish automatically or update published releases.
