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
import { db, roomRef } from './config'
import {
  leader,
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
    return this.profiles[this.uid] || { name: 'Вы', avatar: 'star', dnd: false }
  }
  get other() {
    return this.profiles[this.partner] || { name: 'Партнер', avatar: 'moon', dnd: false }
  }
  get primary() {
    return this.online && leader(this.sessions[this.uid]) === this.sid
  }
  get remoteSid() {
    return leader(this.sessions[this.partner])
  }
  get remote() {
    return this.sessions[this.partner]?.[this.remoteSid]
  }
  peers: Peers | null = null
  dc: RTCDataChannel | null = null
  maxMessage = 16384
  streams = { local: new MediaStream(), screen: new MediaStream() }
  flags = {
    connection: crypto.randomUUID(),
    activity: 'home',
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
  private key = ''
  private published = false
  private registered = false
  private epoch = 0
  private captureEpoch = 0
  private linkEpoch = 0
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
    listen('profiles', (v) => {
      this.profiles = v || {}
    })
    listen('presence', (v) => {
      this.sessions = v || {}
      this.reconcile()
    })
    listen('invites', (v) => {
      this.invites = v || {}
    })
    listen('movie', (v) => {
      this.movie = v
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
          await set(own, { ...this.flags, since: serverTimestamp() })
          if (this.closed || e !== this.epoch) return
          this.registered = true
          this.publishFlags()
        } catch (err) {
          if (!this.closed) this.notice(errorText(err))
        }
      }),
    )
  }
  private reconcile() {
    const key =
      this.primary && this.remoteSid
        ? [this.remoteSid, this.remote?.connection, this.flags.connection, this.prefs.mode].join('/')
        : ''
    if (key !== this.key) {
      const epoch = ++this.linkEpoch
      this.peers?.close()
      this.peers = null
      this.dc = null
      this.key = key
      this.published = false
      if (key)
        void Peers.create({
          localEpoch: this.flags.connection,
          remoteEpoch: this.remote?.connection || '',
          uid: this.uid,
          partner: this.partner,
          sid: this.sid,
          remoteSid: this.remoteSid,
          mode: this.prefs.mode,
          streams: this.streams,
          now: this.now,
          notice: this.notice,
          change: this.changed,
          rebuild: () => {
            if (this.closed || this.linkEpoch !== epoch || !this.primary) return
            // The original offerer rolls both connection epochs, once. Avoid
            // a retry loop on a network which requires unavailable TURN.
            if (this.uid < this.partner && Date.now() - this.lastRebuild > 120000) {
              this.reconnect()
            } else {
              this.notice('Нет связи с партнером. Проверьте сеть и маршрут TURN в настройках.')
            }
          },
          channel: (dc, max) => {
            if (this.linkEpoch === epoch && key === this.key && !this.closed) {
              this.dc = dc
              this.maxMessage = max
              this.changed()
            }
          },
        })
          .then((p) => {
            if (this.closed || key !== this.key || this.linkEpoch !== epoch) {
              p.close()
              return
            }
            this.peers = p
            this.syncTracks()
            this.changed()
          })
          .catch((e) => {
            if (!this.closed && this.linkEpoch === epoch) this.notice(errorText(e))
          })
    }
    if (!this.primary && this.flags.joined) this.leave()
    const publish = this.flags.joined && !!this.remote?.joined
    if (publish !== this.published) this.syncTracks()
  }
  private syncTracks() {
    this.published = this.flags.joined && !!this.remote?.joined
    this.peers?.publish(this.published)
  }
  pref<K extends keyof Room['prefs']>(key: K, value: Room['prefs'][K]) {
    this.prefs[key] = value
    localStorage.setItem(this.preferenceKey, JSON.stringify(this.prefs))
    if (key === 'mode') this.reconnect()
    this.changed()
  }
  reconnect() {
    if (!this.primary || this.closed) return
    this.lastRebuild = Date.now()
    this.flags.connection = crypto.randomUUID()
    this.publishFlags()
    this.reconcile()
    this.changed()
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
    if (!this.primary) throw Error('Медиа доступны в первой активной вкладке')
    this.flags.joined = true
    this.publishFlags()
    this.syncTracks()
  }
  async toggle(kind: 'mic' | 'cam' | 'screen') {
    if (!this.primary) throw Error('Медиа доступны в первой активной вкладке')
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
        !this.primary ||
        this.captureEpoch !== epoch ||
        dest.getTracks().some((t) => media.getTracks().some((n) => n.kind === t.kind))
      ) {
        media.getTracks().forEach((t) => t.stop())
        return
      }
      for (const t of media.getTracks()) dest.addTrack(t)
      this.flags.joined = true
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
    this.publishFlags()
  }
  close() {
    this.closed = true
    this.epoch++
    this.registered = false
    for (const s of this.subs) s()
    this.leave()
    this.peers?.close()
    this.key = ''
    this.dc = null
    void remove(roomRef('presence/' + this.uid + '/' + this.sid)).catch(() => {})
    void remove(roomRef('signals/' + this.uid + '/' + this.sid)).catch(() => {})
    this.listeners.clear()
  }
}
