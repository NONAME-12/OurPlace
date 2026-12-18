import { spawn, execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { promisify } from 'node:util'
import { realpath, stat, readdir, lstat, open } from 'node:fs/promises'
import { resolve, relative, isAbsolute, basename, extname, parse, join } from 'node:path'

const run = promisify(execFile)
const options = { windowsHide: true, timeout: 25000, maxBuffer: 2 * 1024 * 1024, encoding: 'utf8' }
const formats = /\.(mp4|m4v|mov|mkv|webm|avi|mts|m2ts|ts|wmv|mpg|mpeg)$/i
const extensions = /\.(vtt|srt)$/i
const protocol = [
  '-protocol_whitelist',
  'file,pipe',
  '-format_whitelist',
  'mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,avi,mpegts,mpeg,asf,webvtt,srt',
]
const contains = (root, path) => {
  const name = relative(root, path)
  return !!name && !isAbsolute(name) && !name.startsWith('..') && !name.includes(':')
}
const track = (t) => ({
  index: t.index,
  codec: t.codec_name || '?',
  label: [t.tags?.language, t.tags?.title, t.codec_name].filter(Boolean).join(' · ').slice(0, 90),
})
// Browsers decode 8-bit 4:2:0 H.264 only. 10-bit and 4:2:2 files (common in
// anime releases) still say h264, so label them differently: the client and
// the stream check then pick conversion instead of a copy that cannot play.
export function videoCodec(v) {
  if (v.codec_name !== 'h264') return String(v.codec_name || '?').slice(0, 64)
  const pix = String(v.pix_fmt || ''),
    profile = String(v.profile || '')
  if (/10|12/.test(profile) || /p1[02]/.test(pix)) return 'h264 10 бит'
  if (/422/.test(profile + pix)) return 'h264 4:2:2'
  if (/444/.test(profile + pix)) return 'h264 4:4:4'
  if (pix && !/^(yuv420p|yuvj420p|nv12)$/.test(pix)) return ('h264 ' + pix).slice(0, 64)
  return 'h264'
}
// RFC 6381 codec string of an 8-bit H.264 stream, for the browser to check.
export function avcString(v) {
  const profile = String(v.profile || '')
  const head =
    profile === 'Constrained Baseline'
      ? '42E0'
      : profile === 'Baseline'
        ? '4200'
        : profile === 'Main'
          ? '4D40'
          : profile === 'Extended'
            ? '5800'
            : '6400'
  const level = Number.isInteger(v.level) && v.level > 0 && v.level < 256 ? v.level : 40
  return 'avc1.' + head + level.toString(16).padStart(2, '0').toUpperCase()
}
function id(path, info) {
  return createHash('sha256')
    .update(path + '\0' + info.size + '\0' + info.mtimeMs)
    .digest('hex')
    .slice(0, 40)
}
export async function allowed(root, path) {
  const real = await realpath(path)
  if (!contains(root, real) || real !== resolve(path) || (await lstat(path)).isSymbolicLink())
    throw Error('Файл вне библиотеки')
  const info = await stat(real)
  if (!info.isFile()) throw Error('Это не файл')
  return info
}
export class Library {
  files = new Map()
  streams = new Map()
  async scan(roots) {
    const list = new Map()
    let skipped = 0
    const visit = async (root, folder, depth) => {
      if (depth > 12) return
      const entries = await readdir(folder, { withFileTypes: true })
      for (const entry of entries) {
        if (entry.isSymbolicLink() || entry.name.startsWith('.')) continue
        const path = join(folder, entry.name)
        try {
          if (entry.isDirectory()) {
            if (contains(root, path) && (await realpath(path)) === path)
              await visit(root, path, depth + 1)
          } else if (entry.isFile() && formats.test(path)) {
            const info = await allowed(root, path)
            const key = id(path, info)
            let item = this.files.get(key)?.item
            if (!item) {
              const { stdout } = await run(
                'ffprobe',
                ['-v', 'error', ...protocol, '-show_streams', '-show_format', '-of', 'json', path],
                options,
              )
              const { streams, format } = JSON.parse(stdout)
              const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic)
              if (!v || !Number.isFinite(+format.duration) || format.duration <= 0) {
                skipped++
                continue
              }
              const audio = streams
                .filter((s) => s.codec_type === 'audio')
                .slice(0, 24)
                .map((t) => ({ ...track(t), lc: t.profile === 'LC' }))
              const subs = streams
                .filter(
                  (s) =>
                    s.codec_type === 'subtitle' &&
                    /subrip|ass|webvtt|mov_text|^text$/.test(s.codec_name),
                )
                .slice(0, 24)
                .map(track)
              item = {
                id: key,
                title: basename(path, extname(path)).slice(0, 200),
                mp4: /\.(mp4|m4v)$/i.test(path),
                size: info.size,
                duration: +format.duration,
                width: v.width,
                height: v.height,
                codec: videoCodec(v),
                ...(v.codec_name === 'h264' ? { avc: avcString(v) } : {}),
                video: v.index,
                audio,
                subs,
              }
            }
            const sidecars = entries
              .filter(
                (e) =>
                  e.isFile() &&
                  !e.isSymbolicLink() &&
                  extensions.test(e.name) &&
                  e.name.toLowerCase().startsWith(parse(path).name.toLowerCase() + '.'),
              )
              .slice(0, 8)
            const subs = item.subs
              .filter((t) => t.index >= 0)
              .concat(
                sidecars.map((e, i) => ({
                  label: e.name.slice(0, 90),
                  codec: extname(e.name).slice(1),
                  index: -i - 1,
                })),
              )
            list.set(key, { item: { ...item, subs }, root, path, sidecars })
          }
        } catch {
          skipped++
        }
      }
    }
    for (const dir of roots) {
      try {
        const root = await realpath(dir)
        if (parse(root).root === root || root.startsWith('\\\\') || root !== dir) throw Error()
        await visit(root, root, 0)
      } catch {
        skipped++
      }
    }
    this.files = list
    for (const [token, p] of this.streams) if (!list.has(p.key)) this.stop(token)
    return { items: Array.from(list.values(), (v) => v.item), skipped }
  }
  async file(key) {
    const f = this.files.get(key)
    if (!f || id(f.path, await allowed(f.root, f.path)) !== key) throw Error('Обновите библиотеку')
    return f
  }
  async range(key, start, end) {
    const { path, item } = await this.file(key)
    if (
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end <= start ||
      end > item.size ||
      end - start > 2097152
    )
      throw Error('Неверный диапазон')
    const handle = await open(path, 'r')
    try {
      const data = Buffer.alloc(end - start)
      let n = 0
      while (n < data.length) {
        const result = await handle.read(data, n, data.length - n, start + n)
        if (!result.bytesRead) throw Error('Файл изменился')
        n += result.bytesRead
      }
      return new Uint8Array(data)
    } finally {
      await handle.close()
    }
  }
  async subtitles(key, index) {
    const f = await this.file(key)
    if (!f.item.subs.some((t) => t.index === index)) throw Error('Нет субтитров')
    let input = f.path
    if (index < 0) {
      input = join(parse(f.path).dir, f.sidecars[-index - 1].name)
      await allowed(f.root, input)
    }
    const { stdout } = await run(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        ...protocol,
        '-i',
        input,
        '-map',
        index < 0 ? '0:s:0' : '0:' + index,
        '-f',
        'webvtt',
        'pipe:1',
      ],
      options,
    )
    return stdout
  }
  async stream(key, audio, start, encode) {
    if (this.streams.size >= 4) throw Error('Слишком много потоков')
    const { path, item } = await this.file(key)
    if (!Number.isFinite(start) || start < 0 || start > item.duration || typeof encode !== 'boolean')
      throw Error('Некорректная позиция')
    const a = item.audio.find((t) => t.index === audio)
    if (item.audio.length && !a) throw Error('Дорожка недоступна')
    if (item.codec !== 'h264' && !encode) throw Error('Включите преобразование H.264')
    const args = [
      '-nostdin',
      '-hide_banner',
      '-loglevel',
      'error',
      ...protocol,
      '-ss',
      String(start),
      '-i',
      path,
      '-map',
      '0:' + item.video,
      ...(a ? ['-map', '0:' + a.index] : []),
      '-map_metadata',
      '-1',
      '-sn',
      '-dn',
    ]
    if (encode)
      args.push(
        '-c:v',
        'libx264',
        '-profile:v',
        'high',
        '-pix_fmt',
        'yuv420p',
        '-preset',
        'veryfast',
        '-crf',
        '21',
        '-threads',
        '4',
        '-force_key_frames',
        'expr:gte(t,n_forced*2)',
      )
    else args.push('-c:v', 'copy')
    if (a)
      args.push(
        ...(a.codec === 'aac' && a.lc && !encode
          ? ['-c:a', 'copy']
          : ['-c:a', 'aac', '-ac', '2', '-b:a', '192k']),
      )
    args.push(
      '-f',
      'mp4',
      '-movflags',
      'empty_moov+default_base_moof+frag_keyframe',
      '-frag_duration',
      '2000000',
      '-frag_size',
      '8000000',
      'pipe:1',
    )
    const child = spawn('ffmpeg', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] })
    const token = randomUUID()
    const finished = new Promise((resolve) => {
      child.on('error', () => resolve(1))
      child.on('close', (code) => resolve(code))
    })
    this.streams.set(token, { child, key, iterator: fragments(child.stdout, finished), busy: false })
    return token
  }
  async next(token) {
    const s = this.streams.get(token)
    if (!s || s.busy) throw Error('Поток закрыт')
    s.busy = true
    try {
      const { value, done } = await s.iterator.next()
      if (done) this.stop(token)
      return done ? null : new Uint8Array(value)
    } catch (e) {
      this.stop(token)
      throw e
    } finally {
      s.busy = false
    }
  }
  stop(token) {
    const s = this.streams.get(token)
    if (!s) return
    s.child.stdout.destroy()
    s.child.kill()
    this.streams.delete(token)
  }
  close() {
    for (const key of this.streams.keys()) this.stop(key)
  }
}
// Pull one complete init or moof + mdat at a time. Backpressure reaches the
// FFmpeg pipe while the receiver waits for its MSE quota or the next ACK.
// Chunks are joined once per box, not on every pipe read.
export async function* fragments(stdout, finished) {
  let chunks = [],
    total = 0,
    parts = []
  const take = (n) => {
    let out
    if (chunks[0].length >= n) {
      out = chunks[0].subarray(0, n)
      chunks[0] = chunks[0].subarray(n)
      if (!chunks[0].length) chunks.shift()
    } else {
      const all = Buffer.concat(chunks, total)
      out = all.subarray(0, n)
      chunks = all.length > n ? [all.subarray(n)] : []
    }
    total -= n
    return out
  }
  for await (const chunk of stdout) {
    chunks.push(chunk)
    total += chunk.length
    while (total >= 8) {
      const head = chunks[0].length >= 8 ? chunks[0] : Buffer.concat(chunks, 8)
      const length = head.readUInt32BE(0)
      const name = head.toString('ascii', 4, 8)
      if (length < 8 || length > 16 * 1024 ** 2) throw Error('Слишком большой фрагмент')
      if (total < length) break
      parts.push(take(length))
      if (name === 'moov' || name === 'mdat') {
        yield parts.length === 1 ? parts[0] : Buffer.concat(parts)
        parts = []
      }
    }
  }
  if (await finished) throw Error('FFmpeg не смог обработать файл')
}
