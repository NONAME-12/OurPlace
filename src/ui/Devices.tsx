import { useState } from 'react'
import { MonitorSmartphone, Radio, Users, Headphones, Tv } from 'lucide-react'
import { device, errorText, statusNames, type Availability } from '../core/model'
import type { Room } from '../core/room'
import { Avatar } from './common'

export function PresenceCard({ r }: { r: Room }) {
  const v = r.availability[r.uid]
  const [state, setState] = useState<Availability['state']>(v?.state || 'free')
  const [text, setText] = useState(v?.text || '')
  const [minutes, setMinutes] = useState(60)
  const [saved, setSaved] = useState(false)
  return (
    <section className="section">
      <h2>
        <Radio />
        Моя доступность
      </h2>
      <p>
        {r.status(r.uid) || 'Статус не задан'}
        {v?.until && v.until > r.now()
          ? ' · до ' + new Date(v.until).toLocaleTimeString('ru', { hour: '2-digit', minute: '2-digit' })
          : ''}
      </p>
      <form
        className="two-col"
        onSubmit={async (e) => {
          e.preventDefault()
          try {
            await r.setStatus(state, text, minutes)
            setSaved(true)
          } catch (e) {
            r.notice(errorText(e))
          }
        }}
        onChange={() => setSaved(false)}
      >
        <label>
          Статус
          <select
            aria-label="Статус"
            value={state}
            onChange={(e) => setState(e.target.value as Availability['state'])}
          >
            {Object.entries(statusNames).map(([id, t]) => (
              <option key={id} value={id}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label>
          Срок
          <select value={minutes} onChange={(e) => setMinutes(+e.target.value)}>
            {[15, 30, 60, 180, 480, 1440, 0].map((n) => (
              <option key={n} value={n}>
                {n === 0 ? 'До смены' : n < 60 ? n + ' мин' : n / 60 + ' ч'}
              </option>
            ))}
          </select>
        </label>
        <label>
          Подпись
          <input
            maxLength={96}
            placeholder="Например, читаю у окна"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <button className="primary" disabled={!r.online}>
          {saved ? 'Статус сохранён' : 'Сохранить статус'}
        </button>
      </form>
      <small>Статус виден после закрытия приложения. Время в комнате считается отдельно.</small>
    </section>
  )
}
export function Devices({ r }: { r: Room }) {
  const sessions = r.sessions[r.uid] || {}
  return (
    <>
      <div className="page-title">
        <h1>Устройства</h1>
      </div>
      <section className="section">
        <h2>
          <MonitorSmartphone />
          Мои подключения
        </h2>
        {Object.entries(sessions).map(([id, item]) => (
          <div key={id} className="session-row">
            <div className="grow">
              <strong>
                {item.label || 'Браузер'}
                {id === r.sid ? ' · здесь' : ''}
              </strong>
              <p>
                {new Date(item.since).toLocaleTimeString('ru')} ·{' '}
                {id === device(sessions, 'voiceAt') ? 'Голос · ' : ''}
                {id === device(sessions, 'playAt') ? 'Просмотр · ' : ''}Управление
              </p>
            </div>
            {id !== r.sid && (
              <button
                onClick={() => {
                  if (confirm('Завершить эту сессию комнаты?'))
                    void r.dismiss(id).catch((e) => r.notice(errorText(e)))
                }}
              >
                Завершить сессию
              </button>
            )}
          </div>
        ))}
        <div className="option-line">
          <button disabled={!r.canUse || r.flags.joined} onClick={() => r.join()}>
            <Headphones />
            Перенести голос сюда
          </button>
          <button
            disabled={!r.canUse || r.primary}
            onClick={() => void r.take('playAt').catch((e) => r.notice(errorText(e)))}
          >
            <Tv />
            Смотреть здесь
          </button>
        </div>
        <p className="muted">
          При переносе голоса микрофон и камера остаются выключенными. Каждое подключение может быть
          пультом домашнего хоста.
        </p>
      </section>
      <section className="section">
        <h2>
          <Users />
          Вместе
        </h2>
        <div className="person">
          <Avatar person={r.other} online={!!r.remote} />
          <div>
            <strong>{r.other.name}</strong>
            <p>{r.attendance(r.partner)}</p>
            <small>{r.status(r.partner)}</small>
          </div>
        </div>
      </section>
      <PresenceCard r={r} />
    </>
  )
}
