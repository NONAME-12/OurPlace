import { useState } from 'react'
import { push, remove, serverTimestamp, update } from 'firebase/database'
import {
  Bookmark,
  CalendarDays,
  Check,
  ChevronRight,
  Clock3,
  Film,
  Heart,
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { roomRef } from '../core/config'
import { errorText, parseSource, timecode } from '../core/model'
import type { Room } from '../core/room'
import { Empty, fmtDate, Modal, useRows } from './common'
interface Item {
  title: string
  at: number
  author: string
  date: number
  done: boolean
  status: string
  category: string
  link: string
}
export function Library({ r, kind }: { r: Room; kind: 'watchlist' | 'plans' | 'memories' }) {
  const { rows, error } = useRows<Item>(kind, 150)
  const [edit, setEdit] = useState<string | null>(null),
    [title, setTitle] = useState(''),
    [date, setDate] = useState(''),
    [link, setLink] = useState(''),
    [category, setCategory] = useState('Фильм'),
    [err, setErr] = useState('')
  const film = kind === 'watchlist',
    plan = kind === 'plans'
  const open = (item?: Item & { key: string }) => {
    setEdit(item?.key || '')
    setTitle(item?.title || '')
    setLink(item?.link || '')
    setCategory(item?.category || 'Фильм')
    setErr('')
    const d = new Date(item?.date || Date.now())
    setDate(new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16))
  }
  const save = async () => {
    try {
      const value = {
        title: title.trim(),
        ...(film
          ? { category, link: link.trim() ? parseSource(link, false) : '' }
          : plan
            ? { date: new Date(date).getTime() }
            : {}),
      }
      if (!value.title) return
      if (edit) await update(roomRef(kind + '/' + edit), value)
      else
        await push(roomRef(kind), {
          ...value,
          author: r.uid,
          at: serverTimestamp(),
          ...(film ? { status: 'Хотим посмотреть' } : plan ? { done: false } : {}),
        })
      setEdit(null)
    } catch (e) {
      setErr(errorText(e))
    }
  }
  const Icon = film ? Bookmark : plan ? CalendarDays : Heart
  return (
    <section className="section">
      <div className="section-head">
        <h2>
          <Icon size={19} />
          {film ? 'Список просмотра' : plan ? 'Совместные планы' : 'Наши записи'}
        </h2>
        <button className="text-btn" onClick={() => open()}>
          <Plus size={16} />
          Добавить
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!rows.length ? (
        <Empty
          icon={<Icon />}
          text={
            film
              ? 'Сохраните первый фильм на вечер.'
              : plan
                ? 'Запланируйте время вместе.'
                : 'Сохраните момент, который хотите запомнить.'
          }
        />
      ) : (
        <div className="list">
          {[...rows]
            .sort((a, b) => (plan ? a.date - b.date : b.at - a.at))
            .map((item) => (
              <article key={item.key} className="list-row">
                <div className="list-icon">{film ? <Film /> : plan ? <CalendarDays /> : <Heart />}</div>
                <div className="grow">
                  <strong>{item.title}</strong>
                  <small>
                    {film
                      ? item.category
                      : plan
                        ? new Intl.DateTimeFormat('ru', {
                            timeZone: r.prefs.timezone,
                            dateStyle: 'medium',
                            timeStyle: 'short',
                          }).format(item.date)
                        : fmtDate(item.at, r.prefs.timezone)}
                    {plan && !item.done && item.date > Date.now()
                      ? ' · через ' + Math.ceil((item.date - Date.now()) / 86400000) + ' дн.'
                      : ''}
                  </small>
                  {film && /^https:\/\//i.test(item.link) && (
                    <a href={item.link} target="_blank" rel="noreferrer">
                      Открыть ссылку
                    </a>
                  )}
                </div>
                {film && (
                  <select
                    aria-label="Статус фильма"
                    value={item.status}
                    onChange={(e) =>
                      void update(roomRef(kind + '/' + item.key), { status: e.target.value }).catch(
                        (e) => r.notice(errorText(e)),
                      )
                    }
                  >
                    {['Хотим посмотреть', 'Смотрим', 'Посмотрели'].map((s) => (
                      <option key={s}>{s}</option>
                    ))}
                  </select>
                )}
                {plan && (
                  <button
                    title={item.done ? 'Вернуть в планы' : 'Отметить выполненным'}
                    aria-pressed={item.done}
                    className={'icon ' + (item.done ? 'selected' : '')}
                    onClick={() =>
                      void update(roomRef(kind + '/' + item.key), { done: !item.done }).catch((e) =>
                        r.notice(errorText(e)),
                      )
                    }
                  >
                    <Check size={16} />
                  </button>
                )}
                <button aria-label="Редактировать запись" className="icon" onClick={() => open(item)}>
                  <Pencil size={15} />
                </button>
                <button
                  aria-label="Удалить запись"
                  className="icon"
                  onClick={() => {
                    if (confirm('Удалить запись для обоих?'))
                      void remove(roomRef(kind + '/' + item.key)).catch((e) => r.notice(errorText(e)))
                  }}
                >
                  <Trash2 size={15} />
                </button>
              </article>
            ))}
        </div>
      )}
      {edit !== null && (
        <Modal
          title={film ? 'Фильм в списке' : plan ? 'План на двоих' : 'Воспоминание'}
          close={() => setEdit(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <label>
              {kind === 'memories' ? 'Текст' : 'Название'}
              <textarea
                required
                value={title}
                maxLength={film ? 240 : plan ? 200 : 2000}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            {plan && (
              <label>
                Дата и время на вашем устройстве
                <input
                  type="datetime-local"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
            )}
            {film && (
              <>
                <label>
                  Категория
                  <select value={category} onChange={(e) => setCategory(e.target.value)}>
                    {['Фильм', 'Сериал', 'Аниме', 'Личное'].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Ссылка (по желанию)
                  <input type="url" value={link} onChange={(e) => setLink(e.target.value)} />
                </label>
              </>
            )}
            {err && <p role="alert">{err}</p>}
            <button className="primary">Сохранить</button>
          </form>
        </Modal>
      )}
    </section>
  )
}
type History = { title: string; kind: string; pos: number; duration: number; at: number }
export function HistoryList({ r }: { r: Room }) {
  const { rows } = useRows<History>('history', 30)
  return (
    <section className="section">
      <div className="section-head">
        <h2>
          <Clock3 size={19} />
          История просмотра
        </h2>
        {rows.length > 0 && (
          <button
            className="text-btn"
            onClick={async () => {
              if (!confirm('Удалить эти записи истории у обоих участников?')) return
              try {
                await Promise.all(rows.map((i) => remove(roomRef('history/' + i.key))))
              } catch (e) {
                r.notice(errorText(e))
              }
            }}
          >
            Очистить показанные
          </button>
        )}
      </div>
      {!rows.length ? (
        <Empty icon={<Clock3 />} text="Здесь появятся фильмы, которые вы начали смотреть." />
      ) : (
        [...rows].reverse().map((i) => (
          <article className="list-row" key={i.key}>
            <Film />
            <div className="grow">
              <strong>{i.title}</strong>
              <small>
                {fmtDate(i.at)} · {timecode(i.pos)} / {timecode(i.duration)}
              </small>
            </div>
            <Link
              to={'/cinema?resume=' + encodeURIComponent(i.title) + '&at=' + Math.floor(i.pos)}
              title="Продолжить просмотр"
            >
              <ChevronRight />
            </Link>
          </article>
        ))
      )}
    </section>
  )
}
export function ContinueWatching({ r }: { r: Room }) {
  const { rows } = useRows<History>('history', 1)
  const last = rows[0]
  if (!r.movie && (!last || last.pos >= last.duration - 2)) return null
  const to = r.movie
    ? '/cinema'
    : '/cinema?resume=' + encodeURIComponent(last.title) + '&at=' + Math.floor(last.pos)
  return (
    <Link className="home-card continue" to={to}>
      <span className="tile-icon rose">
        <Film />
      </span>
      <div className="grow">
        <h3>{r.movie ? 'Сейчас в кинотеатре' : 'Продолжить просмотр'}</h3>
        <p>
          {r.movie?.title || last.title}
          {!r.movie && ' · ' + timecode(last.pos)}
        </p>
      </div>
      <ChevronRight size={18} />
    </Link>
  )
}
export function HomePlans({ r }: { r: Room }) {
  const { rows } = useRows<Item>('plans', 150),
    next = rows.filter((x) => !x.done && x.date >= Date.now()).sort((a, b) => a.date - b.date)[0]
  return (
    <Link className="home-card" to="/plans">
      <span className="tile-icon lilac">
        <CalendarDays />
      </span>
      <div>
        <h3>{next ? next.title : 'Планы на вечер'}</h3>
        <p>{next ? fmtDate(next.date, r.prefs.timezone) : 'Назначить встречу'}</p>
      </div>
      <ChevronRight size={17} />
    </Link>
  )
}
