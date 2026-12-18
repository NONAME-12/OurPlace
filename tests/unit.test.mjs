import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ahead,
  correction,
  expected,
  inviteStatus,
  leader,
  parseSource,
  partner,
  ttl,
} from '../src/core/model.ts'
import { Assembly, pack, validHead, validManifest, MAX_SEGMENT } from '../src/media/protocol.ts'
import { lostAhead, mse, mseMissing, unsupported } from '../src/media/mse.ts'
import { bigEmoji, linkify } from '../src/core/text.ts'
test('Ровно два разрешенных UID и выбор владельца медиаконтроллера', () => {
  assert.equal(partner({ alice: true, bob: true }, 'alice'), 'bob')
  for (const list of [{ alice: true }, { alice: true, bob: true, c: true }, {}])
    assert.equal(partner(list, 'alice'), undefined)
  assert.equal(partner({ alice: true, bob: true }, 'third'), undefined)
  assert.equal(leader({ b: { since: 1 }, a: { since: 1 }, c: { since: 3 } }), 'a')
})
test('Непрерывный запас учитывает дыры и точку перемотки', () => {
  const ranges = { length: 2, start: (i) => [0, 52][i], end: (i) => [12, 70][i] }
  assert.equal(ahead(ranges, 9), 3)
  assert.equal(ahead(ranges, 20), 0)
  assert.equal(ahead(ranges, 55), 15)
})
test('Часы и пороги коррекции', () => {
  const state = { pos: 5, at: 2000, paused: false }
  assert.equal(expected(state, 1000), 5)
  assert.equal(expected(state, 3500), 6.5)
  assert.equal(expected({ ...state, paused: true }, 8000), 5)
  assert.deepEqual([0.1, -0.3, 0.8, 1.1].map(correction), [1, 0.97, 1.03, 'seek'])
})
test('Истечение приглашения сохраняет принятый ответ', () => {
  assert.equal(inviteStatus({ at: 100, status: 'pending' }, 100 + ttl - 1), 'pending')
  assert.equal(inviteStatus({ at: 100, status: 'pending' }, 100 + ttl), 'expired')
  assert.equal(inviteStatus({ at: 100, status: 'accepted' }, 100 + ttl), 'accepted')
})
test('YouTube и прямые HTTPS-ссылки', () => {
  const id = 'abcdefghij1'
  for (const url of [
    'https://youtu.be/' + id,
    'https://youtube.com/watch?v=' + id,
    'https://www.youtube.com/shorts/' + id,
    'https://youtube.com/embed/' + id,
  ])
    assert.equal(parseSource(url, true), id)
  for (const url of [
    'http://youtube.com/watch?v=' + id,
    'https://video.example/watch?v=' + id,
    'https://youtu.be/bad',
  ])
    assert.throws(() => parseSource(url, true))
  assert.equal(parseSource('https://media.example/a.mp4', false), 'https://media.example/a.mp4')
})
test('Фрагмент собирается по смещениям в пределах поколения', () => {
  const h = { gen: 7, seq: 3, track: 1, size: 4, start: 2, end: 4, init: false },
    a = new Assembly(h)
  assert.equal(a.append(pack(6, 3, 0, new Uint8Array([1, 2]))), false)
  assert.equal(a.append(pack(7, 3, 0, new Uint8Array([4, 8]))), false)
  assert.throws(() => a.append(pack(7, 3, 0, new Uint8Array([4, 8]))))
  assert.equal(a.append(pack(7, 3, 2, new Uint8Array([15, 16]))), true)
  assert.deepEqual([...a.bytes], [4, 8, 15, 16])
  assert.equal(validHead({ ...h, size: MAX_SEGMENT + 1 }), false)
  assert.equal(
    validManifest({
      duration: 10,
      size: 200,
      tracks: [{ id: 1, mime: 'video/mp4; codecs="avc1.640020"' }],
    }),
    true,
  )
})
test('Публичная настройка комнаты ограничена адресами Firebase и HTTPS', async () => {
  const { validateSetup } = await import('../src/core/setup.ts')
  const c = {
    projectId: 'demo-public',
    authDomain: 'demo-public.firebaseapp.com',
    apiKey: 'x'.repeat(32),
    appId: '1:123:web:abcdef',
    databaseURL: 'https://demo-public-default-rtdb.europe-west1.firebasedatabase.app',
    workerUrl: 'https://app.example.org',
  }
  assert.equal(validateSetup(JSON.stringify(c)).projectId, c.projectId)
  for (const diff of [
    { databaseURL: 'https://other.invalid' },
    { workerUrl: 'http://anywhere.invalid' },
    { workerUrl: 'https://test@test.invalid' },
    { private_key: 'bad' },
    { projectId: 'different' },
  ])
    assert.throws(() => validateSetup(JSON.stringify({ ...c, ...diff })))
})
test('Просроченная сессия исключается, роли голоса и просмотра независимы', async () => {
  const { device, activeSessions } = await import('../src/core/model.ts')
  const { a } = activeSessions(
    {
      a: {
        old: { since: 1, joined: true, voiceAt: 160000 },
        viewer: { since: 150000, playAt: 190000 },
        phone: { since: 140000, joined: true, voiceAt: 155000 },
      },
    },
    200000,
  )
  assert.equal(device(a, 'voiceAt'), 'phone')
  assert.equal(device(a, 'playAt'), 'viewer')
  assert.ok(!a.old)
})

