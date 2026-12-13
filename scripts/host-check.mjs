import { _electron } from 'playwright'
import { resolve, join } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
const profile = await mkdtemp(join(tmpdir(), 'ourplace-portable-'))
const app = await _electron.launch({
  executablePath: resolve('release/OurPlace Host-win32-x64/OurPlace Host.exe'),
  args: ['--user-data-dir=' + profile, '--disable-gpu', '--tray'],
  timeout: 35000,
})
try {
  const desk = await app.firstWindow()
  await desk
    .getByRole('heading', { name: 'Подключите свою комнату' })
    .waitFor({ state: 'attached', timeout: 15000 })
  assert.equal(await desk.evaluate(() => typeof window.ourPlaceHost?.scan), 'function')
  assert.equal(await desk.evaluate(() => typeof window.require), 'undefined')
  assert.equal(await app.evaluate(({ app }) => app.isPackaged), true)
  await desk.locator('textarea').fill('{}')
  await desk.getByRole('button', { name: 'Сохранить и продолжить' }).click()
  await desk.getByRole('alert').waitFor()
  console.log(
    'Portable Host loaded the packaged web UI, validated configuration and exposed the sandbox bridge',
  )
} finally {
  await app.close()
  await rm(profile, { recursive: true, force: true, maxRetries: 5 })
}
