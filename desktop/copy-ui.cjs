const fs = require('node:fs')
const { buildSync } = require('esbuild')

const startup = buildSync({
  entryPoints:['src/ui/theme-startup.ts'], bundle:true, minify:true, write:false
}).outputFiles[0].text
const html = fs.readFileSync('src/ui/index.html','utf8')
fs.writeFileSync('build/index.html',html.replace('/* THEME_STARTUP */',()=>startup))
fs.copyFileSync('src/ui/app.css','build/app.css')
