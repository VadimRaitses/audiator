.PHONY: help install start test app

help:
	@printf '%s\n' 'make install  Install locked dependencies' 'make start    Open Audiator' 'make test     Run the test suite' 'make app      Build the macOS app' 'make help     Show this list'

install:
	npm ci

start:
	npm start

test:
	npm test

app:
	sh mac/build.sh
