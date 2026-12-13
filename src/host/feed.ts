import { IndexedMp4 } from '../media/indexed-mp4'
import type { Manifest, Segment } from '../media/protocol'
import type { Feed } from '../media/transfer'
import type { Title, Cast } from './types'
const bridge = window.ourPlaceHost!
export async function sourceFor(f: Title, c: Cast): Promise<{ source: Feed; manifest: Manifest }> {
  if (c.mode === 'original') {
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
  const mime = 'video/mp4; codecs="avc1.640028' + (f.audio?.length ? ', mp4a.40.2' : '') + '"'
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
        position = time
        manifest.offset = time
      },
      async next(): Promise<Segment | null> {
        const data = await bridge.next(token)
        if (!data) return null
        const start = position
        if (!init) position += 2
        const result = { init, track: 1, start, end: position, bytes: new Uint8Array(data).buffer }
        init = false
        return result
      },
      close,
    },
  }
}
