import { onDisconnect, remove, set, serverTimestamp } from 'firebase/database'
import { roomRef } from '../core/config'
import { ahead, correction, expected } from '../core/model'
import type { Room } from '../core/room'
import { Wire } from './wire'
import type { Cast } from './types'
export class Viewer {
  wire?: Wire
  state: Cast
  message = 'Подключение к хосту'
  blocked = false
  error = ''
  private closed = false
  private retry = 0
  private recovery?: ReturnType<typeof setTimeout>
  private timer?: ReturnType<typeof setInterval>
  private lastFix = 0
  private url = ''
  private track?: HTMLTrackElement
  private lastRev = 0
  constructor(
    private r: Room,
    private video: HTMLVideoElement,
    readonly hid: string,
    c: Cast,
  ) {
    this.state = c
  }
  private get path() {
    return roomRef('hostWatch/' + this.hid + '/' + this.r.uid + '/' + this.r.sid)
  }
  start() {
    void this.join().catch(() => this.recover())
    this.timer = setInterval(() => this.tick(), 250)
  }
  private recover() {
    if (this.closed || this.recovery) return
    this.video.pause()
    this.message = 'Восстанавливаем связь…'
    this.recovery = setTimeout(
      () => {
        this.recovery = undefined
        void this.join().catch(() => this.recover())
      },
      Math.min(20000, 1000 * 2 ** this.retry++),
    )
  }
  private async join() {
    if (this.closed) return
    this.wire?.close()
    this.error = ''
    const seat = { id: this.state.id, nonce: crypto.randomUUID(), at: this.r.now(), sid: this.r.sid }
    const wire = (this.wire = new Wire(this.r, this.hid, this.r.uid, seat, false, this.video, (msg) => {
      this.error = msg
    }))
    wire.onLost = () => this.recover()
    wire.onSubtitles = (text) => {
      if (!text.startsWith('WEBVTT') || this.closed) return
      this.track?.remove()
      URL.revokeObjectURL(this.url)
      const t = (this.track = document.createElement('track'))
      t.kind = 'subtitles'
      t.srclang = 'ru'
      t.default = true
      t.src = this.url = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }))
      this.video.appendChild(t)
      t.track.mode = 'showing'
    }
    await onDisconnect(this.path).remove()
    if (this.closed) return
    await wire.start()
    if (!this.closed) await set(this.path, { ...seat, at: serverTimestamp() })
  }
  play() {
    this.blocked = false
    void this.video.play().catch((e) => {
      if (e.name === 'NotAllowedError') {
        this.blocked = true
        this.r.changed()
      }
    })
  }
  private tick() {
    const v = this.video,
      w = this.wire,
      s = this.state
    if (!w || this.closed) return
    w.update(s)
    if (!this.r.online || !this.r.primary || !w.transport.dc) {
      v.pause()
      return
    }
    this.retry = 0
    v.volume = this.r.prefs.film
    const ready = v.readyState >= 2 && !v.seeking && !this.error && !this.blocked
    w.transfer.tick(true, ready, v.currentTime, true)
    const goal = Math.min(expected(s, this.r.now()), s.duration)
    this.message =
      this.error ||
      (s.paused
        ? s.auto
          ? s.solo
            ? 'Пополняем буфер'
            : 'Ожидаем готовности обоих'
          : 'Пауза'
        : 'Идёт просмотр')
    if (s.paused || this.r.now() < s.at) {
      v.pause()
      if (Math.abs(v.currentTime - goal) > 0.2 && ahead(v.buffered, goal) > 0) v.currentTime = goal
    } else if (ready) {
      if (s.rev !== this.lastRev || this.r.now() - this.lastFix > 1250) {
        const fix = correction(goal - v.currentTime)
        if (fix === 'seek' && ahead(v.buffered, goal) > 0) v.currentTime = goal
        else v.playbackRate = typeof fix === 'number' ? fix : 1
        this.lastFix = this.r.now()
        this.lastRev = s.rev
      }
      if (v.paused && !v.ended) this.play()
    }
    this.notify(goal)
  }
  private lastSignal = ''
  // Re-render the app only when something on the player card changes.
  private notify(goal: number) {
    const w = this.wire
    const signal = [
      this.message,
      this.blocked,
      this.error,
      Math.floor(goal),
      w?.status,
      Math.round((w?.transfer.buffer || 0) * 2),
      Math.round((w?.transfer.throughput || 0) * 2),
    ].join('|')
    if (signal === this.lastSignal) return
    this.lastSignal = signal
    this.r.changed()
  }
  close() {
    this.closed = true
    clearInterval(this.timer)
    clearTimeout(this.recovery)
    this.wire?.close()
    this.track?.remove()
    URL.revokeObjectURL(this.url)
    void remove(this.path).catch(() => {})
    this.video.pause()
  }
}
