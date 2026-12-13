import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { Library, allowed } from '../host/library.mjs'
test('Only approved media IDs, bounded reads and progressive remux / transcode after seek', async () => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'ourplace-')))
  const library = new Library()
  const file = join(dir, 'film.mp4')
  try {
    execFileSync('ffmpeg', [
      '-nostdin',
      '-loglevel',
      'error',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=320x180:rate=25',
      '-f',
      'lavfi',
      '-i',
      'sine',
      '-t',
      '12',
      '-g',
      '25',
      '-c:v',
      'libx264',
      '-c:a',
      'aac',
      file,
    ])
    await writeFile(join(dir, 'film.ru.srt'), '1\n00:00:02,000 --> 00:00:05,000\nOurPlace\n')
    const { items } = await library.scan([dir])
    assert.equal(items.length, 1)
    assert.equal(JSON.stringify(items).includes('ourplace-'), false)
    const { id, audio, subs } = items[0]
    assert.equal(subs.length, 1)
    assert.match(await library.subtitles(id, subs[0].index), /WEBVTT[\s\S]+OurPlace/)
    await assert.rejects(allowed(dir, join(dir, '..')))
    await assert.rejects(library.range('../' + id, 0, 42))
    await assert.rejects(library.range(id, -1, 4))
    await assert.rejects(library.range(id, 0, 2097153))
    await assert.rejects(library.stream(id, '1 -i file', 0, true))
    assert.equal(Buffer.from(await library.range(id, 4, 8)).toString(), 'ftyp')
    for (const encode of [false, true]) {
      const token = await library.stream(id, audio[0].index, 6, encode)
      const head = Buffer.from(await library.next(token))
      const first = Buffer.from(await library.next(token))
      assert.ok(head.includes('moov') && first.includes('moof') && first.includes('mdat'))
      const probe = execFileSync(
        'ffprobe',
        ['-v', 'error', '-show_entries', 'stream=codec_name', '-of', 'csv=p=0', 'pipe:0'],
        { input: Buffer.concat([head, first]) },
      ).toString()
      assert.match(probe, /h264/)
      assert.match(probe, /aac/)
      library.stop(token)
      await assert.rejects(library.next(token))
    }
    await library.scan([])
    await assert.rejects(library.range(id, 0, 8))
  } finally {
    library.close()
    await rm(dir, { recursive: true, force: true, maxRetries: 4 })
  }
})
