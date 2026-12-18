// Small helpers for what iPhone Safari does differently from other browsers.
export const isIOS =
  typeof navigator !== 'undefined' &&
  (/iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))

// Safari lets a media element play with sound later, without a tap, only
// after play() was called on it during a tap. Call this first thing in a
// click handler, before any await.
export function unlockMedia(video: HTMLMediaElement | null | undefined) {
  if (!video || !video.paused) return
  try {
    const attempt = video.play()
    attempt?.catch(() => {})
    video.pause()
  } catch {
    /* nothing to unlock */
  }
}

// iOS ignores HTMLMediaElement.volume: it always stays at 1 and the phone
// buttons control loudness. Detect it once instead of guessing by name.
let fixedVolume: boolean | undefined
export function volumeIsFixed() {
  if (fixedVolume === undefined) {
    try {
      const probe = document.createElement('video')
      probe.volume = 0.5
      fixedVolume = probe.volume !== 0.5
    } catch {
      fixedVolume = false
    }
  }
  return fixedVolume
}

type WebkitElement = HTMLElement & { webkitRequestFullscreen?: () => void }
type WebkitVideo = HTMLVideoElement & {
  webkitEnterFullscreen?: () => void
  webkitDisplayingFullscreen?: boolean
}
type WebkitDocument = Document & {
  webkitFullscreenElement?: Element | null
  webkitExitFullscreen?: () => void
  webkitFullscreenEnabled?: boolean
}
export function inFullscreen(video?: HTMLVideoElement | null) {
  const d = document as WebkitDocument
  return !!(
    d.fullscreenElement ||
    d.webkitFullscreenElement ||
    (video as WebkitVideo | null)?.webkitDisplayingFullscreen
  )
}
// The page fullscreen API exists on desktop, Android and iPad. iPhone only
// has the native video player, entered through webkitEnterFullscreen.
export async function toggleFullscreen(frame: HTMLElement | null, video: HTMLVideoElement | null) {
  const d = document as WebkitDocument
  if (d.fullscreenElement) return d.exitFullscreen()
  if (d.webkitFullscreenElement) return d.webkitExitFullscreen?.()
  const el = frame as WebkitElement | null
  // iPhone reports page fullscreen as disabled even where the methods exist.
  if (d.fullscreenEnabled && el?.requestFullscreen) return el.requestFullscreen()
  if (d.webkitFullscreenEnabled && el?.webkitRequestFullscreen) return el.webkitRequestFullscreen()
  const v = video as WebkitVideo | null
  if (v?.webkitEnterFullscreen) {
    if (!v.readyState) throw Error('Дождитесь начала воспроизведения')
    return v.webkitEnterFullscreen()
  }
  throw Error('Полноэкранный режим недоступен в этом браузере')
}

// One AudioContext for short tones and the microphone meter. Safari keeps a
// new context suspended until it is resumed during a tap, so resume it on
// the first touch or click and reuse it afterwards.
let shared: AudioContext | undefined
export function audioContext() {
  if (!shared || shared.state === 'closed') shared = new AudioContext()
  if (shared.state === 'suspended') void shared.resume().catch(() => {})
  return shared
}
if (typeof window !== 'undefined') {
  const wake = () => {
    if (shared?.state === 'suspended') void shared.resume().catch(() => {})
  }
  window.addEventListener('pointerdown', wake, { passive: true })
  window.addEventListener('keydown', wake)
}
