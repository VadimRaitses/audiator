# Audiator

Audiator manages local music folders and mounted USB players. Listen to tracks and edit MP3 and FLAC tags in a [desktop window](#desktop-builds) or use the browser during development.

[Getting started](#getting-started) · [Collections](#collections) · [Audio Analysis](#audio-analysis) · [Playlists](#playlists) · [MP3 conversion](#find-and-convert-non-mp3-files) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [AGPL-3.0](LICENSE)

## Why Audiator exists

Audiator started with a messy MP3 collection and a Shanling M0 Pura. Years of ripped CDs and downloaded music had left a mix of missing album tags, garbled Cyrillic titles and songs called `Track 05` even when the filename was `Back in the U.K.mp3`.

The idea was to clean up the collection directly on the player’s storage, one folder at a time. You can listen to a track to identify it, recover its title from the filename, then fix the artist and album across the whole selection.

![Audiator in dark mode showing the USB folder tree, track list, player and metadata editor](Screenshot%202026-12-28%20at%2016.46.46.png)

## Getting started

For a desktop app, see [Desktop builds](#desktop-builds). For browser development, install Node.js 24, npm and GNU Make, then run these commands from the project root.

```sh
make install
make start
```

Audiator opens in your browser. Run `make start` for subsequent sessions. Press Control-C in Terminal to stop the server.

### Clean up your first album

1. Connect your player in USB storage mode or mount its microSD card. Click **Choose folder or USB drive** and select the music folder. You can also start with a folder on your Mac.
2. Open an album in the folder tree. Press **Play** to listen, or use **Missing tags only** to find incomplete entries.
3. Check the tracks you want to change. If filenames contain the correct song titles, choose **Titles from filenames**, check the preview and click **Save titles**.
4. Select the tracks again to apply a shared artist, album or genre. Choose **Review changes** and confirm. Blank fields keep their existing values.
5. Wait for saving to finish before ejecting the drive. If you move files in Finder, open the common parent folder’s actions menu and choose **Sync folder**.

**Saving changes the original files in place.** Audiator keeps no backups and has no undo. If you want to experiment first, use a copy of an album.

### Appearance and workspace panels

Open **Appearance** to preview and apply a color scheme or switch to compact tables. **Reference Copper** is the default for new users. Choose **Customize scheme** to edit a preset’s color roles. The preview keeps the last readable colors while an invalid hex value or contrast issue is present. **Apply** remembers the selection across app launches.

In Music library, toggle **Folders** or **Inspector** to change which panels are visible. Drag their separators or use the arrow keys on a focused separator to resize them. Open **Devices & USB** for mounted-drive instructions and actions.

## Collections

Use a NAS as the main collection and compare it with a smaller SD card. Mount the network share in Finder or File Explorer first. Audiator reads the mounted folder and stores the index on your computer.

1. Open **Collections → Add folder or drive**. Select the NAS music folder and set it as **Source**. Click **Index**. New tracks appear during indexing. Cancelling preserves the last completed snapshot.
2. Add an SD card and select it under **Compare with**. Index the card. A saved Library health scan can provide the initial track list. A **Partial index** may omit unopened folders.
3. Check **Source only** for tracks missing from the card, **Card only** for the reverse and **Differences** for changed tags, paths or quality. **Missing artists** and **Missing albums** use the source’s tags. Swap the collections with **⇄** to reverse the comparison.
4. Select tracks, artists or albums to estimate whether the original files would fit. The estimate assumes every selected file is added at its current size. Collections does not copy or delete music.

Tracks are paired once, first by relative path without the extension and then by artist and non-generic title. Known durations must agree within two seconds. For example, a reorganized MP3 can match a NAS FLAC and appear under **Differences**. These are likely matches. Use Duplicate Manager for listening and acoustic comparison.

**Offline use.** Choose **Source tracks** to browse folders and search the saved index by title, artist, album, genre or path. Select tracks and open **Source playlists** to create, add, remove or reorder entries locally. Reconnect and click **Refresh** before **Verify and download M3U**. Missing files block export. Use **Reindex** after changing a collection outside Audiator. If a mount path changes, select it again through **Add folder or drive**. Snapshot reuse depends on a matching filesystem identity.

## Library health

Open **Library health** in the workspace rail and choose **Scan library**. This checks unopened folders too. To compare two collections, enable **Compare another drive or folder** and select a separate location. The dashboard shows volume usage and combined counts. Click a check to see the affected tracks, or the track count to see everything. The first completed scan enables automatic health updates for that library.

After restarting, reopen the same library to resume an interrupted health scan. Audiator checks file paths and timestamps again and reuses unchanged analysis. Keep both drives connected when resuming a comparison. With older caches that lack a saved report, Audiator shows a provisional dashboard for the selected library while it verifies files. Start a new comparison to pair older caches. Explicitly cancelled scans stay cancelled.

### How new music enters the health index

- **Inside Audiator**, saving tags or artwork, converting, deleting, moving and syncing tracks queues an update. A batch of edits is processed together. A verified metadata-only write keeps its acoustic fingerprint and invalidates the old file hash.
- **In Finder or File Explorer**, copy the new album into the indexed folder. Audiator waits for a pause in filesystem notifications, then checks the affected folders and new subfolders. It also checks directory timestamps in small batches because some USB filesystems miss notifications.
- **After reconnecting**, Audiator checks paths and file stamps against the stored index. A changed mount path or drive letter identifies a separate library. Reselect the drive if needed.
- **If a change is missing**, use **Sync folder** in the actions menu for the album or its common parent. Sync also refreshes the visible music tree, which loads independently from the health index. Use **Full rescan** to check the entire library and reuse unchanged cached analysis.

The dashboard shows **Last full scan** and **Updated** separately. It displays the previous completed report during updates. When no drive is selected, open **Library health** to view the most recent saved report offline. A cancelled scan leaves that report intact.

The health percentage counts tracks with no flagged issues. Checks include missing tags or artwork, generic titles, possible encoding errors, unreadable files, lossy tracks below 192 kbps and suspected duplicates. Artwork counts are per track. An album is counted by artist and album name.

- **Identical bytes** compares SHA-256 hashes of same-size files. Potential recoverable space counts extra identical copies only. An intentional copy on another player may still be worth keeping.
- **Tags + duration** compares artist and title with up to two seconds of duration difference.
- **Acoustic** uses FFmpeg locally to compare spectral fingerprints of up to 24 seconds from tracks of similar duration. It can find renamed or re-encoded copies. Different recordings with shared passages can match, and edits may be missed.

Review the paths, formats and quality before deciding what to keep. Lossless and bitrate labels are hints about the file format. The scan never deletes or modifies music. It caches results in SQLite for unchanged files. Uncheck acoustic matching for a faster first pass.

### Migrate MP3 tags

After a library health scan, choose **Migrate MP3 tags**. Filter by the current
ID3 version, select tracks, and preview a migration to ID3v2.3. Choose Unicode
for most libraries or ISO-8859-1 for a player that requires Latin-1. The
preview lists tracks that need manual review because their text, flags, or
frames cannot be migrated safely. Existing ID3v1 footers are retained.

Confirm the migration to write the tags. Audiator needs temporary space on
the same drive to stage one file at a time and verifies that the audio is
unchanged before replacing each file. **Undo last migration** uses the
original tags stored in the local catalog. If a file has changed since the
migration, Audiator skips it.

## Tag cleanup

Select an artist or album folder and click **Suggest genre online**. Check the names, then search MusicBrainz by artist or album. If an album search finds no genre or MusicBrainz is unavailable, Audiator checks Apple iTunes Store for the same artist and album. **Search Google** opens a manual genre search. The lookup sends your search terms and any selected MusicBrainz ID. Pick a genre to preview it before saving. For an artist folder without tracks, open a child album and click **Artist suggestion** to use your pick.

Open **Tag cleanup** to review artists, albums and genres by physical folder. Use the player at the top to listen to tracks in the folder you’re reviewing. A warning count includes folders below that branch. Turn on **Only missing or mixed tags** to narrow the tree. Index the drive under **Collections** to include unopened albums.

Select a folder to load its tracks. Click a spelling to use it, choose **From folder** for a suggested name, or type a correction. **Select missing** under a field selects only tracks missing that field. For a compilation, leave Artist blank to preserve each performer.

Review the before and after values, then confirm **Save tags**. Only changed, selected MP3 and FLAC tracks directly inside the folder are updated. Subfolders are excluded. Writes are in place without backups.

### Discover missing metadata

In **Tag cleanup**, select a folder with MP3 or FLAC tracks, then click **Discover metadata**. Check the artist and album Audiator inferred and click **Find release**. Choose the edition to compare tracks. The review shows current and proposed values and the evidence behind each track match. Select the fields you want to apply, or use **Select missing fields**. Click **Save selected tags** to write them. A matched release can also offer artwork from Cover Art Archive. Preview it and save it separately as `cover.jpg`.

If you know only the audio, open **Recognize a song with AcoustID**, choose a track and click **Recognize song**. Install the Chromaprint `fpcalc` command on the app's PATH and enter your AcoustID application and user keys under **AcoustID keys**. The server also accepts `ACOUSTID_API_KEY` and `ACOUSTID_USER_KEY` from its environment. Audiator sends a fingerprint and duration to AcoustID and keeps the audio local. Review a recording's title and artist directly or choose an associated release to recover album information. [Chromaprint downloads](https://github.com/acoustid/chromaprint/releases) · [AcoustID keys and service requirements](https://acoustid.org/webservice#api-keys)

## Duplicate Manager

Find copies of the same recording in different folders or across two drives. Run a **Library health** scan, then open **Duplicates** in the header or click a group number in the report. To include a second collection, select **Compare another drive or folder** before scanning.

![Duplicate Manager in dark mode showing three copies of Let It Be by the Beatles, with file paths, bitrates and missing tags side by side](Screenshot%202026-12-29%20at%2019.40.02.png)

### Comparing three copies of a song

In the screenshot, **Beatles → Let It Be** opens three MP3s. Copy 1 is encoded at 192 kbps and includes the album name, track number and folder artwork. The other two are 128 kbps. Copy 3 has no artist tag, but acoustic matching still linked it to the group.

1. **Find a recording.** Expand an artist or search by title, artist, album or path. The number beside an artist counts groups. The number beside a track counts copies.
2. **Listen before choosing.** Click **Listen** on each copy to compare the same passage when seeking is supported. Bitrate alone cannot establish which recording sounds best.
3. **Keep intentional copies.** If you want a copy on each drive, choose **Keep all as intentional**. Use the **Intentional** filter to return the group to review.
4. **Review removal.** Select **Keep** on the version you want, then **Review removal** on another. Check both paths, potential metadata loss, estimated space savings and affected Audiator playlists.

Use **Open folder** on a copy to inspect its location in Finder or File Explorer. When multiple duplicate groups share a folder, choose **Review groups in this folder** to see them together. After a removal, Audiator keeps the surviving group in view or continues the review in the same folder.

After a drive reconnects, you can listen to an available copy and choose **Keep** while Audiator rechecks the saved matches. Removal becomes available after both files are verified against the refreshed index.

**Deletion is permanent.** Audiator asks for confirmation one file at a time. It does not create a backup, transfer tags or update exported M3U files.

## Album artwork and search

In **Music library**, switch from **Tracks** to **Album artwork** to browse albums from the loaded tracks and current filters. Select a cover to open the album’s tracks. Audiator uses local folder or embedded artwork and shows a placeholder when a cover is unavailable.

Click the cover or music note beside the current player title. The preview uses a folder cover first and falls back to embedded artwork. Select a picture already in the folder, choose **Browse photos** for a local image, or edit the suggested artist and album and click **Search online**.

Review the destination and click **Save cover.jpg**. Audiator fits the image within 1000 × 1000 pixels, preserving its proportions. Replacing an existing cover requires confirmation. The cover applies to the entire physical folder, including tracks with other album tags. Audio files and embedded artwork stay unchanged.

Online artwork searches send your query to MusicBrainz and request images from Cover Art Archive. Click an artist or album name to open a Google search in your browser. Album queries include the artist when available. Hover over a folder and click the disc icon to search Google for the shared artist’s discography. If loaded tracks have mixed or missing artists, check the tooltip for the search terms. These searches are optional and do not upload your music.

## Make commands

| Command | Purpose | npm equivalent |
| --- | --- | --- |
| `make` or `make help` | List available commands. | — |
| `make install` | Reinstall dependencies from the lockfile, replacing `node_modules/`. | `npm ci` |
| `make start` | Start the local server and open the app in your browser. | `npm start` |
| `make build` | Bundle the React UI only. | `npm run build` |
| `make desktop` | Build the desktop app for the current host. | — |
| `make rebuild` | Rebuild the desktop app with fresh generated assets. | — |
| `make mac` or `make app` | Build `dist/Audiator.app` on macOS. | — |
| `make rebuild-mac` | Clean UI assets and rebuild the Mac bundle. | — |
| `make windows` | Build `dist/windows/Audiator.exe` on Windows x64. | — |
| `make rebuild-windows` | Clean UI and Windows build outputs, then republish. | — |
| `make release-tag` | Create a local annotated version tag when tagging manually. See [Releasing](RELEASING.md). | — |
| `make test` | Run the Node.js test suite. | `npm test` |

Install FFmpeg to include the bulk-edit integration test. It generates temporary MP3s and skips automatically if FFmpeg is unavailable.

## Audio formats

Open or sync a folder to see MP3, FLAC, WAV, ALAC (M4A), AAC, APE, Ogg, Opus, AIFF, WMA, MP2, AC3, DTS and DSD (DSF or DFF) tracks. Disc images and CUE sheets are outside the track browser. Search, playlists and album organization work across formats.

The player streams the original first. For unsupported codecs, install FFmpeg with FFprobe and libmp3lame. FFprobe can read additional metadata and FFmpeg can stream a temporary 320 kbps MP3 preview to the browser. Playback depends on your installed decoders. This fallback is lossy and creates no file on the drive.

Edit tags on MP3 and native FLAC tracks, including mixed selections. For FLAC, Audiator updates Vorbis comments within the existing metadata area. An edit that cannot fit leaves the file unchanged. Other formats have read-only tags. Supported tracks start unchecked in the optional MP3 conversion dialog.

## Folder browsing

To import new music, choose the destination folder in **Music library** and drop audio files or folders onto the import area. You can also use **Choose audio files**. Review the destination and click **Import**. Audiator copies supported audio, keeps any dropped folder structure, and skips filenames already present at the destination. The original files stay where they are.

Selecting a drive reads its top-level folders and supported audio files. Click a folder to load its direct tracks and subfolders. Search, filters, and bulk selection apply only to loaded tracks. Collapsing a folder keeps its tracks in memory.

Audiator creates `audiator.sqlite` in the project root on first selection. It remembers discovered folder paths and expansion states by selected absolute path. On startup, Audiator opens the most recently used accessible library. If all saved paths are unavailable, the picker lists them in recent order. Reconnect a drive, click a path to retry, or choose another folder. Click a restored folder to load its tracks. After moving files in Finder, open the actions menu for the common parent of the old and new folders and choose **Sync folder**. This checks that folder and all its subfolders, updates playback paths and refreshes SQLite. Open the **Loaded tracks** actions menu to sync the whole library. Sync does not modify MP3s.

## Refresh and library data

Refresh the same tab while the server is running to keep your drive, selected tracks, filters, sort order and unsaved edits. Drafts use browser session storage. Choosing a drive again starts a new session and clears the draft.

The project’s `audiator.sqlite` stores a catalog of tracks discovered under each selected root path. Artist, album and genre suggestions come from the catalog. ID3v1 selections use a fixed genre list. Each folder’s catalog entries refresh when it is first loaded in a session. Unvisited folders can have missing or outdated entries.

## Reviewing metadata

Choose a folder in the tree and use the artist and album filters above the table to narrow the preview. Only physical directories appear in the tree. Arrows appear once subfolders are discovered. Selecting tracks narrows the preview to those files. Missing values are ignored and conflicting values stay blank. Only highlighted edits are submitted for review. Drafts stay with their tree branch when you navigate away and back.
### Set titles from filenames

Check the tracks you want to update, or use the table header checkbox for all visible tracks. Click **Titles from filenames**, review the changes and choose **Save titles**. For example, `Back in the U.K.mp3` becomes `Back in the U.K.`. This replaces any selected title, including a meaningful one. Filenames and other tags stay unchanged.

## Track shortcuts

Hover over a track or focus its row actions and choose **?** for file size, bitrate, sample rate, duration, tags and the full path. Press **Escape** or **OK** to close. Hover over a folder in the tree and click the open-folder icon to open it in Finder. The Windows action uses File Explorer.

A **⚠ Fix** badge marks tracks with a possible repair. For verified extra zero padding or an empty second ID3 tag, **Repair tag** extends the main tag to the audio boundary without moving audio. Choose the wrench (**Try fix**) to check one MP3 or retry a failed load. For a verified empty Helium2 play counter, **Repair tag** removes the malformed header in place without a backup. Cancel leaves the file untouched. This cannot recover missing audio or repair arbitrary tag damage.

Hover over a row or focus it with the keyboard to reveal two buttons on the right. **Use filename as title** selects that track and fills the title editor without the MP3 extension. Review the changes before saving. **Delete track** opens a permanent deletion confirmation for that row, regardless of which tracks are checked.

For untagged MP3s, the first save appends a verified 128-byte ID3v1 footer. Subsequent edits reuse that footer. Title, artist and album each allow 30 bytes, and the genre must come from the standard list.

## In-place saves

Audiator edits existing standard ID3v2.3 or ID3v2.4 tags up to 32 MiB. It uses available padding, verifies written bytes and batches successful catalog changes after the file updates. It skips edits that would require moving audio. No temporary MP3 or backup is created. Keep the drive connected until saving finishes. An interruption during a direct write can damage a tag.

For supported MP3s with two adjacent, populated ID3 tags, a normal save updates the selected fields in both tags. Other frames and audio stay in place.

For MP3s with only an existing ID3v1 footer, Audiator edits the final 128 bytes directly. Title, artist and album each allow 30 bytes. Genre must match a standard ID3v1 or Winamp name. Audiator infers Windows-1251 from Cyrillic paths or likely misdecoded text. Check the preview because ID3v1 has no encoding marker and players may interpret the bytes differently.

## Playback

Open a folder and press **Play** in the player to queue the visible tracks. Check one track to start there, use a track’s **Play track** action, or choose **Play playlist** in Playlists. **Previous** and **Next** wrap around. **Shuffle** changes queue order without starting playback. **Pause** preserves position, the progress slider seeks while paused, and **Stop** clears the queue. Playback stops after the final track.

The player stays available when you switch workspaces, browse folders or change appearance. Waveform playback and duplicate listening pause the main queue. Choose **Return to queue** to continue from the previous position and play or pause state. Read-only drives support playback.

## Audio Analysis

Inspect the actual sound of an MP3 or FLAC track offline. The waveform shows
the highest and lowest sample levels over short intervals across the song.
**Show RMS loudness** overlays the average signal level for each interval in
dBFS, so you can spot a quiet intro, louder sections, and changes in level.
Click or drag on the waveform, or use the **Position** slider, to listen at
that point in the track.

![Audiator Audio Analysis with a Sevendust folder selected, matching tracks on the right, and the waveform and RMS loudness overlay for Speak below](Screenshot%202026-12-30%20at%2017.10.39.png)

1. Open **Audio Analysis** after choosing a music folder or mounted drive.
   Pick a track under **Matching tracks** and click **Analyze track**, or use
   **Analyze folder** to scan a folder and its subfolders as a batch. Choose
   the root in **What to scan** and click **Analyze drive** to scan the whole
   selection.
2. Narrow a batch with **Genres on this disk**, band names entered one per
   line, or regular expressions that match artist, album artist, album, title,
   or relative path. The genre list includes readable tags from supported
   formats across the disk. On desktop, keep the list open while reviewing
   **Matching tracks** on the right. Filtered batches wait for tag reading
   to finish, so the count reflects the selected filters.
3. Use **Pause scan**, **Resume scan**, or **Cancel scan** to control the batch.
   If the source disconnects, reconnect the original folder or drive and
   resume. Use **Refresh tracks** to check for new or changed files.

Audio Analysis needs FFmpeg on the app's PATH. It runs separately from
**Library health** and saves the waveform, RMS levels, and duration in a local
SQLite index. Audiator leaves the audio files and tags untouched. Completed
results remain available after cancellation, and repeat scans reuse results
for unchanged tracks. Automatic folder and tag discovery pauses when you
leave Audio Analysis. A batch you start can continue in the background and
yields to Music library folder reads.

If an MP3 has isolated frame errors, Audiator can save a waveform with a
warning that there may be gaps. Tracks with no decodable audio or too many
damaged frames are reported as failed.

### Find and repair problem tracks

After analyzing a batch, use **File issues** to find tracks with decoding
errors. Audiator keeps each track's result and explains it in the inspector.
If an MP3 has recoverable frame errors, choose **Recover MP3 copy** to review
the destination and create a separate 320 kbps MP3 beside the original.
The copy is re-encoded and may contain gaps. It keeps common text tags and
omits embedded artwork. A file with no decodable audio needs a good source
copy.

Choose **Legacy MP3 tags** to find ID3v1-only and ID3v2.2 tracks.
Select a track and click **Review tag migration** to preview an ID3v2.3
update. Run a **Library health** scan first if the track is not indexed for
migration. The preview flags incompatible fields, and a completed migration
can be undone.

## Playlists

Hover over a track in **Music library**, then hover over the list-plus icon and click a playlist name. You can also type a new name and choose **Create & add**. To add several tracks together, check their boxes and click **+ Playlist**. Audiator skips duplicates.

Open **Playlists** to play a list, change track order with the arrows, rename the list or remove entries. Removing tracks or deleting a playlist leaves the audio files untouched. Audiator stores playlists locally in SQLite, separately for each selected library path.

Choose **New smart playlist** in **Playlists** or **Collections**. Start with
an era preset, such as **Nu & Alt Metal (1994–2008)** or
**Classic Metal (1970–1992)**, or
write your own rules for artist, genre, release year, bitrate, date first
indexed, and artwork. Preset rules are editable. Genre matching recognizes
aliases such as `Nu-Metal` and `Nu Metal`. Match a genre branch to include its
subgenres, and enter exclusions one per line to remove those branches even
when the playlist matches any rule.

Set an optional track, duration, or size limit. The size limit uses the
indexed sizes of the original audio files. When a cap is set, Audiator skips
tracks that exceed the remaining space or time and tracks missing the
measurement for that cap. The live preview shows the matching tracks, total
duration, and source size as you edit. In random order, saving uses the same
shuffle as the preview. Use **Reshuffle** for a new order and the regular
**Download M3U** controls to export the current results.

**Import M3U** reads UTF-8 M3U or M3U8 files with paths relative to the selected library root. Sync the library first to load all tracks. Review skipped entries before importing.

**Download M3U** saves a UTF-8 playlist. Put the downloaded file at the root of the selected music folder so its relative paths resolve. For **M0 Pura** import, select the microSD card root as the library and use **M0 Pura M3U**. This writes UTF-8 paths such as `A:/SLIPKNOT/Album/Song.mp3`. Copy the download into `_explaylist_data` at the card root and run **Import Playlist** on the player. Hardware verification is pending.

## Organize by album

Open the actions menu for a writable folder in the tree. Choose **Organize by album** to preview all supported tracks directly in that folder, regardless of search filters or checkbox selection. Save any album edits first. Uncheck albums you want to leave alone and confirm the move.

Audiator creates or reuses album subfolders, combining capitalization variants and replacing filesystem-reserved characters with hyphens. Tracks without an album tag, conflicting filenames and tracks already in subfolders stay in place. Moving files changes their paths, so external playlists may need updating. Sync the folder first if you changed files in Finder.

### Rename with templates

Check tracks in **Music library** and choose **Organize files and folders**. **Move and rename files** uses folder and filename templates such as `{Artist}/{Year} - {Album}` and `{TrackNumber} - {Title}.{Extension}`. Folder paths start at the library root. `{Filename}` inserts the original name without its extension. Keep `.{Extension}` at the end of the filename template.

For **Rename album folders**, check every audio track in each flat album folder. Enter a new folder name template such as `{Year} - {Album}`. Artwork and other files in the folder move with it. Folders with nested folders or links stay in place. Choose **Preview paths** and confirm the changes you want. Audiator skips conflicts and updates local playlist references. External M3U exports may need to be regenerated.

## Find and convert non-MP3 files

For **320 kbps MP3** copies, check one or more non-MP3 tracks and click **To MP3**. Alternatively, open a folder’s actions menu and choose **Convert to MP3** to include its subfolders. Review the checked files, deselect any to skip and click **Convert**. Existing MP3s stay untouched. The default keeps the source files beside the new copies. A higher output bitrate cannot restore detail lost in an earlier encoding.

Open a folder or choose **Find non-MP3** above the folder tree to check filenames across the library. Amber counts indicate potential audio sources, purple counts indicate other files, and a diamond points to matches in collapsed subfolders. Click a count to review that folder’s non-MP3 files. Hidden files and symbolic links are excluded.

Install FFmpeg with FFprobe and libmp3lame for conversion. Select any or all eligible tracks in the dialog. Audiator creates 320 kbps stereo MP3s beside the source files. Existing destinations, unsupported formats, images, playlists and archives are skipped. Keep the drive connected and the tab open. Choose **Done** to sync the folder.

Originals are kept by default. **Replace originals after verification** requires separate confirmation and permanently removes each successfully converted source. Verification checks MP3 codec, duration and full decoding. It cannot guarantee equivalent audio quality, artwork or metadata. Keep originals if these matter. File counts are refreshed when you browse or sync, and **Find non-MP3** can be run again after restarting the server.

## Deleting a track

Check exactly one track, click **Delete track** beside search, and verify the full file path before confirming. This permanently deletes the checked audio file from the drive and removes its catalog entry. Playback can be on a different track. There is no Trash or undo.

## Development

Run `make start` after changes. It bundles the React interface with esbuild and starts the TypeScript server. Run `npm run build` to build the browser files alone, `npm run check` for strict type checking, or `make test` for type checks and tests.

- `src/server/` contains HTTP routing, library scanning, SQLite persistence, file saving and ID3 editing.
- `src/ui/` contains React components, browser session state, metadata review and API calls.
- `src/model.ts` defines the shared data types. Generated browser assets go in `build/`.

See the [architecture map](ARCHITECTURE.md) and [project decisions](DECISIONS.md).

## Desktop builds

Both desktop shells display the React UI inside their own window. They start a bundled Node service on a random loopback port and stop it on exit. No browser tab or separate Node installation is needed to run a packaged app. FFmpeg and FFprobe remain optional external tools for conversion and fallback playback.

### macOS

Install Node.js 24 with npm and Xcode Command Line Tools. Run `make install` once, then `make mac`. Double-click `dist/Audiator.app` or run `open dist/Audiator.app`. After source changes, quit Audiator and run `make rebuild-mac`.

The launcher uses system WebKit. Build with Node for the same architecture as your Mac. The local build is ad hoc signed and has not been notarized for public distribution.

### Windows x64

Install x64 Node.js 24, npm, GNU Make, the .NET 8 SDK and PowerShell on Windows. Run `make install`, then `make windows`. Double-click `dist/windows/Audiator.exe`. The executable requires the Microsoft Edge WebView2 Runtime. It extracts the bundled service to a temporary folder on launch. Use `make rebuild-windows` after changes.

Without Make, run `npm ci`, `npm run build` and `.\windows\build.ps1 -Rebuild` in PowerShell. The first build needs network access for npm and NuGet packages.

To build from a Mac using GitHub, push the [Windows workflow](.github/workflows/windows.yml) to the default branch. Under **Actions**, select **Build Windows desktop**, choose **Run workflow**, and download the **Audiator-Windows-x64** artifact after a successful run. This workflow does not publish a release.

### Desktop library data

Desktop builds keep the SQLite library outside the application. Rebuilding preserves it.

- macOS uses `~/Library/Application Support/Audiator/audiator.sqlite`.
- Windows uses `%LOCALAPPDATA%\Audiator\audiator.sqlite`.
- Browser development uses `audiator.sqlite` in the project root.

The desktop app starts with a separate library. To reuse a development catalog on the same machine, close both versions and copy the project database to the desktop location before selecting a library. Create the destination folder if necessary. Keep any existing destination database safe and avoid overwriting it.

## License

Audiator is licensed under the [GNU Affero General Public License, version 3 only](LICENSE) (`AGPL-3.0-only`).
