import { mkdirSync, copyFileSync, cpSync, writeFileSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { packager } from '@electron/packager'
const stage = '.local/desktop-build'
const app = JSON.parse(readFileSync('package.json', 'utf8'))
const electronVersion = JSON.parse(readFileSync('node_modules/electron/package.json', 'utf8')).version
mkdirSync(stage, { recursive: true })
const result = spawnSync(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'build', '--base', '/', '--outDir', stage + '/web', '--emptyOutDir'],
  { stdio: 'inherit', env: { ...process.env, VITE_APP_NAME: 'OurPlace Host' } },
)
if (result.status) process.exit(result.status)
for (const f of ['library.mjs', 'main.cjs', 'preload.cjs']) copyFileSync('host/' + f, stage + '/' + f)
writeFileSync(
  stage + '/package.json',
  JSON.stringify({ name: 'ourplace-host', main: 'main.cjs', version: app.version, private: true }),
)
const [dir] = await packager({
  dir: stage,
  out: 'release',
  name: 'OurPlace Host',
  platform: 'win32',
  arch: 'x64',
  electronVersion,
  overwrite: true,
  prune: false,
  asar: true,
  win32metadata: { CompanyName: 'OurPlace', ProductName: 'OurPlace Host' },
})
cpSync('LICENSE', dir + '/LICENSE-OurPlace.txt')
console.log(dir)
