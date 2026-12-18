import { createRemoteJWKSet, importPKCS8, jwtVerify, SignJWT } from 'jose'
import { buildPushPayload } from '@block65/webcrypto-web-push'
const google = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
)
const idPattern = /^[A-Za-z0-9_-]{16,80}$/
const safeUid = /^[A-Za-z0-9_-]{1,128}$/
class HttpError extends Error {
  constructor(status) {
    super('Request rejected')
    this.status = status
  }
}
const deny = (status) => {
  throw new HttpError(status)
}
export async function verify(token, project, keys = google) {
  const { payload } = await jwtVerify(token, keys, {
    algorithms: ['RS256'],
    audience: project,
    issuer: 'https://securetoken.google.com/' + project,
    maxTokenAge: '1h',
    requiredClaims: ['exp', 'iat', 'sub', 'auth_time'],
  })
  if (
    !safeUid.test(payload.sub) ||
    typeof payload.auth_time !== 'number' ||
    payload.auth_time > Date.now() / 1000 ||
    payload.iat > Date.now() / 1000
  )
    deny(401)
  return payload.sub
}
let credential
async function access(env) {
  if (credential && credential.email === env.FIREBASE_CLIENT_EMAIL && credential.until > Date.now())
    return credential.token
  const key = await importPKCS8(env.FIREBASE_PRIVATE_KEY.replace(/\\n/g, '\n'), 'RS256')
  const jwt = await new SignJWT({
    scope:
      'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/firebase.messaging',
  })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(env.FIREBASE_CLIENT_EMAIL)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt()
    .setExpirationTime('55m')
    .sign(key)
  const r = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  })
  if (!r.ok) deny(503)
  const value = await r.json()
  credential = {
    email: env.FIREBASE_CLIENT_EMAIL,
    token: value.access_token,
    until: Date.now() + (value.expires_in - 120) * 1000,
  }
  return credential.token
}
async function database(env, path, options = {}) {
  const url = new URL(env.FIREBASE_DATABASE_URL)
  if (url.protocol !== 'https:' || !/\.(firebaseio\.com|firebasedatabase\.app)$/.test(url.hostname))
    deny(503)
  url.pathname = path + '.json'
  const res = await fetch(url, {
    ...options,
    redirect: 'error',
    headers: { Authorization: 'Bearer ' + (await access(env)), ...options.headers },
  })
  if (!res.ok && res.status !== 412) deny(503)
  return res
}
async function atomic(env, path, change) {
  for (let i = 0; i < 4; i++) {
    const old = await database(env, path, { headers: { 'X-Firebase-ETag': 'true' } })
    const next = change(await old.json())
    const put = await database(env, path, {
      method: 'PUT',
      headers: { 'If-Match': old.headers.get('etag'), 'Content-Type': 'application/json' },
      body: JSON.stringify(next),
    })
    if (put.ok) return
  }
  deny(409)
}
export function allowedEndpoint(endpoint) {
  try {
    const u = new URL(endpoint)
    return (
      endpoint.length <= 2048 &&
      u.protocol === 'https:' &&
      !u.username &&
      !u.password &&
      !u.port &&
      !u.hash &&
      u.pathname.length > 1 &&
      (['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(
        u.hostname,
      ) ||
        /^[a-z0-9-]+\.(?:notify\.windows\.com|push\.apple\.com)$/.test(u.hostname))
    )
  } catch {
    return false
  }
}
async function digest(s) {
  return Array.from(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))),
    (n) => n.toString(16).padStart(2, '0'),
  ).join('')
}
async function body(req) {
  if (req.headers.get('content-type')?.split(';')[0] !== 'application/json') deny(415)
  if (Number(req.headers.get('content-length')) > 4096) deny(413)
  let size = 0
  const chunks = []
  const reader = req.body?.getReader()
  if (!reader) deny(400)
  for (;;) {
    const { value, done } = await reader.read()
    if (done) break
    size += value.length
    if (size > 4096) {
      await reader.cancel()
      deny(413)
    }
    chunks.push(value)
  }
  try {
    const obj = JSON.parse(await new Blob(chunks).text())
    if (!obj || Array.isArray(obj) || typeof obj !== 'object') deny(400)
    return obj
  } catch {
    deny(400)
  }
}
const exact = (obj, keys) =>
  Object.keys(obj).every((k) => keys.includes(k)) && keys.every((k) => Object.hasOwn(obj, k))

