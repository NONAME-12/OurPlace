// Integration test for an isolated debug APK. Never install a build or change
// permissions on a physical phone, a normal Android profile, or a release package.
import { _android, _electron, chromium, expect } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'vite'
import assert from 'node:assert/strict'

const serial = process.env.OURPLACE_ANDROID_AVD
const pkg = 'app.ourplace.together.lab'
assert.match(
  serial || '',
  /^emulator-\d+$/,
  'Set OURPLACE_ANDROID_AVD to a dedicated Android emulator serial',
)
const adb = (...args) =>
  execFileSync('adb', ['-s', serial, ...args], {
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
  }).trim()
const devices = execFileSync('adb', ['devices'], { encoding: 'utf8' })
  .trim()
  .split(/\r?\n/)
  .slice(1)
  .filter(Boolean)
assert.equal(devices.length, 1, 'Disconnect other ADB devices before using the test lab')
assert.equal(devices[0].split(/\s/)[0], serial)
assert.match(
  adb('emu', 'avd', 'name').split(/\s/)[0],
  /^OurPlace[A-Za-z0-9_-]+$/,
  'Use a dedicated OurPlace AVD',
)
assert.equal(adb('shell', 'getprop', 'ro.kernel.qemu') || adb('shell', 'getprop', 'ro.boot.qemu'), '1')
const node = (...args) => execFileSync(process.execPath, args, { stdio: 'inherit', windowsHide: true })
if (!process.argv.includes('--suite')) {
  const apk = '.local/v2/lab/android/app/build/outputs/apk/debug/app-debug.apk'
  assert.ok(existsSync(apk), 'Run npm run android:lab before this test')
  if (!existsSync('.local/media/long.mp4')) node('scripts/media.mjs', '--long')
  assert.match(adb('install', '-r', apk), /Success/)
  node(
    'node_modules/firebase-tools/lib/bin/firebase.js',
    'emulators:exec',
    '--only',
    'auth,database',
    '--project',
    'demo-ourplace-e2e',
    '--config',
    'firebase.e2e.json',
    'node tests/android.mjs --suite',
  )
  process.exit(0)
}

node('scripts/seed.mjs', '--e2e')
const app = await createServer({
  mode: 'e2e',
  server: { host: '127.0.0.1', port: 5183, strictPort: true },
})
await app.listen()
let device, host, browser
const ports = [5183, 9100, 9199]
const channels = []
const service = () => adb('shell', 'dumpsys', 'activity', 'services', pkg).includes('isForeground=true')
const btn = (p, name) => p.getByRole('button', { name, exact: true })
const click = (p, name) => btn(p, name).click({ timeout: 20000 })
const account = async (p, number) => {
  await click(p, 'Войти как участник ' + number)
  await expect(p.getByRole('link', { name: 'Открыть кинотеатр' })).toBeVisible({ timeout: 25000 })
}
const stats = (p) =>
  p
    .getByLabel('Фильм с ноутбука', { exact: true })
    .evaluate((v) => ({
      time: v.currentTime,
      paused: v.paused,
      width: v.videoWidth,
      height: v.videoHeight,
    }))
const live = (p) =>
  p
    .getByLabel('Звук партнера', { exact: true })
    .evaluate((el) => el.srcObject?.getAudioTracks().some((t) => t.readyState === 'live' && !t.muted))
