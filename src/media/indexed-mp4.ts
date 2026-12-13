import { createFile, DataStream, MP4BoxBuffer, type Sample, type Track } from 'mp4box'
import { MAX_SEGMENT, type Manifest, type Segment } from './protocol.ts'

interface Span {
  first: number
  last: number
  start: number
  end: number
  key: boolean
}
interface Lane {
  id: number
  samples: Sample[]
  spans: Span[]
  cursor: number
}
const block = 64 * 1024

// MP4Box supplies sample offsets, decode timestamps, sync flags and the actual
// ISO-BMFF writer. Keep the sample index, read payload only for the requested GOP.
export class IndexedMp4 {
  private iso = createFile(false)
  private lanes: Lane[] = []
  private init: { id: number; buffer: ArrayBuffer }[] = []
  private initCursor = 0
  manifest!: Manifest
  constructor(
    private file: Pick<Blob, 'size'> & {
      slice: (start: number, end: number) => Pick<Blob, 'arrayBuffer'>
    },
  ) {}
  async open() {
    let offset = 0
    while (offset < this.file.size) {
      const bytes = await this.file.slice(offset, offset + block).arrayBuffer()
      const next = this.iso.appendBuffer(MP4BoxBuffer.fromArrayBuffer(bytes, offset))
      if (this.iso.moov && !this.iso.moov.mvex) break
      // With moov first, appendBuffer normally asks for the next contiguous
      // byte. The enclosing mdat box already tells us where the next moof is.
      const media = this.iso.parsingMdat
      const requested = media?.start !== undefined && media.size > 0 ? media.start + media.size : next
      if (!Number.isSafeInteger(requested) || requested <= offset) throw Error('Поврежден индекс MP4')
      offset = requested
    }
    if (!this.iso.moov) throw Error('Индекс видео не найден. Подготовьте MP4 в помощнике FFmpeg.')
    const info = this.iso.getInfo()
    const video = info.videoTracks[0]
    const audio = info.audioTracks[0]
    if (
      !video ||
      !/^avc[13]\./i.test(video.codec) ||
      (audio && audio.codec.toLowerCase() !== 'mp4a.40.2')
    ) {
      throw Error(
        'Для оригинала нужен MP4 с H.264 и AAC-LC. Используйте помощник FFmpeg или демонстрацию экрана.',
      )
    }
    const tracks = [video, audio].filter((t): t is Track => !!t)
    for (const t of tracks) {
      const samples = this.iso.getTrackSamplesInfo(t.id)
      if (!samples?.length) throw Error('В дорожке отсутствуют кадры')
      const spans: Span[] = []
      let first = 0,
        bytes = 0
      const start = (i: number) => (samples[i].dts - samples[0].dts) / t.timescale
      const finish = (last: number) =>
        spans.push({
          first,
          last,
          start: start(first),
          end: start(last) + samples[last].duration / t.timescale,
          key: !t.video || samples[first].is_sync,
        })
      for (let i = 0; i < samples.length; ++i) {
        const s = samples[i]
        if (s.size > MAX_SEGMENT / 2 || s.offset < 0 || s.offset + s.size > this.file.size)
          throw Error('Недопустимый размер или адрес кадра MP4')
        if (
          i > first &&
          ((start(i) - start(first) >= 2 && (!t.video || s.is_sync)) || bytes + s.size > MAX_SEGMENT / 2)
        ) {
          finish(i - 1)
          first = i
          bytes = 0
        }
        bytes += s.size
      }
      finish(samples.length - 1)
      this.lanes.push({ id: t.id, samples, spans, cursor: 0 })
      this.iso.setSegmentOptions(t.id, null, { nbSamples: 100 })
    }
    this.init = this.iso.initializeSegmentation('per-track')
    const duration =
      info.duration / info.timescale || Math.max(...this.lanes.map((l) => l.spans.at(-1)!.end))
    this.manifest = {
      duration,
      size: this.file.size,
      width: video.video!.width,
      height: video.video!.height,
      tracks: tracks.map((t) => ({
        id: t.id,
        kind: t.video ? 'video' : 'audio',
        mime: (t.video ? 'video' : 'audio') + '/mp4; codecs="' + t.codec + '"',
      })),
    }
    return this.manifest
  }
  reset(position: number) {
    const before = (lane: Lane, time: number) => {
      let i = lane.spans.findIndex((s) => s.start > time)
      i = i === -1 ? lane.spans.length - 1 : Math.max(0, i - 1)
      while (i > 0 && !lane.spans[i].key) --i
      return i
    }
    this.lanes[0].cursor = before(this.lanes[0], Math.max(0, position - 0.15))
    const start = this.lanes[0].spans[this.lanes[0].cursor].start
    for (const lane of this.lanes.slice(1)) lane.cursor = before(lane, start)
    this.initCursor = 0
  }
  async next(): Promise<Segment | null> {
    if (this.initCursor < this.init.length) {
      const entry = this.init[this.initCursor++]
      return { track: entry.id, init: true, start: 0, end: 0, bytes: entry.buffer.slice(0) }
    }
    const lane = this.lanes
      .filter((l) => l.cursor < l.spans.length)
      .sort((a, b) => a.spans[a.cursor].start - b.spans[b.cursor].start)[0]
    if (!lane) return null
    const span = lane.spans[lane.cursor++]
    const { samples } = lane
    try {
      for (let i = span.first; i <= span.last;) {
        const offset = samples[i].offset
        let end = offset + samples[i].size,
          j = i + 1
        while (
          j <= span.last &&
          samples[j].offset >= end &&
          samples[j].offset - end < 65536 &&
          samples[j].offset + samples[j].size - offset < 2 * 1024 * 1024
        ) {
          end = samples[j].offset + samples[j].size
          ++j
        }
        const range = await this.file.slice(offset, end).arrayBuffer()
        for (; i < j; ++i) {
          const s = samples[i]
          s.data = new Uint8Array(range.slice(s.offset - offset, s.offset - offset + s.size))
          s.alreadyRead = s.size
        }
      }
      const stream = this.iso.createFragment(lane.id, span.first, span.last, new DataStream())
      return { track: lane.id, init: false, start: span.start, end: span.end, bytes: stream.buffer }
    } finally {
      for (let i = span.first; i <= span.last; ++i) {
        samples[i].data = undefined
        samples[i].alreadyRead = 0
      }
    }
  }
}
