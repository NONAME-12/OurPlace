import { useEffect, useRef, useState } from 'react'
import {
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  MonitorUp,
  Phone,
  PhoneOff,
  Video,
  VideoOff,
} from 'lucide-react'
import type { Room } from '../core/room'
import { errorText } from '../core/model'
import { Avatar } from './common'
export function Stream({
  stream,
  muted = false,
  volume = 1,
  sink = '',
  label,
}: {
  stream?: MediaStream
  muted?: boolean
  volume?: number
  sink?: string
  label: string
}) {
  const ref = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.srcObject = stream || null
    return () => {
      el.srcObject = null
    }
  }, [stream])
  useEffect(() => {
    const el = ref.current!
    el.volume = volume
    if ('setSinkId' in el) void el.setSinkId(sink).catch(() => {})
  }, [volume, sink])
  return <video ref={ref} aria-label={label} autoPlay playsInline muted={muted} />
}
function Level({ r }: { r: Room }) {
  const [level, setLevel] = useState(0)
  useEffect(() => {
    if (!r.flags.mic || !r.streams.local.getAudioTracks().length) return
    const ctx = new AudioContext(),
      analyser = ctx.createAnalyser()
    const source = ctx.createMediaStreamSource(r.streams.local)
    source.connect(analyser)
    analyser.fftSize = 256
    const a = new Uint8Array(256)
    let lastVoice = 0
    const timer = setInterval(() => {
      analyser.getByteTimeDomainData(a)
      let sum = 0
      for (const n of a) sum += ((n - 128) / 128) ** 2
      const level = Math.min(1, Math.sqrt(sum / a.length) * 4)
      setLevel(level)
      if (level > 0.14) lastVoice = Date.now()
      const speaking = Date.now() - lastVoice < 800
      if (r.flags.speaking !== speaking) {
        r.flags.speaking = speaking
        r.publishFlags()
      }
    }, 150)
    return () => {
      clearInterval(timer)
      if (r.flags.speaking) {
        r.flags.speaking = false
        r.publishFlags()
      }
      source.disconnect()
      void ctx.close()
    }
  }, [r, r.flags.mic])
  return (
    <span className="level" aria-label="Уровень микрофона">
      {[0, 1, 2, 3, 4].map((n) => (
        <i
          key={n}
          style={{ opacity: r.flags.mic && level > (n + 0.1) / 5 ? 1 : 0.18, height: 5 + n * 2 }}
        />
      ))}
    </span>
  )
}
export function CallBar({ r }: { r: Room }) {
  const [busy, setBusy] = useState(false)
  const toggle = async (k: 'mic' | 'cam' | 'screen') => {
    setBusy(true)
    try {
      await r.toggle(k)
    } catch (e) {
      r.notice(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <footer className="callbar">
      <div className="call-state">
        <span className={'dot ' + (r.flags.joined ? 'on' : '')} />
        <div>
          <strong>{r.flags.joined ? 'Вы в комнате' : 'Общая комната'}</strong>
          <small>
            {r.flags.joined
              ? r.remote?.joined
                ? r.voice?.link.stats.state === 'connected'
                  ? r.remote?.speaking
                    ? 'Партнёр говорит'
                    : 'Голос подключён'
                  : 'Подключение…'
                : 'Ожидаем партнера'
              : 'Устройства выключены'}
          </small>
        </div>
        <Level r={r} />
      </div>
      <div className="call-actions">
        {(
          [
            ['mic', 'Микрофон', r.flags.mic ? Mic : MicOff],
            ['cam', 'Камера', r.flags.cam ? Video : VideoOff],
            ['screen', 'Экран', MonitorUp],
          ] as const
        ).map(([k, title, Icon]) => (
          <button
            className={r.flags[k] ? 'active' : ''}
            aria-pressed={r.flags[k]}
            key={k}
            disabled={!r.voiceHere || busy}
            title={title}
            aria-label={title}
            onClick={() => void toggle(k)}
          >
            <Icon />
            <span>{title}</span>
          </button>
        ))}
        <button
          aria-pressed={r.deafen}
          title="Звук партнера"
          aria-label="Наушники"
          onClick={() => {
            r.deafen = !r.deafen
            r.changed()
          }}
        >
          {r.deafen ? <HeadphoneOff /> : <Headphones />}
          <span>Наушники</span>
        </button>
        <button
          className={r.flags.joined ? 'hangup' : 'join'}
          disabled={!r.canUse}
          aria-label={r.flags.joined ? 'Завершить звонок' : 'Войти в комнату'}
          title={r.flags.joined ? 'Завершить звонок' : 'Войти в комнату'}
          onClick={() => {
            if (r.flags.joined) r.leave()
            else r.join()
          }}
        >
          {r.flags.joined ? <PhoneOff /> : <Phone />}
          <span>{r.flags.joined ? 'Выйти' : !r.voiceHere ? 'Голос сюда' : 'Войти в комнату'}</span>
        </button>
      </div>
    </footer>
  )
}
export function Cameras({ r }: { r: Room }) {
  return (
    <div className="cameras">
      {[true, false].map((self) => {
        const who = self ? r.me : r.other,
          show = self ? r.flags.cam : r.flags.joined && r.remote?.cam
        return (
          <div key={String(self)} className="camera-tile">
            {show ? (
              <Stream
                stream={self ? r.streams.local : r.voice?.link.remoteStreams.local}
                label={'Камера ' + who.name}
                muted
              />
            ) : (
              <Avatar person={who} />
            )}
            <span>{self ? 'Вы' : who.name}</span>
          </div>
        )
      })}
    </div>
  )
}
export function RemoteAudio({ r }: { r: Room }) {
  return (
    <div hidden>
      {r.flags.joined && r.remote?.joined && (
        <>
          <Stream
            stream={r.voice?.link.remoteStreams.local}
            muted={r.deafen}
            volume={r.prefs.voice}
            sink={r.prefs.output}
            label="Звук партнера"
          />
          <Stream
            stream={r.voice?.link.remoteStreams.screen}
            muted={r.deafen || !r.remote.screenAudio}
            volume={r.prefs.voice}
            sink={r.prefs.output}
            label="Звук экрана"
          />
        </>
      )}
    </div>
  )
}
