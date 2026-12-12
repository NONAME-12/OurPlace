import { useEffect, useState } from 'react'
import { onValue, runTransaction } from 'firebase/database'
import { Circle, Gamepad2, X } from 'lucide-react'
import type { Room } from '../core/room'
import { roomRef } from '../core/config'
import { errorText } from '../core/model'
export type Game = {
  x: string
  o: string
  state: 'invite' | 'play' | 'ended'
  moves: number
  last: string
  board: string[]
}
const lines = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
]
export function GamePage({ r }: { r: Room }) {
  const [game, setGame] = useState<Game | null>(null)
  useEffect(
    () =>
      onValue(
        roomRef('game'),
        (s) => setGame(s.val()),
        (e) => r.notice(errorText(e)),
      ),
    [r],
  )
  const apply = async (action: string, index = -1) => {
    try {
      await runTransaction(
        roomRef('game'),
        (g: Game | null) => {
          if (action === 'start' && (!g || g.state === 'ended'))
            return {
              x: r.uid,
              o: r.partner,
              state: 'invite',
              moves: 0,
              last: '',
              board: Array(9).fill('-'),
            }
          if (!g) return
          if (action === 'end') return { ...g, state: 'ended' }
          if (action === 'accept' && g.state === 'invite' && g.o === r.uid)
            return { ...g, state: 'play' }
          const turn = g.moves % 2 === 0 ? 'X' : 'O'
          if (
            action !== 'move' ||
            g.state !== 'play' ||
            (turn === 'X' ? g.x : g.o) !== r.uid ||
            g.board[index] !== '-'
          )
            return
          const board = [...g.board]
          board[index] = turn
          const end = lines.some((combo) => combo.every((i) => board[i] === turn)) || g.moves === 8
          return { ...g, board, last: String(index), moves: g.moves + 1, state: end ? 'ended' : 'play' }
        },
        { applyLocally: false },
      )
    } catch (e) {
      r.notice(errorText(e))
    }
  }
  const win =
    game &&
    lines.find(
      ([a, b, c]) =>
        game.board[a] !== '-' && game.board[a] === game.board[b] && game.board[a] === game.board[c],
    )
  const myTurn = game?.state === 'play' && (game.moves % 2 === 0 ? game.x : game.o) === r.uid
  return (
    <section className="section game">
      <span className="tile-icon lilac">
        <Gamepad2 />
      </span>
      <h2>Крестики-нолики</h2>
      <p>
        {!game
          ? 'Предложите партнеру сыграть.'
          : game.state === 'invite'
            ? 'Ожидаем согласия на партию'
            : game.state === 'ended'
              ? win
                ? 'Победа ' + game.board[win[0]]
                : game.moves === 9
                  ? 'Ничья'
                  : 'Партия завершена'
              : myTurn
                ? 'Ваш ход'
                : 'Ход партнера'}
      </p>
      {game && game.state !== 'invite' && (
        <div className="board">
          {game.board.map((v, i) => (
            <button
              aria-label={'Клетка ' + (i + 1)}
              key={i}
              disabled={!myTurn || v !== '-'}
              className={v === 'X' ? 'cross' : ''}
              onClick={() => void apply('move', i)}
            >
              {v === 'X' ? <X /> : v === 'O' ? <Circle /> : null}
            </button>
          ))}
        </div>
      )}
      {!game || game.state === 'ended' ? (
        <button className="primary" onClick={() => void apply('start')}>
          {game ? 'Предложить реванш' : 'Предложить партию'}
        </button>
      ) : (
        <>
          {game.state === 'invite' && r.uid === game.o && (
            <button className="primary" onClick={() => void apply('accept')}>
              Принять партию
            </button>
          )}
          <button onClick={() => void apply('end')}>Завершить партию</button>
        </>
      )}
    </section>
  )
}
