#!/usr/bin/env bash
set -euo pipefail

if [[ "$GITHUB_EVENT_NAME" == pull_request ]]; then
  TAG=${GITHUB_HEAD_REF#changelog/}
fi
[[ "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]
tag_ref="refs/tags/$TAG"
create_tag=false

if [[ "$GITHUB_EVENT_NAME" == pull_request ]]; then
  revision=$(git rev-parse HEAD)
  git merge-base --is-ancestor "$revision" "origin/$DEFAULT_BRANCH"
  previous_version=$(git show "$revision^:package.json" | node -p \
    'JSON.parse(require("node:fs").readFileSync(0, "utf8")).version')
  if [[ "v$previous_version" == "$TAG" ]]; then
    echo "The release PR must change the package version to $TAG" >&2
    exit 1
  fi

  if git show-ref --verify --quiet "$tag_ref"; then
    if [[ "$(git rev-parse "$tag_ref^{commit}")" != "$revision" ]]; then
      echo "$TAG already points to a different commit" >&2
      exit 1
    fi
  else
    create_tag=true
  fi
else
  revision=$(git rev-parse "$tag_ref^{commit}")
  git merge-base --is-ancestor "$revision" "origin/$DEFAULT_BRANCH"
  if [[ "$GITHUB_EVENT_NAME" == push ]]; then
    [[ "$revision" == "$GITHUB_SHA" ]]
  else
    [[ "$GITHUB_REF" == "refs/heads/$DEFAULT_BRANCH" ]]
  fi
fi

if [[ "$GITHUB_EVENT_NAME" != workflow_dispatch ]]; then
  node desktop/check-release.cjs "$TAG"
fi
node desktop/release-notes.cjs "$TAG" > "$RUNNER_TEMP/notes.md"
printf 'revision=%s\ntag=%s\ncreate_tag=%s\n' "$revision" "$TAG" "$create_tag" >> "$GITHUB_OUTPUT"
