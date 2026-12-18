// Runs the real film transfer between two Transfer objects in one page, with
// the browser made to look like iPhone Safari: no MediaSource, only
// ManagedMediaSource. Used by tests/iphone.test.mjs.
const created: MediaSource[] = []
const Classic = window.MediaSource
class Managed extends Classic {
  constructor() {
    super()
    created.push(this)
  }
}
const scope = window as unknown as Record<string, unknown>
scope.ManagedMediaSource = Managed
delete scope.MediaSource

const { Transfer } = await import('../../src/media/transfer')
const { Source } = await import('../../src/media/source')

class Channel extends EventTarget {
  readyState: RTCDataChannelState = 'open'
  bufferedAmount = 0
  bufferedAmountLowThreshold = 0
  binaryType: BinaryType = 'arraybuffer'
  peer!: Channel
  send(data: string | ArrayBuffer | ArrayBufferView) {
    const copy =
      typeof data === 'string'
        ? data
        : data instanceof ArrayBuffer
          ? data.slice(0)
          : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
    setTimeout(() => this.peer.dispatchEvent(new MessageEvent('message', { data: copy })), 0)
  }
  close() {}
}
const a = new Channel(),
  b = new Channel()
a.peer = b
b.peer = a
const prefs = { behind: 20, buffer: 10, target: 40, cap: 0 }
const transport = (dc: Channel, uid: string) => ({
  dc: dc as unknown as RTCDataChannel,
  uid,
  maxMessage: 16384,
  prefs,
  movie: { host: 'host', shared: false },
  clock: { paused: false },
  flags: { joined: false },
})
const errors: string[] = []
const refills: number[] = []
const video = document.getElementById('viewer') as HTMLVideoElement
const host = new Transfer(
  transport(a, 'host'),
  document.createElement('video'),
  (e) => errors.push('host: ' + e),
  () => {},
  (value) => refills.push(value),
)
const viewer = new Transfer(
  transport(b, 'viewer'),
  video,
  (e) => errors.push('viewer: ' + e),
  () => {},
)
const file = new File([await (await fetch('/sample.mp4')).blob()], 'sample.mp4', {
  type: 'video/mp4',
})
const source = new Source()
host.source = source
host.manifest = await source.open(file)
host.bind('film', 1, 0)
viewer.bind('film', 1, 0)
setInterval(() => viewer.tick(true, video.readyState >= 2, video.currentTime, true), 200)
const ranges = (start: number, end: number) =>
  ({ length: 1, start: () => start, end: () => end }) as unknown as TimeRanges
Object.assign(window, {
  harness: {
    video,
    errors,
    refills,
    created: () => created.length,
    classic: () => 'MediaSource' in window,
    ahead: () => viewer.buffer,
    // What Safari does under memory pressure: drop media after the playhead.
    evict(from: number, to: number) {
      const sb = created[0].sourceBuffers[0]
      const event = Object.assign(new Event('bufferedchange'), { removedRanges: ranges(from, to) })
      sb.dispatchEvent(event)
    },
  },
})
document.title = 'ready'
export {}
