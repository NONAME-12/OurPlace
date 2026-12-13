import { useState } from 'react'
import { api, workerUrl } from '../core/config'
import { native, platform, provision } from '../core/native'
import type { Room } from '../core/room'
import { errorText } from '../core/model'
export function WidgetPanel({ r }: { r: Room }) {
  const [token, setToken] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('')
  const change = async (mode: 'device' | 'script' | 'revoke') => {
    setBusy(true)
    setToken('')
    setNotice('')
    try {
      if (mode === 'revoke') {
        await api('widgets/revoke')
        if (native) await provision('')
        setNotice('Доступ всех ваших виджетов отозван.')
      } else {
        const key = await api('widgets/create')
        if (mode === 'device') {
          await provision(key.token)
          setNotice('Виджет подключён. Добавьте его на рабочий стол.')
        } else setToken(key.token)
      }
    } catch (e) {
      r.notice(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {platform === 'android' && (
        <section className="section">
          <h2>Выход голосового вызова</h2>
          <label>
            Android 12 и новее
            <select value={r.prefs.route} onChange={(e) => r.pref('route', e.target.value)}>
              <option value="auto">Выбор системы</option>
              <option value="bluetooth">Bluetooth</option>
              <option value="speaker">Громкая связь</option>
              <option value="phone">Телефон</option>
            </select>
          </label>
          <p>
            Для управления из шторки разрешите уведомления. Ожидание без разговора не запускает фоновую
            службу.
          </p>
        </section>
      )}
      <section className="section">
        <h2>Виджеты</h2>
        <p>
          Снимок присутствия, аватар и статус будут видны на экране устройства. Ключ только для чтения
          действует 90 дней.
        </p>
        {!workerUrl ? (
          <p>Подключите Cloudflare Worker в настройках сборки или JSON комнаты.</p>
        ) : (
          <>
            <div className="option-line">
              {native && (
                <button disabled={busy} onClick={() => void change('device')}>
                  Подключить виджет устройства
                </button>
              )}
              <button disabled={busy} onClick={() => void change('script')}>
                Ключ для Scriptable
              </button>
              <button disabled={busy} onClick={() => void change('revoke')}>
                Отозвать все мои ключи
              </button>
            </div>
            {token && (
              <>
                <p>Сохраните ключ сейчас. Никому его не пересылайте.</p>
                <label>
                  Адрес Worker
                  <input value={workerUrl} readOnly />
                </label>
                <label>
                  Ключ
                  <input value={token} readOnly onFocus={(e) => e.currentTarget.select()} />
                </label>
                <button onClick={() => setToken('')}>Скрыть</button>
              </>
            )}
            {notice && <p role="status">{notice}</p>}
          </>
        )}
      </section>
    </>
  )
}
