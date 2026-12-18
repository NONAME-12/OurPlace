import { useEffect, useRef, useState } from 'react'
import {
  Captions,
  Clapperboard,
  FileVideo,
  FolderOpen,
  Link2,
  Maximize,
  MonitorUp,
  Pause,
  Play,
  Radio,
  Theater,
  Volume2,
  SquarePlay as YoutubeIcon,
} from 'lucide-react'
import { useLocation } from 'react-router-dom'
import type { Room } from '../core/room'
import { errorText, timecode } from '../core/model'
import { Cinema } from '../media/cinema'
import { toggleFullscreen, unlockMedia, volumeIsFixed } from '../core/device'
import { Modal } from './common'
import { HistoryList, Library } from './Library'
export function TheaterRoom({
  r,
  visible,
  onEngine,
}: {
  r: Room
  visible: boolean
  onEngine: (c: Cinema | null) => void
}) {
  const video = useRef<HTMLVideoElement>(null),
    yt = useRef<HTMLDivElement>(null),
    frame = useRef<HTMLDivElement>(null),
    picker = useRef<HTMLInputElement>(null),
    subs = useRef<HTMLInputElement>(null)
  const [engine, setEngine] = useState<Cinema | null>(null),
    [dialog, setDialog] = useState<'url' | 'youtube' | null>(null),
    [url, setUrl] = useState(''),
    [tab, setTab] = useState('films'),
    [dim, setDim] = useState(false),
    [drag, setDrag] = useState(false),
    [subUrl, setSubUrl] = useState(''),
    [busy, setBusy] = useState(false),
    [seek, setSeek] = useState<number | null>(null)
  const current = useLocation(),
    params = new URLSearchParams(current.search),
    resume = params.get('resume'),
    resumeAt = Number(params.get('at') || 0)
  useEffect(() => {
    const c = new Cinema(r, video.current!, yt.current!)
    setEngine(c)
    onEngine(c)
    return () => {
      onEngine(null)
      c.close()
    }
  }, [r, onEngine])
  useEffect(() => {
    if (visible && dim) document.body.classList.add('dim')
    else document.body.classList.remove('dim')
    return () => document.body.classList.remove('dim')
  }, [dim, visible])
  useEffect(
    () => () => {
      if (subUrl) URL.revokeObjectURL(subUrl)
    },
    [subUrl],
  )
  useEffect(() => {
    if (!video.current || !('setSinkId' in video.current)) return
    void video.current
      .setSinkId(r.prefs.output)
      .catch(() => r.notice('Выбранный выход звука недоступен'))
  }, [r, r.prefs.output])
  useEffect(() => {
    if (!r.movie?.id) setSubUrl('')
  }, [r.movie?.id])
  const open = async (kind: 'file' | 'url' | 'youtube', v: File | string) => {
    setBusy(true)
    try {
      await engine?.select(kind, v)
      setDialog(null)
      setUrl('')
      setSubUrl('')
    } catch (e) {
      r.notice(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  const control = (a: string, v = 0) => {
    void engine?.control(a, v).catch((e) => r.notice(errorText(e)))
  }
  const m = r.movie,
    active = !!m,
    allowed = !!r.primary && (engine?.host || m?.shared),
    clock = r.clock?.id === m?.id ? r.clock : null
  const manifest = engine?.transfer.manifest,
    remote = engine?.transfer.remote
  const received = (engine?.host ? remote?.bytes : engine?.transfer.received) || 0
  const canSelect = !!r.primary && !busy && (!m || engine?.host || !r.sessions[m.host]?.[m.sid])
  const attachSubs = async (file: File) => {
    if (file.size > 2 * 1024 * 1024) throw Error('Файл субтитров больше 2 МиБ')
    let text = await file.text()
    if (/\.srt$/i.test(file.name))
      text = 'WEBVTT\n\n' + text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2')
    if (!text.trimStart().startsWith('WEBVTT')) throw Error('Выберите WebVTT или SRT')
    setSubUrl(URL.createObjectURL(new Blob([text], { type: 'text/vtt' })))
  }
  return (
    <section hidden={!visible} className="cinema">
      <div className="page-title">
        <div>
          <p className="eyebrow">
            <Clapperboard size={14} /> Совместный просмотр
          </p>
          <h1>Просмотр</h1>
        </div>
        <button
          className="icon"
          title="Приглушить интерфейс"
          aria-pressed={dim}
          onClick={() => setDim(!dim)}
        >
          <Theater />
        </button>
      </div>
      {resume && (
        <p className="notice">
          Чтобы продолжить «{resume}», выберите его источник. Последняя позиция {timecode(resumeAt)}.{' '}
          {engine?.host && <button onClick={() => control('seek', resumeAt)}>Перейти к позиции</button>}
        </p>
      )}
      <div
        className={'player ' + (drag ? 'drag' : '')}
        ref={frame}
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          const f = e.dataTransfer.files[0]
          if (f) void open('file', f)
        }}
      >
        <div className="picture">
          <video ref={video} aria-label="Фильм" playsInline hidden={!active || m.kind === 'youtube'}>
            {subUrl && (
              <track key={subUrl} kind="subtitles" src={subUrl} srcLang="ru" label="Субтитры" default />
            )}
          </video>
          <div ref={yt} className="youtube" hidden={!active || m.kind !== 'youtube'} />
          {(!active || (!engine?.host && !engine?.consent)) && (
            <div className="screen-empty">
              <Clapperboard />
              <h2>{active ? m.title : 'Что посмотрим?'}</h2>
              <p>
                {active
                  ? 'Партнер открыл сеанс совместного просмотра.'
                  : 'Откройте видеофайл или добавьте ссылку.'}
              </p>
              {active && (
                <button
                  className="primary"
                  onClick={() => {
                    unlockMedia(video.current)
                    engine?.ready()
                  }}
                >
                  <Play size={16} />
                  Готов к просмотру
                </button>
              )}
            </div>
          )}
          {engine?.blocked && m?.kind === 'youtube' && (
            <p className="unlock-hint">Коснитесь видео, чтобы запустить звук</p>
          )}
          {engine?.blocked && m?.kind !== 'youtube' && (
            <button
              className="unlock primary"
              onClick={() => {
                unlockMedia(video.current)
                engine.ready()
              }}
            >
              Нажмите для запуска
            </button>
          )}
        </div>
        <div className="controls">
          <button
            className="icon"
            aria-label={clock?.paused === false ? 'Пауза' : 'Воспроизвести'}
            disabled={!active || !allowed}
            onClick={() => control(clock?.paused === false ? 'pause' : 'play')}
          >
            {clock?.paused === false ? <Pause /> : <Play />}
          </button>
          <span>{timecode(seek ?? engine?.position ?? 0)}</span>
          <input
            aria-label="Позиция фильма"
            type="range"
            min="0"
            max={engine?.duration || 1}
            step="0.1"
            disabled={!active || !allowed}
            value={seek ?? engine?.position ?? 0}
            onChange={(e) => setSeek(+e.target.value)}
            onPointerUp={(e) => {
              control('seek', +e.currentTarget.value)
              setSeek(null)
            }}
            onKeyUp={(e) => {
              if (['ArrowRight', 'ArrowLeft', 'Home', 'End', 'PageUp', 'PageDown'].includes(e.key)) {
                control('seek', +e.currentTarget.value)
                setSeek(null)
              }
            }}
          />
          <span>{timecode(engine?.duration || 0)}</span>
          <button
            className="icon"
            title="Полный экран"
            onClick={() => {
              // Runs synchronously inside the tap, as iPhone requires.
              void toggleFullscreen(frame.current, m?.kind === 'youtube' ? null : video.current).catch(
                (e) => r.notice(errorText(e)),
              )
            }}
          >
            <Maximize size={18} />
          </button>
        </div>
      </div>
      {active && !canSelect && !engine?.host && (
        <p className="muted">
          Источник выбирает ведущий.{' '}
          {m.shared ? 'Вы можете управлять просмотром вместе.' : 'Пауза и перемотка доступны ведущему.'}
        </p>
      )}
      {active && (
        <div className="movie-info">
          <div>
            <strong>{m.title}</strong>
            <p role="status" data-testid="movie-status">
              {engine?.status}
            </p>
          </div>
          {engine?.host && (
            <button
              onClick={() => {
                if (confirm('Закрыть фильм у обоих участников?'))
                  void engine.stop().catch((e) => r.notice(errorText(e)))
              }}
            >
              Закрыть фильм
            </button>
          )}
        </div>
      )}
      <div className="sources">
        <button className="primary" disabled={!canSelect} onClick={() => picker.current?.click()}>
          <FolderOpen />
          {busy ? 'Анализируем…' : 'Открыть файл'}
        </button>
        <button disabled={!canSelect} onClick={() => setDialog('youtube')}>
          <YoutubeIcon />
          YouTube
        </button>
        <button disabled={!canSelect} onClick={() => setDialog('url')}>
          <Link2 />
          Ссылка
        </button>
        <button
          disabled={!r.voiceHere}
          onClick={() => void r.toggle('screen').catch((e) => r.notice(errorText(e)))}
        >
          <MonitorUp />
          Экран
        </button>
      </div>
      <input
        ref={picker}
        hidden
        type="file"
        accept="video/*,.mkv,.mp4,.mov"
        aria-label="Локальный видеофайл"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) void open('file', f)
          e.target.value = ''
        }}
      />
      {active && (
        <div className="film-options">
          {manifest && (
            <p className="metrics">
              <FileVideo size={15} />
              {manifest.width} × {manifest.height} · Оригинал · {(manifest.size / 1e6).toFixed(1)} МБ{' '}
              <span>{manifest.tracks.map((t) => t.mime.split('"')[1]).join(' + ')}</span>
            </p>
          )}
          {m.kind === 'file' && (
            <p className="metrics" data-testid="buffer">
              <Radio size={15} />
              Буфер зрителя {engine?.elapsedBuffer.toFixed(1)} с · Получено {(received / 1e6).toFixed(1)}{' '}
              МБ · {r.peers?.link.stats.path || 'Нет соединения'}
            </p>
          )}
          <div className="option-line">
            {volumeIsFixed() ? (
              <span className="inline muted">
                <Volume2 size={16} />
                Громкость кнопками телефона
              </span>
            ) : (
              <label className="inline">
                <Volume2 size={16} />
                Фильм
                <input
                  type="range"
                  aria-label="Громкость фильма"
                  min="0"
                  max="1"
                  step=".01"
                  value={r.prefs.film}
                  onChange={(e) => r.pref('film', +e.target.value)}
                />
              </label>
            )}
            {m.kind !== 'youtube' && (
              <button className="text-btn" onClick={() => subs.current?.click()}>
                <Captions size={17} />
                Субтитры
              </button>
            )}
            {subUrl && (
              <button className="text-btn" onClick={() => setSubUrl('')}>
                Снять субтитры
              </button>
            )}
          </div>
          <input
            ref={subs}
            aria-label="Файл субтитров"
            hidden
            type="file"
            accept=".vtt,.srt"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void attachSubs(f).catch((e) => r.notice(errorText(e)))
              e.target.value = ''
            }}
          />
          {engine?.host && (
            <div className="option-line">
              <label className="inline">
                <input
                  type="checkbox"
                  checked={m.shared}
                  onChange={(e) =>
                    void engine.shared(e.target.checked).catch((e) => r.notice(errorText(e)))
                  }
                />
                Управлять вместе
              </label>
              <label className="inline">
                <input
                  type="checkbox"
                  checked={engine.solo}
                  onChange={(e) => {
                    engine.solo = e.target.checked
                    r.changed()
                  }}
                />
                Смотреть одному
              </label>
              {clock?.paused && (
                <button className="text-btn" onClick={() => control('pause')}>
                  Оставить на паузе
                </button>
              )}
            </div>
          )}
        </div>
      )}
      <div className="tabs">
        <button className={tab === 'films' ? 'selected' : ''} onClick={() => setTab('films')}>
          Список просмотра
        </button>
        <button className={tab === 'history' ? 'selected' : ''} onClick={() => setTab('history')}>
          История
        </button>
      </div>
      {visible && (tab === 'films' ? <Library r={r} kind="watchlist" /> : <HistoryList r={r} />)}
      {dialog && (
        <Modal
          title={dialog === 'youtube' ? 'Видео с YouTube' : 'Прямая ссылка на видео'}
          close={() => setDialog(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void open(dialog, url)
            }}
          >
            <label>
              HTTPS-ссылка
              <input
                autoFocus
                type="url"
                required
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder={dialog === 'youtube' ? 'https://youtu.be/…' : 'https://…/movie.mp4'}
              />
            </label>
            <button className="primary" disabled={busy}>
              Открыть видео
            </button>
          </form>
        </Modal>
      )}
    </section>
  )
}
