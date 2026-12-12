import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openAsBlob } from 'node:fs'
import { IndexedMp4 } from '../src/media/indexed-mp4.ts'
import { MAX_SEGMENT } from '../src/media/protocol.ts'
for (const name of ['tail', 'front', 'fragmented'])
  test('Чтение индекса и дальняя перемотка ' + name, async () => {
    const file = await openAsBlob('.local/media/' + name + '.mp4')
    let bytesRead = 0
    const counted = {
      size: file.size,
      slice(start, end) {
        const b = file.slice(start, end)
        bytesRead += b.size
        return b
      },
    }
    const index = new IndexedMp4(counted)
    const manifest = await index.open()
    assert.equal(manifest.tracks.length, 2)
    assert.equal(manifest.width, 640)
    assert.ok(Math.abs(manifest.duration - 180) < 1)
    assert.ok(bytesRead < file.size * 0.8, 'Индекс должен читаться без полного чтения файла')
    for (const point of [0, 144, 28, 178]) {
      index.reset(point)
      for (let i = 0; i < 2; i++) {
        const init = await index.next()
        assert.equal(init.init, true)
        assert.equal(Buffer.from(init.bytes).toString('ascii', 4, 8), 'ftyp')
      }
      const tracks = new Set()
      for (let i = 0; i < 5 && tracks.size < 2; i++) {
        const next = await index.next()
        assert.ok(next && next.start <= point + 2 && next.end >= point - 5)
        assert.ok(next.bytes.byteLength < MAX_SEGMENT)
        assert.equal(Buffer.from(next.bytes).toString('ascii', 4, 8), 'moof')
        tracks.add(next.track)
      }
      assert.equal(tracks.size, 2)
    }
    console.log(name, 'байт прочитано за четыре запроса с индексом', bytesRead, 'из', file.size)
  })
test('Поврежденный контейнер и несовместимый кодек', async () => {
  await assert.rejects(new IndexedMp4(new Blob(['invalid file'])).open())
  await assert.rejects(new IndexedMp4(await openAsBlob('.local/media/unsupported.mp4')).open(), /H.264/)
})