try {
  for (const port of ports) {
    adb('reverse', '--no-rebind', 'tcp:' + port, 'tcp:' + port)
    channels.push(port)
  }
  assert.match(adb('shell', 'pm', 'clear', pkg), /Success/)
  adb('shell', 'pm', 'grant', pkg, 'android.permission.RECORD_AUDIO')
  if (Number(adb('shell', 'getprop', 'ro.build.version.sdk')) >= 33)
    adb('shell', 'pm', 'grant', pkg, 'android.permission.POST_NOTIFICATIONS')
  ;[device] = await _android.devices({ omitDriverInstall: true })
  assert.equal(device.serial(), serial)
  adb('shell', 'am', 'start', '-W', '-n', pkg + '/app.ourplace.together.MainActivity')
  const view = await device.webView({ pkg }, { timeout: 45000 })
  const phone = await view.page()
  phone.on('pageerror', (e) => console.error('WebView', e.message))
  await account(phone, 1)
  await click(phone, 'Войти в комнату')
  await expect(btn(phone, 'Завершить звонок')).toBeVisible()
  assert.equal(service(), false)
  console.log('Android idle, mic and camera off, no foreground service')

  browser = await chromium.launch({
    headless: true,
    channel: 'chromium',
    args: [
      '--use-fake-device-for-media-stream',
      '--use-fake-ui-for-media-stream',
      '--autoplay-policy=no-user-gesture-required',
      '--disable-background-timer-throttling',
    ],
  })
  const other = await browser.newPage({
    permissions: ['microphone', 'camera'],
    viewport: { width: 1340, height: 900 },
  })
  await other.goto('http://127.0.0.1:5183')
  await account(other, 2)
  await click(other, 'Микрофон')
  await expect.poll(service, { timeout: 35000 }).toBe(true)
  await click(phone, 'Микрофон')
  await expect.poll(() => live(other), { timeout: 35000 }).toBe(true)
  await expect.poll(() => live(phone), { timeout: 35000 }).toBe(true)
  console.log('Voice active in two directions, Android service started')
  for (const p of [phone, other]) await p.getByRole('link', { name: 'Открыть кинотеатр' }).click()
  host = await _electron.launch({
    args: ['host/main.cjs', '--disable-gpu', '--no-sandbox'],
    env: { ...process.env, OURPLACE_HOST_TEST: '1' },
  })
  const desk = await host.firstWindow()
  await click(desk, 'Войти как участник 1')
  await expect(desk.getByText('Хост в сети')).toBeVisible({ timeout: 50000 })
  await phone.getByPlaceholder('Поиск по библиотеке').fill('long')
  await phone.locator('.cover').filter({ hasText: 'long' }).first().click()
  await click(phone, 'Запустить с ноутбука')
  for (const p of [phone, other]) await click(p, 'Смотреть на этом устройстве')
  for (const p of [phone, other]) {
    await expect.poll(async () => (await stats(p)).time, { timeout: 65000 }).toBeGreaterThan(2)
    assert.equal((await stats(p)).height, 1080)
  }
  await expect(btn(phone, 'Микрофон')).toHaveAttribute('aria-pressed', 'true')
  await click(phone, 'Приостановить хост')
  const slider = phone.getByLabel('Позиция на хосте')
  await slider.fill('450')
  await slider.dispatchEvent('pointerup')
  for (const p of [phone, other])
    await expect
      .poll(async () => Math.abs((await stats(p)).time - 450), { timeout: 32000 })
      .toBeLessThan(0.6)
  await click(phone, 'Продолжить с хоста')
  for (const p of [phone, other])
    await expect.poll(async () => (await stats(p)).time, { timeout: 35000 }).toBeGreaterThan(452)
  await expect(btn(phone, 'Микрофон')).toHaveAttribute('aria-pressed', 'true')
  assert.ok(await live(other))
  assert.ok(service())
  console.log(
    'Android and Chromium 1080p with microphone after seek',
    await stats(phone),
    await stats(other),
  )
  await click(phone, 'Остановить хост')
  await expect(other.getByLabel('Фильм с ноутбука')).toHaveCount(0)
  await click(other, 'Завершить звонок')
  await expect.poll(service, { timeout: 20000 }).toBe(false)
  console.log('Voice service stopped after partner left')
} finally {
  await host?.close().catch(() => {})
  await browser?.close().catch(() => {})
  await device?.close().catch(() => {})
  adb('shell', 'am', 'force-stop', pkg)
  for (const port of channels) adb('reverse', '--remove', 'tcp:' + port)
  await app.close()
}
