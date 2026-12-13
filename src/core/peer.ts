import { onChildAdded, push, remove, serverTimestamp } from 'firebase/database'
import { api, roomRef, workerUrl } from './config'
import { errorText } from './model'

type Kind = 'call' | 'film'
export type LinkStats = { path: string; rtt: number | null; state: string }
type Packet = { from: string; sid: string; at: number; type: 'description' | 'ice'; payload: string }
export interface CallStreams {
  local: MediaStream
  screen: MediaStream
}
interface Options {
  uid: string
  partner: string
  sid: string
  remoteSid: string
  mode: string
  localEpoch: string
  remoteEpoch: string
  streams: CallStreams
  now: () => number
  notice: (s: string) => void
  change: () => void
  rebuild: () => void
  channel: (dc: RTCDataChannel | null, max: number) => void
}

class Link {
  pc: RTCPeerConnection
  remoteStreams = { local: new MediaStream(), screen: new MediaStream() }
  private publishing = false
  private published = new Map<RTCRtpSender, MediaStreamTrack | null>()
  private making = false
  private ignore = false
  private answering = false
  private pendingOffer = ''
  private early: RTCIceCandidateInit[] = []
  private ignoredUfrags = new Set<string>()
  private signalQueue = Promise.resolve()
  private unsubscribe: () => void
  private retries = 0
  private timer?: ReturnType<typeof setTimeout>
  private closed = false
  private polite: boolean
  stats: LinkStats = { path: '—', rtt: null, state: 'new' }
  constructor(
    private kind: Kind,
    private o: Options,
    config: RTCConfiguration,
  ) {
    this.pc = new RTCPeerConnection(config)
    const p = this.pc
    this.polite = o.uid > o.partner
    p.onnegotiationneeded = async () => {
      try {
        this.making = true
        await p.setLocalDescription()
        if (p.localDescription?.type === 'offer') {
          this.pendingOffer = crypto.randomUUID()
          await this.describe(this.pendingOffer)
        }
      } catch (e) {
        if (!this.closed) o.notice(errorText(e))
      } finally {
        this.making = false
      }
    }
    p.onicecandidate = ({ candidate }) => {
      if (candidate) void this.send('ice', candidate.toJSON()).catch(() => {})
    }
    p.onconnectionstatechange = () => {
      this.stats.state = p.connectionState
      if (p.connectionState === 'connected') {
        this.retries = 0
        clearTimeout(this.timer)
        this.timer = undefined
      }
      if (['failed', 'disconnected'].includes(p.connectionState) && !this.timer) this.retry()
      o.change()
    }
    p.ontrack = (e) => {
      const slot = p.getTransceivers().indexOf(e.transceiver)
      const dest = slot >= 2 ? this.remoteStreams.screen : this.remoteStreams.local
      for (const old of dest.getTracks().filter((t) => t.kind === e.track.kind)) dest.removeTrack(old)
      dest.addTrack(e.track)
      o.change()
    }
    // A single offer establishes fixed microphone, camera and screen slots.
    // Replacing a track cannot reorder SDP sections during simultaneous joins.
    if (kind === 'call' && !this.polite) {
      for (const track of ['audio', 'video', 'audio', 'video'])
        p.addTransceiver(track, {
          direction: 'sendrecv',
          ...(track === 'audio' ? { sendEncodings: [{ priority: 'high' as RTCPriorityType }] } : {}),
        })
    }
    if (kind === 'film') {
      const attach = (dc: RTCDataChannel) => {
        if (dc.label !== 'ourplace-film-v1') {
          dc.close()
          return
        }
        dc.binaryType = 'arraybuffer'
        const open = () => {
          if (!this.closed) o.channel(dc, p.sctp?.maxMessageSize || 16384)
        }
        dc.onopen = open
        dc.onclose = () => {
          if (!this.closed) o.channel(null, 16384)
        }
        if (dc.readyState === 'open') open()
      }
      if (!this.polite) attach(p.createDataChannel('ourplace-film-v1', { ordered: true }))
      else p.ondatachannel = (e) => attach(e.channel)
    }
    // A rejected optimistic delete can fire child_added again. A packet
    // already processed by this link must never trigger a signaling loop.
    const handled = new Set<string>()
    this.unsubscribe = onChildAdded(roomRef('signals/' + o.uid + '/' + o.sid + '/' + kind), (snap) => {
      if (!snap.key || handled.has(snap.key)) return
      handled.add(snap.key)
      if (handled.size > 512) handled.delete(handled.values().next().value!)
      const msg = snap.val() as Packet
      this.signalQueue = this.signalQueue
        .then(async () => {
          if (
            !this.closed &&
            msg.from === o.partner &&
            msg.sid === o.remoteSid &&
            Math.abs(o.now() - msg.at) < 120000
          )
            await this.receive(msg)
        })
        .catch((e) => {
          if (!this.closed) o.notice('Согласование WebRTC: ' + errorText(e))
        })
        .finally(() => {
          void remove(snap.ref).catch(() => {
            if (!this.closed) o.notice('Не удалось удалить сигнал WebRTC. Проверьте правила Firebase.')
          })
        })
    })
  }
  private retry() {
    if (this.closed || this.timer) return
    this.timer = setTimeout(
      () => {
        this.timer = undefined
        if (this.closed || this.pc.connectionState === 'connected') return
        if (this.retries >= 3) {
          this.o.rebuild()
          return
        }
        this.retries++
        this.pc.restartIce()
        this.retry()
      },
      2000 * 2 ** this.retries,
    )
  }
  private async send(type: Packet['type'], value: unknown) {
    if (this.closed) return
    await push(roomRef('signals/' + this.o.partner + '/' + this.o.remoteSid + '/' + this.kind), {
      from: this.o.uid,
      sid: this.o.sid,
      at: serverTimestamp(),
      type,
      payload: JSON.stringify({ value, fromEpoch: this.o.localEpoch, toEpoch: this.o.remoteEpoch }),
    })
  }
  private describe(round: string) {
    return this.send('description', { round, description: this.pc.localDescription?.toJSON() })
  }
  private async receive(msg: Packet) {
    const p = this.pc,
      envelope = JSON.parse(msg.payload)
    if (envelope.fromEpoch !== this.o.remoteEpoch || envelope.toEpoch !== this.o.localEpoch) return
    const data = envelope.value
    if (msg.type === 'ice') {
      if (this.ignore || this.ignoredUfrags.has(data.usernameFragment)) return
      if (!p.remoteDescription) this.early.push(data)
      else await p.addIceCandidate(data)
      return
    }
    const d: RTCSessionDescriptionInit = data.description
    if (
      d.type === 'answer' &&
      (p.signalingState !== 'have-local-offer' || data.round !== this.pendingOffer)
    )
      return
    const collision =
      d.type === 'offer' && (this.making || (p.signalingState !== 'stable' && !this.answering))
    this.ignore = !this.polite && collision
    if (this.ignore) {
      for (const match of d.sdp?.matchAll(/^a=ice-ufrag:(.+)$/gm) || [])
        this.ignoredUfrags.add(match[1].trim())
      return
    }
    this.answering = d.type === 'answer'
    try {
      await p.setRemoteDescription(d)
    } finally {
      this.answering = false
    }
    for (const m of d.sdp?.matchAll(/^a=ice-ufrag:(.+)$/gm) || []) this.ignoredUfrags.delete(m[1].trim())
    for (const c of this.early.splice(0))
      if (!this.ignoredUfrags.has(c.usernameFragment || '')) await p.addIceCandidate(c)
    if (d.type === 'offer') {
      if (this.kind === 'call')
        for (const transceiver of p.getTransceivers()) transceiver.direction = 'sendrecv'
      await p.setLocalDescription()
      await this.describe(data.round)
    }
    if (this.kind === 'call') this.publish(this.publishing)
  }
  publish(enabled: boolean) {
    this.publishing = enabled
    const { local, screen } = this.o.streams
    const slots = [
      local.getAudioTracks()[0],
      local.getVideoTracks()[0],
      screen.getAudioTracks()[0],
      screen.getVideoTracks()[0],
    ]
    this.pc.getTransceivers().forEach(({ sender }, index) => {
      const next = enabled ? slots[index] || null : null
      if (this.published.get(sender) === next) return
      this.published.set(sender, next)
      void sender.replaceTrack(next).catch((e) => {
        this.published.delete(sender)
        if (!this.closed) this.o.notice(errorText(e))
      })
    })
  }
  async measure() {
    if (this.closed || this.pc.connectionState !== 'connected') return
    const report = await this.pc.getStats()
    let pair
    for (const stat of report.values())
      if (stat.type === 'transport' && stat.selectedCandidatePairId)
        pair = report.get(stat.selectedCandidatePairId)
    if (!pair)
      for (const stat of report.values())
        if (stat.type === 'candidate-pair' && stat.nominated && stat.state === 'succeeded') pair = stat
    if (pair) {
      const relay = [pair.localCandidateId, pair.remoteCandidateId].some(
        (id) => report.get(id)?.candidateType === 'relay',
      )
      this.stats = {
        state: this.pc.connectionState,
        path: relay ? 'TURN relay' : 'P2P direct',
        rtt:
          typeof pair.currentRoundTripTime === 'number'
            ? Math.round(
                this.stats.rtt === null
                  ? pair.currentRoundTripTime * 1000
                  : this.stats.rtt * 0.7 + pair.currentRoundTripTime * 300,
              )
            : null,
      }
    }
  }
  close() {
    this.closed = true
    clearTimeout(this.timer)
    this.unsubscribe()
    this.pc.close()
  }
}

