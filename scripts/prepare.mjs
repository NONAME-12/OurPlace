import { spawn, spawnSync } from 'node:child_process'
import { resolve, extname } from 'node:path'
import { existsSync } from 'node:fs'
const [src, dst, mode = 'auto', quality = '20'] = process.argv.slice(2)
if (!src || !dst || !['auto', 'copy', 'encode'].includes(mode) || !/^([1-4][0-9]|[0-9])$/.test(quality))
  throw Error('npm run media:prepare -- input.mkv output.mp4 [auto|copy|encode] [CRF 0–49]')
const input = resolve(src),
  output = resolve(dst)
if (input === output || existsSync(output) || extname(output).toLowerCase() !== '.mp4')
  throw Error('Укажите новый выходной файл .mp4')
const info = spawnSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', input], {
  encoding: 'utf8',
})
if (info.status !== 0) throw Error('Не удалось прочитать файл через ffprobe')
const streams = JSON.parse(info.stdout).streams
const video = streams.find((s) => s.codec_type === 'video'),
  audio = streams.find((s) => s.codec_type === 'audio')
if (!video) throw Error('Видеодорожка не найдена')
console.log(
  'Видео',
  video.codec_name,
  video.profile,
  video.width + '×' + video.height,
  '· Аудио',
  audio?.codec_name || 'нет',
  audio?.profile || '',
)
const copy =
  video.codec_name === 'h264' && (!audio || (audio.codec_name === 'aac' && audio.profile === 'LC'))
if (mode !== 'encode' && !copy)
  throw Error(
    'Для этой комбинации дорожек нужна конвертация. Повторите команду с параметром encode и значением CRF.',
  )
const args =
  copy && mode !== 'encode'
    ? ['-c', 'copy']
    : ['-c:v', 'libx264', '-crf', quality, '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k']
console.log(args[0] === '-c' ? 'Перепаковка без перекодирования' : 'Конвертация H.264 / AAC')
const child = spawn(
  'ffmpeg',
  [
    '-hide_banner',
    '-n',
    '-i',
    input,
    '-map',
    '0:v:0',
    '-map',
    '0:a:0?',
    ...args,
    '-movflags',
    '+faststart',
    output,
  ],
  { stdio: 'inherit', shell: false },
)
process.on('SIGINT', () => child.kill('SIGINT'))
child.on('error', () => {
  console.error('FFmpeg не найден')
  process.exitCode = 1
})
child.on('exit', (code) => {
  process.exitCode = code ?? 1
})
