import { spawnSync } from 'node:child_process'
import { existsSync, statSync } from 'node:fs'
function run(args) {
  const r = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    env: {
      ...process.env,
      JAVA_TOOL_OPTIONS: process.env.JAVA_TOOL_OPTIONS || '-XX:ActiveProcessorCount=2',
    },
  })
  if (r.status !== 0) process.exit(r.status || 1)
}
if (process.argv.includes('--long')) process.env.OURPLACE_SOAK = '1'
if (process.argv.includes('--suite')) {
  run(['scripts/seed.mjs', '--e2e'])
  run([
    'node_modules/@playwright/test/cli.js',
    'test',
    ...(process.env.OURPLACE_GREP
      ? ['-g', process.env.OURPLACE_GREP]
      : process.env.OURPLACE_SOAK
        ? ['-g', 'T09']
        : ['--grep-invert', 'T09']),
  ])
} else {
  if (
    process.env.OURPLACE_SOAK &&
    (!existsSync('.local/media/long.mp4') || !statSync('.local/media/long.mp4').size)
  )
    run(['scripts/media.mjs', '--long'])
  if (!existsSync('.local/media/fragmented.mp4')) run(['scripts/media.mjs'])
  run([
    'node_modules/firebase-tools/lib/bin/firebase.js',
    'emulators:exec',
    '--only',
    'auth,database',
    '--project',
    'demo-ourplace-e2e',
    '--config',
    'firebase.e2e.json',
    'node scripts/e2e.mjs --suite',
  ])
}