let relayTicket: Promise<RTCIceServer[]> | undefined
let validUntil = 0
export async function rtcConfig(mode: string, notice: (s: string) => void): Promise<RTCConfiguration> {
  const config: RTCConfiguration = { iceServers: [{ urls: 'stun:stun.cloudflare.com:3478' }] }
  if (mode === 'direct') return config
  try {
    if (!workerUrl) throw Error()
    if (!relayTicket || Date.now() > validUntil) {
      validUntil = Date.now() + 40 * 60000
      relayTicket = api('turn-credentials', window.ourPlaceHost ? { client: 'host' } : {})
        .then((v) => v.iceServers)
        .catch((e) => {
          relayTicket = undefined
          throw e
        })
    }
    return { iceServers: await relayTicket, iceTransportPolicy: mode === 'relay' ? 'relay' : 'all' }
  } catch {
    if (mode === 'relay') throw Error('Для relay нужен настроенный TURN. Проверьте Worker.')
    notice('TURN недоступен. Пробуем прямое соединение.')
    return config
  }
}
export class Peers {
  readonly link: Link
  private timer: ReturnType<typeof setInterval>
  private refresh?: ReturnType<typeof setInterval>
  static async create(o: Options, kind: Kind) {
    return new Peers(o, kind, await rtcConfig(o.mode, o.notice))
  }
  private constructor(o: Options, kind: Kind, config: RTCConfiguration) {
    this.link = new Link(kind, o, config)
    this.timer = setInterval(
      () =>
        void this.link
          .measure()
          .then(o.change)
          .catch(() => {}),
      2500,
    )
    if (o.mode !== 'direct')
      this.refresh = setInterval(
        () =>
          void rtcConfig(o.mode, o.notice)
            .then((c) => {
              if (this.link.pc.signalingState === 'closed') return
              this.link.pc.setConfiguration(c)
              this.link.pc.restartIce()
            })
            .catch(() => o.notice('Не удалось обновить TURN')),
        45 * 60000,
      )
  }
  publish(enabled: boolean) {
    this.link.publish(enabled)
  }
  close() {
    clearInterval(this.timer)
    clearInterval(this.refresh)
    this.link.close()
  }
}
