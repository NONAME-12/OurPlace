import type { Manifest, Segment, Head } from './protocol'
import { lostAhead, mse, mseMissing, unsupported, type BufferedChange } from './mse'
export class Source {
  private worker = new Worker(new URL('./index.worker.ts', import.meta.url), { type: 'module' })
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
  private counter = 0
  constructor() {
    this.worker.onmessage = ({ data }) => {
      const call = this.pending.get(data.id)
      if (data.error) call?.reject(Error(data.error))
      else call?.resolve(data.value)
      this.pending.delete(data.id)
    }
    this.worker.onerror = () => this.close()
  }
  private request<T>(op: string, args: object = {}) {
    const id = ++this.counter
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: (v) => resolve(v as T), reject })
      this.worker.postMessage({ id, op, ...args })
    })
  }
  open(file: File) {
    return this.request<Manifest>('open', { file })
  }
  seek(time: number) {
    return this.request<void>('seek', { time })
  }
  next() {
    return this.request<Segment | null>('next')
  }
  close() {
    this.worker.terminate()
    for (const p of this.pending.values()) p.reject(Error('Файл закрыт'))
    this.pending.clear()
  }
}

export class Receiver {
  private api = mse()
  private ms: MediaSource
  private url: string
  private buffers = new Map<number, SourceBuffer>()
  private ledger: { track: number; end: number; size: number }[] = []
  private alive = new AbortController()
  // iPhone keeps less in memory and may evict on its own, so start smaller.
  private quota = this.api?.managed ? 48 : matchMedia('(max-width: 760px)').matches ? 64 : 128
  private gapReported = false
  // Called once when the browser itself dropped media after the playhead.
  onGap?: (time: number) => void
  get managed() {
    return !!this.api?.managed
  }
  // Safari says when it has enough: ManagedMediaSource.streaming turns false.
  // The viewer then reports a full buffer so the host stops sending.
  get saturated() {
    return this.managed && (this.ms as MediaSource & { streaming?: boolean }).streaming === false
  }
  get full() {
    return this.bytes >= this.limit * 0.82 || this.saturated
  }
  get bytes() {
    return this.ledger.reduce((sum, r) => sum + r.size, 0)
  }
  get limit() {
    return this.quota * 1024 * 1024
  }
  constructor(
    private video: HTMLVideoElement,
    private manifest: Manifest,
    private behind: () => number,
  ) {
    if (!this.api) throw Error(mseMissing)
    this.ms = new this.api.Source()
    this.url = URL.createObjectURL(this.ms)
  }
  async open() {
    const reason = unsupported(this.manifest.tracks.map((t) => t.mime))
    if (reason) throw Error(reason)
    // ManagedMediaSource never fires sourceopen while AirPlay is possible.
    if (this.managed) this.video.disableRemotePlayback = true
    const opened = this.event(this.ms, 'sourceopen')
    this.video.src = this.url
    await opened
    this.ms.duration = this.manifest.duration
    for (const t of this.manifest.tracks) {
      const buffer = this.ms.addSourceBuffer(t.mime)
      if (this.manifest.offset) buffer.timestampOffset = this.manifest.offset
      if (this.managed)
        buffer.addEventListener('bufferedchange', (e) => this.evicted(t.id, e as BufferedChange), {
          signal: this.alive.signal,
        })
      this.buffers.set(t.id, buffer)
    }
  }
  private evicted(track: number, e: BufferedChange) {
    const removed = e.removedRanges
    if (!removed?.length) return
    const gone = (end: number) => {
      for (let i = 0; i < removed.length; i++)
        if (end > removed.start(i) && end <= removed.end(i) + 0.05) return true
      return false
    }
    this.ledger = this.ledger.filter((s) => s.track !== track || !gone(s.end))
    // Before the first frame currentTime is not the playhead yet.
    if (!this.gapReported && this.video.readyState >= 2 && lostAhead(removed, this.video.currentTime)) {
      this.gapReported = true
      this.onGap?.(this.video.currentTime)
    }
  }
  private event(target: EventTarget, name: string) {
    return new Promise<void>((resolve, reject) => {
      const signal = this.alive.signal
      const cleanup = () => {
        clearTimeout(timeout)
        target.removeEventListener(name, ok)
        target.removeEventListener('error', fail)
        signal.removeEventListener('abort', fail)
      }
      const ok = () => {
        cleanup()
        resolve()
      }
      const fail = () => {
        cleanup()
        reject(Error('Медиабуфер закрыт или не принял сегмент'))
      }
      const timeout = setTimeout(fail, 15000)
      target.addEventListener(name, ok)
      target.addEventListener('error', fail)
      signal.addEventListener('abort', fail)
      if (signal.aborted) fail()
    })
  }
  private async trim(sb: SourceBuffer, track: number, until: number) {
    if (until <= 0 || !sb.buffered.length || sb.buffered.start(0) + 1 >= until) return
    sb.remove(0, until)
    await this.event(sb, 'updateend')
    this.ledger = this.ledger.filter((s) => s.track !== track || s.end > until)
  }
  async append(h: Head, bytes: ArrayBuffer) {
    const sb = this.buffers.get(h.track)
    if (!sb) throw Error('Неизвестная дорожка')
    await this.trim(
      sb,
      h.track,
      this.video.currentTime - (this.bytes > this.limit * 0.7 ? 3 : this.behind()),
    )
    try {
      sb.appendBuffer(bytes)
    } catch (e) {
      if (!(e instanceof DOMException) || e.name !== 'QuotaExceededError') throw e
      this.quota = Math.max(16, this.quota * 0.75)
      await this.trim(sb, h.track, this.video.currentTime - 1)
      sb.appendBuffer(bytes)
    }
    await this.event(sb, 'updateend')
    if (!h.init) this.ledger.push({ track: h.track, end: h.end, size: h.size })
  }
  end() {
    if (this.ms.readyState === 'open') this.ms.endOfStream()
  }
  close() {
    this.alive.abort()
    for (const sb of this.buffers.values())
      if (this.ms.readyState === 'open') {
        try {
          sb.abort()
        } catch {
          /* already ended */
        }
      }
    if (this.video.getAttribute('src') === this.url) {
      this.video.removeAttribute('src')
      this.video.load()
    }
    URL.revokeObjectURL(this.url)
    this.ledger = []
  }
}
