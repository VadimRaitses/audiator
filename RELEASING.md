# Releasing Audiator

Merging the release PR creates an annotated version tag and starts the desktop release build in GitHub Actions. A maintainer reviews the draft and publishes it manually.

## Configure GitHub once

1. Enable Actions. Protect the default branch (currently `master`) with pull requests and require the Linux and Windows checks from **Validate**. If a tag ruleset restricts creation of `v*` tags, allow the release workflow identity to create them. Keep updates and deletions restricted.
2. Remove any required `mac` check from branch protection. Hosted workflows use Linux and Windows only. Local macOS builds remain available with `make mac`.

## Prepare the release PR

1. Create a feature branch and open a PR against `master`. Write short user-facing bullets under `## Release notes` in the PR description. Keep test details under `## Verification`. Merge reviewed changes after CI passes.
2. After the last feature PR merges, open **Actions → Prepare release → Run workflow**. Choose the default branch and enter the new version without a prefix, for example `0.3.1`.
3. Review the generated `changelog/v0.3.1` PR. It updates both npm manifests and CHANGELOG.md. Check for redundant wording, breaking changes and omissions. Make corrections on that branch and merge after verification.

The workflow collects merged PRs targeting the default branch whose merge commits are reachable since the highest reachable stable version tag. It uses the PR title and link plus the Release notes section, falling back to Changes or just the title. Direct commits need a manual Unreleased entry. Existing version text is preserved. The workflow stops if no PRs qualify or the requested tag exists.

Enable **Settings → Actions → General → Workflow permissions → Allow GitHub Actions to create and approve pull requests** for the default workflow token. If repository policies require a separate token for PR creation or CI triggers, set the optional `RELEASE_PR_TOKEN` secret with repository Contents and Pull requests read/write access. The workflow never approves or merges a PR. If GitHub blocks PR creation after the push, the job summary links to the manual PR form. Fix permissions and start a new **Prepare release** run from the updated default branch with the same version. A retry links an existing open PR or reuses a matching release branch without pushing again. If release files differ or the branch includes unrelated changes, review the comparison manually. The workflow does not force-push.

Preview the prepared release with `node desktop/release-notes.cjs v0.3.1`. Run `make test` and `make rebuild` before publishing.

## Follow the draft release build

Open **Actions → Draft desktop release** after merging the release PR. The workflow checks that the version, changelog, and release branch name agree. It tags the merged commit on the default branch and creates the draft in the same run. Ubuntu then runs the tests and Windows builds the executable. The workflow attaches Audiator.exe and SHA256SUMS.

If tag creation fails, correct the reported permissions or GitHub ruleset issue and rerun the failed jobs. A retry reuses an existing tag when it points at the same commit.

## Tag manually if needed

If the release PR merged before automatic tagging was available, run these commands from a clean checkout of the default branch after merging its version bump. Replace `v0.3.1` with the version printed by `make release-tag`.

```sh
git pull --ff-only
make release-tag
git show --stat v0.3.1
git push origin v0.3.1
```

Pushing the tag starts the same release workflow. Older changelog sections without a merged PR list receive GitHub-generated notes as a fallback.

## Resume an existing draft

Cancel any old release run waiting for a Mac runner. Start a new **Draft desktop release** run from the updated default branch, enter the existing tag (for example `v0.3.1`) and enable **Build and attach the Windows executable from this tag**. Both tests and packaging use the same tagged commit. Review the draft for outdated Mac download instructions before publishing. No retagging is needed.

## Backfill notes for v0.3.0

After the workflow is merged, open **Actions → Draft desktop release → Run workflow**. Select the default branch, enter `v0.3.0` as the tag, leave the Windows build unchecked and run it. The manual run reads the current branch's changelog for the existing tag and skips desktop builds. It leaves the tag unchanged.

Open **Releases** to review the draft. If a draft already exists, the workflow preserves its text. To update it manually, copy the output of `node desktop/release-notes.cjs v0.3.0` into the draft above the generated notes. Published releases are never edited by the workflow. A notes-only draft has no desktop downloads.

## Verify and publish

1. Open **Releases** and review the draft for the correct tag. Check that the changelog describes the tagged version and review the generated PR list and known issues.
2. Download Audiator.exe and SHA256SUMS into one directory. Run `shasum -a 256 -c SHA256SUMS` on macOS.
3. Test the unsigned Windows x64 EXE on a machine with WebView2. Check launch, playback, edits on disposable files, USB disconnect and reconnect, and SQLite persistence after restart.
4. Publish manually after verification. Mark preview builds as prereleases. Record the release date in the changelog.

For transient errors, rerun failed jobs on the same tag. If code changes are required, merge a fix and use a new patch version. Never move a published tag. For a serious regression, warn users in the release notes and direct them to the previous verified release. Preserve the SQLite database before downgrading.
