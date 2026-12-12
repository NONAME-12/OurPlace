import { initializeApp } from 'firebase/app'
import { getAuth, connectAuthEmulator } from 'firebase/auth'
import { getDatabase, connectDatabaseEmulator, ref } from 'firebase/database'
const env = import.meta.env
const e2e = import.meta.env.DEV && import.meta.env.MODE === 'e2e'
export const demo = import.meta.env.DEV && (import.meta.env.MODE === 'demo' || e2e)
const localProject = e2e ? 'demo-ourplace-e2e' : 'demo-ourplace'
export const appName = env.VITE_APP_NAME || 'OurPlace'
export const workerUrl = demo ? '' : env.VITE_WORKER_URL?.replace(/\/$/, '') || ''
export const vapid = demo ? '' : env.VITE_VAPID_PUBLIC_KEY || ''
const config = demo
  ? {
      apiKey: 'demo-only',
      authDomain: 'localhost',
      projectId: localProject,
      databaseURL: 'https://' + localProject + '-default-rtdb.firebaseio.com',
      appId: '1:000:web:demo',
    }
  : {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      databaseURL: env.VITE_FIREBASE_DATABASE_URL,
      appId: env.VITE_FIREBASE_APP_ID,
    }
export const configured = Object.values(config).every(Boolean)
const app = configured ? initializeApp(config) : undefined
export const auth = app ? getAuth(app) : null
export const db = app ? getDatabase(app) : null
if (demo && auth && db) {
  connectAuthEmulator(auth, e2e ? 'http://127.0.0.1:9199' : 'http://127.0.0.1:9099', {
    disableWarnings: true,
  })
  connectDatabaseEmulator(db, '127.0.0.1', e2e ? 9100 : 9000)
}
export const roomRef = (path: string) => ref(db!, 'rooms/main/' + path)
export async function api(path: string, body: object = {}) {
  if (!workerUrl || !auth?.currentUser) throw Error('Cloudflare Worker не настроен')
  const result = await fetch(workerUrl + '/api/' + path, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + (await auth.currentUser.getIdToken()),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  })
  if (!result.ok) throw Error('Worker вернул ошибку ' + result.status)
  return result.json()
}
