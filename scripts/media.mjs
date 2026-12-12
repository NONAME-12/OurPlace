import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
mkdirSync('.local/media', { recursive: true })
function ff(args) {
  const result = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args], {
    stdio: 'inherit',
  })
  if (result.status !== 0) throw Error('Установите FFmpeg с libx264 и AAC и добавьте в PATH')
}
const path = '.local/media/'
if (process.argv.includes('--long')) {
  ff([
    '-f',
    'lavfi',
    '-i',
    'testsrc=size=1920x1080:rate=24',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:sample_rate=48000',
    '-t',
    '625',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-threads',
    '4',
    '-g',
    '48',
    '-bf',
    '2',
    '-pix_fmt',
    'yuv420p',
    '-c:a',
    'aac',
    '-movflags',
    '+faststart',
    path + 'long.mp4',
  ])
  process.exit(0)
}
ff([
  '-f',
  'lavfi',
  '-i',
  'testsrc2=size=640x360:rate=24',
  '-f',
  'lavfi',
  '-i',
  'sine=frequency=440:sample_rate=48000',
  '-t',
  '180',
  '-c:v',
  'libx264',
  '-preset',
  'ultrafast',
  '-threads',
  '2',
  '-g',
  '48',
  '-bf',
  '2',
  '-pix_fmt',
  'yuv420p',
  '-c:a',
  'aac',
  path + 'tail.mp4',
])
for (const [name, flags] of [
  ['front', '+faststart'],
  ['fragmented', '+frag_keyframe+empty_moov+default_base_moof'],
])
  ff(['-i', path + 'tail.mp4', '-c', 'copy', '-movflags', flags, path + name + '.mp4'])
ff(['-i', path + 'tail.mp4', '-t', '2', '-an', '-c:v', 'mpeg4', path + 'unsupported.mp4'])
