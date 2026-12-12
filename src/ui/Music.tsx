import { useEffect, useRef, useState } from 'react'
import { onValue, remove, set, serverTimestamp } from 'firebase/database'
import { Music2, Play, Trash2 } from 'lucide-react'
import { roomRef } from '../core/config'
import { errorText, parseSource } from '../core/model'
import type { Room } from '../core/room'
type MusicSource = { url: string; author: string; at: number }
export function Music({ r }: { r: Room }) {
  const [music, setMusic] = useState<MusicSource | null>(null)
  const [input, setInput] = useState(''),
    [enabled, setEnabled] = useState(false)
  const audio = useRef<HTMLAudioElement>(null)
  useEffect(
    () =>
      onValue(
        roomRef('music'),
        (snap) => {
          setMusic(snap.val())
          setEnabled(false)
          if (audio.current) {
            audio.current.pause()
            audio.current.removeAttribute('src')
            audio.current.load()
          }
        },
        (e) => r.notice(errorText(e)),
      ),
    [r],
  )
  const start = async () => {
    if (!music || !audio.current) return
    const el = audio.current
    try {
      el.src = parseSource(music.url, false)
      el.volume = 0.25
      setEnabled(true)
      await el.play()
    } catch {
      setEnabled(false)
      r.notice('Браузер не смог воспроизвести аудио. Проверьте доступ по прямой HTTPS-ссылке.')
    }
  }
  const save = async () => {
    try {
      const url = parseSource(input, false)
      if (music && !confirm('Сменить общий источник музыки для обоих?')) return
      await set(roomRef('music'), { url, author: r.uid, at: serverTimestamp() })
      setInput('')
    } catch (e) {
      r.notice(errorText(e))
    }
  }
  return (
    <section className="section music">
      <h2>
        <Music2 />
        Фоновая музыка
      </h2>
      {music && (
        <>
          <p>
            Общий источник от {music.author === r.uid ? 'вас' : r.other.name}. Каждый включает звук у
            себя.
          </p>
          <div className="option-line">
            {!enabled && (
              <button onClick={() => void start()}>
                <Play />
                Слушать
              </button>
            )}
            <audio ref={audio} hidden={!enabled} controls preload="none" />
            <button
              className="icon"
              aria-label="Убрать источник музыки"
              onClick={() => {
                if (confirm('Убрать музыку для обоих?'))
                  void remove(roomRef('music')).catch((e) => r.notice(errorText(e)))
              }}
            >
              <Trash2 />
            </button>
          </div>
        </>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <label>
          Прямая ссылка на аудиозапись или радио
          <input
            maxLength={2048}
            type="url"
            required
            placeholder="https://…"
            value={input}
            onChange={(e) => setInput(e.target.value)}
          />
        </label>
        <button disabled={!input.trim()}>{music ? 'Сменить источник' : 'Добавить музыку'}</button>
      </form>
    </section>
  )
}
