import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openAsBlob, appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { IndexedMp4 } from '../src/media/indexed-mp4.ts'

const filename = '.local/media/tail.mp4'
// Test large integer offsets and long seeks without a 12 GiB checkout. Use the
// fixture's real AAC/AVC packets and rebuild its chunk addresses as co64.
function shiftOffsets(boxes, shift) {
  const out = []
  for (let i = 0; i < boxes.length;) {
    const length = boxes.readUInt32BE(i)
    assert.ok(length >= 8 && i + length <= boxes.length)
    const type = boxes.toString('ascii', i + 4, i + 8)
    const box = boxes.subarray(i, i + length)
    i += length
    if (['moov', 'trak', 'mdia', 'minf', 'stbl'].includes(type)) {
      const newBox = Buffer.concat([box.subarray(0, 8), shiftOffsets(box.subarray(8), shift)])
      newBox.writeUInt32BE(newBox.length)
      out.push(newBox)
    } else if (type === 'stco') {
      const n = box.readUInt32BE(12)
      const expanded = Buffer.alloc(16 + n * 8)
      expanded.writeUInt32BE(expanded.length)
      expanded.write('co64', 4)
      expanded.writeUInt32BE(n, 12)
      for (let j = 0; j < n; j++)
        expanded.writeBigUInt64BE(BigInt(shift + box.readUInt32BE(16 + j * 4)), 16 + j * 8)
      out.push(expanded)
    } else out.push(box)
  }
  return Buffer.concat(out)
}
test('64-битные адреса mdat и co64, виртуальный MP4 с пропуском 12 ГиБ', async () => {
  const file = await openAsBlob(filename)
  const head = Buffer.from(await file.slice(0, 128).arrayBuffer())
  const mdat = head.indexOf('mdat') - 4
  assert.ok(mdat > 0)
  const originalSize = head.readUInt32BE(mdat)
  const gap = 12 * 1024 ** 3
  const extended = Buffer.alloc(16)
  extended.writeUInt32BE(1)
  extended.write('mdat', 4)
  extended.writeBigUInt64BE(BigInt(originalSize + 8 + gap), 8)
  const moov = mdat + originalSize
  const tail = shiftOffsets(Buffer.from(await file.slice(moov).arrayBuffer()), gap + 8)
  const segments = [
    [0, file.slice(0, mdat)],
    [mdat, new Blob([extended])],
    [mdat + 16 + gap, file.slice(mdat + 8, moov)],
    [moov + gap + 8, new Blob([tail])],
  ]
  let read = 0
  const sparse = {
    size: moov + gap + 8 + tail.length,
    slice(start, end) {
      end = Math.min(end, this.size)
      assert.ok(end - start <= 2 * 1024 * 1024)
      read += end - start
      const pieces = []
      for (const [offset, blob] of segments) {
        if (end <= offset || start >= offset + blob.size) continue
        if (start < offset) pieces.push(new Uint8Array(offset - start))
        const to = Math.min(end, offset + blob.size)
        pieces.push(blob.slice(Math.max(0, start - offset), to - offset))
        start = to
      }
      if (start < end) pieces.push(new Uint8Array(end - start))
      return new Blob(pieces)
    },
  }
  const big = new IndexedMp4(sparse),
    small = new IndexedMp4(file)
  await Promise.all([big.open(), small.open()])
  for (const p of [0, 143, 17, 178]) {
    big.reset(p)
    small.reset(p)
    for (let n = 0; n < 4; n++) {
      const chunk = await big.next(),
        original = await small.next()
      assert.ok(chunk && original)
      if (!chunk.init) assert.ok(Buffer.from(chunk.bytes).equals(Buffer.from(original.bytes)))
    }
  }
  console.log('Виртуальный MP4, байт прочитано', read, 'из', sparse.size)
  assert.ok(read < 10 * 1024 * 1024)
})

test('Пакеты H.264 и AAC после fMP4 remux совпадают с исходными побайтно', async () => {
  const source = new IndexedMp4(await openAsBlob(filename))
  const { tracks } = await source.open()
  source.reset(0)
  mkdirSync('.local/media/check', { recursive: true })
  const path = (id) => '.local/media/check/track-' + id + '.mp4'
  for (;;) {
    const segment = await source.next()
    if (!segment) break
    const save = segment.init ? writeFileSync : appendFileSync
    save(path(segment.track), Buffer.from(segment.bytes))
  }
  const hashes = (file, kind) => {
    const res = spawnSync(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        kind[0] + ':0',
        '-show_packets',
        '-show_data_hash',
        'sha256',
        '-show_entries',
        'packet=data_hash',
        '-of',
        'compact',
        file,
      ],
      { encoding: 'utf8', maxBuffer: 4 * 1024 * 1024 },
    )
    assert.equal(res.status, 0, res.stderr)
    const list = res.stdout.match(/SHA256:[0-9a-f]{64}/gi)
    assert.ok(list && list.length > 1000)
    return list
  }
  for (const t of tracks) {
    const before = hashes(filename, t.kind),
      after = hashes(path(t.id), t.kind)
    assert.equal(after.length, before.length)
    assert.equal(
      after.findIndex((v, i) => v !== before[i]),
      -1,
    )
    console.log(t.kind, before.length, 'пакетов, проверены SHA-256')
  }
})