const types = {
  arrival: 'Партнёр вошёл в комнату',
  departure: 'Партнёр вышел',
  waiting: 'Партнёр ждёт вас',
  chat: 'Новое сообщение',
  invite: 'Приглашение в комнату',
  plan: 'Скоро встреча',
}
function preferences(events = {}) {
  if (
    !events ||
    Array.isArray(events) ||
    typeof events !== 'object' ||
    Object.keys(events).some((k) => !Object.hasOwn(types, k) || typeof events[k] !== 'boolean')
  )
    deny(400)
  return events
}
const read = async (env, p) => (await database(env, p)).json()
const widgets = '/workerOnly/widgets'
const fresh = (rows) =>
  Object.values(rows || {})
    .filter((p) => p.joined && Date.now() - (p.beat || p.since) < 105000)
    .sort((a, b) => (b.voiceAt || b.since) - (a.voiceAt || a.since))[0]
async function snapshot(env, uid, other) {
  const [presence, profile, availability, invite] = await Promise.all(
    ['presence', 'profiles/' + other, 'availability/' + other, 'invites/' + other].map((p) =>
      read(env, '/rooms/main/' + p),
    ),
  )
  const self = fresh(presence?.[uid]),
    guest = fresh(presence?.[other])
  const a =
    availability && (!availability.until || availability.until > Date.now()) ? availability : null
  const pending = invite?.to === uid && invite.status === 'pending' && invite.at + 900000 > Date.now()
  const labels = {
    wait: 'Жду тебя',
    busy: 'Занимаюсь делами',
    dnd: 'Не беспокоить',
    free: 'Свободен',
    near: 'Побудем рядом',
    offline: 'Не в сети',
  }
  const state = pending
    ? 'Приглашение'
    : guest
      ? self
        ? 'Вы вместе'
        : 'Партнёр ждёт'
      : self
        ? 'Вы в комнате'
        : profile?.dnd || a?.state === 'offline' || a?.state === 'dnd'
          ? 'Недоступен'
          : a?.state === 'wait'
            ? 'Партнёр ждёт'
            : 'Комната свободна'
  return {
    at: Date.now(),
    since: guest?.voiceAt || guest?.since || 0,
    avatar: { moon: '☾', leaf: '✿', sun: '☀', star: '✦' }[profile?.avatar] || '✦',
    name: profile?.name || 'Партнёр',
    state,
    status: profile?.dnd
      ? 'Не беспокоить'
      : a
        ? [labels[a.state], a.text].filter(Boolean).join(' · ')
        : '',
  }
}
async function widgetKeys(env, uid, create) {
  const token = crypto.getRandomValues(new Uint8Array(32))
  const value = Array.from(token, (b) => b.toString(16).padStart(2, '0')).join('')
  const hash = await digest(value)
  const expires = Date.now() + 90 * 86400000
  await atomic(env, widgets, (old) => {
    const next = Object.fromEntries(
      Object.entries(old || {}).filter(([, v]) => v.expires > Date.now() && (create || v.uid !== uid)),
    )
    if (create) {
      if (Object.values(next).filter((v) => v.uid === uid).length >= 12) deny(429)
      next[hash] = { uid, expires }
    }
    return next
  })
  return create ? { token: value, expires } : { ok: true }
}
async function nativePush(env, s, kind, id, ttl) {
  const title = types[kind]
  const body = 'Открыть OurPlace'
  if (s.platform === 'android') {
    return fetch(
      'https://fcm.googleapis.com/v1/projects/' +
        encodeURIComponent(env.FIREBASE_PROJECT_ID) +
        '/messages:send',
      {
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + (await access(env)), 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: {
            token: s.token,
            notification: { title, body },
            data: { kind, id },
            android: { ttl: ttl + 's', priority: 'HIGH', notification: { tag: kind, sound: 'default' } },
          },
        }),
      },
    )
  }
  const key = await importPKCS8(env.APNS_KEY.replace(/\\n/g, '\n'), 'ES256')
  const jwt = await new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: env.APNS_KEY_ID })
    .setIssuer(env.APNS_TEAM_ID)
    .setIssuedAt()
    .sign(key)
  const host = env.APNS_SANDBOX === 'true' ? 'api.sandbox.push.apple.com' : 'api.push.apple.com'
  return fetch('https://' + host + '/3/device/' + s.token, {
    method: 'POST',
    redirect: 'error',
    headers: {
      authorization: 'bearer ' + jwt,
      'apns-topic': env.APNS_BUNDLE_ID,
      'apns-push-type': 'alert',
      'apns-expiration': String(Math.floor(Date.now() / 1000) + ttl),
      'content-type': 'application/json',
    },
    body: JSON.stringify({ aps: { alert: { title, body }, sound: 'default', badge: 1 }, kind, id }),
  })
}
async function deliver(env, uid, other, kind, eventId, ttl) {
  const devices = '/workerOnly/devices'
  const profile = await read(env, '/rooms/main/profiles/' + other)
  const availability = await read(env, '/rooms/main/availability/' + other)
  if (
    profile?.dnd ||
    (availability?.state === 'dnd' && (!availability.until || availability.until > Date.now()))
  )
    return { queued: 0 }
  // A device with the app on screen shows the event itself. Skipping the push
  // matters on iPhone: Safari revokes a subscription after a few pushes that
  // end without a visible notification. Stale sessions do not count.
  const sessions = (await read(env, '/rooms/main/presence/' + other)) || {}
  if (
    Object.values(sessions).some(
      (p) => p?.fg === true && typeof p.beat === 'number' && Date.now() - p.beat < 45000,
    )
  )
    return { queued: 0, active: true }
  await atomic(env, '/workerOnly/lastPush/' + uid + (kind === 'invite' ? '' : '-' + kind), (old) => {
    if (old?.id === eventId || old?.at > Date.now() - (kind === 'invite' ? 60000 : 15000)) deny(429)
    return { id: eventId, at: Date.now() }
  })
  const all = (await read(env, devices)) || {}
  let queued = 0
  const results = await Promise.allSettled(
    Object.entries(all)
      .filter(([, s]) => s.uid === other && s.events?.[kind] !== false)
      .map(async ([key, s]) => {
        let res
        if (s.platform) {
          res = await nativePush(env, s, kind, eventId, ttl)
        } else {
          if (!allowedEndpoint(s.endpoint)) return
          const payload = await buildPushPayload(
            { data: JSON.stringify({ id: eventId, kind }), options: { ttl } },
            s,
            {
              subject: env.VAPID_SUBJECT,
              publicKey: env.VAPID_PUBLIC_KEY,
              privateKey: env.VAPID_PRIVATE_KEY,
            },
          )
          res = await fetch(s.endpoint, { ...payload, redirect: 'error' })
        }
        if (res.ok) {
          queued++
          return
        }
        if (
          res.status === 410 ||
          (res.status === 404 && !s.platform) ||
          (res.status === 404 && s.platform === 'android' && (await res.text()).includes('UNREGISTERED'))
        ) {
          await atomic(env, devices, (old) => {
            if (
              old?.[key]?.uid === other &&
              old[key].token === s.token &&
              old[key].keys?.auth === s.keys?.auth
            )
              delete old[key]
            return old
          })
        } else deny(502)
      }),
  )
  if (!queued && results.some((r) => r.status === 'rejected')) deny(502)
  return { queued }
}
async function event(env, uid, other, input) {
  const { kind, id } = input
  if (
    !exact(input, ['kind', 'id']) ||
    !['arrival', 'departure', 'chat', 'waiting'].includes(kind) ||
    typeof id !== 'string' ||
    !idPattern.test(id)
  )
    deny(400)
  const db = '/rooms/main/'
  let stamp
  if (kind === 'chat') {
    const msg = await read(env, db + 'chat/' + id)
    if (msg?.author !== uid) deny(403)
    stamp = msg.at
  } else if (kind === 'waiting') {
    const a = await read(env, db + 'availability/' + uid)
    if (a?.state !== 'wait') deny(403)
    stamp = a.at
  } else {
    const list = await read(env, db + 'presence/' + uid)
    const p = list?.[id]
    if (!p || !p.voiceAt || p.joined !== (kind === 'arrival') || (kind === 'departure' && fresh(list)))
      deny(403)
    stamp = kind === 'arrival' ? p.voiceAt : p.beat
  }
  if (!Number.isFinite(stamp) || Math.abs(stamp - Date.now()) > 60000) deny(403)
  return deliver(env, uid, other, kind, (await digest(kind + id + stamp)).slice(0, 40), 120)
}

