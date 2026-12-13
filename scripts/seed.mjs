// This script only contacts loopback emulators of the fixed demo project.
const e2e = process.argv.includes('--e2e')
const auth = e2e ? 'http://127.0.0.1:9199' : 'http://127.0.0.1:9099'
const db = (e2e ? 'http://127.0.0.1:9100' : 'http://127.0.0.1:9000') + '/rooms/main'
const ns = e2e ? '?ns=demo-ourplace-e2e-default-rtdb' : '?ns=demo-ourplace-default-rtdb'
const members = {}
for (const [index, name] of ['Первый участник', 'Второй участник'].entries()) {
  const credentials = {
    email: 'seat' + (index + 1) + '@ourplace.test',
    password: 'local-movie-night',
    returnSecureToken: true,
  }
  const request = async (method) =>
    (
      await fetch(auth + '/identitytoolkit.googleapis.com/v1/accounts:' + method + '?key=demo-only', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials),
      })
    ).json()
  let account = await request('signUp')
  if (account.error?.message === 'EMAIL_EXISTS') account = await request('signInWithPassword')
  if (!account.localId) throw Error('Не удалось создать тестовый аккаунт')
  members[account.localId] = true
  const profile = await fetch(db + '/profiles/' + account.localId + '.json' + ns, {
    headers: { Authorization: 'Bearer owner' },
  })
  if ((await profile.json()) === null)
    await put('/profiles/' + account.localId, { name, avatar: index ? 'moon' : 'star', dnd: false })
}
await put('/members', members)
await put('/hostUid', Object.keys(members)[0])
console.log('Готовы два локальных аккаунта seat1 и seat2 @ourplace.test')
async function put(path, value) {
  const r = await fetch(db + path + '.json' + ns, {
    method: 'PUT',
    headers: { Authorization: 'Bearer owner' },
    body: JSON.stringify(value),
  })
  if (!r.ok) throw Error('Ошибка записи в эмулятор ' + r.status)
}
