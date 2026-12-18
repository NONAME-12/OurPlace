import {
  onChildAdded,
  onValue,
  set,
  remove,
  serverTimestamp,
  onDisconnect,
  type Unsubscribe,
} from 'firebase/database'
import { roomRef } from '../core/config'
import type { Room } from '../core/room'
import { expected, errorText } from '../core/model'
import { Wire, type Seat } from './wire'
import { sourceFor } from './feed'
import { chooseMode, publicTitle, type Title, type Cast, type Command } from './types'

export class MediaServer {
  readonly id = crypto.randomUUID()
  private handles: Unsubscribe[] = []
  private timer?: ReturnType<typeof setInterval>
  private queue = Promise.resolve()
  private lastBeat = 0
  private lastHistory = 0
  private started = false
  private publishing = false
  private closed = false
  private pending = false
  private scanning = false
  private lastScan = 0
  private captioned = new Set<Wire>()
  private items = new Map<string, Title>()
  readonly viewers = new Map<string, Wire>()
  private seats: Record<string, Record<string, Seat>> = {}
  state: Cast | null = null
  status = 'Подключение'
  skipped = 0
  count = 0
  constructor(readonly r: Room) {}
  get position() {
    return this.state ? Math.min(this.state.duration, expected(this.state, this.r.now())) : 0
  }
  private ref(path: string) {
    return roomRef(path + '/' + this.id)
  }
  private fail = (s: string) => {
    if (!this.closed) {
      this.status = s
      this.r.changed()
    }
  }
  async open(resume: Cast | null = null) {
    for (const path of ['mediaHost', 'catalog', 'controls', 'cast', 'hostWatch', 'hostWire']) {
      await onDisconnect(this.ref(path)).remove()
      if (this.closed) return
    }
    await this.scan()
    if (this.closed) return
    if (resume && this.items.has(resume.file)) {
      this.state = resume
      await this.commit(true, resume.pos, 'reconnect', !resume.paused || resume.auto, true)
    }
    this.handles.push(
      onValue(this.ref('hostWatch'), (s) => {
        this.seats = s.val() || {}
        this.reconcile()
      }),
    )
    this.handles.push(
      onChildAdded(this.ref('controls'), (snap) => {
        this.queue = this.queue
          .then(async () => {
            const req = snap.val() as Command
            if (!this.closed && req.at && Math.abs(this.r.now() - req.at) < 30000)
              await this.command(req)
          })
          .catch((e) => this.fail(errorText(e)))
          .finally(() => remove(snap.ref).catch(() => {}))
      }),
    )
    this.timer = setInterval(() => this.tick(), 250)
  }
  private async announce() {
    this.lastBeat = Date.now()
    const base = { at: serverTimestamp(), version: 2, count: this.items.size }
    if (!this.started) {
      await set(this.ref('mediaHost'), { ...base, since: serverTimestamp() })
      this.started = true
    } else await set(roomRef('mediaHost/' + this.id + '/at'), serverTimestamp())
  }
  async scan() {
    if (this.scanning || this.closed) return
    this.scanning = true
    try {
      const { items, skipped } = await window.ourPlaceHost!.scan()
      if (this.closed) return
      const next = new Map(items.map((t) => [t.id, t]))
      if (this.state && !next.has(this.state.file)) await this.stop()
      if (!this.started || JSON.stringify([...this.items.values()]) !== JSON.stringify(items)) {
        this.items = next
        await set(
          this.ref('catalog'),
          Object.fromEntries([...next].map(([key, title]) => [key, publicTitle(title)])),
        )
        this.started = false
      }
      this.skipped = skipped
      this.count = items.length
      await this.announce()
      this.status = 'Хост в сети'
    } finally {
      this.scanning = false
      this.lastScan = Date.now()
      this.r.changed()
    }
  }
  private async command(cmd: Command) {
    if (cmd.action === 'open' && cmd.file) {
      const file = this.items.get(cmd.file)
      if (!file) throw Error('Нет такого фильма')
      if (this.state) await this.stop()
      const audio = file.audio?.find((t) => t.index === cmd.audio)?.index ?? file.audio?.[0]?.index ?? -1
      const sub = file.subs?.find((t) => t.index === cmd.sub)?.index ?? -1000
      const mode = cmd.mode === 'encode' ? 'encode' : chooseMode(file, audio)
      this.state = {
        id: crypto.randomUUID(),
        title: file.title,
        duration: file.duration,
        file: file.id,
        audio,
        sub,
        mode,
        gen: 1,
        rev: 0,
        pos: Math.max(0, Math.min(file.duration - 0.3, cmd.position || 0)),
        at: this.r.now(),
        paused: true,
        reason: 'open',
        auto: true,
        solo: cmd.solo === true,
      }
      await this.commit(true, this.state.pos, 'open', true)
      this.reconcile()
      return
    }
    const s = this.state
    if (!s || cmd.session !== s.id) return
    if (cmd.action === 'stop') await this.stop()
    if (cmd.action === 'pause') await this.commit(true, this.position, 'pause', false)
    if (cmd.action === 'play')
      await this.commit(
        true,
        this.position >= s.duration - 0.1 ? 0 : this.position,
        'wait',
        true,
        this.position >= s.duration - 0.1,
      )
    if (cmd.action === 'seek' && Number.isFinite(cmd.position))
      await this.commit(
        true,
        Math.max(0, Math.min(s.duration - 0.1, cmd.position!)),
        'seek',
        s.auto || !s.paused,
        true,
      )
  }
  private lastRefill = 0
  // An iPhone viewer lost buffered media after the playhead. Restart both
  // viewers from there, rarely and only near the shared position.
  private refill(position: number) {
    const s = this.state
    if (!s || this.closed || Date.now() - this.lastRefill < 15000) return
    if (Math.abs(position - this.position) > 8) return
    this.lastRefill = Date.now()
    this.queue = this.queue
      .then(() => this.command({ action: 'seek', position, session: s.id }))
      .catch((e) => this.fail(errorText(e)))
  }
  private async commit(paused: boolean, pos: number, reason: string, auto: boolean, reset = false) {
    if (!this.state || this.closed) return
    this.state = {
      ...this.state,
      paused,
      pos,
      reason,
      auto,
      at: this.r.now() + (paused ? 0 : 750),
      gen: this.state.gen + Number(reset),
      rev: this.state.rev + 1,
    }
    this.publishing = true
    try {
      await set(this.ref('cast'), this.state)
    } finally {
      this.publishing = false
    }
  }
  private async save() {
    const c = this.state
    this.lastHistory = Date.now()
    if (!c || !this.r.prefs.history || this.position < 0.5) return
    await set(roomRef('hostHistory/' + c.file), { pos: this.position, at: serverTimestamp() })
  }
  private async stop() {
    await this.save()
    this.state = null
    this.reconcile()
    await remove(this.ref('cast'))
  }
  private reconcile() {
    const state = this.state
    for (const uid of [this.r.uid, this.r.partner]) {
      const previous = this.viewers.get(uid)
      const seat =
        state &&
        Object.values(this.seats[uid] || {})
          .filter((s) => s.id === state.id)
          .sort((a, b) => b.at - a.at)[0]
      if (previous && previous.seat.nonce === seat?.nonce) continue
      if (previous) {
        this.captioned.delete(previous)
        previous.close()
        this.viewers.delete(uid)
        if (state && !state.paused && !state.solo)
          void this.commit(true, this.position, 'disconnect', true, true)
      }
      if (!seat || !state || this.closed) continue
      const item = this.items.get(state.file)!
      const wire = new Wire(this.r, this.id, uid, seat, true, document.createElement('video'), (s) =>
        this.fail(s),
      )
      wire.onRefill = (position) => this.refill(position)
      this.viewers.set(uid, wire)
      void sourceFor(item, state)
        .then(async ({ source, manifest }) => {
          if (this.viewers.get(uid) !== wire || this.closed) {
            source.close()
            return
          }
          wire.transfer.source = source
          wire.transfer.manifest = manifest
          await wire.start()
        })
        .catch((e) => this.fail(errorText(e)))
    }
  }
  private tick() {
    if (this.closed || !this.r.online) return
    if (Date.now() - this.lastBeat > 25000) void this.announce().catch((e) => this.fail(errorText(e)))
    if (Date.now() - this.lastScan > 120000) void this.scan().catch((e) => this.fail(errorText(e)))
    const s = this.state
    if (!s || this.publishing || this.pending) return
    const list = [...this.viewers.values()]
    for (const w of list) {
      w.update(s)
      if (w.transport.dc && !this.captioned.has(w) && s.sub !== -1000) {
        this.captioned.add(w)
        void window
          .ourPlaceHost!.subtitles(s.file, s.sub)
          .then((text) => w.captionsToViewer(text))
          .catch(() => this.fail('Не удалось прочитать субтитры'))
      }
    }
    const ready =
      list.length >= (s.solo ? 1 : 2) &&
      list.every((w) => {
        const report = w.transfer.remote
        return (
          !!report?.ready &&
          w.transfer.reportAge < 4000 &&
          (report.ended ||
            report.ahead >= Math.min(10, s.duration - report.time - 0.3) ||
            (report.full && report.ahead >= 3))
        )
      })
    const depleted = list.some((w) => {
      const a = w.transfer.remote
      return (
        !a ||
        (!a.ended &&
          s.duration - a.time > 2.7 &&
          (a.ahead < 2.3 || w.transfer.reportAge > Math.max(4500, (a.ahead - 2) * 1000)))
      )
    })
    if (!s.paused && Date.now() - this.lastHistory > 12000)
      void this.save().catch((e) => this.fail(errorText(e)))
    const change =
      !s.paused && this.position >= s.duration
        ? this.commit(true, s.duration, 'end', false)
        : !s.paused && (depleted || list.length < (s.solo ? 1 : 2))
          ? this.commit(true, this.position, 'buffer', true)
          : s.paused && s.auto && ready
            ? this.commit(false, s.pos, 'play', false)
            : null
    if (change) {
      this.pending = true
      void change
        .catch((e) => this.fail(errorText(e)))
        .finally(() => {
          this.pending = false
        })
    }
    this.r.changed()
  }
  close() {
    this.closed = true
    this.handles.forEach((h) => h())
    clearInterval(this.timer)
    for (const w of this.viewers.values()) w.close()
    void window.ourPlaceHost!.clear()
    if (this.r.online)
      for (const path of ['mediaHost', 'catalog', 'cast', 'hostWatch', 'hostWire', 'controls'])
        void remove(this.ref(path)).catch(() => {})
  }
}
