import { createECDH } from 'node:crypto'
import { writeFileSync, mkdirSync } from 'node:fs'
const key = createECDH('prime256v1')
key.generateKeys()
mkdirSync('.local', { recursive: true })
const file = '.local/vapid-private.txt'
const secret = Buffer.alloc(32)
const raw = key.getPrivateKey()
raw.copy(secret, secret.length - raw.length)
writeFileSync(file, secret.toString('base64url'), { flag: 'wx', mode: 0o600 })
console.log('VAPID_PUBLIC_KEY=' + key.getPublicKey().toString('base64url'))
console.log(
  'Закрытый ключ сохранен в ' +
    file +
    '. Передайте только в wrangler secret put через стандартный ввод.',
)