async function route(req, env, path) {
  const authorization = req.headers.get('authorization') || ''
  if (!authorization.startsWith('Bearer ') || authorization.length > 8192) deny(401)
  let uid
  if (path === 'widgets/presence') {
    const token = authorization.slice(7)
    if (!/^[0-9a-f]{64}$/.test(token)) deny(401)
    const item = await read(env, widgets + '/' + (await digest(token)))
    if (!item || item.expires <= Date.now() || !safeUid.test(item.uid)) deny(401)
    uid = item.uid
  } else
    try {
      uid = await verify(authorization.slice(7), env.FIREBASE_PROJECT_ID)
    } catch {
      deny(401)
    }
  const input = path === 'widgets/presence' ? {} : await body(req)
  const members = await (await database(env, '/rooms/main/members')).json()
  const ids = Object.keys(members || {}).filter((k) => members[k] === true)
  if (ids.length !== 2 || !ids.includes(uid) || !ids.every((id) => safeUid.test(id))) deny(403)
  const other = ids.find((k) => k !== uid)
  const devices = '/workerOnly/devices',
    key = encodeURIComponent(uid)
  if (path === 'widgets/presence') return snapshot(env, uid, other)
  if (path === 'events/notify') return event(env, uid, other, input)
  if (path === 'widgets/create' || path === 'widgets/revoke') {
    if (!exact(input, [])) deny(400)
    return widgetKeys(env, uid, path === 'widgets/create')
  }
  if (path === 'turn-credentials') {
    const host = input.client === 'host'
    if (!exact(input, host ? ['client'] : [])) deny(400)
    if (host && (await read(env, '/rooms/main/hostUid')) !== uid) deny(403)
    if (env.ENABLE_TURN !== 'true' || !env.TURN_KEY_ID || !env.TURN_API_TOKEN) deny(503)
    // Every device caches its credentials for 40 minutes. Allow a few
    // requests a minute so a phone and a laptop can start together.
    await atomic(env, '/workerOnly/turnLimits/' + (host ? 'host/' : '') + key, (old) => {
      if (!old || typeof old !== 'object' || old.start + 60000 < Date.now())
        return { start: Date.now(), count: 1 }
      if (old.count >= 4) deny(429)
      return { ...old, count: old.count + 1 }
    })
    const r = await fetch(
      'https://rtc.live.cloudflare.com/v1/turn/keys/' +
        encodeURIComponent(env.TURN_KEY_ID) +
        '/credentials/generate-ice-servers',
      {
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + env.TURN_API_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: host ? 10800 : 3600 }),
      },
    )
    if (!r.ok) deny(502)
    const result = await r.json()
    if (!Array.isArray(result.iceServers)) deny(502)
    return { iceServers: result.iceServers }
  }
  if (['push/subscribe', 'push/unsubscribe', 'native/subscribe', 'native/unsubscribe'].includes(path)) {
    await atomic(env, '/workerOnly/deviceLimits/' + key, (old) => {
      if (!old || old.start + 60000 < Date.now()) return { start: Date.now(), count: 1 }
      if (old.count >= 10) deny(429)
      return { ...old, count: old.count + 1 }
    })
    const sub = path.endsWith('/subscribe')
    if (path.startsWith('native/')) {
      const { token, platform } = input
      if (
        !exact(input, sub ? ['token', 'platform', 'events'] : ['token']) ||
        typeof token !== 'string' ||
        !/^[a-zA-Z0-9_:-]{32,4096}$/.test(token)
      )
        deny(400)
      if (sub && !['android', 'ios'].includes(platform)) deny(400)
      if (platform === 'ios' && !/^[0-9a-f]{32,200}$/i.test(token)) deny(400)
      if (
        platform === 'ios' &&
        (!env.APNS_KEY || !env.APNS_TEAM_ID || !env.APNS_BUNDLE_ID || !env.APNS_KEY_ID)
      )
        deny(503)
      if (platform === 'android' && env.ENABLE_FCM !== 'true') deny(503)
      const hash = await digest(token)
      await atomic(env, devices, (old) => {
        const map = old || {}
        if (map[hash] && map[hash].uid !== uid) deny(403)
        if (!sub) {
          delete map[hash]
          return map
        }
        if (!map[hash] && Object.values(map).filter((v) => v.uid === uid).length >= 8) deny(429)
        map[hash] = { uid, platform, token, events: preferences(input.events) }
        return map
      })
      return { ok: true }
    }
    if (
      !exact(
        input,
        sub ? ['endpoint', 'keys', ...('events' in input ? ['events'] : [])] : ['endpoint'],
      ) ||
      typeof input.endpoint !== 'string' ||
      !allowedEndpoint(input.endpoint)
    )
      deny(400)
    if (
      sub &&
      (!input.keys ||
        !exact(input.keys, ['p256dh', 'auth']) ||
        !/^[A-Za-z0-9_-]{87}$/.test(input.keys.p256dh) ||
        !/^[A-Za-z0-9_-]{22}$/.test(input.keys.auth))
    )
      deny(400)
    const id = await digest(input.endpoint)
    await atomic(env, devices, (existing) => {
      const map = existing || {}
      if (map[id] && map[id].uid !== uid) deny(403)
      if (!sub) {
        delete map[id]
        return map
      }
      if (!map[id] && Object.values(map).filter((v) => v.uid === uid).length >= 8) deny(429)
      map[id] = { uid, endpoint: input.endpoint, keys: input.keys, events: preferences(input.events) }
      return map
    })
    return { ok: true }
  }
  if (path === 'invites/notify') {
    if (!exact(input, ['id']) || typeof input.id !== 'string' || !idPattern.test(input.id)) deny(400)
    const invite = await (await database(env, '/rooms/main/invites/' + key)).json()
    if (
      !invite ||
      !Number.isFinite(invite.at) ||
      invite.id !== input.id ||
      invite.from !== uid ||
      invite.to !== other ||
      invite.status !== 'pending' ||
      invite.at + 900000 <= Date.now() ||
      invite.at > Date.now() + 2000
    )
      deny(403)
    return deliver(
      env,
      uid,
      other,
      'invite',
      invite.id,
      Math.max(1, Math.floor((invite.at + 900000 - Date.now()) / 1000)),
    )
  }
  deny(404)
}
// Optional Cloudflare Cron Trigger. No client can supply the reminder time or recipients.
export async function reminders(env) {
  const now = Date.now()
  const plans = await read(env, '/rooms/main/plans')
  const due = Object.entries(plans || {})
    .filter(([, p]) => !p.done && p.date > now && p.date <= now + 900000)
    .sort((a, b) => a[1].date - b[1].date)[0]
  if (!due) return
  const users = Object.entries((await read(env, '/rooms/main/members')) || {})
    .filter(([uid, v]) => v === true && safeUid.test(uid))
    .map(([uid]) => uid)
  if (users.length !== 2) return
  const id = (await digest(due[0] + '-' + due[1].date)).slice(0, 40)
  await Promise.all(
    users.map((uid) =>
      deliver(env, uid, uid, 'plan', id, Math.ceil((due[1].date - now) / 1000)).catch((e) => {
        if (e.status !== 429) throw e
      }),
    ),
  )
}
export default {
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(reminders(env))
  },
  async fetch(req, env) {
    const origin =
      req.headers.get('origin') ||
      (new URL(req.url).pathname === '/api/widgets/presence' ? 'widget' : '')
    if (
      !origin ||
      (!(origin === 'widget' && !req.headers.has('origin')) &&
        !env.ALLOWED_ORIGINS?.split(',')
          .map((s) => s.trim())
          .includes(origin))
    )
      return new Response(null, { status: 403 })
    const headers = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization, Content-Type',
      Vary: 'Origin',
      'Cache-Control': 'no-store',
    }
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (req.method !== 'POST') return new Response(null, { status: 405, headers })
    const path = new URL(req.url).pathname
    if (
      ![
        '/api/push/subscribe',
        '/api/push/unsubscribe',
        '/api/invites/notify',
        '/api/turn-credentials',
        '/api/events/notify',
        '/api/native/subscribe',
        '/api/native/unsubscribe',
        '/api/widgets/create',
        '/api/widgets/revoke',
        '/api/widgets/presence',
      ].includes(path)
    )
      return new Response(null, { status: 404, headers })
    try {
      return Response.json(await route(req, env, path.slice(5)), { headers })
    } catch (e) {
      return Response.json(
        { error: 'Запрос не выполнен' },
        { status: e instanceof HttpError ? e.status : 503, headers },
      )
    }
  },
}
