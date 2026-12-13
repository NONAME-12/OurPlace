import { useState, type FormEvent } from 'react'
import { signInWithEmailAndPassword, sendPasswordResetEmail, signOut } from 'firebase/auth'
import { ArrowRight, ChevronRight, KeyRound, LockKeyhole, Ticket } from 'lucide-react'
import { appName, auth, configured, demo, setup } from '../core/config'
import { setupKey, validateSetup } from '../core/setup'
import { Logo } from './common'
export function AuthPage({ denied = '', loading = false }: { denied?: string; loading?: boolean }) {
  const [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [message, setMessage] = useState(''),
    [busy, setBusy] = useState(false)
  const [json, setJson] = useState('')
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
                Вставьте публичную конфигурацию от владельца комнаты. Не используйте ключ служебного
                аккаунта. Сохраните настройки только на своём устройстве.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  try {
                    const values = validateSetup(json)
                    localStorage.setItem(setupKey, JSON.stringify(values))
                    location.reload()
                  } catch (e) {
                    setMessage((e as Error).message)
                  }
                }}
              >
                <label>
                  Настройки комнаты · JSON
                  <textarea
                    required
                    rows={4}
                    maxLength={4096}
                    spellCheck={false}
                    value={json}
                    placeholder={'{"projectId": "…", "apiKey": "…", …}'}
                    onChange={(e) => setJson(e.target.value)}
                  />
                </label>
                {message && <p role="alert">{message}</p>}
                <button className="primary">Сохранить и продолжить</button>
              </form>
              <a
                className="btn primary"
                href="https://github.com/NONAME-12/OurPlace/tree/develop/v2#readme"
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
              {setup && (
                <details>
                  <summary>{setup.projectId} · настройки подключения</summary>
                  <p>
                    {setup.databaseURL}
                    <br />
                    {setup.workerUrl}
                  </p>
                  <button
                    onClick={() => {
                      localStorage.removeItem(setupKey)
                      location.reload()
                    }}
                  >
                    Сбросить подключение
                  </button>
                </details>
              )}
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
