import test from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPair, SignJWT } from 'jose'
import worker, { verify, allowedEndpoint } from '../worker/index.mjs'
const project = 'ourplace-test'
test('Worker проверяет подпись, аудиторию, срок и учетную запись', async () => {
  const keys = await generateKeyPair('RS256'),
    other = await generateKeyPair('RS256')
  const issue = (sub = 'alice', aud = project, exp = '1h') =>
    new SignJWT({ auth_time: Math.floor(Date.now() / 1000) })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuer('https://securetoken.google.com/' + project)
      .setAudience(aud)
      .setSubject(sub)
      .setIssuedAt()
      .setExpirationTime(exp)
      .sign(keys.privateKey)
  const valid = await issue()
  assert.equal(await verify(valid, project, keys.publicKey), 'alice')
  await assert.rejects(verify(valid, project, other.publicKey))
  for (const token of [
    await issue('alice', 'another-project'),
    await issue('a/b'),
    await issue('alice', project, 1),
  ])
    await assert.rejects(verify(token, project, keys.publicKey))
})
test('Web Push принимает точные адреса сервисов доставки', () => {
  assert.equal(allowedEndpoint('https://fcm.googleapis.com/fcm/send/abc'), true)
  assert.equal(allowedEndpoint('https://web.push.apple.com/abc'), true)
  for (const url of [
    'http://fcm.googleapis.com/abc',
    'https://localhost/abc',
    'https://example.org/push',
    'https://fcm.googleapis.com:9443/push',
  ])
    assert.equal(allowedEndpoint(url), false)
})
test('Приватный Worker требует Origin и Firebase ID token', async () => {
  const env = { ALLOWED_ORIGINS: 'https://room.example' }
  for (const [origin, method, status] of [
    ['https://other.example', 'OPTIONS', 403],
    ['https://room.example', 'OPTIONS', 204],
    ['https://room.example', 'POST', 401],
    ['https://room.example', 'GET', 405],
  ]) {
    const res = await worker.fetch(
      new Request('https://worker.example/api/turn-credentials', {
        method,
        headers: { Origin: origin },
      }),
      env,
    )
    assert.equal(res.status, status)
  }
})
