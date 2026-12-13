import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { HashRouter, Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { onAuthStateChanged, signOut } from 'firebase/auth'
import { onValue, remove } from 'firebase/database'
import {
  Music2,
  MonitorSmartphone,
  Bell,
  CalendarDays,
  ChevronRight,
  Clapperboard,
  Gamepad2,
  Heart,
  House,
  Images,
  Menu,
  MessageCircle,
  Moon,
  PanelRightOpen,
  Play,
  Settings2,
  Ticket,
  X,
} from 'lucide-react'
import { appName, auth, configured, demo, roomRef } from './core/config'
import { errorText, inviteStatus, partner } from './core/model'
import { Room } from './core/room'
import { unsubscribe } from './core/push'
import { Cinema } from './media/cinema'
import { AuthPage } from './ui/Auth'
import { Avatar, Logo, Modal } from './ui/common'
import { Cameras, CallBar, RemoteAudio, Stream } from './ui/Call'
import { Chat } from './ui/Chat'
import { TheaterRoom } from './ui/Cinema'
import { HostDesk, RemoteLibrary } from './ui/Host'
import { Devices } from './ui/Devices'
import { native, provision } from './core/native'
import { Indicators } from './ui/Indicators'
import { Music } from './ui/Music'
import { GamePage } from './ui/Game'
import { ContinueWatching, HomePlans, Library } from './ui/Library'
import { Invitations, InviteCard, InviteDialog } from './ui/Invites'
import { Settings } from './ui/Settings'

const nav = [
  ['home', 'Вместе', House],
  ['cinema', 'Просмотр', Clapperboard],
  ['lounge', 'Музыка', Music2],
  ['plans', 'Планы', CalendarDays],
  ['memories', 'Воспоминания', Images],
  ['games', 'Игры', Gamepad2],
  ['devices', 'Устройства', MonitorSmartphone],
  ['settings', 'Настройки', Settings2],
] as const
function Home({ r, invite }: { r: Room; invite: () => void }) {
  const hour = new Date().getHours(),
    greeting =
      hour < 5 ? 'Доброй ночи' : hour < 12 ? 'Доброе утро' : hour < 18 ? 'Добрый день' : 'Добрый вечер'
  return (
    <>
      <div className="page-title">
        <div>
          <p className="eyebrow">
            <Moon size={14} />
            {new Intl.DateTimeFormat('ru', { weekday: 'long', day: 'numeric', month: 'long' }).format(
              new Date(),
            )}
          </p>
          <h1>
            {greeting}
            {r.profiles[r.uid] && !demo ? ', ' + r.me.name : ''}
          </h1>
        </div>
      </div>
      <section className="home-hero">
        <div className="hero-copy">
          <span className="eyebrow">
            <Ticket size={15} />
            Совместный просмотр
          </span>
          <h2>
            Киновечер
            <br />
            для двоих
          </h2>
          <p>
            Выберите фильм, устройтесь поудобнее
            <br className="wide" /> и смотрите вместе.
          </p>
          <Link className="btn primary" to="/cinema">
            <Play size={16} fill="currentColor" />
            Открыть кинотеатр
          </Link>
        </div>
      </section>
      <ContinueWatching r={r} />
      <div className="section-head home-section">
        <h2>Наше пространство</h2>
      </div>
      <div className="home-cards">
        <Link className="home-card" to="/devices">
          <span className="tile-icon rose">
            <MonitorSmartphone />
          </span>
          <div>
            <h3>Мои устройства</h3>
            <p>{r.status(r.uid) || 'Статус и подключение'}</p>
          </div>
          <ChevronRight size={17} />
        </Link>
        <HomePlans r={r} />
      </div>
      <section className="together">
        <div className="avatars">
          <Avatar person={r.me} online={r.online} />
          <Avatar person={r.other} online={!!r.remote} />
        </div>
        <div className="grow">
          <h3>
            {r.other.name} · {r.attendance(r.partner)}
          </h3>
          <p>{r.status(r.partner) || 'Вы · ' + r.attendance(r.uid)}</p>
        </div>
        <button onClick={invite}>
          <Heart size={16} />
          Позвать к себе
        </button>
      </section>
      {r.flags.joined && <Cameras r={r} />}
      {(r.flags.screen || (r.flags.joined && r.remote?.screen)) && (
        <section className="section">
          <h2>Демонстрация экрана</h2>
          <Stream
            label="Демонстрация экрана"
            stream={r.flags.screen ? r.streams.screen : r.voice?.link.remoteStreams.screen}
            muted
          />
          <p>
            {(r.flags.screen ? r.flags.screenAudio : r.remote?.screenAudio)
              ? 'Звук экрана включен'
              : 'Без звука экрана. Попробуйте показать вкладку со звуком.'}
          </p>
        </section>
      )}
    </>
  )
}
function Shell({ r, logout }: { r: Room; logout: () => void }) {
  useSyncExternalStore(r.subscribe, r.snapshot)
  const route = useLocation()
  const path = route.pathname.split('/')[1] || 'home',
    name = nav.find(([id]) => id === path)?.[1] || 'Приглашения'
  const [invite, setInvite] = useState(false),
    [aside, setAside] = useState(() => window.innerWidth >= 1100),
    [more, setMore] = useState(false),
    [engine, setEngine] = useState<Cinema | null>(null),
    [update, setUpdate] = useState<ServiceWorkerRegistration | null>(null)
  useEffect(() => {
    if (route.search.includes('chat=1')) setAside(true)
  }, [route])
  const [castActive, setCastActive] = useState(false)
  const engineRef = useCallback((c: Cinema | null) => setEngine(c), [])
  const [, refresh] = useState(0)
  useEffect(() => {
    const id = setInterval(() => refresh((n) => n + 1), 5000)
    return () => clearInterval(id)
  }, [])
  useEffect(() => {
    r.activity(path === 'devices' ? 'settings' : nav.some(([id]) => id === path) ? path : 'invites')
    setMore(false)
  }, [r, path])
  useEffect(() => {
    document.documentElement.dataset.theme = r.prefs.theme
  }, [r.prefs.theme])
  useEffect(() => {
    const listener = (ev: Event) => setUpdate((ev as CustomEvent).detail)
    window.addEventListener('ourplace-update', listener)
    if ('serviceWorker' in navigator)
      void navigator.serviceWorker.getRegistration().then((reg) => {
        if (reg?.waiting) setUpdate(reg)
      })
    return () => window.removeEventListener('ourplace-update', listener)
  }, [])
  const incoming = r.invites[r.partner],
    pending = incoming && incoming.to === r.uid && inviteStatus(incoming, r.now()) === 'pending'
  const lastSound = useRef('')
  useEffect(() => {
    if (
      !pending ||
      !incoming ||
      incoming.id === lastSound.current ||
      !r.primary ||
      r.me.dnd ||
      !r.prefs.sound ||
      document.hidden
    )
      return
    lastSound.current = incoming.id
    const audio = new AudioContext()
    const tone = audio.createOscillator(),
      volume = audio.createGain()
    tone.frequency.value = 660
    volume.gain.setValueAtTime(0.055, audio.currentTime)
    volume.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.42)
    tone.connect(volume)
    volume.connect(audio.destination)
    tone.onended = () => {
      void audio.close()
    }
    tone.start()
    tone.stop(audio.currentTime + 0.45)
    return () => {
      if (audio.state !== 'closed') void audio.close()
    }
  }, [r, pending, incoming?.id, r.primary, r.me.dnd, r.prefs.sound])
  const outgoing = r.invites[r.uid]
  const navLink = ([id, label, Icon]: (typeof nav)[number]) => (
    <Link
      key={id}
      className={'nav-item ' + (path === id ? 'current' : '')}
      title={label}
      aria-label={label}
      aria-current={path === id ? 'page' : undefined}
      to={'/' + id}
    >
      <Icon />
      <span>{label}</span>
    </Link>
  )
  if (r.revoked)
    return (
      <main className="gate">
        <div className="gate-form">
          <h2>Сессия завершена</h2>
          <button onClick={logout}>Выйти из аккаунта</button>
        </div>
      </main>
    )
  return (
    <div className={'shell ' + (aside ? 'with-aside' : '')}>
      <Indicators r={r} pending={!!pending} />
      <nav className="rail">
        <Link className="rail-brand" aria-label="OurPlace — на главную" to="/home">
          <Logo />
        </Link>
        <div className="rail-links">{nav.slice(0, 7).map(navLink)}</div>
        <div className="rail-foot">
          {nav.slice(7).map(navLink)}
          <Avatar person={r.me} online={r.online} />
        </div>
      </nav>
      <header className="top">
        <div className="brand">
          <span className="mobile-logo">
            <Logo />
          </span>
          {appName}
          <b>/</b>
          <small>{name}</small>
        </div>
        <div className="top-right">
          <span className="partner-status">
            <i className={'dot ' + (r.online && r.remote ? 'on' : '')} />
            {r.online ? (r.remote ? 'Партнер онлайн' : 'Партнер офлайн') : 'Нет связи'}
          </span>
          <button className="invite-btn" onClick={() => setInvite(true)}>
            <Heart size={16} />
            <span>Позвать к себе</span>
          </button>
          <Link
            to="/invites"
            className={'icon bell ' + (pending ? 'unread' : '')}
            aria-label="Приглашения"
          >
            <Bell size={19} />
          </Link>
          <button className="icon" aria-label="Открыть общий чат" onClick={() => setAside(!aside)}>
            {aside ? <MessageCircle size={18} /> : <PanelRightOpen size={18} />}
          </button>
        </div>
      </header>
      <main className="content" key="content">
        <div className="content-inner">
          {!r.online && (
            <p className="notice">Нет соединения с базой. Совместные действия ждут подключения.</p>
          )}
          {r.online && !r.primary && r.sessions[r.uid] && (
            <p className="notice">
              Медиа управляются в первой вкладке. <Link to="/devices">Перенести голос или просмотр</Link>
            </p>
          )}
          {update && (
            <p className="notice">
              Доступно обновление приложения.{' '}
              <button
                onClick={() => {
                  navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), {
                    once: true,
                  })
                  update.waiting?.postMessage('activate')
                }}
              >
                Обновить сейчас
              </button>
            </p>
          )}
          {r.error && (
            <div className="notice error" role="alert">
              <span>{r.error}</span>
              <button className="icon" aria-label="Закрыть сообщение" onClick={() => r.notice('')}>
                <X size={16} />
              </button>
            </div>
          )}
          {pending && r.prefs.events.invite !== false && !r.me.dnd && path !== 'invites' && (
            <InviteCard r={r} i={incoming} />
          )}
          {outgoing && inviteStatus(outgoing, r.now()) === 'pending' && path !== 'invites' && (
            <InviteCard r={r} i={outgoing} />
          )}
          {r.movie && r.movie.host !== r.uid && path !== 'cinema' && path !== 'home' && (
            <Link className="notice" to="/cinema">
              <Clapperboard size={16} />
              Перейти к фильму «{r.movie.title}»<ChevronRight size={15} />
            </Link>
          )}
          {r.remote?.screen && r.flags.joined && path !== 'home' && (
            <Link to="/home" className="notice">
              Партнер показывает экран. Открыть
            </Link>
          )}
          <RemoteLibrary r={r} visible={path === 'cinema'} hideLocal={setCastActive} />
          <TheaterRoom r={r} visible={path === 'cinema' && !castActive} onEngine={engineRef} />
          <Routes>
            <Route path="/home" element={<Home r={r} invite={() => setInvite(true)} />} />
            <Route path="/cinema" element={null} />
            <Route path="/devices" element={<Devices r={r} />} />
            <Route
              path="/lounge"
              element={
                <>
                  <h1>Музыка</h1>
                  <Music r={r} />
                </>
              }
            />
            <Route
              path="/plans"
              element={
                <>
                  <h1>Планы</h1>
                  <Library r={r} kind="plans" />
                </>
              }
            />
            <Route
              path="/memories"
              element={
                <>
                  <h1>Воспоминания</h1>
                  <Library r={r} kind="memories" />
                </>
              }
            />
            <Route
              path="/games"
              element={
                <>
                  <h1>Игры</h1>
                  <GamePage r={r} />
                </>
              }
            />
            <Route path="/settings" element={<Settings r={r} engine={engine} logout={logout} />} />
            <Route path="/invites/:id?" element={<Invitations r={r} />} />
            <Route path="*" element={<Navigate to="/home" replace />} />
          </Routes>
        </div>
      </main>
      {aside && (
        <>
          <button
            className="aside-backdrop"
            aria-label="Закрыть панель чата"
            onClick={() => setAside(false)}
          />
          <div className="sidewrap">
            {path === 'cinema' && r.flags.joined && <Cameras r={r} />}
            <Chat r={r} close={() => setAside(false)} />
          </div>
        </>
      )}
      <CallBar r={r} />
      <RemoteAudio r={r} />
      <nav className="mobile-nav">
        {nav.slice(0, 3).map(navLink)}
        <button className="nav-item" onClick={() => setMore(true)}>
          <Menu />
          <span>Еще</span>
        </button>
      </nav>
      {invite && <InviteDialog r={r} close={() => setInvite(false)} />}
      {more && (
        <Modal title="Наше пространство" close={() => setMore(false)}>
          <div className="more-nav">
            {nav.slice(3).map(navLink)}
            <button
              onClick={() => {
                setMore(false)
                setAside(true)
              }}
            >
              <MessageCircle />
              Общий чат
            </button>
          </div>
        </Modal>
      )}
    </div>
  )
}
export default function App() {
  const [room, setRoom] = useState<Room | null>(null),
    [loading, setLoading] = useState(configured),
    [denied, setDenied] = useState('')
  const active = useRef<Room | null>(null)
  useEffect(() => {
    if (!auth) return
    let stop: (() => void) | undefined,
      epoch = 0
    const online = () => setDenied('')
    const offline = () => {
      if (!active.current) {
        setDenied('Для доступа к комнате требуется интернет. После подключения обновите страницу.')
        setLoading(false)
      }
    }
    window.addEventListener('offline', offline)
    window.addEventListener('online', online)
    const off = onAuthStateChanged(auth, (user) => {
      const token = ++epoch
      stop?.()
      active.current?.close()
      active.current = null
      setRoom(null)
      setDenied('')
      setLoading(!!user)
      if (!user) return
      if (!navigator.onLine) offline()
      const reject = () => {
        active.current?.close()
        active.current = null
        setRoom(null)
        setDenied('Для этой комнаты владелец должен разрешить ровно два UID в Firebase.')
        setLoading(false)
      }
      stop = onValue(
        roomRef('members'),
        (s) => {
          if (token !== epoch) return
          const other = partner(s.val(), user.uid)
          if (!other) {
            reject()
            return
          }
          if (!active.current || active.current.partner !== other) {
            active.current?.close()
            const r = new Room(user.uid, other)
            active.current = r
            r.start()
            setRoom(r)
          }
          setLoading(false)
        },
        () => {
          if (token === epoch) reject()
        },
      )
    })
    return () => {
      epoch++
      off()
      stop?.()
      active.current?.close()
      window.removeEventListener('offline', offline)
      window.removeEventListener('online', online)
    }
  }, [])
  const logout = async () => {
    const r = active.current
    r?.leave()
    try {
      await unsubscribe()
    } catch {
      /* local unsubscribe still invalidates delivery */
    }
    if (r?.online)
      await Promise.race([
        remove(roomRef('presence/' + r.uid + '/' + r.sid)).catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 2500)),
      ])
    if (native) await provision('').catch(() => {})
    await signOut(auth!)
  }
  if (room && window.ourPlaceHost) return <HostDesk r={room} logout={() => void logout()} />
  return room ? (
    <HashRouter>
      <Shell r={room} logout={() => void logout().catch((e) => room.notice(errorText(e)))} />
    </HashRouter>
  ) : (
    <AuthPage denied={denied} loading={loading} />
  )
}
