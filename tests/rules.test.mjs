import { before, after, test } from 'node:test'
import { readFile } from 'node:fs/promises'
import { initializeTestEnvironment, assertFails, assertSucceeds } from '@firebase/rules-unit-testing'
import { ref, get, set, update, remove, serverTimestamp } from 'firebase/database'
let env
const node = (uid, path) =>
  ref(
    uid ? env.authenticatedContext(uid).database() : env.unauthenticatedContext().database(),
    'rooms/main/' + path,
  )
const admin = (fn) => env.withSecurityRulesDisabled((ctx) => fn(ctx.database()))
before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-ourplace-rules',
    database: { host: '127.0.0.1', port: 9200, rules: await readFile('database.rules.json', 'utf8') },
  })
  await admin((db) => set(ref(db, 'rooms/main/members'), { alice: true, bob: true }))
})
after(() => env.cleanup())
test('Только члены комнаты читают данные; клиенты не меняют список UID', async () => {
  await assertSucceeds(get(node('alice', 'members')))
  for (const uid of ['third', null])
    for (const path of [
      'members',
      'chat',
      'movie',
      'clock',
      'profiles',
      'availability',
      'revoked/alice',
      'mediaHost',
      'cast',
      'catalog',
      'controls',
      'hostWire/h',
      'hostWatch/h',
      'hostHistory',
      'hostUid',
      'signals/alice/tab',
      'invites',
      'history',
      'game',
      'plans',
    ])
      await assertFails(get(node(uid, path)))
  await assertFails(set(node('alice', 'members/third'), true))
  await assertFails(
    set(node('third', 'chat/item'), { author: 'third', text: 'text', at: serverTimestamp() }),
  )
})
test('Сообщение принадлежит автору; все поля проходят проверку', async () => {
  const v = { author: 'alice', text: 'hello', at: serverTimestamp() }
  await assertSucceeds(set(node('alice', 'chat/item'), v))
  await assertSucceeds(update(node('alice', 'chat/item'), { text: 'edited' }))
  await assertFails(update(node('bob', 'chat/item'), { text: 'other' }))
  await assertFails(update(node('alice', 'chat/item'), { author: 'bob' }))
  await assertFails(update(node('alice', 'chat/item'), { unknown: true }))
  await assertFails(update(node('alice', 'chat/item'), { text: 'x'.repeat(2001) }))
  await assertFails(remove(node('bob', 'chat/item')))
  await assertSucceeds(remove(node('alice', 'chat/item')))
})
test('Состояния приглашения, срок, направление, отмена и интервал', async () => {
  const path = 'invites/alice',
    make = () => ({
      from: 'alice',
      to: 'bob',
      id: crypto.randomUUID(),
      status: 'pending',
      at: serverTimestamp(),
      kind: 'cinema',
      text: '',
    })
  await assertSucceeds(set(node('alice', path), make()))
  await assertFails(update(node('alice', path), { status: 'accepted' }))
  await assertFails(update(node('bob', path), { text: 'changed', status: 'accepted' }))
  await assertSucceeds(update(node('bob', path), { status: 'accepted' }))
  await assertFails(set(node('alice', path), make()))
  for (const [age, action] of [
    [901000, 'accepted'],
    [65000, 'declined'],
    [65000, 'cancelled'],
  ]) {
    await admin((db) => set(ref(db, 'rooms/main/' + path), { ...make(), at: Date.now() - age }))
    const write = update(node(action === 'cancelled' ? 'alice' : 'bob', path), { status: action })
    if (age > 900000) await assertFails(write)
    else await assertSucceeds(write)
  }
  await assertSucceeds(set(node('alice', path), make()))
})
test('Сеанс и часы изменяет ведущий. Сигналы читаются только адресатом', async () => {
  const presence = {
    since: serverTimestamp(),
    activity: 'home',
    joined: false,
    mic: false,
    cam: false,
    screen: false,
    screenAudio: false,
  }
  for (const uid of ['alice', 'bob'])
    await assertSucceeds(set(node(uid, 'presence/' + uid + '/tab'), presence))
  const m = {
    id: 'film',
    sid: 'tab',
    host: 'alice',
    kind: 'file',
    title: 'synthetic',
    source: '',
    shared: false,
  }
  await assertSucceeds(set(node('alice', 'movie'), m))
  await assertFails(set(node('bob', 'movie'), { ...m, host: 'bob' }))
  const s = { id: m.id, rev: 1, gen: 1, paused: true, pos: 0, at: Date.now(), reason: 'source' }
  await assertSucceeds(set(node('alice', 'clock'), s))
  await assertFails(set(node('bob', 'clock'), { ...s, rev: 2 }))
  await assertFails(set(node('alice', 'clock'), s))
  const signal = 'signals/bob/tab/film/key',
    msg = { type: 'ice', from: 'alice', sid: 'tab', payload: '{}', at: serverTimestamp() }
  await assertSucceeds(set(node('alice', signal), msg))
  await assertFails(get(node('alice', signal)))
  await assertSucceeds(get(node('bob', signal)))
  // A real session has simultaneous call/film messages. Acknowledging one
  // packet must not require deleting all other messages under the session.
  const next = signal + '2'
  const other = 'signals/bob/tab/call/key'
  await assertSucceeds(set(node('alice', next), msg))
  await assertSucceeds(set(node('alice', other), msg))
  await assertFails(remove(node('alice', next)))
  await assertFails(remove(node('mallory', other)))
  await assertSucceeds(remove(node('bob', signal)))
  await assertSucceeds(remove(node('bob', next)))
  await assertSucceeds(remove(node('bob', other)))
})
test('Игроки подтверждают партию и могут менять только одну свободную клетку за ход', async () => {
  const g = { x: 'alice', o: 'bob', moves: 0, last: '', state: 'invite', board: Array(9).fill('-') }
  await assertSucceeds(set(node('alice', 'game'), g))
  await assertSucceeds(update(node('bob', 'game'), { state: 'play' }))
  await assertFails(update(node('bob', 'game'), { 'board/0': 'X', moves: 1, last: '0' }))
  await assertFails(
    update(node('alice', 'game'), { 'board/0': 'X', 'board/1': 'X', moves: 1, last: '0' }),
  )
  await assertSucceeds(update(node('alice', 'game'), { 'board/0': 'X', moves: 1, last: '0' }))
  await assertFails(update(node('bob', 'game'), { 'board/0': 'O', moves: 2, last: '0' }))
  await assertSucceeds(update(node('bob', 'game'), { 'board/3': 'O', moves: 2, last: '3' }))
  await assertSucceeds(update(node('alice', 'game'), { 'board/1': 'X', moves: 3, last: '1' }))
  await assertSucceeds(update(node('bob', 'game'), { 'board/4': 'O', moves: 4, last: '4' }))
  await assertFails(update(node('alice', 'game'), { 'board/2': 'X', moves: 5, last: '2' }))
  await assertSucceeds(
    update(node('alice', 'game'), { 'board/2': 'X', moves: 5, last: '2', state: 'ended' }),
  )
})
test('Статус и отзыв сессии принадлежат самому пользователю', async () => {
  const value = { state: 'wait', at: serverTimestamp(), text: 'Читаю', until: Date.now() + 3600000 }
  await assertSucceeds(set(node('alice', 'availability/alice'), value))
  await assertFails(set(node('bob', 'availability/alice'), value))
  await assertFails(
    set(node('alice', 'availability/alice'), { ...value, until: Date.now() + 100000000 }),
  )
  await assertFails(set(node('third', 'availability/alice'), value))
  await assertFails(set(node('bob', 'revoked/alice/s'), serverTimestamp()))
  await assertSucceeds(set(node('alice', 'revoked/alice/s'), serverTimestamp()))
})
test('Только владелец объявляет сервер и управляет им, посторонний не видит библиотеку', async () => {
  await admin((db) => set(ref(db, 'rooms/main/hostUid'), 'alice'))
  const beacon = { at: serverTimestamp(), since: serverTimestamp(), version: 2, count: 1 }
  const command = { action: 'seek', position: 120, at: serverTimestamp(), session: 'watch' }
  for (const uid of ['bob', 'third', null]) {
    await assertFails(set(node(uid, 'hostUid'), 'bob'))
    await assertFails(set(node(uid, 'mediaHost/h'), beacon))
    await assertFails(set(node(uid, 'controls/h/test'), command))
    await assertFails(set(node(uid, 'catalog/h/film'), { path: 'C:/' }))
  }
  await assertSucceeds(set(node('alice', 'mediaHost/h'), beacon))
  await assertSucceeds(set(node('alice', 'controls/h/test'), command))
  await assertFails(set(node('alice', 'controls/h/bad'), { ...command, path: '../../' }))
  await assertSucceeds(get(node('bob', 'mediaHost/h')))
  await assertFails(get(node('third', 'catalog/h')))
  await assertFails(get(node('bob', 'controls/h')))
  await assertFails(set(node('bob', 'revoked/alice/session'), serverTimestamp()))
})
