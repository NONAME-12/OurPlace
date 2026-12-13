export const VERSION = 1
export const MAX_SEGMENT = 16 * 1024 * 1024
export const HEADER = 16
export const HIGH_WATER = 1024 * 1024
export const LOW_WATER = 256 * 1024
export interface TrackInfo {
  id: number
  mime: string
  kind: 'audio' | 'video'
}
export interface Manifest {
  offset?: number
  tracks: TrackInfo[]
  duration: number
  size: number
  width: number
  height: number
}
export interface Segment {
  track: number
  init: boolean
  start: number
  end: number
  bytes: ArrayBuffer
}
export interface Head {
  gen: number
  seq: number
  track: number
  size: number
  start: number
  end: number
  init: boolean
}
export function validManifest(m: Manifest) {
  return (
    !!m &&
    (m.offset === undefined || (Number.isFinite(m.offset) && m.offset >= 0 && m.offset <= m.duration)) &&
    Number.isFinite(m.duration) &&
    m.duration > 0 &&
    Number.isSafeInteger(m.size) &&
    m.size > 0 &&
    Array.isArray(m.tracks) &&
    m.tracks.length > 0 &&
    m.tracks.length <= 2 &&
    new Set(m.tracks.map((t) => t.id)).size === m.tracks.length &&
    m.tracks.every(
      (t) =>
        Number.isSafeInteger(t.id) && /^(?:video|audio)\/mp4; codecs="[\w., -]{1,80}"$/.test(t.mime),
    )
  )
}
export function validHead(h: Head) {
  return (
    Number.isSafeInteger(h.seq) &&
    h.seq > 0 &&
    Number.isSafeInteger(h.gen) &&
    h.gen >= 0 &&
    Number.isInteger(h.size) &&
    h.size > 0 &&
    h.size <= MAX_SEGMENT &&
    Number.isFinite(h.start) &&
    Number.isFinite(h.end) &&
    h.end >= h.start
  )
}
export function pack(gen: number, seq: number, offset: number, payload: Uint8Array) {
  const packet = new Uint8Array(HEADER + payload.length)
  const header = new DataView(packet.buffer)
  for (const [i, n] of [VERSION, gen, seq, offset].entries()) header.setUint32(i * 4, n)
  packet.set(payload, HEADER)
  return packet.buffer
}
export class Assembly {
  readonly bytes: Uint8Array<ArrayBuffer>
  used = 0
  constructor(readonly head: Head) {
    if (!validHead(head)) throw Error('Некорректный заголовок сегмента')
    this.bytes = new Uint8Array(head.size)
  }
  append(packet: ArrayBuffer) {
    if (packet.byteLength <= HEADER || packet.byteLength > 32768) throw Error('Некорректный блок фильма')
    const h = new DataView(packet)
    if (h.getUint32(0) !== VERSION) throw Error('Несовместимая версия протокола')
    if (h.getUint32(4) !== this.head.gen || h.getUint32(8) !== this.head.seq) return false
    const size = packet.byteLength - HEADER
    if (h.getUint32(12) !== this.used || this.used + size > this.bytes.length)
      throw Error('Нарушен порядок блоков')
    this.bytes.set(new Uint8Array(packet, HEADER), this.used)
    this.used += size
    return this.used === this.bytes.length
  }
}
export async function sendBytes(
  dc: RTCDataChannel,
  bytes: ArrayBuffer,
  gen: number,
  seq: number,
  max: number,
  signal: AbortSignal,
  cap: number,
) {
  const payload = Math.min(16384, max || 16384) - HEADER
  if (payload <= 0) throw Error('Слишком малый размер сообщения WebRTC')
  dc.bufferedAmountLowThreshold = LOW_WATER
  const t0 = performance.now()
  for (let offset = 0; offset < bytes.byteLength; offset += payload) {
    signal.throwIfAborted()
    if (dc.readyState !== 'open') throw Error('Канал фильма закрыт')
    if (dc.bufferedAmount > HIGH_WATER) {
      await new Promise<void>((resolve, reject) => {
        const finish = () => {
          cleanup()
          resolve()
        }
        const stop = () => {
          cleanup()
          reject(Error('Передача прервана'))
        }
        const timeout = setTimeout(stop, 15000)
        const cleanup = () => {
          clearTimeout(timeout)
          dc.removeEventListener('bufferedamountlow', finish)
          dc.removeEventListener('close', stop)
          signal.removeEventListener('abort', stop)
        }
        dc.addEventListener('bufferedamountlow', finish)
        dc.addEventListener('close', stop)
        signal.addEventListener('abort', stop)
        if (dc.bufferedAmount <= LOW_WATER) finish()
      })
    }
    dc.send(
      pack(
        gen,
        seq,
        offset,
        new Uint8Array(bytes, offset, Math.min(payload, bytes.byteLength - offset)),
      ),
    )
    const wait = cap > 0 ? ((offset + payload) * 0.008) / cap - (performance.now() - t0) : 0
    if (wait > 8) await new Promise((r) => setTimeout(r, wait))
  }
}
