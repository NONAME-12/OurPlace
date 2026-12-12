import { api, vapid, workerUrl } from './config'
export const pushAvailable = () =>
  !!workerUrl &&
  !!vapid &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window
export async function subscribe() {
  if (!pushAvailable()) throw Error('Нужны HTTPS, опубликованный Worker и публичный ключ VAPID')
  if ((await Notification.requestPermission()) !== 'granted')
    throw Error('Уведомления запрещены в настройках браузера')
  const reg = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL)
  if (!reg?.active) throw Error('Установите production-сборку с активным Service Worker')
  const key = Uint8Array.from(atob(vapid.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
  const sub =
    (await reg.pushManager.getSubscription()) ||
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }))
  try {
    await api('push/subscribe', { endpoint: sub.endpoint, keys: sub.toJSON().keys })
  } catch (e) {
    await sub.unsubscribe()
    throw e
  }
}
export async function unsubscribe() {
  if (!('serviceWorker' in navigator)) return
  const reg = await navigator.serviceWorker.getRegistration(import.meta.env.BASE_URL)
  const sub = await reg?.pushManager?.getSubscription()
  if (!sub) return
  try {
    await api('push/unsubscribe', { endpoint: sub.endpoint })
  } finally {
    await sub.unsubscribe()
  }
}
