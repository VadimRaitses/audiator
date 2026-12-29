# Releasing Audiator

A version tag starts a GitHub Actions build. A maintainer reviews the draft and publishes it manually.

## Configure GitHub once

1. Enable Actions. Protect the default branch (currently `master`) with pull requests and require the macOS and Windows checks from **Validate**. Restrict creation, changes and deletion of `v*` tags to maintainers.
2. Create the **macos-signing** environment under Settings → Environments. Limit deployment to `v*` tags and configure reviewer approval where available. Review the tagged workflow and build scripts before approving access.
3. Add the following environment secrets. Use an Apple Developer Program account and export a **Developer ID Application** certificate with its private key from Keychain Access.

| Secret | Value |
|---|---|
| MAC_CERT_BASE64 | Base64 of the exported PKCS#12 file. Use `base64 -i certificate.p12 \| pbcopy` on macOS. |
| MAC_CERT_PASSWORD | Password protecting that export |
| APPLE_ID | Apple account email |
| APPLE_TEAM_ID | Developer team identifier |
| APPLE_APP_PASSWORD | Apple app-specific password for notarization |

Keep credentials outside the repository. PR builds use local ad hoc signing and have no signing secrets.

## Prepare the release PR

- Use patch versions for fixes and minor versions for milestones. Reserve 1.0.0 for the public launch.
- For the next patch run `npm version 0.3.1 --no-git-tag-version` and commit both npm files.
- Move Unreleased entries under a unique heading such as `## 0.3.1`. Keep the Unreleased heading for the next cycle. Preview with `node desktop/release-notes.cjs v0.3.1`. Update REQUIREMENTS.md for changed behavior. Review installation instructions and known limitations.
- Run `npm ci`, `make test` and `make rebuild`. Merge after both platform checks pass. Include all source files and workflows needed for a clean checkout.

## Tag the merged commit

From a clean macOS checkout of the default branch, run the following for the next patch after merging its version bump.

```sh
git pull --ff-only
make release-tag
git show --stat v0.3.1
git push origin v0.3.1
```

The Make target creates a local annotated tag only. Push the exact tag it prints. The Linux job verifies default-branch ancestry and version consistency, then creates a draft from the tagged changelog section and GitHub-generated notes. Maintainers write the changelog and update requirements in PRs. The workflow assembles the release description without committing changes to the repository.

Desktop validation runs after the draft exists. Approve signing after reviewing the commit. The Mac job signs Node and the app, submits to Apple, staples the ticket and checks Gatekeeper. Both platform builds must succeed before the workflow attaches downloads and checksums. A draft alone does not indicate successful builds.

## Backfill notes for v0.3.0

After the workflow is merged, open **Actions → Draft desktop release → Run workflow**. Select the default branch, enter `v0.3.0` as the tag and run it. The manual run reads the current branch's changelog for the existing tag and skips desktop builds. It leaves the tag unchanged.

Open **Releases** to review the draft. If a draft already exists, the workflow preserves its text. To update it manually, copy the output of `node desktop/release-notes.cjs v0.3.0` into the draft above the generated notes. Published releases are never edited by the workflow. A notes-only draft has no desktop downloads.

## Verify and publish

1. Open **Releases** and review the draft for the correct tag. Check that the changelog describes the tagged version and review the generated PR list and known issues.
2. Download both assets and SHA256SUMS into one directory. Run `shasum -a 256 -c SHA256SUMS` on macOS.
3. Test the downloaded Mac ZIP on the listed architecture and the unsigned Windows x64 EXE on a machine with WebView2. Check launch, playback, edits on disposable files, USB disconnect and reconnect, and SQLite persistence after restart.
4. Publish manually after both platforms pass. Mark preview builds as prereleases. Record the release date in the changelog.

For transient errors, rerun failed jobs on the same tag. If code changes are required, merge a fix and use a new patch version. Never move a published tag. For a serious regression, warn users in the release notes and direct them to the previous verified release. Preserve the SQLite database before downgrading.
