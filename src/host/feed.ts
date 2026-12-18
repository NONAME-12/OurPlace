import type { Manifest, Segment } from '../media/protocol'
import type { Feed } from '../media/transfer'
import { fragmentTime, readInit, type InitInfo } from './fmp4'
import type { Title, Cast } from './types'
const bridge = window.ourPlaceHost!
export async function sourceFor(f: Title, c: Cast): Promise<{ source: Feed; manifest: Manifest }> {
  if (c.mode === 'original') {
    // MP4Box is loaded only on the Host, never in the viewers' bundle.
    const { IndexedMp4 } = await import('../media/indexed-mp4')
    const index = new IndexedMp4({
      size: f.size,
      slice: (begin, end) => ({
        arrayBuffer: async () => {
          const bytes = await bridge.read(f.id, begin, Math.min(f.size, end))
          return new Uint8Array(bytes).buffer
        },
      }),
    })
    const manifest = await index.open()
    return {
      manifest,
      source: { seek: async (time) => index.reset(time), next: () => index.next(), close: () => {} },
    }
  }
  // One pull-based FFmpeg pipe per viewer. No intermediate film on disk.
  // A copied stream keeps its real profile and level; a converted one is
  // High profile from libx264.
  const video =
    c.mode === 'remux' && f.avc ? f.avc : f.height > 1088 ? 'avc1.640033' : 'avc1.640028'
  const mime = 'video/mp4; codecs="' + video + (f.audio?.length ? ', mp4a.40.2' : '') + '"'
  const manifest: Manifest = {
    tracks: [{ id: 1, mime, kind: 'video' }],
    size: f.size,
    duration: f.duration,
    width: f.width,
    height: f.height,
  }
  let token = '',
    init = true,
    position = 0,
    offset = 0,
    info: InitInfo | null = null,
    epoch = 0
  const close = () => {
    epoch++
    if (token) void bridge.stop(token)
    token = ''
  }
  return {
    manifest,
    source: {
      async seek(time) {
        close()
        const which = epoch
        const id = await bridge.stream(f.id, c.audio, time, c.mode === 'encode')
        if (epoch !== which) {
          void bridge.stop(id)
          throw Error('Источник изменился')
        }
        token = id
        init = true
        info = null
        position = offset = time
        manifest.offset = time
      },
      async next(): Promise<Segment | null> {
        const data = await bridge.next(token)
        if (!data) return null
        const bytes = new Uint8Array(data)
        if (init) {
          init = false
          info = readInit(bytes)
          return { init: true, track: 1, start: position, end: position, bytes: bytes.buffer }
        }
        // Real fragment times from tfdt/trun; two seconds if they are missing.
        const time = info && fragmentTime(bytes, info)
        const start = time ? offset + time.start : position
        const end = time && time.end > time.start ? offset + time.end : start + 2
        position = end
        return { init: false, track: 1, start, end, bytes: bytes.buffer }
      },
      close,
    },
  }
}
