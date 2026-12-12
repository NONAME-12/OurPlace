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
      'https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email',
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
async function route(req, env, path) {
  const authorization = req.headers.get('authorization') || ''
  if (!authorization.startsWith('Bearer ') || authorization.length > 8192) deny(401)
  let uid
  try {
    uid = await verify(authorization.slice(7), env.FIREBASE_PROJECT_ID)
  } catch {
    deny(401)
  }
  const input = await body(req)
  const members = await (await database(env, '/rooms/main/members')).json()
  const ids = Object.keys(members || {}).filter((k) => members[k] === true)
  if (ids.length !== 2 || !ids.includes(uid)) deny(403)
  const other = ids.find((k) => k !== uid)
  const devices = '/workerOnly/devices',
    key = encodeURIComponent(uid)
  if (path === 'turn-credentials') {
    if (!exact(input, [])) deny(400)
    if (env.ENABLE_TURN !== 'true' || !env.TURN_KEY_ID || !env.TURN_API_TOKEN) deny(503)
    await atomic(env, '/workerOnly/turnLimits/' + key, (last) => {
      if (last && Date.now() - last < 60000) deny(429)
      return Date.now()
    })
    const r = await fetch(
      'https://rtc.live.cloudflare.com/v1/turn/keys/' +
        encodeURIComponent(env.TURN_KEY_ID) +
        '/credentials/generate-ice-servers',
      {
        method: 'POST',
        redirect: 'error',
        headers: { Authorization: 'Bearer ' + env.TURN_API_TOKEN, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: 3600 }),
      },
    )
    if (!r.ok) deny(502)
    const result = await r.json()
    if (!Array.isArray(result.iceServers)) deny(502)
    return { iceServers: result.iceServers }
  }
  if (path === 'push/subscribe' || path === 'push/unsubscribe') {
    await atomic(env, '/workerOnly/deviceLimits/' + key, (old) => {
      if (!old || old.start + 60000 < Date.now()) return { start: Date.now(), count: 1 }
      if (old.count >= 10) deny(429)
      return { ...old, count: old.count + 1 }
    })
    const sub = path.endsWith('/subscribe')
    if (
      !exact(input, sub ? ['endpoint', 'keys'] : ['endpoint']) ||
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
      map[id] = { uid, endpoint: input.endpoint, keys: input.keys }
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
    const profile = await (
      await database(env, '/rooms/main/profiles/' + encodeURIComponent(other))
    ).json()
    if (profile?.dnd) return { queued: 0 }
    await atomic(env, '/workerOnly/lastPush/' + key, (old) => {
      if (old?.id === invite.id || old?.at > Date.now() - 60000) deny(429)
      return { id: invite.id, at: Date.now() }
    })
    const all = (await (await database(env, devices)).json()) || {}
    let queued = 0
    const results = await Promise.allSettled(
      Object.entries(all)
        .filter(([, s]) => s.uid === other && allowedEndpoint(s.endpoint))
        .map(async ([id, s]) => {
          const payload = await buildPushPayload(
            {
              data: JSON.stringify({ id: invite.id }),
              options: { ttl: Math.max(1, Math.floor((invite.at + 900000 - Date.now()) / 1000)) },
            },
            s,
            {
              subject: env.VAPID_SUBJECT,
              publicKey: env.VAPID_PUBLIC_KEY,
              privateKey: env.VAPID_PRIVATE_KEY,
            },
          )
          const res = await fetch(s.endpoint, { ...payload, redirect: 'error' })
          if (res.ok) queued++
          else if (![404, 410].includes(res.status)) deny(502)
          if ([404, 410].includes(res.status))
            await atomic(env, devices, (old) => {
              if (old?.[id]?.uid === other && old[id].keys.auth === s.keys.auth) delete old[id]
              return old
            })
        }),
    )
    if (!queued && results.some((result) => result.status === 'rejected')) deny(502)
    return { queued }
  }
  deny(404)
}
export default {
  async fetch(req, env) {
    const origin = req.headers.get('origin')
    if (
      !origin ||
      !env.ALLOWED_ORIGINS?.split(',')
        .map((s) => s.trim())
        .includes(origin)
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
