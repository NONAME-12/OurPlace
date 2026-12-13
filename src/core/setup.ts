export type PublicConfig = {
  apiKey: string
  authDomain: string
  projectId: string
  databaseURL: string
  appId: string
  workerUrl?: string
  vapid?: string
}
export const setupKey = 'ourplace.public.v2'
export function validateSetup(raw: string): PublicConfig {
  const invalid = () => {
    throw Error('Проверьте публичный JSON Firebase, адрес базы и HTTPS-адрес Worker.')
  }
  if (raw.length > 4096) invalid()
  let data
  try {
    data = JSON.parse(raw)
  } catch {
    invalid()
  }
  if (!data || typeof data !== 'object' || 'private_key' in data) invalid()
  const { apiKey, authDomain, projectId, databaseURL, appId, workerUrl = '', vapid = '' } = data
  if (
    ![apiKey, authDomain, projectId, databaseURL, appId, workerUrl, vapid].every(
      (v) => typeof v === 'string',
    )
  )
    invalid()
  if (
    !/^[\w-]{18,100}$/.test(apiKey) ||
    !/^[a-z][a-z0-9-]{4,29}$/.test(projectId) ||
    authDomain !== projectId + '.firebaseapp.com' ||
    !/^1:\d+:web:[\da-f]+$/i.test(appId)
  )
    invalid()
  if (
    !/^https:\/\/[a-z0-9-]+(?:\.firebaseio\.com|\.[a-z0-9-]+\.firebasedatabase\.app)\/?$/.test(
      databaseURL,
    )
  )
    invalid()
  if (workerUrl && !/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+\/?$/i.test(workerUrl)) invalid()
  if (vapid && !/^[\w-]{87,88}$/.test(vapid)) invalid()
  return { apiKey, authDomain, projectId, databaseURL, appId, workerUrl, vapid }
}
export function readSetup() {
  try {
    return validateSetup(localStorage.getItem(setupKey) || '')
  } catch {
    return null
  }
}
