import { native, subscribed } from '../core/native'
import { WidgetPanel } from './WidgetPanel'
import { eventNames } from './Indicators'
import { useEffect, useState } from 'react'
import { set } from 'firebase/database'
import { Bell, Check, Copy, Headphones, LogOut, Radio, SlidersHorizontal, UserRound } from 'lucide-react'
import { appName, roomRef, workerUrl } from '../core/config'
import { pushAvailable, subscribe, unsubscribe } from '../core/push'
import { errorText } from '../core/model'
import type { Room } from '../core/room'
import type { Cinema } from '../media/cinema'
import { mse } from '../media/mse'
import { volumeIsFixed } from '../core/device'
export function Settings({ r, engine, logout }: { r: Room; engine: Cinema | null; logout: () => void }) {
  const [name, setName] = useState(r.me.name),
    [avatar, setAvatar] = useState(r.me.avatar),
    [devices, setDevices] = useState<MediaDeviceInfo[]>([]),
    [sub, setSub] = useState(subscribed),
    [ok, setOk] = useState('')
  useEffect(() => {
    const refresh = () => {
      void navigator.mediaDevices
        ?.enumerateDevices()
        .then(setDevices)
        .catch(() => {})
    }
    refresh()
    navigator.mediaDevices?.addEventListener('devicechange', refresh)
    return () => navigator.mediaDevices?.removeEventListener('devicechange', refresh)
  }, [])
  useEffect(() => {
    if (!native && 'serviceWorker' in navigator)
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) => reg?.pushManager?.getSubscription())
        .then((s) => setSub(!!s))
        .catch(() => {})
  }, [])
  const [copied, setCopied] = useState(false)
  const report = () => ({
    app: appName,
    browser:
      navigator.userAgent.match(/(?:Chrome|Firefox|Version|Edg)\/[\d.]+/g)?.join(' ') || 'unknown',
    secure: isSecureContext,
    mse: mse()?.managed ? 'managed' : !!mse(),
    mic: !!navigator.mediaDevices?.getUserMedia,
    screen: !!navigator.mediaDevices?.getDisplayMedia,
    online: r.online,
    controller: r.primary,
    film: r.peers?.link.stats || null,
    call: r.voice?.link.stats || null,
    callIce: r.voice?.link.pc.iceConnectionState ?? null,
    filmIce: r.peers?.link.pc.iceConnectionState ?? null,
    filmChannel: r.dc?.readyState ?? null,
    mediaErrorCode: engine?.video.error?.code ?? null,
    queueBytes: r.dc?.bufferedAmount ?? null,
    bufferSeconds: engine?.elapsedBuffer ?? null,
    clockDriftSeconds: engine?.drift ?? null,
    throughputMbps: engine?.transfer.throughput ?? null,
    segmentMbps: engine?.transfer.segmentBitrate ?? null,
    droppedFrames: engine?.video.getVideoPlaybackQuality?.().droppedVideoFrames ?? null,
  })
  const save = async () => {
    try {
      await set(roomRef('profiles/' + r.uid), {
        ...r.me,
        name: name.trim(),
        avatar,
        dnd: !!r.profiles[r.uid]?.dnd,
      })
      setOk('Профиль сохранен')
    } catch (e) {
      r.notice(errorText(e))
    }
  }
  const changeDevice = async (key: 'input' | 'camera' | 'output', id: string) => {
    if (key === 'output') {
      r.pref(key, id)
      return
    }
    const kind = key === 'input' ? 'audio' : 'video',
      local = r.streams.local
    const old = local.getTracks().find((t) => t.kind === kind)
    if (old) {
      const constraint = id ? { deviceId: { exact: id } } : true
      const stream = await navigator.mediaDevices.getUserMedia(
        key === 'input' ? { audio: constraint } : { video: constraint },
      )
      const next = stream.getTracks()[0]
      if (!r.flags.joined || !local.getTracks().includes(old)) {
        next.stop()
        return
      }
      next.enabled = old.enabled
      old.onended = null
      local.removeTrack(old)
      old.stop()
      local.addTrack(next)
      next.onended = () => {
        local.removeTrack(next)
        r.flags[key === 'input' ? 'mic' : 'cam'] = false
        r.publishFlags()
        r.voice?.publish(r.flags.joined && !!r.remote?.joined)
      }
      r.voice?.publish(r.flags.joined && !!r.remote?.joined)
    }
    r.pref(key, id)
  }
  return (
    <>
      <h1>Настройки</h1>
      <a className="btn" href="#/devices">
        Устройства и статус
      </a>
      <section className="section">
        <h2>
          <UserRound />
          Ваш профиль
        </h2>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void save()
          }}
          className="two-col"
        >
          <label>
            Имя в комнате
            <input required maxLength={48} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            Аватар
            <select value={avatar} onChange={(e) => setAvatar(e.target.value)}>
              {Object.entries({ star: 'Звезды', moon: 'Луна', leaf: 'Лист', sun: 'Солнце' }).map(
                ([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ),
              )}
            </select>
          </label>
          <button>
            <Check size={15} />
            Сохранить профиль
          </button>
        </form>
        {ok && <p role="status">{ok}</p>}
      </section>
      <section className="section">
        <h2>
          <Headphones />
          Звук и устройства
        </h2>
        <div className="two-col">
          {(
            [
              ['input', 'audioinput', 'Микрофон'],
              ['camera', 'videoinput', 'Камера'],
              ['output', 'audiooutput', 'Выход звука'],
            ] as const
          ).map(([key, kind, title]) => (
            <label key={key}>
              {title}
              <select
                disabled={key === 'output' && !('setSinkId' in HTMLMediaElement.prototype)}
                value={r.prefs[key]}
                onChange={(e) =>
                  void changeDevice(key, e.target.value).catch((e) => r.notice(errorText(e)))
                }
              >
                <option value="">Системное устройство</option>
                {devices
                  .filter((d) => d.kind === kind && d.deviceId)
                  .map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || title + ' ' + (i + 1)}
                    </option>
                  ))}
              </select>
            </label>
          ))}
          {volumeIsFixed() ? (
            <p className="muted">На iPhone громкость партнёра меняется кнопками телефона.</p>
          ) : (
            <label>
              Громкость партнера · {Math.round(r.prefs.voice * 100)}%
              <input
                type="range"
                min="0"
                max="1"
                step=".01"
                value={r.prefs.voice}
                onChange={(e) => r.pref('voice', +e.target.value)}
              />
            </label>
          )}
        </div>
      </section>
      <section className="section">
        <h2>
          <SlidersHorizontal />
          Кинотеатр и оформление
        </h2>
        <div className="two-col">
          <label>
            Стартовый буфер, сек
            <input
              type="number"
              min="5"
              max="30"
              value={r.prefs.buffer}
              onChange={(e) => r.pref('buffer', Math.min(30, Math.max(5, +e.target.value)))}
            />
          </label>
          <label>
            Запас видео
            <select value={r.prefs.target} onChange={(e) => r.pref('target', +e.target.value)}>
              <option value="60">Обычная сеть · 60 с</option>
              <option value="120">Нестабильная сеть · 120 с</option>
            </select>
          </label>
          <label>
            Сохранять позади, сек
            <select value={r.prefs.behind} onChange={(e) => r.pref('behind', +e.target.value)}>
              {[15, 20, 25, 30].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label>
            Ограничение отправки
            <select value={r.prefs.cap} onChange={(e) => r.pref('cap', +e.target.value)}>
              {[0, 2, 5, 10, 20, 40, 80].map((n) => (
                <option key={n} value={n}>
                  {n ? n + ' Мбит/с' : 'Без ограничения'}
                </option>
              ))}
            </select>
          </label>
          <label>
            Маршрут WebRTC
            <select value={r.prefs.mode} onChange={(e) => r.pref('mode', e.target.value)}>
              <option value="direct">Прямое соединение</option>
              <option disabled={!workerUrl} value="auto">
                Прямое + резервный TURN
              </option>
              <option disabled={!workerUrl} value="relay">
                Проверка TURN · только relay
              </option>
            </select>
          </label>
          <label>
            Тема
            <select value={r.prefs.theme} onChange={(e) => r.pref('theme', e.target.value)}>
              <option value="night">Лунная ночь</option>
              <option value="plum">Сливовый вечер</option>
            </select>
          </label>
          <label>
            Часовой пояс планов
            <select value={r.prefs.timezone} onChange={(e) => r.pref('timezone', e.target.value)}>
              {Array.from(new Set([r.prefs.timezone, 'UTC', ...Intl.supportedValuesOf('timeZone')])).map(
                (z) => (
                  <option key={z}>{z}</option>
                ),
              )}
            </select>
          </label>
        </div>
        <label className="inline">
          <input
            type="checkbox"
            checked={r.prefs.history}
            onChange={(e) => r.pref('history', e.target.checked)}
          />
          Сохранять историю моих сеансов
        </label>
      </section>
      <section className="section">
        <h2>
          <Bell />
          Приглашения и уведомления
        </h2>
        <label className="inline">
          <input
            type="checkbox"
            checked={r.me.dnd}
            onChange={(e) =>
              void r
                .setStatus(e.target.checked ? 'dnd' : 'free', '', 0)
                .catch((e) => r.notice(errorText(e)))
            }
          />
          Не беспокоить
        </label>
        <label className="inline">
          <input
            type="checkbox"
            checked={r.prefs.sound}
            onChange={(e) => r.pref('sound', e.target.checked)}
          />
          Звук приглашения в открытой комнате
        </label>
        <div className="two-col">
          {Object.entries(eventNames).map(([id, label]) => (
            <label key={id} className="inline">
              <input
                type="checkbox"
                checked={r.prefs.events[id] !== false}
                onChange={(e) => r.pref('events', { ...r.prefs.events, [id]: e.target.checked })}
              />
              {label}
            </label>
          ))}
        </div>
        <p>
          {sub
            ? 'Это устройство подписано.'
            : pushAvailable()
              ? 'Фоновые приглашения доступны после разрешения.'
              : 'Фоновые приглашения недоступны. Нужны HTTPS, Worker и VAPID.'}
        </p>
        <button
          disabled={!sub && !pushAvailable()}
          onClick={async () => {
            try {
              if (sub) await unsubscribe()
              else await subscribe(r.prefs.events)
              setSub(!sub)
            } catch (e) {
              r.notice(errorText(e))
            }
          }}
        >
          {sub ? 'Отключить уведомления' : 'Включить уведомления'}
        </button>
        <p className="muted">
          На iPhone откройте сайт в Safari и выберите «Поделиться → На экран Домой».
        </p>
      </section>
      <WidgetPanel r={r} />
      <section className="section">
        <div className="section-head">
          <h2>
            <Radio />
            Диагностика
          </h2>
          <button
            className="text-btn"
            onClick={() =>
              void navigator.clipboard
                .writeText(JSON.stringify(report(), null, 2))
                .then(() => setCopied(true))
                .catch((e) => r.notice(errorText(e)))
            }
          >
            <Copy size={15} />
            {copied ? 'Скопировано' : 'Копировать отчет'}
          </button>
        </div>
        <dl className="stats">
          {Object.entries({
            Видеопоток: mse()?.managed
              ? 'ManagedMediaSource (iPhone)'
              : mse()
                ? 'MediaSource'
                : 'недоступен',
            Звонок: r.voice?.link.stats.state || 'нет связи',
            'Маршрут звонка': r.voice?.link.stats.path || '—',
            'Канал фильма': r.peers?.link.stats.state || 'нет связи',
            Маршрут: r.peers?.link.stats.path || '—',
            RTT: r.peers?.link.stats.rtt != null ? r.peers.link.stats.rtt + ' мс' : '—',
            'Статус ICE': r.peers?.link.pc.iceConnectionState || '—',
            'Битрейт фильма': engine?.transfer.segmentBitrate
              ? engine.transfer.segmentBitrate.toFixed(2) + ' Мбит/с'
              : '—',
            Передача: engine ? engine.transfer.throughput.toFixed(2) + ' Мбит/с' : '—',
            'Буфер зрителя': (engine?.elapsedBuffer || 0).toFixed(1) + ' с',
            'Отклонение от часов': (engine?.drift || 0).toFixed(2) + ' с',
            Очередь: Math.round((r.dc?.bufferedAmount || 0) / 1024) + ' КиБ',
            'Потери декодера': engine?.video.getVideoPlaybackQuality?.().droppedVideoFrames ?? '—',
          }).map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <button disabled={!r.canUse || !r.remote} onClick={() => r.reconnect()}>
          Переподключить WebRTC
        </button>
      </section>
      <button onClick={logout}>
        <LogOut size={16} />
        Выйти из аккаунта
      </button>
    </>
  )
}
