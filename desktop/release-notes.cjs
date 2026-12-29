const fs = require('node:fs')

function releaseNotes(markdown, tag) {
  if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw Error('Expected vMAJOR.MINOR.PATCH')
  const sections = markdown.split(/^## /m).slice(1)
    .filter(section => section.split(/\r?\n/,1)[0] === tag.slice(1))
  const notes = sections[0]?.split(/\r?\n/).slice(1).join('\n').trim()
  if (sections.length !== 1 || !notes) throw Error('Expected one nonempty changelog entry for '+tag)
  return notes
}

if (require.main === module) console.log(releaseNotes(fs.readFileSync('CHANGELOG.md','utf8'),process.argv[2]))
module.exports = {releaseNotes}
