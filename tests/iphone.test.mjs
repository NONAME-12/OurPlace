/* global harness */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs'
import { createServer } from 'vite'
import { chromium } from '@playwright/test'
// The film path as iPhone Safari sees it: classic MediaSource is missing and
// only ManagedMediaSource exists. A real H.264/AAC MP4 goes through MP4Box,
// the transfer protocol and a ManagedMediaSource in Chromium.
const sample = '.local/iphone/sample.mp4'
test('iPhone: ManagedMediaSource plays the stream and asks for a refill after eviction', async () => {
  if (!existsSync(sample) || !statSync(sample).size) {
    mkdirSync('.local/iphone', { recursive: true })
    execFileSync('ffmpeg', [
      '-nostdin', '-loglevel', 'error', '-y',
      '-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=24',
      '-f', 'lavfi', '-i', 'sine=frequency=440',
      '-t', '60', '-g', '48', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', sample,
    ])
  }
  const server = await createServer({
    configFile: false,
    root: process.cwd(),
    logLevel: 'error',
    server: { host: '127.0.0.1', port: 5197 },
    plugins: [
      {
        name: 'sample',
        configureServer(s) {
          s.middlewares.use('/sample.mp4', (_req, res) => {
            res.setHeader('Content-Type', 'video/mp4')
            createReadStream(sample).pipe(res)
          })
        },
      },
    ],
  })
  await server.listen()
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: ['--autoplay-policy=no-user-gesture-required'],
  })
  try {
    const page = await browser.newPage()
    const logs = []
    page.on('pageerror', (e) => logs.push(e.message))
    await page.goto(server.resolvedUrls.local[0] + 'tests/iphone/index.html')
    await page.waitForFunction(() => document.title === 'ready', null, { timeout: 60000 })
    assert.equal(await page.evaluate(() => harness.classic()), false)
    await page.waitForFunction(() => harness.ahead() > 8, null, { timeout: 60000 })
    const state = await page.evaluate(() => ({
      created: harness.created(),
      remote: harness.video.disableRemotePlayback,
      src: harness.video.src.startsWith('blob:'),
      errors: harness.errors,
    }))
    assert.deepEqual(state, { created: 1, remote: true, src: true, errors: [] }, logs.join('\n'))
    await page.evaluate(() => harness.video.play())
    await page.waitForFunction(() => harness.video.currentTime > 2, null, { timeout: 30000 })
    const now = await page.evaluate(() => harness.video.currentTime)
    // Media behind the playhead may go: that is not a gap.
    await page.evaluate((t) => harness.evict(0, t - 1), now)
    await page.waitForTimeout(500)
    assert.deepEqual(await page.evaluate(() => harness.refills), [])
    // Media ahead of the playhead went missing: the host gets one refill.
    await page.evaluate((t) => harness.evict(t + 3, t + 30), now)
    await page.waitForFunction(() => harness.refills.length === 1, null, { timeout: 10000 })
    await page.evaluate((t) => harness.evict(t + 5, t + 30), now)
    await page.waitForTimeout(500)
    const refills = await page.evaluate(() => harness.refills)
    assert.equal(refills.length, 1)
    assert.ok(Math.abs(refills[0] - now) < 1.5, 'refill near the playhead: ' + refills[0])
    assert.deepEqual(await page.evaluate(() => harness.errors), [])
    assert.deepEqual(logs, [])
  } finally {
    await browser.close()
    await server.close()
  }
})
