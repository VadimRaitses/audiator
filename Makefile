.PHONY: help install start test build app mac windows rebuild-mac rebuild-windows desktop rebuild

help:
	@echo "make install          Install locked dependencies"
	@echo "make start            Open the development browser version"
	@echo "make test             Type-check and run tests"
	@echo "make build            Bundle the React interface"
	@echo "make desktop          Build the desktop app for this host"
	@echo "make rebuild          Rebuild the desktop app for this host"
	@echo "make mac / make app   Build dist/Audiator.app on macOS"
	@echo "make rebuild-mac      Rebuild macOS app from fresh UI assets"
	@echo "make windows          Build dist/windows/Audiator.exe on Windows x64"
	@echo "make rebuild-windows  Clean and rebuild Windows desktop files"
	@echo "make release-tag      Create a local version tag after merging"
	@echo "make help             Show this list"

install:
	npm ci

start:
	npm start

test:
	npm test

build:
	npm run build

ifeq ($(OS),Windows_NT)
desktop: windows
rebuild: rebuild-windows
else
desktop: mac
rebuild: rebuild-mac
endif

app: mac

mac: build
	sh mac/build.sh

rebuild-mac:
	node -e "require('node:fs').rmSync('build',{recursive:true,force:true})"
	$(MAKE) mac

windows: build
	powershell.exe -NoProfile -File windows/build.ps1

rebuild-windows:
	node -e "require('node:fs').rmSync('build',{recursive:true,force:true})"
	$(MAKE) build
	powershell.exe -NoProfile -File windows/build.ps1 -Rebuild

.PHONY: release-tag
release-tag:
	@set -eu; tag="v$$(node -p 'require("./package.json").version')"; \
	node desktop/check-release.cjs "$$tag"; \
	test -z "$$(git status --porcelain)" || { echo "Commit changes before tagging"; exit 1; }; \
	branch=$$(git branch --show-current); \
	case "$$branch" in master|main) ;; *) echo "Switch to the default branch"; exit 1;; esac; \
	git fetch origin --tags; \
	test "$$(git rev-parse HEAD)" = "$$(git rev-parse origin/$$branch)" || { echo "Sync with origin before tagging"; exit 1; }; \
	git tag -a "$$tag" -m "Audiator $$tag"; echo "Next run git push origin $$tag"
