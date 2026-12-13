import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { App } from '@capacitor/app'
import { Network } from '@capacitor/network'
import { PushNotifications as Push } from '@capacitor/push-notifications'
import { api, workerUrl } from './config'
import type { Room } from './room'

export const native = Capacitor.isNativePlatform()
export const platform = Capacitor.getPlatform()
type Info = { name: string; avatar: string; state: string; status: string; at: number; since: number }
const bridge = registerPlugin<{
  sync(o: { active: boolean; mic: boolean; route?: string; info?: Info }): Promise<void>
  capabilities(): Promise<{ push: boolean }>
  widget(o: { url: string; token: string }): Promise<void>
  addListener(key: 'control', cb: (e: { action: string }) => void): Promise<PluginListenerHandle>
}>('RoomNative')
export const nativeKey = 'ourplace.nativeToken'
export function provision(token: string) {
  return bridge.widget({ url: token ? workerUrl : '', token })
}
export const subscribed = () => native && !!localStorage.getItem(nativeKey)
export async function registerPush(events: Record<string, boolean>) {
  if (!(await bridge.capabilities()).push)
    throw Error('Нужна сборка с настройками FCM или APNs. См. инструкцию для телефона.')
  if ((await Push.requestPermissions()).receive !== 'granted')
    throw Error('Уведомления отключены в настройках системы.')
  const token = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('Нет ответа от службы уведомлений')), 15000)
    const handlers = [
      Push.addListener('registration', (t) => resolve(t.value)),
      Push.addListener('registrationError', (e) => reject(Error(e.error))),
    ]
    void Promise.all(handlers)
      .then(() => Push.register())
      .catch(reject)
    void new Promise((done) => setTimeout(done, 15500)).then(() => {
      clearTimeout(timer)
      for (const p of handlers) void p.then((h) => h.remove())
    })
  })
  await api('native/subscribe', { token, platform, events })
  localStorage.setItem(nativeKey, token)
}
export async function dropNative() {
  const token = localStorage.getItem(nativeKey)
  if (!token) return
  try {
    await api('native/unsubscribe', { token })
  } finally {
    localStorage.removeItem(nativeKey)
    await Push.unregister()
  }
}
export function startNative(r: Room) {
  let stopped = false,
    previous = '',
    last = 0,
    network = ''
  const sync = () => {
    if (stopped) return
    const joined = r.online && !!r.partnerVoice
    const invited = Object.values(r.invites).some(
      (i) => i.to === r.uid && i.status === 'pending' && i.at + 900000 > r.now(),
    )
    const state = !r.online
      ? 'Нет связи'
      : invited
        ? 'Приглашение'
        : joined
          ? r.inRoom
            ? 'Вы вместе'
            : 'Партнёр ждёт'
          : r.inRoom
            ? 'Вы в комнате'
            : r.other.dnd
              ? 'Недоступен'
              : 'Комната свободна'
    const room = r.sessions[r.partner]?.[r.partnerVoice]
    const info = {
      name: r.other.name,
      avatar:
        ({ moon: '☾', leaf: '✿', sun: '☀', star: '✦' } as Record<string, string>)[r.other.avatar] || '✦',
      state,
      status: r.status(r.partner),
      at: Date.now(),
      since: room?.voiceAt || room?.since || 0,
    }
    const active = !!(
      r.voiceHere &&
      r.flags.joined &&
      joined &&
      r.voice?.link.stats.state === 'connected' &&
      (r.flags.mic || (!r.deafen && r.remote?.mic))
    )
    const payload = {
      active,
      mic: active && r.flags.mic,
      route: r.prefs.route,
      info: r.online ? info : undefined,
    }
    const key = JSON.stringify(payload, (k, v) => (k === 'at' ? 0 : v))
    if (previous === key && Date.now() - last < 60000) return
    last = Date.now()
    previous = key
    void bridge.sync(payload).catch(() => r.notice('Проверьте разрешения на фоновый звонок.'))
  }
  const open = (url: string) => {
    if (url.startsWith('ourplace://room')) location.hash = '/home'
  }
  const handles = [
    bridge.addListener('control', ({ action }) => {
      if (action === 'leave') r.leave()
      if (action === 'mute' && r.flags.mic) void r.toggle('mic').catch(() => r.leave())
      if (action === 'route') r.notice('Устройство недоступно. Выбран системный выход.')
      if (action === 'restricted') r.notice('Система ограничила фоновый звонок.')
    }),
    App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) {
        previous = ''
        sync()
      }
    }),
    App.addListener('appUrlOpen', (e) => open(e.url)),
    Network.addListener('networkStatusChange', (s) => {
      if (
        s.connected &&
        network !== s.connectionType &&
        network &&
        r.voice?.link.pc.connectionState !== 'connected'
      )
        r.reconnect()
      network = s.connectionType
    }),
    Push.addListener('pushNotificationActionPerformed', ({ notification: { data } }) => {
      location.hash =
        data?.kind === 'chat'
          ? '/home?chat=1'
          : data?.kind === 'invite'
            ? '/invites'
            : data?.kind === 'plan'
              ? '/plans'
              : '/home'
    }),
  ]
  void App.getLaunchUrl().then((v) => {
    if (v) open(v.url)
  })
  void Network.getStatus().then((s) => {
    network = s.connectionType
  })
  if (subscribed())
    void registerPush(r.prefs.events).catch(() => r.notice('Проверьте подключение уведомлений.'))
  sync()
  const off = r.subscribe(sync)
  return () => {
    stopped = true
    off()
    void bridge.sync({ active: false, mic: false })
    for (const p of handles) void p.then((h) => h.remove())
  }
}
