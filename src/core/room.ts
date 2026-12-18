import {
  onValue,
  ref,
  onDisconnect,
  set,
  update,
  remove,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/database'
import { changeEvents } from './push'
import { api, workerUrl, db, roomRef } from './config'
import {
  device,
  activeSessions,
  statusNames,
  timecode,
  type Availability,
  errorText,
  type Profile,
  type Presence,
  type Sessions,
  type Movie,
  type Clock,
  type Invite,
} from './model'
import { Peers } from './peer'

export class Room {
  readonly sid = crypto.randomUUID()
  version = 0
  private listeners = new Set<() => void>()
  subscribe = (cb: () => void) => {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }
  snapshot = () => this.version
  changed = () => {
    this.version++
    for (const cb of this.listeners) cb()
  }
  private subs: Unsubscribe[] = []
  closed = false
  profiles: Record<string, Profile> = {}
  sessions: Sessions = {}
  invites: Record<string, Invite> = {}
  movie: Movie | null = null
  clock: Clock | null = null
  offset = 0
  online = false
  error = ''
  notice = (s: string) => {
    this.error = s
    this.changed()
  }
  now = () => Date.now() + this.offset
  get me() {
    if (this.silenced(this.uid))
      return { ...(this.profiles[this.uid] || { name: 'Вы', avatar: 'star' }), dnd: true }
    return this.profiles[this.uid] || { name: 'Вы', avatar: 'star', dnd: false }
  }
  get other() {
    if (this.silenced(this.partner))
      return { ...(this.profiles[this.partner] || { name: 'Партнёр', avatar: 'moon' }), dnd: true }
    return this.profiles[this.partner] || { name: 'Партнер', avatar: 'moon', dnd: false }
  }
  availability: Record<string, Availability> = {}
  private raw: Sessions = {}
  private heartbeat?: ReturnType<typeof setInterval>
  private lastBeat = 0
  revoked = false
  get inRoom() {
    return !!device(this.sessions[this.uid], 'voiceAt')
  }
  get voiceSid() {
    return device(this.sessions[this.uid], 'voiceAt')
  }
  get voiceHere() {
    return (
      this.online &&
      !!this.sessions[this.uid]?.[this.sid] &&
      (!this.voiceSid || this.sid === this.voiceSid)
    )
  }
  get partnerVoice() {
    return device(this.sessions[this.partner], 'voiceAt')
  }
  get canUse() {
    return this.online && !this.revoked && !!this.sessions[this.uid]?.[this.sid]
  }
  private silenced(uid: string) {
    const a = this.availability[uid]
    return a?.state === 'dnd' && (!a.until || a.until > this.now())
  }
  status(uid: string) {
    const v = this.availability[uid]
    const s = v && (!v.until || v.until > this.now()) ? v : undefined
    return this.profiles[uid]?.dnd
      ? statusNames.dnd
      : s
        ? [statusNames[s.state], s.text].filter(Boolean).join(' · ')
        : ''
  }
  attendance(uid: string) {
    const sessions = this.sessions[uid]
    const present = sessions?.[device(sessions, 'voiceAt')]
    if (!this.online) return 'Нет подключения'
    if (!present)
      return Object.keys(sessions || {}).length ? 'В сети · вне комнаты' : 'Устройство офлайн'
    const partner = uid === this.uid ? this.partner : this.uid
    const state = !device(this.sessions[partner], 'voiceAt')
      ? 'Ждёт в комнате'
      : present.speaking && present.mic
        ? 'Говорит'
        : 'В комнате'
    return (
      state +
      ' · ' +
      timecode((this.now() - (present.voiceAt || present.since)) / 1000) +
      (present.mic ? ' · микрофон' : '') +
      (present.cam ? ' · камера' : '')
    )
  }
  sendEvent(kind: string, id = this.sid as string) {
    if (workerUrl && this.online) void api('events/notify', { kind, id }).catch(() => {})
  }
  async setStatus(state: Availability['state'], text: string, minutes: number) {
    await set(roomRef('availability/' + this.uid), {
      state,
      text: text.trim().slice(0, 96),
      until: minutes ? this.now() + minutes * 60000 : 0,
      at: serverTimestamp(),
    })
    if (this.profiles[this.uid]?.dnd)
      await set(roomRef('profiles/' + this.uid), { ...this.me, dnd: false })
    if (state === 'wait') this.sendEvent('waiting')
  }
  async take(kind: 'voiceAt' | 'playAt') {
    if (!this.canUse) throw Error('Нет подключения к комнате')
    if (kind === 'voiceAt') {
      this.flags.joined = true
      await update(roomRef('presence/' + this.uid + '/' + this.sid), {
        ...this.flags,
        voiceAt: serverTimestamp(),
      })
      this.sendEvent('arrival')
    } else await update(roomRef('presence/' + this.uid + '/' + this.sid), { playAt: serverTimestamp() })
    this.reconcile()
  }
  async dismiss(sid: string) {
    if (!this.sessions[this.uid]?.[sid] || sid === this.sid) return
    await set(roomRef('revoked/' + this.uid + '/' + sid), serverTimestamp())
    await remove(roomRef('presence/' + this.uid + '/' + sid))
  }
  get primary() {
    return this.online && device(this.sessions[this.uid], 'playAt') === this.sid
  }
  get remoteSid() {
    return device(this.sessions[this.partner], 'playAt')
  }
  get remote() {
    return this.sessions[this.partner]?.[this.partnerVoice || this.remoteSid]
  }
  voice: Peers | null = null
  peers: Peers | null = null
  dc: RTCDataChannel | null = null
  maxMessage = 16384
  streams = { local: new MediaStream(), screen: new MediaStream() }
  flags = {
    connection: crypto.randomUUID(),
    activity: 'home',
    label: /Android/.test(navigator.userAgent)
      ? 'Android'
      : /iPhone|iPad/.test(navigator.userAgent)
        ? 'iOS'
        : /Windows/.test(navigator.userAgent)
          ? 'Windows'
          : 'Браузер',
    speaking: false,
    joined: false,
    mic: false,
    cam: false,
    screen: false,
    screenAudio: false,
  }
  deafen = false
  get preferenceKey() {
    return 'ourplace.pref.' + this.uid
  }
  prefs: {
    route: string
    events: Record<string, boolean>
    sound: boolean
    voice: number
    film: number
    mode: string
    buffer: number
    target: number
    behind: number
    cap: number
    input: string
    camera: string
    output: string
    history: boolean
    theme: string
    timezone: string
  }
  private keys = { film: '', call: '' }
  private published = false
  private registered = false
  // Whether this session has the app on screen, stored as presence.fg so the
  // Worker can skip pushes the user would see in the app anyway.
  private fgSent: boolean | null = null
  private fgRejected = false
  private epoch = 0
  private captureEpoch = 0
  private linkEpoch = { film: 0, call: 0 }
  private lastRebuild = 0
  constructor(
    readonly uid: string,
    readonly partner: string,
  ) {
    let saved = {}
    try {
      saved = JSON.parse(localStorage.getItem(this.preferenceKey) || '{}')
    } catch {
      /* defaults */
    }
    this.prefs = {
      route: 'auto',
      events: {},
      sound: false,
      voice: 1,
      film: 0.8,
      mode: 'direct',
      buffer: 10,
      target: 60,
      behind: 20,
      cap: 0,
      input: '',
      camera: '',
      output: '',
      history: true,
      theme: 'night',
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...saved,
    }
  }
  start() {
    const listen = (path: string, cb: (value: never) => void) =>
      this.subs.push(
        onValue(
          roomRef(path),
          (s) => {
            cb(s.val() as never)
            this.changed()
          },
          (e) => this.notice(errorText(e)),
        ),
      )
    if (window.ourPlaceHost) {
      this.subs.push(
        onValue(ref(db!, '.info/serverTimeOffset'), (s) => {
          this.offset = s.val() || 0
        }),
        onValue(ref(db!, '.info/connected'), (s) => {
          this.online = !!s.val()
          this.changed()
        }),
      )
      return
    }
    document.addEventListener('visibilitychange', this.syncForeground)
    window.addEventListener('pagehide', this.syncForeground)
    window.addEventListener('focus', this.syncSoon)
    window.addEventListener('blur', this.syncSoon)
    listen('availability', (v) => {
      this.availability = v || {}
    })
    listen('revoked/' + this.uid + '/' + this.sid, (v) => {
      if (v && !this.closed) {
        this.revoked = true
        this.close()
        this.changed()
      }
    })
    this.heartbeat = setInterval(() => {
      if (!this.online || !this.registered || this.closed) return
      if (this.now() - this.lastBeat > 28000) {
        this.lastBeat = this.now()
        void update(roomRef('presence/' + this.uid + '/' + this.sid), { beat: serverTimestamp() }).catch(
          () => {},
        )
      }
      this.syncForeground()
      this.sessions = activeSessions(this.raw, this.now())
      this.reconcile()
      this.changed()
    }, 5000)
    listen('profiles', (v) => {
      this.profiles = v || {}
    })
    listen('presence', (v) => {
      this.raw = v || {}
      this.sessions = activeSessions(this.raw, this.now())
      this.reconcile()
    })
    listen('invites', (v) => {
      this.invites = v || {}
    })
    listen('movie', (v) => {
      this.movie = v
      this.reconcile()
    })
    listen('clock', (v) => {
      this.clock = v
    })
    this.subs.push(
      onValue(ref(db!, '.info/serverTimeOffset'), (s) => {
        this.offset = s.val() || 0
      }),
    )
    this.subs.push(
      onValue(ref(db!, '.info/connected'), async (s) => {
        const e = ++this.epoch
        this.online = s.val() === true
        this.registered = false
        this.reconcile()
        this.changed()
        if (!this.online) return
        this.flags.connection = crypto.randomUUID()
        const own = roomRef('presence/' + this.uid + '/' + this.sid)
        try {
          await Promise.all([
            onDisconnect(own).remove(),
            onDisconnect(roomRef('signals/' + this.uid + '/' + this.sid)).remove(),
          ])
          if (this.closed || e !== this.epoch) return
          this.lastBeat = this.now()
          await set(own, {
            ...this.flags,
            since: serverTimestamp(),
            beat: serverTimestamp(),
            ...(this.flags.joined ? { voiceAt: serverTimestamp() } : {}),
          })
          if (this.closed || e !== this.epoch) return
          this.registered = true
          this.publishFlags()
          this.fgSent = null
          this.syncForeground()
        } catch (err) {
          if (!this.closed) this.notice(errorText(err))
        }
      }),
    )
  }
  private reconcile() {
    if (this.closed) return
    if (
      this.online &&
      this.flags.joined &&
      this.voiceSid &&
      this.voiceSid !== this.sid &&
      this.sessions[this.uid]?.[this.sid]?.joined
    )
      this.leave()
    this.connect('film', this.primary && !!this.movie ? this.remoteSid : '')
    this.connect('call', this.voiceHere && this.flags.joined ? this.partnerVoice : '')
    const publish = this.flags.joined && !!this.partnerVoice
    if (this.published !== publish) this.syncTracks()
  }
  private connect(kind: 'film' | 'call', remoteSid: string) {
    const remote = this.sessions[this.partner]?.[remoteSid]
    const key = remote
      ? [remoteSid, remote.connection, this.flags.connection, this.prefs.mode].join('/')
      : ''
    if (key === this.keys[kind]) return
    const epoch = ++this.linkEpoch[kind]
    const dest = kind === 'film' ? 'peers' : 'voice'
    this[dest]?.close()
    this[dest] = null
    if (kind === 'film') this.dc = null
    this.keys[kind] = key
    if (!key) return
    const current = () => !this.closed && this.linkEpoch[kind] === epoch
    void Peers.create(
      {
        localEpoch: this.flags.connection,
        remoteEpoch: remote?.connection || '',
        uid: this.uid,
        partner: this.partner,
        sid: this.sid,
        remoteSid,
        mode: this.prefs.mode,
        streams: this.streams,
        now: this.now,
        notice: this.notice,
        change: this.changed,
        rebuild: () => {
          if (!current()) return
          if (this.uid < this.partner && Date.now() - this.lastRebuild > 120000) this.reconnect()
          else this.notice('Нет связи с партнером. Проверьте сеть и TURN в настройках.')
        },
        channel: (dc, max) => {
          if (current() && kind === 'film') {
            this.dc = dc
            this.maxMessage = max
            this.changed()
          }
        },
      },
      kind,
    )
      .then((p) => {
        if (!current()) {
          p.close()
          return
        }
        this[dest] = p
        this.syncTracks()
        this.changed()
      })
      .catch((e) => {
        if (current()) this.notice(errorText(e))
      })
  }
  private syncTracks() {
    this.published = this.flags.joined && !!this.partnerVoice
    this.voice?.publish(this.published)
  }
  pref<K extends keyof Room['prefs']>(key: K, value: Room['prefs'][K]) {
    this.prefs[key] = value
    localStorage.setItem(this.preferenceKey, JSON.stringify(this.prefs))
    if (key === 'events')
      void changeEvents(this.prefs.events).catch(() =>
        this.notice('Не удалось обновить настройки push.'),
      )
    if (key === 'mode') this.reconnect()
    this.changed()
  }
  reconnect() {
    if (!this.canUse || this.closed) return
    this.lastRebuild = Date.now()
    this.flags.connection = crypto.randomUUID()
    this.publishFlags()
    this.reconcile()
    this.changed()
  }
  // Focus moves settle after the event, for example into an iframe.
  private syncSoon = () => setTimeout(() => this.syncForeground(), 60)
  private syncForeground = (event?: Event) => {
    if (!this.online || !this.registered || this.closed || this.fgRejected) return
    // On a desktop a visible window behind another app does not count: the
    // person is elsewhere and should still get the push on the phone. Focus
    // inside the YouTube frame still counts as this document's focus.
    const fg =
      event?.type !== 'pagehide' && document.visibilityState === 'visible' && document.hasFocus()
    if (fg === this.fgSent) return
    this.fgSent = fg
    // Written on its own: a database still on the rc.1 rules rejects
    // the field, and then only this write fails. Pushes keep arriving.
    void update(roomRef('presence/' + this.uid + '/' + this.sid), { fg }).catch(() => {
      this.fgRejected = true
    })
  }
  publishFlags() {
    if (this.online && this.registered)
      void update(roomRef('presence/' + this.uid + '/' + this.sid), this.flags).catch((e) =>
        this.notice(errorText(e)),
      )
    this.changed()
  }
  activity(value: Presence['activity']) {
    if (value !== this.flags.activity) {
      this.flags.activity = value
      this.publishFlags()
    }
  }
  join() {
    void this.take('voiceAt').catch((e) => this.notice(errorText(e)))
  }
  async toggle(kind: 'mic' | 'cam' | 'screen') {
    if (!this.voiceHere) throw Error('Перенесите голос на это устройство')
    if (!navigator.mediaDevices) throw Error('Для устройств нужен HTTPS или localhost')
    const screen = kind === 'screen'
    const dest = screen ? this.streams.screen : this.streams.local
    const old = dest.getTracks().filter((t) => screen || t.kind === (kind === 'mic' ? 'audio' : 'video'))
    if (old.length) {
      if (kind === 'mic') {
        this.flags.mic = !this.flags.mic
        old.forEach((t) => {
          t.enabled = this.flags.mic
        })
      } else {
        for (const t of old) {
          t.stop()
          dest.removeTrack(t)
        }
        this.flags[kind] = false
        if (screen) this.flags.screenAudio = false
      }
    } else {
      const epoch = this.captureEpoch
      const media = screen
        ? await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true })
        : await navigator.mediaDevices.getUserMedia(
            kind === 'mic'
              ? {
                  audio: {
                    deviceId: this.prefs.input ? { exact: this.prefs.input } : undefined,
                    echoCancellation: true,
                    noiseSuppression: true,
                    autoGainControl: true,
                  },
                }
              : {
                  video: {
                    deviceId: this.prefs.camera ? { exact: this.prefs.camera } : undefined,
                    width: { ideal: 1280 },
                    height: { ideal: 720 },
                    frameRate: { ideal: 30, max: 30 },
                  },
                },
          )
      if (
        this.closed ||
        !this.voiceHere ||
        this.captureEpoch !== epoch ||
        dest.getTracks().some((t) => media.getTracks().some((n) => n.kind === t.kind))
      ) {
        media.getTracks().forEach((t) => t.stop())
        return
      }
      for (const t of media.getTracks()) dest.addTrack(t)
      if (!this.flags.joined) this.join()
      this.flags[kind] = true
      if (screen) this.flags.screenAudio = media.getAudioTracks().length > 0
      const track = screen ? media.getVideoTracks()[0] : media.getTracks()[0]
      track.onended = () => {
        for (const t of media.getTracks()) {
          dest.removeTrack(t)
          t.stop()
        }
        this.flags[kind] = false
        if (screen) this.flags.screenAudio = false
        this.publishFlags()
        this.syncTracks()
      }
    }
    this.publishFlags()
    this.syncTracks()
  }
  leave() {
    const notify = this.registered && this.flags.joined && this.voiceHere && !this.closed
    this.flags.speaking = false
    this.captureEpoch++
    for (const s of Object.values(this.streams))
      for (const t of s.getTracks()) {
        t.onended = null
        t.stop()
        s.removeTrack(t)
      }
    Object.assign(this.flags, {
      joined: false,
      mic: false,
      cam: false,
      screen: false,
      screenAudio: false,
    })
    this.syncTracks()
    if (notify)
      void update(roomRef('presence/' + this.uid + '/' + this.sid), this.flags)
        .then(() => this.sendEvent('departure'))
        .catch(() => {})
    else this.publishFlags()
    this.changed()
  }
  close() {
    this.closed = true
    this.epoch++
    this.registered = false
    document.removeEventListener('visibilitychange', this.syncForeground)
    window.removeEventListener('pagehide', this.syncForeground)
    window.removeEventListener('focus', this.syncSoon)
    window.removeEventListener('blur', this.syncSoon)
    for (const s of this.subs) s()
    this.leave()
    this.peers?.close()
    clearInterval(this.heartbeat)
    this.voice?.close()
    this.keys = { film: '', call: '' }
    this.dc = null
    if (window.ourPlaceHost) return
    void remove(roomRef('presence/' + this.uid + '/' + this.sid)).catch(() => {})
    void remove(roomRef('signals/' + this.uid + '/' + this.sid)).catch(() => {})
    if (!this.revoked) this.listeners.clear()
  }
}
