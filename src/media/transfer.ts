import type { Room } from '../core/room'
import { ahead, errorText } from '../core/model'
import {
  Assembly,
  sendBytes,
  validHead,
  validManifest,
  VERSION,
  type Head,
  type Manifest,
} from './protocol'
import { type Source, Receiver } from './source'
export type Feed = Pick<Source, 'seek' | 'next' | 'close'>
export type Transport = Pick<Room, 'dc' | 'maxMessage' | 'uid'> & {
  prefs: Pick<Room['prefs'], 'behind' | 'buffer' | 'target' | 'cap'>
  movie: { host: string; shared: boolean } | null
  clock: { paused: boolean } | null
  voice?: Room['voice']
  flags: { joined: boolean }
}
export interface BufferReport {
  ahead: number
  time: number
  bytes: number
  ready: boolean
  full: boolean
  ended: boolean
  gen: number
}
export class Transfer {
  private dc: RTCDataChannel | null = null
  private abort?: AbortController
  private receiver?: Receiver
  private assembly?: Assembly
  private gate?: { seq: number; pass: () => void }
  private lastSeq = 0
  private requestKey = ''
  private requestedAt = 0
  private sendingKey = ''
  private seq = 0
  private generation = 0
  private id = ''
  private targetPos = 0
  private ended = false
  private remoteOpen = false
  private lastBytes = 0
  private lastSample = 0
  private lastReport = 0
  private lastPeerReport = 0
  private started = false
  private ackAhead = 0
  private ackFull = false
  source: Feed | null = null
  manifest: Manifest | null = null
  remote: BufferReport | null = null
  received = 0
  throughput = 0
  private laneRates = new Map<number, number>()
  get segmentBitrate() {
    return [...this.laneRates.values()].reduce((sum, n) => sum + n, 0)
  }
  private sampleSegment(segment: Pick<Head, 'init' | 'track' | 'start' | 'end' | 'size'>) {
    if (segment.init || segment.end <= segment.start) return
    const mbps = (segment.size * 8) / (segment.end - segment.start) / 1e6
    const past = this.laneRates.get(segment.track) ?? mbps
    this.laneRates.set(segment.track, 0.65 * past + 0.35 * mbps)
  }
  private sampleRate(bytes: number, stamp: number) {
    const elapsed = stamp - this.lastSample
    if (elapsed < 1000) return
    const instant = (Math.max(0, bytes - this.lastBytes) * 0.008) / elapsed
    this.throughput = this.throughput > 0 ? 0.6 * this.throughput + 0.4 * instant : instant
    this.lastBytes = bytes
    this.lastSample = stamp
  }
  constructor(
    private room: Transport,
    private video: HTMLVideoElement,
    private fail: (error: string) => void,
    private command: (action: string, value: number) => void,
    // The viewer lost buffered media it still needs (iPhone eviction) and
    // asks to restart the stream from its position.
    private refill: (value: number) => void = () => {},
  ) {}
  private send(type: string, data: object = {}) {
    if (this.dc?.readyState === 'open')
      this.dc.send(JSON.stringify({ v: VERSION, id: this.id, gen: this.generation, type, ...data }))
  }
  request(action: string, value: number) {
    this.send('control', { action, value })
  }
  private cancel() {
    this.abort?.abort()
    this.gate = undefined
    this.sendingKey = ''
    this.assembly = undefined
    this.receiver?.close()
    this.receiver = undefined
    this.requestKey = ''
    this.remote = null
    this.remoteOpen = false
    this.ended = false
    this.lastSeq = 0
    this.started = false
    this.ackAhead = 0
    this.ackFull = false
    this.lastPeerReport = 0
    this.received = 0
    this.lastBytes = 0
    this.throughput = 0
    this.laneRates.clear()
    this.lastSample = performance.now()
  }
  bind(id: string, gen: number, target: number) {
    const dc = this.room.dc
    if (this.dc === dc && this.id === id && this.generation === gen) return
    this.cancel()
    if (this.dc) this.dc.removeEventListener('message', this.message)
    this.dc = dc
    this.id = id
    this.generation = gen
    this.targetPos = target
    dc?.addEventListener('message', this.message)
  }
  get reportAge() {
    return this.lastPeerReport ? performance.now() - this.lastPeerReport : Infinity
  }
  get buffer() {
    return ahead(
      this.video.buffered,
      this.video.readyState && this.video.currentTime > 0 ? this.video.currentTime : this.targetPos,
    )
  }
  tick(consent: boolean, ready: boolean, pos: number, isFile: boolean) {
    if (!this.dc || !this.id || this.room.movie?.host === this.room.uid || !consent) return
    const key = this.id + this.generation
    if (
      isFile &&
      (!this.requestKey || (!this.receiver && performance.now() - this.requestedAt > 1000))
    ) {
      this.requestKey = key
      this.requestedAt = performance.now()
      this.send('need')
    }
    const stamp = performance.now()
    if (stamp - this.lastReport < 450) return
    this.lastReport = stamp
    this.sampleRate(this.received, stamp)
    this.send('status', {
      ahead: isFile ? this.buffer : 0,
      time: pos,
      ready,
      bytes: this.received,
      full: !!this.receiver && this.receiver.bytes >= this.receiver.limit * 0.82,
      ended: this.ended,
    })
  }
  private message = ({ data }: MessageEvent) => {
    try {
      if (data instanceof ArrayBuffer) {
        const a = this.assembly
        if (!a || !a.append(data)) return
        this.assembly = undefined
        this.received += a.bytes.byteLength
        const receiver = this.receiver,
          gen = this.generation,
          id = this.id
        if (!receiver) return
        void receiver
          .append(a.head, a.bytes.buffer)
          .then(() => {
            if (receiver !== this.receiver || gen !== this.generation || id !== this.id) return
            // B-frames in fragmented MP4 can put the first decodable frame
            // a few ticks after 0, even when the audio starts at zero.
            const ranges = this.video.buffered
            if (
              !a.head.init &&
              this.targetPos === 0 &&
              ranges.length &&
              this.video.currentTime === 0 &&
              ranges.start(0) > 0 &&
              ranges.start(0) < 1
            )
              this.video.currentTime = ranges.start(0)
            if (
              !a.head.init &&
              this.targetPos > 0 &&
              ahead(this.video.buffered, this.targetPos) > 0 &&
              this.video.currentTime + 0.5 < this.targetPos
            )
              this.video.currentTime = this.targetPos
            this.send('ack', {
              seq: a.head.seq,
              ahead: this.buffer,
              full: receiver.bytes >= receiver.limit * 0.82,
            })
          })
          .catch((e) => {
            if (receiver === this.receiver) this.reportError(errorText(e))
          })
        return
      }
      if (typeof data !== 'string' || data.length > 6000) return
      const m = JSON.parse(data)
      if (!this.id || m.v !== VERSION || m.id !== this.id || m.gen !== this.generation) return
      const host = this.room.movie?.host === this.room.uid
      if (host) {
        if (m.type === 'need' && this.source && this.manifest) {
          const key = this.id + this.generation
          if (this.sendingKey !== key) {
            this.sendingKey = key
            void this.pump(this.source, this.manifest)
          }
        } else if (m.type === 'ack' && this.gate?.seq === m.seq) {
          if (Number.isFinite(m.ahead)) this.ackAhead = m.ahead
          this.ackFull = m.full === true
          this.gate?.pass()
        } else if (
          m.type === 'status' &&
          [m.ahead, m.time, m.bytes].every((n) => Number.isFinite(n) && n >= 0)
        ) {
          this.lastPeerReport = performance.now()
          this.ackAhead = m.ahead
          this.ackFull = m.full === true
          this.remote = {
            ahead: m.ahead,
            time: m.time,
            bytes: m.bytes,
            ready: m.ready === true,
            full: m.full === true,
            ended: m.ended === true,
            gen: m.gen,
          }
          const stamp = performance.now()
          this.sampleRate(m.bytes, stamp)
        } else if (
          m.type === 'control' &&
          this.room.movie?.shared &&
          ['play', 'pause', 'seek'].includes(m.action) &&
          Number.isFinite(m.value)
        )
          this.command(m.action, m.value)
        else if (m.type === 'refill' && Number.isFinite(m.value) && m.value >= 0) this.refill(m.value)
      } else if (this.requestKey) {
        if (m.type === 'manifest' && validManifest(m.manifest) && !this.receiver) {
          this.manifest = m.manifest
          const receiver = (this.receiver = new Receiver(
            this.video,
            m.manifest,
            () => this.room.prefs.behind,
          ))
          receiver.onGap = (value) => {
            if (receiver === this.receiver) this.send('refill', { value })
          }
          void receiver
            .open()
            .then(() => {
              if (receiver === this.receiver) {
                this.remoteOpen = true
                this.send('ack', { seq: 0 })
              }
            })
            .catch((e) => {
              if (receiver === this.receiver) this.reportError(errorText(e))
            })
        } else if (
          m.type === 'head' &&
          this.remoteOpen &&
          !this.assembly &&
          validHead(m) &&
          m.seq > this.lastSeq
        ) {
          this.lastSeq = m.seq
          this.assembly = new Assembly(m as Head)
          this.sampleSegment(m)
        } else if (m.type === 'end' && this.receiver) {
          this.ended = true
          this.receiver.end()
        }
      }
      if (m.type === 'error') {
        this.abort?.abort()
        this.fail('У партнера: ' + String(m.message).slice(0, 220))
      }
    } catch (e) {
      this.reportError(errorText(e))
    }
  }
  private reportError(message: string) {
    this.send('error', { message })
    this.fail(message)
    this.abort?.abort()
  }
  private async pump(source: Feed, manifest: Manifest) {
    this.abort?.abort()
    const controller = (this.abort = new AbortController()),
      signal = controller.signal
    const dc = this.dc!,
      gen = this.generation
    const ack = async (seq: number, send: () => Promise<void> | void) => {
      let pass!: () => void
      const promise = new Promise<void>((r) => {
        pass = r
      })
      this.gate = { seq, pass }
      await send()
      signal.throwIfAborted()
      let timer: ReturnType<typeof setTimeout> | undefined,
        stop: () => void = () => {}
      try {
        await Promise.race([
          promise,
          new Promise<void>((_, reject) => {
            stop = () => reject(Error('Передача прервана'))
            signal.addEventListener('abort', stop, { once: true })
            timer = setTimeout(() => reject(Error('Зритель не подтвердил добавление сегмента')), 20000)
          }),
        ])
      } finally {
        clearTimeout(timer)
        signal.removeEventListener('abort', stop)
        if (this.gate?.seq === seq) this.gate = undefined
      }
    }
    try {
      await source.seek(this.targetPos)
      signal.throwIfAborted()
      await ack(0, () => this.send('manifest', { manifest }))
      while (!signal.aborted) {
        if (this.room.clock?.paused === false) this.started = true
        const bitrate = Math.max(this.segmentBitrate, (manifest.size * 8) / manifest.duration / 1e6)
        const safeTarget = Math.min(
          this.room.prefs.target,
          Math.max(this.room.prefs.buffer + 2, Math.floor((96 * 8) / Math.max(1, bitrate))),
        )
        const target = this.started ? safeTarget : this.room.prefs.buffer + 2
        if (this.ackAhead >= target || (this.ackFull && this.ackAhead > 3)) {
          await new Promise((r) => setTimeout(r, 180))
          continue
        }
        const segment = await source.next()
        signal.throwIfAborted()
        if (!segment) {
          this.send('end')
          break
        }
        const seq = ++this.seq
        const head = {
          track: segment.track,
          init: segment.init,
          start: segment.start,
          end: segment.end,
          size: segment.bytes.byteLength,
          seq,
        }
        this.sampleSegment(head)
        await ack(seq, async () => {
          this.send('head', head)
          const rtt = this.room.voice?.link.stats.rtt
          const cap = this.room.prefs.cap
          const tight = this.room.flags.joined && rtt != null && rtt > 350
          const budget = tight
            ? Math.min(
                cap || Infinity,
                Math.max(3, ((manifest.size * 8) / manifest.duration / 1e6) * 1.1),
              )
            : cap
          await sendBytes(dc, segment.bytes, gen, seq, this.room.maxMessage, signal, budget)
        })
      }
    } catch (e) {
      if (!signal.aborted) this.reportError(errorText(e))
    }
  }
  close() {
    this.cancel()
    this.dc?.removeEventListener('message', this.message)
    this.dc = null
  }
}
