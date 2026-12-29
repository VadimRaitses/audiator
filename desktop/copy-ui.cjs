const fs = require('node:fs')
for (const file of ['index.html','app.css']) fs.copyFileSync('src/ui/'+file,'build/'+file)
