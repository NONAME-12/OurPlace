import { onValue, set, remove, onDisconnect, type Unsubscribe } from 'firebase/database'
import { roomRef } from '../core/config'
import { rtcConfig } from '../core/peer'
import type { Room } from '../core/room'
import type { Cast } from './types'
import { Transfer, type Transport } from '../media/transfer'

export type Seat = { sid: string; nonce: string; id: string; at: number }
export class Wire {
  pc?: RTCPeerConnection
  transfer: Transfer
  transport: Transport
  status = 'Согласование'
  rtt = 0
  onSubtitles?: (text: string) => void
  onLost?: () => void
  onRefill?: (position: number) => void
  private handles: Unsubscribe[] = []
  private timer?: ReturnType<typeof setInterval>
  private closed = false
  private captions = ''
  private watch?: ReturnType<typeof setTimeout>
  private wire: string
  private channel?: RTCDataChannel
  constructor(
    private r: Room,
    readonly hid: string,
    readonly uid: string,
    readonly seat: Seat,
    readonly host: boolean,
    video: HTMLVideoElement,
    private fail: (s: string) => void,
  ) {
    this.wire = 'hostWire/' + hid + '/' + uid + '/' + seat.nonce
    this.transport = {
      dc: null,
      uid: host ? 'host' : 'viewer',
      movie: { host: 'host', shared: false },
      clock: null,
      maxMessage: 16384,
      prefs: host ? { ...r.prefs, cap: Math.min(40, r.prefs.cap || 40) } : r.prefs,
      flags: r.flags,
      get voice() {
        return r.voice
      },
    }
    this.transfer = new Transfer(
      this.transport,
      video,
      fail,
      () => {},
      (position) => this.onRefill?.(position),
    )
  }
  update(c: Cast) {
    this.transport.clock = c
    this.transfer.bind(c.id, c.gen, c.pos)
  }
  private async describe() {
    const pc = this.pc!
    await pc.setLocalDescription()
    if (pc.iceGatheringState !== 'complete')
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(t)
          pc.onicegatheringstatechange = null
          resolve()
        }
        const t = setTimeout(done, 4500)
        pc.onicegatheringstatechange = () => {
          if (pc.iceGatheringState === 'complete') done()
        }
      })
    if (!this.closed)
      await set(roomRef(this.wire + (this.host ? '/offer' : '/answer')), pc.localDescription!.sdp)
  }
  async start() {
    const config = await rtcConfig(this.r.prefs.mode, this.fail)
    if (this.closed) return
    const pc = (this.pc = new RTCPeerConnection(config))
    this.watch = setTimeout(() => {
      if (!this.closed && this.channel?.readyState !== 'open') this.onLost?.()
    }, 25000)
    pc.onconnectionstatechange = () => {
      if (this.closed) return
      if (pc.connectionState === 'failed') this.onLost?.()
      if (pc.connectionState === 'disconnected') this.status = 'Связь прервана'
    }
    const attach = (dc: RTCDataChannel) => {
      if (this.closed || dc.label !== 'ourplace-host-v2') {
        dc.close()
        return
      }
      this.channel = dc
      dc.binaryType = 'arraybuffer'
      dc.onopen = () => {
        if (this.closed) return
        this.transport.dc = dc
        this.transport.maxMessage = pc.sctp?.maxMessageSize || 16384
        this.status = 'WebRTC'
        this.r.changed()
      }
      dc.onclose = () => {
        if (!this.closed) {
          this.transport.dc = null
          this.onLost?.()
        }
      }
      dc.addEventListener('message', ({ data }) => {
        if (!this.host && typeof data === 'string' && data.startsWith('vtt:')) {
          if (data === 'vtt:end') {
            this.onSubtitles?.(this.captions)
            this.captions = ''
          } else if (this.captions.length + data.length < 2200000) this.captions += data.slice(4)
        }
      })
      if (dc.readyState === 'open') dc.onopen?.(new Event('open'))
    }
    await onDisconnect(roomRef(this.wire)).remove()
    if (this.closed) return
    let received = false
    this.handles.push(
      onValue(
        roomRef(this.wire + (this.host ? '/answer' : '/offer')),
        (s) => {
          if (!s.exists() || received || this.closed) return
          received = true
          void pc
            .setRemoteDescription({ type: this.host ? 'answer' : 'offer', sdp: s.val() })
            .then(async () => {
              if (!this.host && !this.closed) await this.describe()
              if (this.host) await remove(roomRef(this.wire))
            })
            .catch(() => {
              if (!this.closed) this.onLost?.()
            })
        },
        () => this.fail('Нет доступа к сигналам хоста'),
      ),
    )
    if (this.host) {
      attach(pc.createDataChannel('ourplace-host-v2', { ordered: true }))
      await this.describe()
    } else pc.ondatachannel = (e) => attach(e.channel)
    if (this.closed) return
    this.timer = setInterval(() => void this.measure().catch(() => {}), 3000)
  }
  private async measure() {
    const report = await this.pc?.getStats()
    if (!report) return
    for (const stat of report.values())
      if (stat.type === 'transport' && stat.selectedCandidatePairId) {
        const pair = report.get(stat.selectedCandidatePairId)
        if (pair) {
          this.rtt = Math.round((pair.currentRoundTripTime || 0) * 1000)
          this.status = [pair.localCandidateId, pair.remoteCandidateId].some(
            (id) => report.get(id)?.candidateType === 'relay',
          )
            ? 'TURN relay'
            : 'P2P direct'
        }
      }
  }
  async captionsToViewer(text: string) {
    const dc = this.channel!
    for (let i = 0; i < text.length; i += 1500) {
      while (!this.closed && dc.readyState === 'open' && dc.bufferedAmount > 256 * 1024)
        await new Promise((resolve) => setTimeout(resolve, 80))
      if (this.closed || dc.readyState !== 'open') return
      dc.send('vtt:' + text.slice(i, i + 1500))
    }
    if (!this.closed && dc.readyState === 'open') dc.send('vtt:end')
  }
  close() {
    this.closed = true
    clearInterval(this.timer)
    clearTimeout(this.watch)
    this.handles.forEach((h) => h())
    this.transfer.close()
    this.transfer.source?.close()
    this.pc?.close()
    void remove(roomRef(this.wire)).catch(() => {})
  }
}
