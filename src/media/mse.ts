// iPhone Safari has no classic MediaSource. Since iOS 17.1 it offers
// ManagedMediaSource instead: same API, but the browser may evict buffered
// media on its own and only opens the source when AirPlay is disabled.
// Desktop browsers, Android and iPad keep using the classic MediaSource.
type SourceClass = typeof MediaSource
interface MseGlobal {
  MediaSource?: SourceClass
  ManagedMediaSource?: SourceClass
}
export interface Mse {
  Source: SourceClass
  managed: boolean
}
export function mse(scope: MseGlobal = globalThis as MseGlobal): Mse | null {
  if (scope.MediaSource) return { Source: scope.MediaSource, managed: false }
  if (scope.ManagedMediaSource) return { Source: scope.ManagedMediaSource, managed: true }
  return null
}
export const mseMissing =
  'Этот браузер не умеет собирать видеопоток. На iPhone нужен iOS 17.1 или новее, на других устройствах обновите браузер.'
// Returns a human readable reason when the codecs cannot be played here.
export function unsupported(mimes: string[], scope?: MseGlobal) {
  const api = mse(scope)
  if (!api) return mseMissing
  if (mimes.some((m) => !api.Source.isTypeSupported(m)))
    return 'Браузер зрителя не поддерживает кодек фильма'
  return ''
}
// The ranges a ManagedSourceBuffer reports in bufferedchange.
export interface BufferedChange extends Event {
  addedRanges?: TimeRanges
  removedRanges?: TimeRanges
}
// True when media the viewer still needs was dropped: something after the
// playhead (with a small tolerance) is gone while it has not been played yet.
export function lostAhead(removed: TimeRanges | undefined, now: number, tolerance = 0.25) {
  if (!removed) return false
  for (let i = 0; i < removed.length; i++) if (removed.end(i) > now + tolerance) return true
  return false
}
