import { useEffect, useRef, useState } from 'react'
import { push, remove, serverTimestamp, update } from 'firebase/database'
import { Check, ChevronUp, MessageCircle, Pencil, Send, Smile, Trash2, X } from 'lucide-react'
import { roomRef } from '../core/config'
import { errorText } from '../core/model'
import type { Room } from '../core/room'
import { Avatar, fmtTime, useRows } from './common'
import { bigEmoji, linkify } from '../core/text'
const EMOJI = [
  '❤️', '🥰', '😘', '😊', '😂', '🤣', '😍', '🥺',
  '😭', '😴', '🤗', '😏', '👍', '🙏', '🔥', '✨',
  '🎬', '🍿', '🎮', '🌙', '☕', '🍕', '💜', '🫶',
]
function MessageBody({ text }: { text: string }) {
  return (
    <>
      {linkify(text).map((part, i) =>
        typeof part === 'string' ? (
          part
        ) : (
          <a key={i} href={part.href} target="_blank" rel="noopener noreferrer nofollow">
            {part.label}
          </a>
        ),
      )}
    </>
  )
}
export function People({ r }: { r: Room }) {
  return (
    <div className="people">
      {[
        [r.me, r.online, true],
        [r.other, !!r.remote, false],
      ].map(([who, online, self], i) => {
        const person = who as typeof r.me
        return (
          <div className="person" key={i}>
            <Avatar person={person} online={!!online} />
            <div>
              <strong>
                {person.name}
                {!!self && <small> · вы</small>}
              </strong>
              <span>{r.attendance(self ? r.uid : r.partner)}</span>
              <span>{r.status(self ? r.uid : r.partner)}</span>
            </div>
          </div>
        )
      })}
    </div>
  )
}
type Message = { author: string; text: string; at: number }
export function Chat({ r, close }: { r: Room; close: () => void }) {
  const [limit, setLimit] = useState(50),
    { rows, error } = useRows<Message>('chat', limit)
  const [draft, setDraft] = useState(''),
    [edit, setEdit] = useState(''),
    [sending, setSending] = useState(false),
    [palette, setPalette] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  // Insert at the caret and keep the keyboard open: the emoji buttons do not
  // take focus away from the field.
  const insert = (emoji: string) => {
    const el = field.current
    const start = el?.selectionStart ?? draft.length,
      end = el?.selectionEnd ?? draft.length
    const next = (draft.slice(0, start) + emoji + draft.slice(end)).slice(0, 2000)
    setDraft(next)
    requestAnimationFrame(() => {
      if (el && document.activeElement === el) el.setSelectionRange(start + emoji.length, start + emoji.length)
    })
  }
  const scroll = useRef<HTMLDivElement>(null),
    bottom = useRef(true)
  useEffect(() => {
    if (bottom.current && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight
  }, [rows])
  const send = async () => {
    const text = draft.trim()
    if (!text || sending || !r.online) return
    setSending(true)
    try {
      if (edit) await update(roomRef('chat/' + edit), { text })
      else {
        const sent = await push(roomRef('chat'), { author: r.uid, text, at: serverTimestamp() })
        r.sendEvent('chat', sent.key!)
      }
      setDraft('')
      setEdit('')
      bottom.current = true
    } catch (e) {
      r.notice(errorText(e))
    } finally {
      setSending(false)
    }
  }
  return (
    <aside className="aside">
      <header>
        <h3>В комнате</h3>
        <button className="icon" aria-label="Скрыть чат" onClick={close}>
          <X size={17} />
        </button>
      </header>
      <People r={r} />
      <div className="chat-title">
        <MessageCircle size={17} />
        <h3>Общий чат</h3>
      </div>
      <div
        className="messages"
        ref={scroll}
        onScroll={() => {
          const el = scroll.current!
          bottom.current = el.scrollTop + el.clientHeight >= el.scrollHeight - 40
        }}
      >
        {rows.length === limit && (
          <button
            className="text-btn"
            onClick={() => {
              bottom.current = false
              setLimit(limit + 50)
            }}
          >
            <ChevronUp size={15} />
            Ранее
          </button>
        )}
        {!rows.length && (
          <div className="chat-empty">
            <span>
              <MessageCircle />
            </span>
            <strong>Здесь пока тихо</strong>
            <p>Напишите первое сообщение.</p>
          </div>
        )}
        {error && <p role="alert">{error}</p>}
        {rows.map((m) => (
          <article className={'message ' + (m.author === r.uid ? 'mine' : '')} key={m.key}>
            <div>
              <strong>{m.author === r.uid ? r.me.name : r.other.name}</strong>
              <time>{fmtTime(m.at)}</time>
            </div>
            <p className={bigEmoji(m.text) ? 'emoji' : undefined}>
              <MessageBody text={m.text} />
            </p>
            {m.author === r.uid && (
              <div className="msg-actions">
                <button
                  aria-label="Редактировать сообщение"
                  onClick={() => {
                    setEdit(m.key)
                    setDraft(m.text)
                  }}
                >
                  <Pencil size={12} />
                </button>
                <button
                  aria-label="Удалить сообщение"
                  onClick={() => {
                    if (confirm('Удалить это сообщение для обоих?'))
                      void remove(roomRef('chat/' + m.key)).catch((e) => r.notice(errorText(e)))
                  }}
                >
                  <Trash2 size={12} />
                </button>
              </div>
            )}
          </article>
        ))}
      </div>
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        {edit && (
          <button
            type="button"
            className="text-btn"
            onClick={() => {
              setEdit('')
              setDraft('')
            }}
          >
            Отменить правку
          </button>
        )}
        {palette && (
          <div className="emoji-palette" role="group" aria-label="Эмодзи">
            {EMOJI.map((emoji) => (
              <button
                key={emoji}
                type="button"
                aria-label={'Вставить ' + emoji}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => insert(emoji)}
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
        <div>
          <button
            type="button"
            className="icon"
            aria-label="Эмодзи"
            aria-pressed={palette}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => setPalette(!palette)}
          >
            <Smile size={18} />
          </button>
          <input
            ref={field}
            aria-label="Сообщение"
            placeholder="Сообщение…"
            maxLength={2000}
            enterKeyHint="send"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button
            aria-label={edit ? 'Сохранить сообщение' : 'Отправить сообщение'}
            disabled={!r.online || sending || !draft.trim()}
          >
            {edit ? <Check /> : <Send size={18} />}
          </button>
        </div>
        {sending && <small>Отправляется…</small>}
      </form>
    </aside>
  )
}
