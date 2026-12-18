import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createECDH } from 'node:crypto'
import { generateKeyPair, exportJWK, exportPKCS8, SignJWT } from 'jose'
import worker from '../worker/index.mjs'

test('Контроль доступа Worker, подтвержденные UID, TURN, шифрование push, DND и отзыв подписки', async (t) => {
  // Only outbound provider calls are replaced. The Worker uses its actual REST
  // client, OAuth assertion, RS256 validation, ETag writes and VAPID encryption.
  const project = 'test-ourplace'
  const origin = 'https://ourplace.example'
  const { privateKey, publicKey } = await generateKeyPair('RS256', { extractable: true })
  const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' }
  const mint = (uid) =>
    new SignJWT({ auth_time: Math.floor(Date.now() / 1000) })
      .setSubject(uid)
      .setAudience(project)
      .setIssuer('https://securetoken.google.com/' + project)
      .setIssuedAt()
      .setExpirationTime('1h')
      .setProtectedHeader({ alg: 'RS256', kid: jwk.kid })
      .sign(privateKey)
  const tokens = Object.fromEntries(
    await Promise.all(['alice', 'bob', 'third'].map(async (uid) => [uid, await mint(uid)])),
  )
  const vapid = createECDH('prime256v1'),
    device = createECDH('prime256v1')
  vapid.generateKeys()
  device.generateKeys()
  const env = {
    ALLOWED_ORIGINS: origin,
    FIREBASE_PROJECT_ID: project,
    FIREBASE_DATABASE_URL: 'https://example.firebaseio.com',
    FIREBASE_CLIENT_EMAIL: 'test@example.invalid',
    FIREBASE_PRIVATE_KEY: await exportPKCS8(privateKey),
    VAPID_SUBJECT: 'mailto:owner@example.org',
    VAPID_PUBLIC_KEY: vapid.getPublicKey().toString('base64url'),
    VAPID_PRIVATE_KEY: Buffer.concat([Buffer.alloc(32), vapid.getPrivateKey()])
      .subarray(-32)
      .toString('base64url'),
    ENABLE_TURN: 'true',
    TURN_KEY_ID: 'test-id',
    TURN_API_TOKEN: 'test-only',
  }
  const endpoint = 'https://fcm.googleapis.com/fcm/send/test'
  const subscription = {
    endpoint,
    keys: {
      p256dh: device.getPublicKey().toString('base64url'),
      auth: crypto.getRandomValues(Buffer.alloc(16)).toString('base64url'),
    },
  }
  const invite = { id: crypto.randomUUID(), from: 'alice', to: 'bob', status: 'pending', at: Date.now() }
  const values = {
    '/rooms/main/members': { alice: true, bob: true },
    '/rooms/main/invites/alice': invite,
  }
  const targets = []
  let pushes = 0,
    turns = 0
  t.mock.method(globalThis, 'fetch', async (url, init = {}) => {
    const u = new URL(url)
    if (u.hostname === 'www.googleapis.com') return Response.json({ keys: [jwk] })
    if (u.hostname === 'oauth2.googleapis.com')
      return Response.json({ access_token: 'temporary', expires_in: 3600 })
    if (u.hostname === 'example.firebaseio.com') {
      assert.equal(init.headers.Authorization, 'Bearer temporary')
      const path = u.pathname.slice(0, -5)
      if (path.startsWith('/workerOnly/widgets/'))
        return Response.json(values['/workerOnly/widgets']?.[path.split('/').at(-1)] ?? null)
      if (init.method === 'PUT') {
        assert.equal(init.headers['If-Match'], 'etag')
        values[path] = JSON.parse(init.body)
      }
      return Response.json(values[path] ?? null, { headers: { etag: 'etag' } })
    }
    if (u.hostname === 'rtc.live.cloudflare.com') {
      assert.equal(init.headers.Authorization, 'Bearer test-only')
      assert.deepEqual(JSON.parse(init.body), { ttl: 3600 })
      turns++
      return Response.json({
        iceServers: [
          { urls: ['turn:turn.example.org:3478'], username: 'temporary', credential: 'temporary' },
        ],
      })
    }
    if (u.hostname === 'fcm.googleapis.com' && u.pathname.includes('messages:send')) {
      assert.equal(init.headers.Authorization, 'Bearer temporary')
      const { message } = JSON.parse(init.body)
      assert.equal(message.data.kind, 'chat')
      assert.equal(message.notification.title, 'Новое сообщение')
      targets.push('android')
      return Response.json({ name: 'sent' })
    }
    if (u.hostname === 'api.sandbox.push.apple.com') {
      assert.match(init.headers.authorization, /^bearer ey/)
      assert.equal(init.headers['apns-push-type'], 'alert')
      assert.equal(JSON.parse(init.body).kind, 'chat')
      targets.push('ios')
      return new Response(null, { status: 200 })
    }
    assert.equal(u.href, endpoint)
    const headers = new Headers(init.headers)
    assert.equal(headers.get('content-encoding'), 'aes128gcm')
    assert.match(headers.get('authorization'), /^vapid /)
    assert.equal(init.redirect, 'error')
    assert.ok(Number(headers.get('ttl')) <= 900)
    pushes++
    return new Response(null, { status: 410 })
  })
  const call = async (user, path, body = {}, status = 200) => {
    const req = new Request('https://worker.example/api/' + path, {
      method: 'POST',
      headers: {
        Origin: origin,
        Authorization: 'Bearer ' + tokens[user],
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    })
    const res = await worker.fetch(req, env)
    assert.equal(res.status, status, [path, user, 'status', res.status].join(' '))
    return res.json()
  }
  await call('third', 'turn-credentials', {}, 403)
  await call('alice', 'turn-credentials', { uid: 'bob' }, 400)
  for (let i = 0; i < 4; i++) await call('alice', 'turn-credentials')
  await call('alice', 'turn-credentials', {}, 429)
  assert.equal(turns, 4)
  await call('bob', 'push/subscribe', subscription)
  await call('alice', 'push/unsubscribe', { endpoint }, 403)
  await call('alice', 'push/subscribe', subscription, 403)
  await call('alice', 'invites/notify', { id: crypto.randomUUID() }, 403)
  values['/rooms/main/profiles/bob'] = { dnd: true }
  await call('alice', 'invites/notify', { id: invite.id })
  assert.equal(pushes, 0)
  values['/rooms/main/profiles/bob'].dnd = false
  await call('alice', 'invites/notify', { id: invite.id })
  assert.equal(pushes, 1)
  assert.deepEqual(values['/workerOnly/devices'], {})
  await call('alice', 'invites/notify', { id: invite.id }, 429)
  assert.equal(pushes, 1)
  await call('third', 'widgets/create', {}, 403)
  const { token } = await call('alice', 'widgets/create')
  const snapshot = async (key) =>
    worker.fetch(
      new Request('https://worker.example/api/widgets/presence', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + key },
      }),
      env,
    )
  values['/rooms/main/presence'] = {
    bob: {
      phone: { beat: Date.now(), since: Date.now(), joined: true, mic: true, connection: 'internal' },
    },
  }
  assert.equal(JSON.stringify(values['/workerOnly/widgets']).includes(token), false)
  const data = await (await snapshot(token)).json()
  assert.equal(data.state, 'Партнёр ждёт')
  assert.deepEqual(Object.keys(data).sort(), ['at', 'avatar', 'name', 'since', 'state', 'status'])
  values['/rooms/main/presence'].bob.phone.beat -= 110000
  assert.equal((await (await snapshot(token)).json()).state, 'Комната свободна')
  await call('bob', 'widgets/revoke')
  assert.equal((await snapshot(token)).status, 200)
  await call('alice', 'widgets/revoke')
  assert.equal((await snapshot(token)).status, 401)
  const id = crypto.randomUUID(),
    deviceId = crypto.randomUUID()
  env.ENABLE_FCM = 'true'
  const apns = await generateKeyPair('ES256', { extractable: true })
  Object.assign(env, {
    APNS_TEAM_ID: 'test',
    APNS_KEY_ID: 'test',
    APNS_KEY: await exportPKCS8(apns.privateKey),
    APNS_BUNDLE_ID: 'app.ourplace.together',
    APNS_SANDBOX: 'true',
  })
  await call('bob', 'native/subscribe', { platform: 'ios', token: 'a'.repeat(64), events: {} })
  await call('bob', 'native/subscribe', {
    platform: 'android',
    token: deviceId,
    events: { arrival: false },
  })
  await call('third', 'native/subscribe', { platform: 'android', token: deviceId, events: {} }, 403)
  await call('alice', 'events/notify', { kind: 'chat', id }, 403)
  values['/rooms/main/chat/' + id] = { author: 'alice', at: Date.now() }
  // Bob has the app open on screen: no push, and the throttle stays unused.
  values['/rooms/main/presence'] = {
    bob: { phone: { beat: Date.now(), since: Date.now(), fg: true, joined: false } },
  }
  values['/rooms/main/presence/bob'] = values['/rooms/main/presence'].bob
  assert.deepEqual(await call('alice', 'events/notify', { kind: 'chat', id }), {
    queued: 0,
    active: true,
  })
  assert.deepEqual(targets, [])
  // A foreground flag without a fresh heartbeat belongs to a frozen tab.
  values['/rooms/main/presence/bob'].phone.beat -= 60000
  assert.equal((await call('alice', 'events/notify', { kind: 'chat', id })).queued, 2)
  assert.deepEqual(targets.sort(), ['android', 'ios'])
  await call('alice', 'events/notify', { kind: 'chat', id }, 429)
  await call('bob', 'native/unsubscribe', { token: deviceId })
})
