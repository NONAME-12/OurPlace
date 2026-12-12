import { chromium } from '@playwright/test'
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { readdir, readFile } from 'node:fs/promises'

const base = '/OurPlace/'
const server = await preview({
  configFile: false,
  base,
  preview: { host: '127.0.0.1', strictPort: true, port: 4183 },
})
const browser = await chromium.launch({ channel: 'chromium' })
try {
  const errors = []
  const context = await browser.newContext()
  const page = await context.newPage()
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('response', (r) => {
    if (r.status() >= 400 && r.url().startsWith('http://127.0.0.1:4183/'))
      errors.push(r.status() + ' ' + r.url())
  })
  const url = 'http://127.0.0.1:4183' + base
  await page.goto(url + '#/cinema')
  await page.getByRole('heading', { name: 'Подключите свою комнату' }).waitFor({ timeout: 12000 })
  const scope = await page.evaluate(async () =>
    Promise.race([
      navigator.serviceWorker.ready.then((reg) => reg.scope),
      new Promise((resolve) => setTimeout(() => resolve('timeout'), 12000)),
    ]),
  )
  assert.equal(scope, url)
  await page.reload()
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)
  const assets = await page.evaluate(async () => {
    const cache = await caches.open((await caches.keys()).find((k) => k.startsWith('ourplace:')))
    return (await cache.keys()).map((r) => r.url)
  })
  assert.ok(assets.some((s) => s.endsWith('/evening.webp')))
  assert.ok(assets.some((s) => s.includes('index.worker-')))
  assert.ok(
    assets.every((s) => s.startsWith(url) && !s.includes('?') && !/\.(mp4|webm|mkv|json)$/.test(s)),
  )
  const manifest = await (await fetch(url + 'app.webmanifest')).json()
  assert.equal(new URL(manifest.start_url, url).href, url)
  assert.equal(new URL(manifest.scope, url).href, url)
  await context.setOffline(true)
  await page.reload()
  await page.getByRole('heading', { name: 'Подключите свою комнату' }).waitFor({ timeout: 8000 })
  assert.deepEqual(errors, [])
  for (const file of await readdir('dist/assets')) {
    if (!file.endsWith('.js')) continue
    const text = await readFile('dist/assets/' + file, 'utf8')
    assert.doesNotMatch(
      text,
      /VAPID_PRIVATE_KEY|TURN_API_TOKEN|FIREBASE_PRIVATE_KEY|BEGIN PRIVATE KEY|local-movie-night|@ourplace\.test|demo-ourplace-e2e/,
    )
  }
  console.log('Pages, маршрут, перезагрузка, offline shell и scope OK', scope, assets.length, 'ресурсов')
} finally {
  await browser.close()
  await new Promise((resolve) => server.httpServer.close(resolve))
}
