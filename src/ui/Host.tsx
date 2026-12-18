import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { onValue, push, serverTimestamp } from 'firebase/database'
import { Tv, FolderPlus, Server, MonitorPlay, Search, Play, Pause, Square, Trash2 } from 'lucide-react'
import { roomRef, workerUrl } from '../core/config'
import { errorText, expected, timecode } from '../core/model'
import type { Room } from '../core/room'
import { MediaServer } from '../host/server'
import { Viewer } from '../host/viewer'
import { chooseMode, newestHost, type Beacon, type Cast, type Title, type Command } from '../host/types'
import { Logo } from './common'
import { toggleFullscreen, unlockMedia, volumeIsFixed } from '../core/device'

function useData<T>(path: string) {
  const [data, setData] = useState<{ path: string; value: T }>()
  useEffect(() => {
    if (path) return onValue(roomRef(path), (s) => setData({ path, value: s.val() }))
  }, [path])
  return data?.path === path ? data?.value : undefined
}
export function HostDesk({ r, logout }: { r: Room; logout: () => void }) {
  useSyncExternalStore(r.subscribe, r.snapshot)
  const api = window.ourPlaceHost!
  const owner = useData<string>('hostUid')
  const [prefs, setPrefs] = useState<{ folders: string[]; autostart: boolean }>()
  const [server, setServer] = useState<MediaServer>()
  const resume = useRef<Cast | null>(null)
  const enabled = owner === r.uid && r.online
  useEffect(() => {
    if (!enabled) return
    const s = new MediaServer(r)
    setServer(s)
    void api.setup().then(setPrefs)
    void s.open(resume.current).catch((e) => r.notice(errorText(e)))
    return () => {
      resume.current = !r.online && s.state ? { ...s.state, pos: s.position } : null
      s.close()
    }
  }, [api, enabled, r])
  const manage = async (action: Promise<void>) => {
    try {
      await action
      setPrefs(await api.setup())
      await server?.scan()
    } catch (e) {
      r.notice(errorText(e))
    }
  }
  return (
    <main className="desk">
      <header className="section-head">
        <div className="brand">
          <Logo />
          OurPlace Host
        </div>
        <button onClick={logout}>Выйти из аккаунта</button>
      </header>
      {r.error && <p className="notice error">{r.error}</p>}
      {!r.online ? (
        <p>Подключаемся к Firebase…</p>
      ) : !enabled ? (
        <p className="notice">
          Доступ к хосту выключен. Добавьте UID владельца ноутбука строкой в rooms/main/hostUid в
          Firebase.
        </p>
      ) : (
        <>
          <section className="section">
            <h2>
              <Server />
              {server?.status || 'Подключаемся'}
            </h2>
            <p>
              Фильмов в библиотеке · {server?.count} · Пропущено · {server?.skipped}
            </p>
            <button className="primary" onClick={() => void manage(api.choose())}>
              <FolderPlus />
              Выбрать папку
            </button>{' '}
            <button onClick={() => void manage(Promise.resolve())}>Обновить библиотеку</button>
            <p className="muted">
              Участникам доступны названия и характеристики фильмов в этих папках. Для сканирования нужны
              FFmpeg и FFprobe.
            </p>
            {prefs?.folders.map((p, i) => (
              <div className="session-row" key={i}>
                <span className="grow">{p}</span>
                <button onClick={() => void manage(api.forget(i))}>
                  <Trash2 />
                  Убрать из библиотеки
                </button>
              </div>
            ))}
            <label className="inline">
              <input
                type="checkbox"
                checked={!!prefs?.autostart}
                onChange={(e) => void manage(api.autostart(e.target.checked))}
              />
              Запускать в трее вместе с Windows
            </label>
            <label>
              Сеть для новых подключений
              <select value={r.prefs.mode} onChange={(e) => r.pref('mode', e.target.value)}>
                <option value="direct">Прямое соединение</option>
                <option value="auto" disabled={!workerUrl}>
                  Прямое с резервным TURN
                </option>
                <option value="relay" disabled={!workerUrl}>
                  Только TURN
                </option>
              </select>
            </label>
          </section>
          <section className="section">
            <h2>
              <Tv />
              {server?.state?.title || 'Ожидаем выбора фильма'}
            </h2>
            <p>
              Откройте раздел «Просмотр» на телефоне. Окно хоста можно закрыть, программа останется в
              трее.
            </p>
            {server?.state && (
              <p>
                {timecode(server.position)} / {timecode(server.state.duration)} ·{' '}
                {server.state.paused ? 'Пауза' : 'Воспроизведение'} · {server.state.mode}
              </p>
            )}
            {server &&
              [...server.viewers.values()].map((w) => (
                <p key={w.uid}>
                  {r.uid === w.uid ? 'Моё устройство' : 'Партнёр'} · {w.status} · {w.rtt} мс ·{' '}
                  {w.transfer.throughput.toFixed(1)} Мбит/с · запас{' '}
                  {w.transfer.remote?.ahead.toFixed(1) || 0} c
                </p>
              ))}
          </section>
        </>
      )}
    </main>
  )
}
export function RemoteLibrary({
  r,
  visible,
  hideLocal,
}: {
  r: Room
  visible: boolean
  hideLocal: (v: boolean) => void
}) {
  const nodes = useData<Record<string, Beacon>>('mediaHost') || {}
  const hid = newestHost(nodes, r.now())
  const owner = useData<string>('hostUid')
  const control = owner === r.uid
  const items = useData<Record<string, Title>>(hid ? 'catalog/' + hid : '')
  const state = useData<Cast>(hid ? 'cast/' + hid : '')
  const history = useData<Record<string, { pos: number }>>('hostHistory')
  const [search, setSearch] = useState(''),
    [selected, select] = useState(''),
    [audio, setAudio] = useState(-1),
    [sub, setSub] = useState(-1000),
    [solo, setSolo] = useState(false),
    [convert, setConvert] = useState(false)
  const [watch, setWatch] = useState(''),
    [viewer, setViewer] = useState<Viewer>(),
    [seek, setSeek] = useState<number>()
  const video = useRef<HTMLVideoElement>(null)
  const canPlay = !!state && r.primary && watch === state.id
  useEffect(() => {
    hideLocal(!!state)
  }, [hideLocal, state])
  useEffect(() => {
    if (!canPlay || !state || !video.current) return
    const v = new Viewer(r, video.current, hid, state)
    setViewer(v)
    v.start()
    return () => {
      v.close()
      setViewer(undefined)
    }
  }, [hid, state?.id, canPlay, r])
  useEffect(() => {
    if (viewer && state) viewer.state = state
  }, [viewer, state])
  const command = async (cmd: Command) => {
    if (!hid || !control || !r.online) return
    try {
      await push(roomRef('controls/' + hid), { ...cmd, session: state?.id || '', at: serverTimestamp() })
    } catch (e) {
      r.notice(errorText(e))
    }
  }
  const movie = items?.[selected]
  const choose = (file: Title) => {
    select(file.id)
    setAudio(file.audio?.[0]?.index ?? -1)
    setSub(-1000)
    setConvert(false)
  }
  const start = (position: number) => {
    if (movie)
      void command({
        action: 'open',
        file: movie.id,
        audio,
        sub,
        solo,
        position,
        mode: convert ? 'encode' : chooseMode(movie, audio),
      })
  }
  if (!hid)
    return visible && owner ? (
      <p className="host-off">
        <Server size={15} /> Домашний хост не в сети
      </p>
    ) : null
  return (
    <section className="host-library" hidden={!visible}>
      <div className="section-head">
        <h2>
          <Server /> Домашний хост
        </h2>
        <small>
          <span className="dot on" /> В сети · {Object.keys(items || {}).length}
        </small>
      </div>
      {state && (
        <section className="cast">
          <div className="picture">
            <video
              aria-label="Фильм с ноутбука"
              ref={video}
              playsInline
              onError={() => {
                if (video.current?.getAttribute('src'))
                  r.notice('Кодек недоступен. Попробуйте режим преобразования H.264.')
              }}
            />
            {!canPlay && (
              <div className="screen-empty">
                <MonitorPlay />
                <h2>{state.title}</h2>
                <button
                  className="primary"
                  onClick={async () => {
                    unlockMedia(video.current)
                    if (!r.primary) await r.take('playAt')
                    setWatch(state.id)
                  }}
                >
                  Смотреть на этом устройстве
                </button>
              </div>
            )}
            {viewer?.blocked && (
              <button
                className="unlock primary"
                onClick={() => {
                  unlockMedia(video.current)
                  viewer.play()
                }}
              >
                Включить воспроизведение
              </button>
            )}
          </div>
          <div className="controls">
            {control && (
              <button
                className="icon"
                aria-label={state.auto || !state.paused ? 'Приостановить хост' : 'Продолжить с хоста'}
                onClick={() => void command({ action: state.auto || !state.paused ? 'pause' : 'play' })}
              >
                {state.auto || !state.paused ? <Pause /> : <Play />}
              </button>
            )}
            <span>{timecode(seek ?? expected(state, r.now()))}</span>
            <input
              type="range"
              aria-label="Позиция на хосте"
              min={0}
              max={state.duration}
              disabled={!control}
              value={seek ?? expected(state, r.now())}
              onChange={(e) => setSeek(+e.target.value)}
              onPointerUp={(e) => {
                void command({ action: 'seek', position: +e.currentTarget.value })
                setSeek(undefined)
              }}
              onKeyUp={(e) => {
                void command({ action: 'seek', position: +e.currentTarget.value })
                setSeek(undefined)
              }}
            />
            <span>{timecode(state.duration)}</span>
            {control && (
              <button
                className="icon"
                aria-label="Остановить хост"
                onClick={() => void command({ action: 'stop' })}
              >
                <Square />
              </button>
            )}
          </div>
          <h3>{state.title}</h3>
          <p className="metrics" data-testid="cast-status">
            {viewer?.message || 'Пульт'} · {state.mode} · {viewer?.wire?.status} ·{' '}
            {(viewer?.wire?.transfer.buffer || 0).toFixed(1)} с ·{' '}
            {(viewer?.wire?.transfer.throughput || 0).toFixed(1)} Мбит/с
          </p>
          {canPlay && (
            <div className="option-line">
              {volumeIsFixed() ? (
                <span className="inline muted">Громкость кнопками телефона</span>
              ) : (
                <label className="inline">
                  Звук фильма
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step=".01"
                    value={r.prefs.film}
                    onChange={(e) => r.pref('film', +e.target.value)}
                  />
                </label>
              )}
              <button
                onClick={() => {
                  const v = video.current
                  void toggleFullscreen(v?.parentElement ?? null, v).catch((e) =>
                    r.notice(errorText(e)),
                  )
                }}
              >
                На весь экран
              </button>
              <button onClick={() => setWatch('')}>Отключить плеер</button>
            </div>
          )}
        </section>
      )}
      {control && movie && (
        <div className="section">
          <h3>{movie.title}</h3>
          <p>
            {movie.width} × {movie.height} · {movie.codec} · {(movie.size / 1e9).toFixed(2)} ГБ
          </p>
          <div className="two-col">
            <label>
              Аудиодорожка
              <select value={audio} onChange={(e) => setAudio(+e.target.value)}>
                {movie.audio?.map((a) => (
                  <option value={a.index} key={a.index}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Субтитры
              <select value={sub} onChange={(e) => setSub(+e.target.value)}>
                <option value={-1000}>Без субтитров</option>
                {movie.subs?.map((a) => (
                  <option value={a.index} key={a.index}>
                    {a.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline">
              <input type="checkbox" checked={convert} onChange={(e) => setConvert(e.target.checked)} />
              Преобразовать в H.264
            </label>
            <label className="inline">
              <input type="checkbox" checked={solo} onChange={(e) => setSolo(e.target.checked)} />
              Начать без партнёра
            </label>
          </div>
          <div className="option-line">
            <button className="primary" disabled={!!r.movie} onClick={() => start(0)}>
              Запустить с ноутбука
            </button>
            {state?.file === movie.id ? (
              <button onClick={() => start(expected(state, r.now()))}>Применить с текущего места</button>
            ) : (
              history?.[movie.id] && (
                <button onClick={() => start(history[movie.id].pos)}>
                  Продолжить · {timecode(history[movie.id].pos)}
                </button>
              )
            )}
          </div>
          {r.movie && <p>Сначала закройте текущий локальный фильм.</p>}
        </div>
      )}
      <label className="library-search">
        <Search />
        <input
          placeholder="Поиск по библиотеке"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </label>
      <div className="bookcase">
        {Object.values(items || {})
          .filter((f) => f.title.toLowerCase().includes(search.toLowerCase()))
          .map((file) => (
            <button
              disabled={!control}
              className={'cover ' + (file === movie ? 'picked' : '')}
              style={{ '--hue': (parseInt(file.id.slice(0, 4), 16) % 110) + 235 } as React.CSSProperties}
              key={file.id}
              onClick={() => choose(file)}
            >
              <MonitorPlay />
              <strong>{file.title}</strong>
              <small>
                {timecode(file.duration)} · {file.height}p
              </small>
            </button>
          ))}
      </div>
    </section>
  )
}
