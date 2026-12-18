// Reads segment times from fragmented MP4 that FFmpeg writes for the Windows
// Host (empty_moov + moof/mdat). Only the boxes needed for timing are read.
export interface InitInfo {
  timescale: Map<number, number>
  defaults: Map<number, number>
  main: number
}
type Box = { type: string; start: number; end: number }
function* boxes(view: DataView, start: number, end: number): Generator<Box> {
  let at = start
  while (at + 8 <= end) {
    let size = view.getUint32(at)
    const type = String.fromCharCode(
      view.getUint8(at + 4),
      view.getUint8(at + 5),
      view.getUint8(at + 6),
      view.getUint8(at + 7),
    )
    let body = at + 8
    if (size === 1) {
      if (at + 16 > end) return
      size = Number(view.getBigUint64(at + 8))
      body = at + 16
    } else if (size === 0) size = end - at
    if (size < body - at || at + size > end) return
    yield { type, start: body, end: at + size }
    at += size
  }
}
const child = (view: DataView, box: Box, type: string) => {
  for (const b of boxes(view, box.start, box.end)) if (b.type === type) return b
}
const views = (bytes: Uint8Array) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
export function readInit(bytes: Uint8Array): InitInfo | null {
  const view = views(bytes)
  const info: InitInfo = { timescale: new Map(), defaults: new Map(), main: 0 }
  for (const top of boxes(view, 0, view.byteLength)) {
    if (top.type !== 'moov') continue
    for (const b of boxes(view, top.start, top.end)) {
      if (b.type === 'trak') {
        const tkhd = child(view, b, 'tkhd')
        const mdia = child(view, b, 'mdia')
        const mdhd = mdia && child(view, mdia, 'mdhd')
        const hdlr = mdia && child(view, mdia, 'hdlr')
        if (!tkhd || !mdhd) continue
        const id = view.getUint32(tkhd.start + (view.getUint8(tkhd.start) === 1 ? 20 : 12))
        const scale = view.getUint32(mdhd.start + (view.getUint8(mdhd.start) === 1 ? 20 : 12))
        if (scale > 0) info.timescale.set(id, scale)
        const handler = hdlr ? String.fromCharCode(...bytes.subarray(hdlr.start + 8, hdlr.start + 12)) : ''
        if (handler === 'vide' || !info.main) info.main = id
      } else if (b.type === 'mvex')
        for (const trex of boxes(view, b.start, b.end))
          if (trex.type === 'trex')
            info.defaults.set(view.getUint32(trex.start + 4), view.getUint32(trex.start + 12))
    }
  }
  return info.main ? info : null
}
// Start and end of the main track inside one moof + mdat, in seconds of
// media time, or null when the fragment does not carry it.
export function fragmentTime(bytes: Uint8Array, info: InitInfo) {
  const view = views(bytes)
  for (const top of boxes(view, 0, view.byteLength)) {
    if (top.type !== 'moof') continue
    for (const traf of boxes(view, top.start, top.end)) {
      if (traf.type !== 'traf') continue
      const tfhd = child(view, traf, 'tfhd')
      const tfdt = child(view, traf, 'tfdt')
      if (!tfhd || !tfdt) continue
      const id = view.getUint32(tfhd.start + 4)
      if (id !== info.main) continue
      const flags = view.getUint32(tfhd.start) & 0xffffff
      let at = tfhd.start + 8
      if (flags & 0x01) at += 8
      if (flags & 0x02) at += 4
      const fallback = flags & 0x08 ? view.getUint32(at) : (info.defaults.get(id) ?? 0)
      const base =
        view.getUint8(tfdt.start) === 1
          ? Number(view.getBigUint64(tfdt.start + 4))
          : view.getUint32(tfdt.start + 4)
      let duration = 0
      for (const trun of boxes(view, traf.start, traf.end)) {
        if (trun.type !== 'trun') continue
        const f = view.getUint32(trun.start) & 0xffffff
        const count = view.getUint32(trun.start + 4)
        let p = trun.start + 8 + (f & 0x01 ? 4 : 0) + (f & 0x04 ? 4 : 0)
        const step = [0x100, 0x200, 0x400, 0x800].filter((bit) => f & bit).length * 4
        for (let i = 0; i < count && p + step <= trun.end; i++, p += step)
          duration += f & 0x100 ? view.getUint32(p) : fallback
      }
      const scale = info.timescale.get(id)
      if (!scale) return null
      return { start: base / scale, end: (base + duration) / scale }
    }
  }
  return null
}
