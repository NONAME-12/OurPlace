import { useEffect, useRef, useState, type ReactNode } from 'react'
import { limitToLast, onValue, orderByChild, query } from 'firebase/database'
import { Leaf, Moon, Orbit, Sparkles, Sun, X } from 'lucide-react'
import { roomRef } from '../core/config'
import type { Profile } from '../core/model'
export const Logo = () => (
  <span className="logo">
    <Orbit size={25} strokeWidth={1.7} />
  </span>
)
export function Avatar({ person, online = false }: { person: Profile; online?: boolean }) {
  const Icon = { moon: Moon, star: Sparkles, leaf: Leaf, sun: Sun }[person.avatar] || Sparkles
  return (
    <span className={'avatar ' + person.avatar}>
      <Icon size={19} />
      {online && <i />}
    </span>
  )
}
export function Modal({
  title,
  children,
  close,
}: {
  title: string
  children: ReactNode
  close: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const d = ref.current!
    d.showModal()
    return () => d.close()
  }, [])
  return (
    <dialog
      ref={ref}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="modal-body">
        <header>
          <h2>{title}</h2>
          <button className="icon" aria-label="Закрыть окно" onClick={close}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function useRows<T>(path: string, limit = 50) {
  const [rows, setRows] = useState<(T & { key: string })[]>([])
  const [error, setError] = useState('')
  useEffect(
    () =>
      onValue(
        query(roomRef(path), orderByChild('at'), limitToLast(limit)),
        (s) => {
          const next: (T & { key: string })[] = []
          s.forEach((child) => {
            next.push({ ...child.val(), key: child.key })
          })
          setRows(next)
          setError('')
        },
        (e) => setError(e.message),
      ),
    [path, limit],
  )
  return { rows, error }
}
export function Empty({ icon, text, action }: { icon: ReactNode; text: string; action?: ReactNode }) {
  return (
    <div className="empty">
      {icon}
      <p>{text}</p>
      {action}
    </div>
  )
}
export const fmtDate = (t: number, zone?: string) =>
  new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'short', timeZone: zone }).format(t)
export const fmtTime = (t: number) =>
  new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit' }).format(t)
