import { useState, type FormEvent } from 'react'
import { signInWithEmailAndPassword, sendPasswordResetEmail, signOut } from 'firebase/auth'
import { ArrowRight, ChevronRight, KeyRound, LockKeyhole, Ticket } from 'lucide-react'
import { appName, auth, configured, demo } from '../core/config'
import { Logo } from './common'
export function AuthPage({ denied = '', loading = false }: { denied?: string; loading?: boolean }) {
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false)
  const login = async (e?: FormEvent, seat?: number) => {
    e?.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      await signInWithEmailAndPassword(
        auth!,
        import.meta.env.DEV && seat ? 'seat' + seat + '@ourplace.test' : email,
        import.meta.env.DEV && seat ? 'local-movie-night' : password,
      )
    } catch {
      setMessage(
        demo
          ? 'Проверьте, что эмуляторы запущены и выполнена команда npm run seed.'
          : 'Не удалось войти. Проверьте email, пароль и доступ к Firebase.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="gate">
      <div className="gate-art">
        <div className="brand">
          <Logo />
          {appName}
        </div>
        <div className="gate-caption">
          <Ticket />
          <h1>
            Наше место
            <br />
            для киновечеров
          </h1>
          <p>Фильм, разговор и время вдвоем.</p>
        </div>
      </div>
      <div className="gate-form">
        <div className="gate-inner">
          <span className="tile-icon rose">
            <KeyRound />
          </span>
          {loading ? (
            <>
              <h2>Открываем комнату</h2>
              <p>Проверяем доступ…</p>
            </>
          ) : denied ? (
            <>
              <h2>Комната закрыта</h2>
              <p role="alert">{denied}</p>
              <button onClick={() => void signOut(auth!)}>Сменить аккаунт</button>
            </>
          ) : !configured ? (
            <>
              <h2>Подключите свою комнату</h2>
              <p>
                Для входа укажите публичные настройки Firebase из вашего проекта и соберите приложение.
              </p>
              <ol>
                <li>Создайте два аккаунта Email/Password.</li>
                <li>Добавьте их UID в список участников и примените правила базы.</li>
                <li>
                  Заполните <code>VITE_FIREBASE_*</code> перед сборкой.
                </li>
              </ol>
              <a
                className="btn primary"
                href="https://github.com/NONAME-12/OurPlace#readme"
                target="_blank"
                rel="noreferrer"
              >
                Инструкция по настройке <ArrowRight />
              </a>
              <details>
                <summary>Локальная проверка на Windows</summary>
                <p>
                  В каталоге проекта выполните <code>npm ci</code> и <code>npm run emulators</code>. Во
                  втором PowerShell запустите <code>npm run seed</code> и <code>npm run demo</code>.
                </p>
              </details>
            </>
          ) : (
            <>
              <h2>С возвращением</h2>
              <p>Войдите в вашу приватную комнату.</p>
              <form onSubmit={login}>
                <label>
                  Электронная почта
                  <input
                    type="email"
                    autoComplete="username"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </label>
                <label>
                  Пароль
                  <input
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </label>
                <button className="primary" disabled={busy}>
                  Войти в комнату <ArrowRight size={17} />
                </button>
              </form>
              <button
                className="text-btn"
                onClick={async () => {
                  if (!email) {
                    setMessage('Введите адрес почты в поле выше')
                    return
                  }
                  try {
                    await sendPasswordResetEmail(auth!, email)
                    setMessage('Если адрес зарегистрирован, письмо для сброса пароля будет отправлено.')
                  } catch {
                    setMessage('Не удалось отправить письмо. Проверьте адрес и сеть.')
                  }
                }}
              >
                Восстановить пароль
              </button>
              {demo && (
                <div className="demo">
                  <strong>Локальный тест</strong>
                  <p>Откройте второе окно в другом профиле браузера.</p>
                  {[1, 2].map((n) => (
                    <button disabled={busy} key={n} onClick={() => void login(undefined, n)}>
                      Войти как участник {n}
                      <ChevronRight size={15} />
                    </button>
                  ))}
                </div>
              )}
              {message && <p role="status">{message}</p>}
            </>
          )}
          <small className="privacy">
            <LockKeyhole size={14} /> Доступ только для двоих
          </small>
        </div>
      </div>
    </main>
  )
}
