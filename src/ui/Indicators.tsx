import { useEffect, useState } from 'react'
import { limitToLast, onChildAdded, onValue, query } from 'firebase/database'
import { Link } from 'react-router-dom'
import { appName, roomRef } from '../core/config'
import { native, startNative } from '../core/native'
import type { Room } from '../core/room'

export const eventNames = {
  arrival: 'Партнёр вошёл',
  departure: 'Партнёр вышел',
  waiting: 'Партнёр ждёт',
  chat: 'Новое сообщение',
  invite: 'Приглашение',
  plan: 'Через 15 минут встреча',
}
export type EventName = keyof typeof eventNames
export function Indicators({ r, pending }: { r: Room; pending: boolean }) {
  const [note, setNote] = useState<{ title: string; to: string } | null>(null)
  useEffect(() => (native ? startNative(r) : undefined), [r])
  const joined = !!r.partnerVoice
  const index =
    r.uid < r.partner ? Number(r.inRoom) + 2 * Number(joined) : Number(joined) + 2 * Number(r.inRoom)
  const badge = pending && !r.me.dnd && r.prefs.events.invite !== false
  useEffect(() => {
    const color = (n: number) => (index & n ? '#88edcb' : '#67596d')
    const svg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="19" fill="#28202d"/><ellipse cx="32" cy="32" rx="24" ry="15" transform="rotate(-38 32 32)" fill="none" stroke="#e7a9c5" stroke-width="4"/><circle cx="14" cy="43" r="8" fill="' +
      color(1) +
      '"/><circle cx="50" cy="21" r="8" fill="' +
      (badge ? '#ffc555' : color(2)) +
      '"/></svg>'
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')
    if (icon) icon.href = 'data:image/svg+xml,' + encodeURIComponent(svg)
    document.title =
      (badge ? 'Новое приглашение · ' : index === 3 ? 'Вместе · ' : joined ? 'Партнёр рядом · ' : '') +
      appName
    if (navigator.setAppBadge)
      void (badge ? navigator.setAppBadge(1) : navigator.clearAppBadge()).catch(() => {})
    return () => {
      document.title = appName
      if (icon) icon.href = import.meta.env.BASE_URL + 'icon-192.png'
      void navigator.clearAppBadge?.().catch(() => {})
    }
  }, [index, joined, badge])
  useEffect(() => {
    let previous = !!r.partnerVoice,
      wait = r.status(r.partner),
      last = 0
    const since = r.now()
    let timeout: ReturnType<typeof setTimeout>
    const notify = (kind: EventName, to: string) => {
      if (!r.online || r.me.dnd || r.prefs.events[kind] === false || Date.now() - last < 2000) return
      last = Date.now()
      const title = eventNames[kind]
      setNote({ title, to })
      clearTimeout(timeout)
      timeout = setTimeout(() => setNote(null), 6500)
      if (
        document.hidden &&
        r.primary &&
        'Notification' in window &&
        Notification.permission === 'granted'
      ) {
        void navigator.serviceWorker
          ?.getRegistration(import.meta.env.BASE_URL)
          .then((reg) => reg?.showNotification(title, { tag: kind, data: { to } }))
          .catch(() => {})
      }
    }
    const sub = r.subscribe(() => {
      const here = !!r.partnerVoice,
        next = r.status(r.partner)
      if (here !== previous && r.now() > since + 1800) notify(here ? 'arrival' : 'departure', '/home')
      if (next !== wait && r.availability[r.partner]?.state === 'wait' && next && r.now() > since + 1800)
        notify('waiting', '/home')
      previous = here
      wait = next
    })
    const chat = onChildAdded(query(roomRef('chat'), limitToLast(1)), (s) => {
      const m = s.val()
      if (m?.author === r.partner && m.at > since) notify('chat', '/home?chat=1')
    })
    const timers = new Map<string, ReturnType<typeof setTimeout>>()
    const plans = onValue(roomRef('plans'), (s) => {
      for (const t of timers.values()) clearTimeout(t)
      timers.clear()
      s.forEach((child) => {
        const item = child.val()
        const delay = item.date - 900000 - r.now()
        if (!item.done && delay > 0 && delay < 2147483647)
          timers.set(
            child.key!,
            setTimeout(() => notify('plan', '/plans'), delay),
          )
      })
    })
    return () => {
      sub()
      chat()
      plans()
      clearTimeout(timeout)
      for (const t of timers.values()) clearTimeout(t)
    }
  }, [r])
  return note ? (
    <Link className="event-toast" onClick={() => setNote(null)} to={note.to}>
      {note.title}
    </Link>
  ) : null
}