test('iPhone: ManagedMediaSource заменяет отсутствующий MediaSource', () => {
  class Classic {
    static isTypeSupported = (m) => m.includes('avc1')
  }
  class Managed {
    static isTypeSupported = (m) => !m.includes('hev1')
  }
  assert.deepEqual(mse({ MediaSource: Classic, ManagedMediaSource: Managed }), {
    Source: Classic,
    managed: false,
  })
  assert.deepEqual(mse({ ManagedMediaSource: Managed }), { Source: Managed, managed: true })
  assert.equal(mse({}), null)
  assert.equal(unsupported(['video/mp4; codecs="avc1.640028"'], {}), mseMissing)
  assert.equal(unsupported(['video/mp4; codecs="avc1.640028"'], { ManagedMediaSource: Managed }), '')
  assert.match(unsupported(['video/mp4; codecs="hev1.1.6.L93.B0"'], { ManagedMediaSource: Managed }), /кодек/)
  const ranges = (...pairs) => ({
    length: pairs.length,
    start: (i) => pairs[i][0],
    end: (i) => pairs[i][1],
  })
  assert.equal(lostAhead(ranges([0, 40]), 50), false)
  assert.equal(lostAhead(ranges([0, 50.2]), 50), false)
  assert.equal(lostAhead(ranges([0, 10], [55, 90]), 50), true)
  assert.equal(lostAhead(undefined, 50), false)
})

test('Чат: ссылки без хвостовой пунктуации, www-адреса и крупные эмодзи', () => {
  assert.deepEqual(linkify('смотри https://youtu.be/abc, класс!'), [
    'смотри ',
    { href: 'https://youtu.be/abc', label: 'https://youtu.be/abc' },
    ',',
    ' класс!',
  ])
  assert.deepEqual(linkify('www.kinopoisk.ru/film/1.'), [
    { href: 'https://www.kinopoisk.ru/film/1', label: 'www.kinopoisk.ru/film/1' },
    '.',
  ])
  assert.deepEqual(linkify('https://user:pass@example.com'), ['https://user:pass@example.com'])
  assert.deepEqual(linkify('javascript:alert(1)'), ['javascript:alert(1)'])
  assert.equal(bigEmoji('❤️'), true)
  assert.equal(bigEmoji('🥰🥰🥰'), true)
  assert.equal(bigEmoji('👍🏽'), true)
  assert.equal(bigEmoji('🇰🇿'), true)
  assert.equal(bigEmoji('😂😂😂😂'), false)
  assert.equal(bigEmoji('ок 👍'), false)
  assert.equal(bigEmoji('123'), false)
})
