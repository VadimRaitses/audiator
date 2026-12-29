const fs = require('node:fs')
const {version} = require('../package.json')
const lock = require('../package-lock.json')
if (!/^\d+\.\d+\.\d+$/.test(version) || process.argv[2] !== 'v'+version ||
    lock.version !== version || lock.packages[''].version !== version)
  throw Error('Tag and both npm manifests must agree on vMAJOR.MINOR.PATCH')
if (!fs.readFileSync('CHANGELOG.md','utf8').split('\n').includes('## '+version))
  throw Error('Missing changelog section for '+version)
