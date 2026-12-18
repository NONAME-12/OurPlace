import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { readInit, fragmentTime } from '../src/host/fmp4.ts'
import { avcString, fragments, videoCodec } from '../host/library.mjs'

test('Host: real fragment times, one copy per box and browser-safe H.264 labels', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'ourplace-fmp4-'))
  try {
    const file = join(dir, 'pipe.mp4')
    // The same muxer flags the Host uses for remux and conversion.
    execFileSync('ffmpeg', [
      '-nostdin', '-loglevel', 'error',
      '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25',
      '-f', 'lavfi', '-i', 'sine',
      '-t', '13', '-g', '75', '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac',
      '-f', 'mp4', '-movflags', 'empty_moov+default_base_moof+frag_keyframe',
      '-frag_duration', '2000000', '-frag_size', '8000000', file,
    ])
    const data = await readFile(file)
    // Feed it in odd 1000-byte pieces, like a pipe would.
    const pieces = []
    for (let i = 0; i < data.length; i += 1000) pieces.push(data.subarray(i, i + 1000))
    const out = []
    for await (const part of fragments(Readable.from(pieces), Promise.resolve(0))) out.push(part)
    // Everything up to the last mdat, byte for byte. The trailing mfra index
    // is not media and stays behind, as before.
    const joined = Buffer.concat(out)
    assert.equal(joined.equals(data.subarray(0, joined.length)), true)
    assert.equal(data.toString('ascii', joined.length + 4, joined.length + 8), 'mfra')
    const info = readInit(new Uint8Array(out[0]))
    assert.ok(info && info.timescale.get(info.main) > 0)
    const times = out.slice(1).map((f) => fragmentTime(new Uint8Array(f), info))
    assert.ok(times.length >= 5, 'fragments: ' + times.length)
    assert.ok(times.every(Boolean))
    assert.ok(Math.abs(times[0].start) < 0.1)
    for (let i = 1; i < times.length; i++) {
      assert.ok(Math.abs(times[i].start - times[i - 1].end) < 0.05, 'gap at ' + i)
      assert.ok(times[i].end - times[i].start <= 3.05, 'fragment ' + i + ' too long')
    }
    assert.ok(Math.abs(times.at(-1).end - 13) < 0.2, 'ends at ' + times.at(-1).end)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
  assert.equal(videoCodec({ codec_name: 'h264', profile: 'High', pix_fmt: 'yuv420p' }), 'h264')
  assert.equal(videoCodec({ codec_name: 'h264', profile: 'High 10', pix_fmt: 'yuv420p10le' }), 'h264 10 бит')
  assert.equal(videoCodec({ codec_name: 'h264', profile: 'High 4:2:2', pix_fmt: 'yuv422p' }), 'h264 4:2:2')
  assert.equal(videoCodec({ codec_name: 'hevc', profile: 'Main 10' }), 'hevc')
  assert.equal(avcString({ profile: 'High', level: 41 }), 'avc1.640029')
  assert.equal(avcString({ profile: 'Main', level: 31 }), 'avc1.4D401F')
  assert.equal(avcString({ profile: 'Constrained Baseline', level: 30 }), 'avc1.42E01E')
  assert.equal(avcString({ profile: 'High', level: -99 }), 'avc1.640028')
})
