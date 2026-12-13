// Create a clean copy for the emulator. No service key, cloud configuration or
// permissive HTTP policy is added to the normal Android application.
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const lab = '.local/v2/lab/android'
const path = (name) => lab + '/' + name
const main = 'app/src/main/'
const read = (name) => readFileSync(path(name), 'utf8')
const write = (name, data) => writeFileSync(path(name), data)
const node = (...args) => execFileSync(process.execPath, args, { stdio: 'inherit', windowsHide: true })
if (!existsSync('dist/index.html')) node('node_modules/vite/bin/vite.js', 'build', '--base', '/')
node('node_modules/@capacitor/cli/bin/capacitor', 'sync', 'android')
const files = execFileSync('git', ['ls-files', '-z', 'android/'], { encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)
if (!files.length) throw Error('Use a Git checkout to build the emulator app')
for (const src of files) {
  const dst = path(src.slice('android/'.length))
  mkdirSync(dirname(dst), { recursive: true })
  copyFileSync(src, dst)
}
for (const part of ['src', 'build.gradle', 'cordova.variables.gradle']) {
  const rel = 'capacitor-cordova-android-plugins/' + part
  cpSync('android/' + rel, path(rel), { recursive: true })
}
const assets = main + 'assets/'
mkdirSync(path(assets + 'public'), { recursive: true })
for (const item of [
  'res/xml/config.xml',
  'assets/capacitor.config.json',
  'assets/capacitor.plugins.json',
  'assets/public/index.html',
]) {
  copyFileSync('android/' + main + item, path(main + item))
}
const cfg = JSON.parse(read(assets + 'capacitor.config.json'))
cfg.server = { ...cfg.server, url: 'http://127.0.0.1:5183', cleartext: true }
write(assets + 'capacitor.config.json', JSON.stringify(cfg))
write(
  'capacitor.settings.gradle',
  read('capacitor.settings.gradle').replaceAll('../node_modules', '../../../../node_modules'),
)
write(
  'app/build.gradle',
  read('app/build.gradle').replace(
    'applicationId "app.ourplace.together"',
    'applicationId "app.ourplace.together.lab"',
  ),
)
write(
  main + 'AndroidManifest.xml',
  read(main + 'AndroidManifest.xml').replace(
    'android:usesCleartextTraffic="false"',
    'android:usesCleartextTraffic="true"',
  ),
)
write(
  main + 'res/values/strings.xml',
  read(main + 'res/values/strings.xml').replaceAll('>OurPlace<', '>OurPlace Lab<'),
)
if (
  !read('app/build.gradle').includes('applicationId "app.ourplace.together.lab"') ||
  existsSync(path('app/google-services.json'))
)
  throw Error('Unexpected test application configuration')
const args = [':app:assembleDebug', '--max-workers=2', '--console=plain']
const result =
  process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/c', 'gradlew.bat', ...args], {
        cwd: resolve(lab),
        stdio: 'inherit',
        windowsHide: true,
      })
    : spawnSync('sh', ['gradlew', ...args], { cwd: resolve(lab), stdio: 'inherit' })
if (result.status !== 0) throw Error('Android lab build failed')
