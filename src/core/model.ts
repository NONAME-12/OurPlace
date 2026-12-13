export const inviteKinds = {
  cinema: 'Посмотреть фильм',
  lounge: 'Поговорить',
  games: 'Поиграть',
  home: 'Побыть вместе',
} as const
export type InviteKind = keyof typeof inviteKinds
export type Invite = {
  id: string
  from: string
  to: string
  kind: InviteKind
  text: string
  at: number
  status: 'pending' | 'accepted' | 'declined' | 'cancelled'
}
export const ttl = 900_000
export const inviteStatus = (i: Invite, now: number) =>
  i.status === 'pending' && now >= i.at + ttl ? 'expired' : i.status
export type Profile = { name: string; avatar: string; dnd: boolean }
export type Presence = {
  connection?: string
  label?: string
  beat?: number
  voiceAt?: number
  playAt?: number
  speaking?: boolean
  since: number
  activity: string
  joined: boolean
  mic: boolean
  cam: boolean
  screen: boolean
  screenAudio: boolean
}
export type Sessions = Record<string, Record<string, Presence>>
export const leader = (s: Record<string, Presence> = {}) =>
  Object.keys(s).sort((a, b) => s[a].since - s[b].since || a.localeCompare(b))[0]
export const statusNames = {
  free: 'Свободен',
  wait: 'Жду тебя',
  busy: 'Занимаюсь делами',
  near: 'Просто побудем рядом',
  dnd: 'Не беспокоить',
  offline: 'Не в сети',
}
export type Availability = { state: keyof typeof statusNames; text: string; until: number; at: number }
export const fresh = (p: Presence, now: number) => now - (p.beat ?? p.since) < 105000
export function activeSessions(raw: Sessions, now: number): Sessions {
  return Object.fromEntries(
    Object.entries(raw).map(([uid, rows]) => [
      uid,
      Object.fromEntries(Object.entries(rows).filter(([, p]) => fresh(p, now))),
    ]),
  )
}
export function device(rows: Record<string, Presence> = {}, role: 'voiceAt' | 'playAt') {
  const ids = Object.keys(rows).filter((id) => role === 'playAt' || rows[id].joined)
  return ids.sort(
    (a, b) =>
      (rows[b][role] || 0) - (rows[a][role] || 0) || rows[a].since - rows[b].since || a.localeCompare(b),
  )[0]
}
export function partner(members: Record<string, boolean> | null, uid: string) {
  const list = Object.keys(members || {}).filter((k) => members![k] === true)
  return list.length === 2 && list.includes(uid) ? list.find((k) => k !== uid) : undefined
}
export function parseSource(input: string, youtube: boolean) {
  let u: URL
  try {
    u = new URL(input.trim())
  } catch {
    throw Error('Введите корректную HTTPS-ссылку')
  }
  if (u.protocol !== 'https:' || u.username || u.password)
    throw Error('Нужна HTTPS-ссылка без логина и пароля')
  if (!youtube) return u.href
  let id: string | null = null
  if (u.hostname === 'youtu.be') id = u.pathname.slice(1)
  if (
    ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'www.youtube-nocookie.com'].includes(u.hostname)
  ) {
    id =
      u.pathname === '/watch'
        ? u.searchParams.get('v')
        : /^\/(?:shorts|embed)\/([\w-]+)$/.exec(u.pathname)?.[1] || null
  }
  if (!id || !/^[\w-]{11}$/.test(id)) throw Error('Укажите ссылку на одно видео YouTube')
  return id
}
export const timecode = (sec: number) => {
  sec = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0))
  return (
    (sec >= 3600 ? Math.floor(sec / 3600) + ':' : '') +
    String(Math.floor(sec / 60) % 60).padStart(sec >= 3600 ? 2 : 1, '0') +
    ':' +
    String(sec % 60).padStart(2, '0')
  )
}
export type Movie = {
  id: string
  host: string
  sid: string
  kind: 'file' | 'youtube' | 'url'
  title: string
  source: string
  shared: boolean
}
export type Clock = {
  id: string
  rev: number
  gen: number
  paused: boolean
  pos: number
  at: number
  reason: string
}
export const expected = (s: Clock, now: number) =>
  s.pos + (s.paused ? 0 : Math.max(0, now - s.at) / 1000)
export const correction = (delta: number) =>
  Math.abs(delta) > 1 ? 'seek' : Math.abs(delta) <= 0.25 ? 1 : delta > 0 ? 1.03 : 0.97
export function ahead(ranges: TimeRanges, at: number) {
  for (let i = 0; i < ranges.length; ++i)
    if (ranges.start(i) <= at + (at === 0 ? 0.25 : 0.08) && ranges.end(i) >= at)
      return ranges.end(i) - at
  return 0
}
export const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))
