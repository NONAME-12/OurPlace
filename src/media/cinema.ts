import { runTransaction, serverTimestamp, set, update } from 'firebase/database'
import { roomRef } from '../core/config'
import {
  ahead,
  correction,
  expected,
  errorText,
  parseSource,
  type Clock,
  type Movie,
} from '../core/model'
import type { Room } from '../core/room'
import { Source } from './source'
import { unsupported } from './mse'
import { inFullscreen } from '../core/device'
import { Transfer } from './transfer'
import { Youtube } from './youtube'
export class Cinema {
  transfer: Transfer
  private youtube?: Youtube
  private timer: ReturnType<typeof setInterval>
  private sourceId = ''
  private url = ''
  private active = ''
  private applied = 0
  private localRev = 0
  private localGen = 0
  private lastDrift = 0
  private lastSave = 0
  private wasConnected = false
  private disconnected = false
  private seekingStart = 0
  private saving = false
  private auto = false
  private preparing = false
  private ended = false
  private closing = false
  private wake?: WakeLockSentinel
  consent = false
  solo = false
  blocked = false
  error = ''
  drift = 0
  played = false
  status = 'Выберите источник'
  constructor(
    readonly room: Room,
    readonly video: HTMLVideoElement,
    private yt: HTMLElement,
  ) {
    this.transfer = new Transfer(
      room,
      video,
      (s) => this.fail(s),
      (a, v) => {
        void this.control(a, v).catch((e) => this.fail(errorText(e)))
      },
      (v) => this.refillFrom(v),
    )
    this.timer = setInterval(() => {
      try {
        this.tick()
      } catch (e) {
        this.fail(errorText(e))
      }
    }, 250)
    video.onended = () => {
      if (this.host && !this.ended) {
        this.ended = true
        void this.commit(true, this.duration, 'end')
      }
    }
    video.onerror = () => {
      if (video.getAttribute('src'))
        this.fail(
          'Браузер не смог прочитать видео. Проверьте формат, доступ по ссылке и поддержку кодеков.',
        )
    }
    video.addEventListener('pause', this.nativePause)
    video.addEventListener('play', this.nativePlay)
    video.addEventListener('webkitbeginfullscreen', this.fullscreenChange)
    video.addEventListener('webkitendfullscreen', this.fullscreenChange)
  }
  // Entering or leaving the native player may pause the element by itself.
  // Such pauses are not the person's choice and are resumed by the tick.
  private switched = 0
  private fullscreenChange = () => {
    this.switched = performance.now()
  }
  // In the native iPhone player the user pauses with its own buttons. Turn
  // that into a shared command instead of fighting it on the next tick.
  private own = 0
  private nativePause = () => {
    const now = performance.now()
    if (now - this.own < 700 || now - this.switched < 1200) return
    if (this.video.ended || !inFullscreen(this.video)) return
    if (this.room.clock && !this.room.clock.paused)
      void this.control('pause').catch((e) => this.fail(errorText(e)))
  }
  private nativePlay = () => {
    const now = performance.now()
    if (now - this.own < 700 || now - this.switched < 1200 || !inFullscreen(this.video)) return
    if (this.room.clock?.paused) void this.control('play').catch((e) => this.fail(errorText(e)))
  }
  private lastSignal = ''
  // The whole app re-renders on room changes, so report only what the
  // player shows: whole seconds, half-second buffer steps and status.
  private notify() {
    const signal = [
      this.status,
      this.error,
      this.blocked,
      this.consent,
      this.solo,
      this.played,
      Math.floor(this.position),
      Math.round(this.duration),
      Math.round(this.elapsedBuffer * 2),
      Math.round(((this.host ? this.transfer.remote?.bytes : this.transfer.received) || 0) / 5e5),
      this.room.clock?.rev,
      !!this.transfer.manifest,
    ].join('|')
    if (signal === this.lastSignal) return
    this.lastSignal = signal
    this.room.changed()
  }
  private lastRefill = 0
  // An iPhone viewer lost buffered media ahead of the playhead. Restart the
  // stream for both from that point, at most every 15 s and only near the
  // host's own position, so the request cannot be used as a remote control.
  private refillFrom(value: number) {
    if (!this.host || this.movie?.kind !== 'file') return
    const now = Date.now()
    if (now - this.lastRefill < 15000 || Math.abs(value - this.position) > 8) return
    this.lastRefill = now
    void this.control('seek', value).catch((e) => this.fail(errorText(e)))
  }
  private fail(s: string) {
    this.error = s
    this.auto = false
    this.pauseLocal()
    if (this.host && this.room.clock && !this.room.clock.paused)
      void this.commit(true, this.position, 'pause')
    this.room.changed()
  }
  get movie() {
    return this.room.movie
  }
  get host() {
    return this.movie?.host === this.room.uid && this.movie.sid === this.room.sid
  }
  get position() {
    return this.youtube?.ready ? this.youtube.player!.getCurrentTime() : this.video.currentTime || 0
  }
  get duration() {
    return this.youtube?.ready
      ? this.youtube.player!.getDuration()
      : Number.isFinite(this.video.duration)
        ? this.video.duration
        : this.transfer.manifest?.duration || 0
  }
  get elapsedBuffer() {
    return this.host ? this.transfer.remote?.ahead || 0 : this.transfer.buffer
  }
  get peerReady() {
    const r = this.transfer.remote
    return (
      !!r?.ready &&
      (this.movie?.kind !== 'file' ||
        r.ended ||
        r.ahead >= Math.min(this.room.prefs.buffer, Math.max(0.2, this.duration - r.time - 0.4)) ||
        (r.full && r.ahead > 2.5))
    )
  }
  private pauseLocal() {
    this.own = performance.now()
    if (this.youtube?.ready) this.youtube.player!.pauseVideo()
    else this.video.pause()
  }
  private seekLocal(value: number) {
    if (this.youtube?.ready) this.youtube.player!.seekTo(value, true)
    else if (this.video.readyState) this.video.currentTime = value
  }
  private async playLocal() {
    if (this.youtube?.ready) {
      this.youtube.player!.playVideo()
      return
    }
    try {
      this.own = performance.now()
      await this.video.play()
    } catch (e) {
      if (e instanceof DOMException && e.name === 'NotAllowedError') {
        this.blocked = true
        this.auto = false
      } else if (!(e instanceof DOMException && e.name === 'AbortError')) this.fail(errorText(e))
    }
  }
  ready() {
    // A user can accept immediately after RTDB renders a new movie, before the next clock tick.
    if (!this.movie || !this.room.primary) return
    if (this.active !== this.movie.id) {
      this.teardown()
      this.active = this.movie.id
    }
    this.consent = true
    this.blocked = false
    if (this.youtube) this.youtube.blocked = false
    if (this.room.clock && !this.room.clock.paused) void this.playLocal()
    this.room.changed()
  }
  private teardown() {
    this.pauseLocal()
    this.youtube?.close()
    this.youtube = undefined
    this.transfer.close()
    this.transfer.manifest = null
    this.video.removeAttribute('src')
    this.video.load()
    URL.revokeObjectURL(this.url)
    this.url = ''
    this.transfer.source?.close()
    this.transfer.source = null
    this.sourceId = ''
    this.active = ''
    this.consent = false
    this.auto = false
    this.solo = false
    this.played = false
    this.applied = 0
    this.localRev = 0
    this.localGen = 0
    this.error = ''
    this.blocked = false
    this.ended = false
    this.wasConnected = false
    this.disconnected = false
    this.seekingStart = 0
    void this.wake?.release()
    this.wake = undefined
  }
  async select(kind: Movie['kind'], input: File | string) {
    if (!this.room.primary) throw Error('Откройте кинотеатр в основной вкладке')
    if (this.preparing) return
    const old = this.movie
    if (old && !this.host && this.room.sessions[old.host]?.[old.sid])
      throw Error('Сменить источник может ведущий')
    if (old && !window.confirm('Завершить предыдущий сеанс и открыть новый источник?')) return
    this.preparing = true
    let fileSource: Source | undefined
    try {
      const source = kind === 'file' ? '' : parseSource(String(input), kind === 'youtube')
      const manifest =
        kind === 'file' ? await (fileSource = new Source()).open(input as File) : undefined
      const reason = manifest && unsupported(manifest.tracks.map((t) => t.mime))
      if (reason) throw Error(reason)
      const next: Movie = {
        id: crypto.randomUUID(),
        host: this.room.uid,
        sid: this.room.sid,
        kind,
        source,
        title:
          kind === 'file'
            ? (input as File).name.slice(0, 240)
            : kind === 'youtube'
              ? 'YouTube · ' + source
              : decodeURIComponent(new URL(source).pathname.split('/').pop() || 'Видео по ссылке').slice(
                  0,
                  240,
                ),
        shared: false,
      }
      await this.save()
      const result = await runTransaction(
        roomRef('movie'),
        (current: Movie | null) => {
          if (current && current.id !== old?.id) return
          return next
        },
        { applyLocally: false },
      )
      if (!result.committed) throw Error('Источник уже изменил второй участник')
      this.teardown()
      this.active = next.id
      this.sourceId = next.id
      this.consent = true
      this.transfer.manifest = manifest || null
      this.transfer.source = fileSource || null
      fileSource = undefined
      if (kind === 'file') {
        this.url = URL.createObjectURL(input as File)
        this.video.src = this.url
      } else this.openExternal(next)
      await this.commit(true, 0, 'source', true)
    } finally {
      fileSource?.close()
      this.preparing = false
      this.room.changed()
    }
  }
  private openExternal(movie: Movie) {
    if (movie.kind === 'url') this.video.src = parseSource(movie.source, false)
    if (movie.kind === 'youtube' && /^[\w-]{11}$/.test(movie.source)) {
      const yt = (this.youtube = new Youtube(this.yt, (s) => this.fail(s)))
      void yt.open(movie.source).catch((e) => {
        if (this.youtube === yt) this.fail(errorText(e))
      })
    }
  }
  private async commit(paused: boolean, pos: number, reason: Clock['reason'], newGen = false) {
    if (!this.host || !this.movie || this.closing) return
    const old = this.room.clock?.id === this.movie.id ? this.room.clock : null
    this.localRev = Math.max(this.localRev, old?.rev || 0) + 1
    this.localGen = Math.max(this.localGen, old?.gen || 0) + (newGen ? 1 : 0)
    const state: Clock = {
      id: this.movie.id,
      rev: this.localRev,
      gen: Math.max(1, this.localGen),
      paused,
      pos: Math.max(0, pos),
      at: this.room.now() + (paused ? 0 : 650),
      reason,
    }
    await set(roomRef('clock'), state).catch((e) => this.room.notice(errorText(e)))
  }
  async control(action: string, value = 0) {
    if (!this.movie || !this.room.primary) return
    if (!this.host) {
      if (this.movie.shared) this.transfer.request(action, value)
      return
    }
    if (action === 'pause') {
      this.auto = false
      await this.commit(true, this.position, 'pause')
      return
    }
    if (action === 'seek') {
      if (!this.duration || !Number.isFinite(value)) return
      this.auto = this.auto || this.room.clock?.paused === false
      this.ended = false
      await this.commit(true, Math.max(0, Math.min(this.duration - 0.12, value)), 'seek', true)
      return
    }
    this.consent = true
    this.blocked = false
    this.ended = false
    if (this.error) throw Error(this.error)
    if (!this.solo && (!this.peerReady || this.transfer.reportAge > 3500)) {
      this.auto = true
      this.room.changed()
      return
    }
    this.auto = false
    await this.commit(false, this.position >= this.duration - 0.1 ? 0 : this.position, 'play')
  }
  async shared(value: boolean) {
    if (this.host) await update(roomRef('movie'), { shared: value })
  }
  async stop() {
    if (!this.host) return
    await this.save()
    const id = this.movie?.id
    await runTransaction(roomRef('movie'), (m) => (m?.id === id ? null : undefined), {
      applyLocally: false,
    })
    this.teardown()
  }
  async save() {
    if (this.saving || !this.host || !this.played || !this.room.prefs.history || !this.movie) return
    this.saving = true
    this.lastSave = Date.now()
    try {
      await set(roomRef('history/' + this.movie.id), {
        title: this.movie.title,
        kind: this.movie.kind,
        pos: this.position,
        duration: this.duration,
        at: serverTimestamp(),
      })
    } finally {
      this.saving = false
    }
  }
  private tick() {
    if (this.preparing || this.closing) return
    const m = this.movie,
      r = this.room
    if (!r.online) {
      if (this.active && !this.disconnected) {
        this.disconnected = true
        this.auto = false
        this.pauseLocal()
        this.status = 'Ожидаем восстановления связи'
        r.changed()
      }
      return
    }
    if (!m || !r.primary) {
      if (this.active && (!m || r.sessions[r.uid]?.[r.sid])) this.teardown()
      return
    }
    if (m.id !== this.active) {
      this.teardown()
      this.active = m.id
      if (this.host && m.kind === 'file' && m.id !== this.sourceId)
        this.error = 'Выберите локальный файл повторно'
    }
    const s = r.clock
    if (!s || s.id !== m.id) return
    if (this.disconnected) {
      this.disconnected = false
      if (this.host) {
        void this.commit(true, this.position, 'offline', true)
        return
      }
    }
    if (
      !this.host &&
      this.consent &&
      m.kind !== 'file' &&
      !this.youtube &&
      !this.video.getAttribute('src')
    )
      this.openExternal(m)
    this.transfer.bind(m.id, s.gen, s.pos)
    const ready =
      (this.youtube ? this.youtube.ready : this.video.readyState >= 2 && !this.video.seeking) &&
      !this.blocked &&
      !this.error
    this.transfer.tick(this.consent, ready, this.position, m.kind === 'file')
    const peer = r.dc?.readyState === 'open' && !!r.remote
    if (!peer && this.wasConnected && this.host && !this.solo) {
      this.auto = false
      this.wasConnected = false
      this.pauseLocal()
      void this.commit(true, this.position, 'offline', true)
      return
    }
    this.wasConnected = peer
    if (!this.host && (!r.sessions[m.host]?.[m.sid] || (m.kind === 'file' && !r.dc))) {
      this.pauseLocal()
      this.status = 'Связь с ведущим прервалась'
      r.changed()
      return
    }
    if (this.video.volume !== r.prefs.film) this.video.volume = r.prefs.film
    if (this.youtube?.ready && this.youtube.player!.getVolume() !== Math.round(r.prefs.film * 100))
      this.youtube.player!.setVolume(Math.round(r.prefs.film * 100))
    if (this.youtube?.blocked) this.blocked = true
    else if (this.blocked && this.youtube?.ready && !this.youtube.blocked) this.blocked = false
    const now = r.now(),
      newState = this.applied !== s.rev
    const goal = Math.min(this.duration || Infinity, expected(s, now))
    this.drift = goal - this.position
    if (ready && this.consent && !this.error) {
      if (s.paused) {
        if (newState || !this.video.paused) this.pauseLocal()
        if (
          Math.abs(this.drift) > 0.12 &&
          (this.host || m.kind !== 'file' || ahead(this.video.buffered, goal) > 0)
        )
          this.seekLocal(goal)
        this.video.playbackRate = 1
      } else if (now >= s.at && (this.solo || this.host || this.consent)) {
        if (newState || now - this.lastDrift >= 1300) {
          const fix = correction(this.drift)
          if (fix === 'seek' && (this.host || m.kind !== 'file' || ahead(this.video.buffered, goal) > 0))
            this.seekLocal(goal)
          else if (!this.youtube) this.video.playbackRate = typeof fix === 'number' ? fix : 1
          this.lastDrift = now
        }
        if (
          this.youtube?.ready
            ? [YT.PlayerState.PAUSED, YT.PlayerState.CUED, YT.PlayerState.UNSTARTED].includes(
                this.youtube.player!.getPlayerState(),
              )
            : this.video.paused
        )
          void this.playLocal()
        if (
          this.youtube?.ready
            ? this.youtube.player!.getPlayerState() === YT.PlayerState.PLAYING
            : !this.video.paused && this.position > 0
        )
          this.played = true
      }
      this.applied = s.rev
    }
    if (this.host) {
      if (
        this.youtube?.ready &&
        this.youtube.player?.getPlayerState() === YT.PlayerState.ENDED &&
        !this.ended
      ) {
        this.ended = true
        void this.commit(true, this.duration, 'end')
      }
      const remote = this.transfer.remote
      if (
        !s.paused &&
        !this.solo &&
        m.kind === 'file' &&
        remote &&
        (remote.ahead < 2.3 || this.transfer.reportAge > Math.max(4500, (remote.ahead - 2) * 1000)) &&
        !remote.ended &&
        this.duration - remote.time > 2.7
      ) {
        this.auto = true
        void this.commit(true, this.position, 'buffer')
      } else if (
        this.auto &&
        s.paused &&
        ready &&
        (this.solo || (this.peerReady && this.transfer.reportAge < 3500)) &&
        Math.abs(this.position - s.pos) < 0.3
      ) {
        this.auto = false
        void this.commit(false, s.pos, 'play')
      }
      if (this.played && now - this.lastSave > 12000)
        void this.save().catch((e) => r.notice(errorText(e)))
    }
    if (
      !s.paused &&
      this.consent &&
      !this.wake &&
      document.visibilityState === 'visible' &&
      navigator.wakeLock
    ) {
      void navigator.wakeLock
        .request('screen')
        .then((lock) => {
          if (this.closing || this.room.clock?.paused) {
            void lock.release()
            return
          }
          this.wake = lock
          lock.onrelease = () => {
            this.wake = undefined
          }
        })
        .catch(() => {})
    } else if (s.paused && this.wake) {
      void this.wake.release()
      this.wake = undefined
    }
    const waitingForBuffer = this.auto && s.reason === 'buffer'
    if (!waitingForBuffer) this.seekingStart = 0
    else if (!this.seekingStart) this.seekingStart = Date.now()
    const prolonged = this.seekingStart > 0 && Date.now() - this.seekingStart > 20000
    this.status =
      this.error ||
      (prolonged
        ? 'Сеть не успевает. Попробуйте отключить камеру или показать экран.'
        : s.reason === 'end'
          ? 'Просмотр завершен'
          : this.blocked
            ? 'Нажмите для запуска'
            : !this.consent
              ? 'Вас приглашают смотреть'
              : !s.paused
                ? 'Идет просмотр'
                : this.auto
                  ? 'Ждем готовности обоих'
                  : s.reason === 'seek'
                    ? 'Перемотка'
                    : s.reason === 'buffer'
                      ? 'Пополняем буфер'
                      : this.peerReady || (!this.host && ready)
                        ? 'Готово к просмотру'
                        : 'Пауза')
    this.notify()
  }
  close() {
    this.closing = true
    clearInterval(this.timer)
    this.teardown()
    this.video.onerror = null
    this.video.onended = null
    this.video.removeEventListener('pause', this.nativePause)
    this.video.removeEventListener('play', this.nativePlay)
    this.video.removeEventListener('webkitbeginfullscreen', this.fullscreenChange)
    this.video.removeEventListener('webkitendfullscreen', this.fullscreenChange)
  }
}
