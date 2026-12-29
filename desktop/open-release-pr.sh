#!/usr/bin/env bash
set -euo pipefail
[[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
branch="changelog/v$VERSION"
remote="refs/remotes/origin/$branch"
summary() { echo "$1" | tee -a "$GITHUB_STEP_SUMMARY"; }
existing=$(gh pr list --state open --base "$BASE" --head "$branch" --json url --jq '.[0].url // empty')
if [[ -n "$existing" ]]; then
  summary "Review the existing release PR: $existing"
  exit 0
fi

files=(CHANGELOG.md package.json package-lock.json)
git add -- "${files[@]}"
if git show-ref --verify --quiet "$remote"; then
  if git merge-base --is-ancestor "$remote" HEAD; then
    summary "The release branch is already merged. Check the changelog before tagging."
    exit 1
  fi
  # Ignore unrelated updates on master, but never adopt extra changes from a release branch.
  extra=$(git diff --name-only "HEAD...$remote" -- . ':!CHANGELOG.md' ':!package.json' ':!package-lock.json')
  if [[ -n "$extra" ]] || ! git diff --cached --quiet "$remote" -- "${files[@]}"; then
    summary "The existing branch differs from the prepared release. Review it manually. No changes were pushed."
    git diff --stat "HEAD...$remote"
    exit 1
  fi
  summary "Reusing $branch without pushing."
else
  git switch -c "$branch"
  git config user.name "github-actions[bot]"
  git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
  git commit -m "Prepare Audiator v$VERSION release notes"
  git push origin "HEAD:refs/heads/$branch"
fi

if ! gh pr create --base "$BASE" --head "$branch" --title "Prepare Audiator v$VERSION" \
  --body-file "$RUNNER_TEMP/release.md" | tee -a "$GITHUB_STEP_SUMMARY"; then
  summary "Branch saved. Check Actions PR permissions and retry, or [open the pull request manually]($GITHUB_SERVER_URL/$GITHUB_REPOSITORY/compare/$BASE...$branch?expand=1)."
  exit 1
fi
