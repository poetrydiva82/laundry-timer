import { mkdir, readFile, readdir, writeFile, copyFile } from 'node:fs/promises'

const read = path => readFile(path,'utf8')
const mime = {css:'text/css',js:'text/javascript',html:'text/html',webmanifest:'application/manifest+json',svg:'image/svg+xml'}
const [names,push,home,worker] = await Promise.all([readdir('public'),read('worker/push.js'),read('worker/household.js'),read('worker/index.js')])
const entries = await Promise.all(names.sort().map(async name => {
  const type = mime[name.split('.').at(-1)]
  if (!type) throw new Error('Unrecognized asset '+name)
  return ['/'+name,[type,await read('public/'+name)]]
}))
const website = Object.fromEntries(entries)
for (const file of ['index.html','app.js','history.js','alerts.js','sw.js','app.css','manifest.webmanifest','icon.svg',
                     'basket.svg','washer.svg','dryer.svg','dishwasher.svg','freezer.svg']) {
  if (!website['/'+file]) throw new Error('Missing '+file)
}
await Promise.all(['dist/server','dist/.openai'].map(path => mkdir(path,{recursive:true})))
await Promise.all([
  copyFile('.openai/hosting.json','dist/.openai/hosting.json'),
  writeFile('dist/server/index.js','const assets = '+JSON.stringify(website)+';\n'+push+'\n'+home+'\n'+worker)
])
console.log('Built Laundry Timer with '+entries.length+' files in one Worker.')
