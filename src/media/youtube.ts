let loading: Promise<void> | undefined
function load() {
  if (window.YT?.Player) return Promise.resolve()
  if (!loading)
    loading = new Promise<void>((resolve, reject) => {
      const tag = document.createElement('script')
      const fail = () => {
        clearTimeout(timer)
        loading = undefined
        tag.remove()
        reject(Error('YouTube недоступен. Проверьте доступ к youtube.com.'))
      }
      const timer = setTimeout(fail, 15000)
      window.onYouTubeIframeAPIReady = () => {
        clearTimeout(timer)
        resolve()
      }
      tag.src = 'https://www.youtube.com/iframe_api'
      tag.onerror = fail
      document.head.append(tag)
    })
  return loading
}
export class Youtube {
  player?: YT.Player
  ready = false
  blocked = false
  private closed = false
  constructor(
    private wrapper: HTMLElement,
    private fail: (s: string) => void,
  ) {}
  async open(id: string) {
    await load()
    if (this.closed) return
    const element = document.createElement('div')
    this.wrapper.replaceChildren(element)
    this.player = new YT.Player(element, {
      videoId: id,
      width: '100%',
      height: '100%',
      playerVars: { origin: location.origin, playsinline: 1, controls: 0, disablekb: 1 },
      events: {
        onReady: () => {
          this.ready = true
        },
        onAutoplayBlocked: () => {
          this.blocked = true
        },
        // Safari only lets a tap inside the YouTube frame start sound. Once
        // the person taps the video there, the block is over.
        onStateChange: (e) => {
          if (e.data === YT.PlayerState.PLAYING) this.blocked = false
        },
        onError: (e) =>
          this.fail(
            'YouTube не разрешил воспроизведение (код ' +
              e.data +
              '). Проверьте доступность видео и разрешение на встраивание.',
          ),
      },
    })
  }
  close() {
    this.closed = true
    this.player?.destroy()
    this.wrapper.replaceChildren()
  }
}
declare global {
  interface Window {
    onYouTubeIframeAPIReady: () => void
    YT: typeof YT
  }
}
