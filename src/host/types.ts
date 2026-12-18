export type Track = { index: number; codec: string; label: string; lc?: boolean }
export type Title = {
  id: string
  title: string
  size: number
  mp4: boolean
  codec: string
  // Codec string of an 8-bit H.264 stream. Stays on the host: the catalog
  // rules do not accept it and viewers do not need it.
  avc?: string
  video: number
  duration: number
  width: number
  height: number
  audio?: Track[]
  subs?: Track[]
}
export type Mode = 'original' | 'remux' | 'encode'
export const publicTitle = ({ avc: _avc, ...title }: Title): Title => title
export interface Cast {
  id: string
  file: string
  mode: Mode
  audio: number
  sub: number
  title: string
  duration: number
  pos: number
  at: number
  gen: number
  rev: number
  paused: boolean
  auto: boolean
  reason: string
  solo: boolean
}
export type Command = {
  action: 'open' | 'play' | 'pause' | 'stop' | 'seek'
  file?: string
  position?: number
  mode?: Mode
  audio?: number
  sub?: number
  solo?: boolean
  at?: number
  session?: string
}
export type Beacon = { at: number; since: number; version: number; count: number }
export const newestHost = (data: Record<string, Beacon>, now: number) =>
  Object.keys(data)
    .filter((k) => now - data[k].at < 90000)
    .sort((a, b) => data[b].since - data[a].since)[0]
export const chooseMode = (f: Title, audio: number): Mode =>
  f.codec !== 'h264'
    ? 'encode'
    : f.mp4 &&
        (!f.audio?.length || (f.audio[0].index === audio && f.audio[0].codec === 'aac' && f.audio[0].lc))
      ? 'original'
      : 'remux'
export interface HostBridge {
  setup(): Promise<{ folders: string[]; autostart: boolean }>
  choose(): Promise<void>
  forget(i: number): Promise<void>
  autostart(enabled: boolean): Promise<void>
  scan(): Promise<{ items: Title[]; skipped: number }>
  read(id: string, start: number, end: number): Promise<Uint8Array>
  stream(id: string, audio: number, start: number, encode: boolean): Promise<string>
  next(token: string): Promise<Uint8Array | null>
  stop(token: string): Promise<void>
  clear(): Promise<void>
  subtitles(id: string, index: number): Promise<string>
}
declare global {
  interface Window {
    ourPlaceHost?: HostBridge
  }
}
