import { useState } from 'react'
import { runTransaction, serverTimestamp } from 'firebase/database'
import { Armchair, Clapperboard, Gamepad2, Heart, Mail, Send } from 'lucide-react'
import { useNavigate, useParams } from 'react-router-dom'
import { api, roomRef, workerUrl } from '../core/config'
import { errorText, inviteKinds, inviteStatus, type Invite, type InviteKind } from '../core/model'
import type { Room } from '../core/room'
import { Empty, fmtTime, Modal } from './common'
export function InviteDialog({ r, close }: { r: Room; close: () => void }) {
  const [kind, setKind] = useState<InviteKind>('cinema'),
    [text, setText] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const send = async () => {
    setBusy(true)
    setError('')
    const id = crypto.randomUUID()
    try {
      const result = await runTransaction(
        roomRef('invites/' + r.uid),
        (old: Invite | null) => {
          if (old && (r.now() - old.at < 60000 || inviteStatus(old, r.now()) === 'pending')) return
          return {
            id,
            from: r.uid,
            to: r.partner,
            kind,
            text: text.trim(),
            at: serverTimestamp(),
            status: 'pending',
          }
        },
        { applyLocally: false },
      )
      if (!result.committed)
        throw Error('Уже есть активное приглашение или еще не прошла минута после отправки.')
      close()
      if (workerUrl)
        void api('invites/notify', { id }).catch(() =>
          r.notice('Приглашение сохранено. Фоновое уведомление не подтверждено.'),
        )
    } catch (e) {
      setError(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal title="Позвать к себе" close={close}>
      <p>Чем хотите заняться вместе?</p>
      <div className="choices">
        {(Object.keys(inviteKinds) as InviteKind[]).map((k) => {
          const Icon = { cinema: Clapperboard, lounge: Armchair, games: Gamepad2, home: Heart }[k]
          return (
            <button key={k} className={k === kind ? 'selected' : ''} onClick={() => setKind(k)}>
              <Icon />
              {inviteKinds[k]}
            </button>
          )
        })}
      </div>
      <label>
        Несколько слов
        <textarea
          maxLength={200}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Добавить сообщение…"
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <button className="primary" disabled={busy || !r.online} onClick={() => void send()}>
        <Send size={16} />
        Отправить приглашение
      </button>
    </Modal>
  )
}
export const statusNames = {
  pending: 'Ожидает ответа',
  accepted: 'Принято',
  declined: 'Отклонено',
  cancelled: 'Отменено',
  expired: 'Истекло',
}
export function InviteCard({ r, i }: { r: Room; i: Invite }) {
  const nav = useNavigate(),
    incoming = i.to === r.uid,
    status = inviteStatus(i, r.now())
  const change = async (state: Invite['status']) => {
    try {
      const result = await runTransaction(
        roomRef('invites/' + i.from),
        (old: Invite | null) =>
          old?.id === i.id && inviteStatus(old, r.now()) === 'pending'
            ? { ...old, status: state }
            : undefined,
        { applyLocally: false },
      )
      if (!result.committed) throw Error('Приглашение уже закрыто')
      if (state === 'accepted') {
        if (i.kind === 'lounge' && !r.flags.joined) r.join()
        nav('/' + (i.kind === 'lounge' ? 'home' : i.kind))
      }
    } catch (e) {
      r.notice(errorText(e))
    }
  }
  return (
    <section className="invite-card">
      <Mail size={18} />
      <div>
        <small>
          {incoming ? r.other.name : 'Вы'} · {fmtTime(i.at)}
        </small>
        <strong>{inviteKinds[i.kind]}</strong>
        {i.text && <p>{i.text}</p>}
        <small>{statusNames[status]}</small>
      </div>
      {status === 'pending' && (
        <div className="invite-buttons">
          {incoming ? (
            <>
              <button className="primary" onClick={() => void change('accepted')}>
                Присоединиться
              </button>
              <button onClick={() => void change('declined')}>Не сейчас</button>
            </>
          ) : (
            <button onClick={() => void change('cancelled')}>Отменить</button>
          )}
        </div>
      )}
    </section>
  )
}
export function Invitations({ r }: { r: Room }) {
  const { id } = useParams()
  const rows = Object.values(r.invites)
    .filter((i) => !id || (i.id === id && i.to === r.uid))
    .sort((a, b) => b.at - a.at)
  return (
    <>
      <h1>Приглашения</h1>
      {rows.length ? (
        rows.map((i) => <InviteCard key={i.id} r={r} i={i} />)
      ) : (
        <Empty
          icon={<Mail />}
          text={id ? 'Приглашение устарело или адресовано другому участнику.' : 'Пока нет приглашений.'}
        />
      )}
    </>
  )
}
