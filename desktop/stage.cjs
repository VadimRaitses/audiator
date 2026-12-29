// Stage the same UI, backend and production dependencies for both desktop shells.
const fs = require('node:fs')
const path = require('node:path')
const output = process.argv[2]
if (!output || !path.resolve(output).startsWith(path.resolve('dist')+path.sep))
  throw Error('Choose a staging directory inside dist')
fs.mkdirSync(output,{recursive:true})
fs.cpSync('build',path.join(output,'build'),{recursive:true})
fs.copyFileSync('package.json',path.join(output,'package.json'))
require('esbuild').buildSync({entryPoints:['src/server/main.ts'],bundle:true,platform:'node',
  packages:'external',outfile:path.join(output,'index.js')})
for (const [name,pkg] of Object.entries(require('../package-lock.json').packages)) {
  if (name && !pkg.dev && fs.existsSync(name))
    fs.cpSync(name,path.join(output,name),{recursive:true})
}
