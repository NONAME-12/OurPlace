import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
// Run the demo with one command on Windows and Unix. Firebase owns the lifetime
// of the emulators, so stopping the foreground command also stops the services.
const run = (...args) => {
  const result = spawnSync(process.execPath, args, {
    stdio: 'inherit',
    env: {
      ...process.env,
      JAVA_TOOL_OPTIONS: process.env.JAVA_TOOL_OPTIONS || '-XX:ActiveProcessorCount=2',
    },
  })
  if (result.status !== 0) process.exit(result.status || 1)
}
if (process.argv.includes('--web')) {
  run('scripts/seed.mjs')
  run('node_modules/vite/bin/vite.js', '--mode', 'demo')
} else {
  if (!existsSync('node_modules/firebase-tools/lib/bin/firebase.js'))
    throw Error('Сначала установите зависимости командой npm ci')
  run(
    'node_modules/firebase-tools/lib/bin/firebase.js',
    'emulators:exec',
    '--only',
    'auth,database',
    '--project',
    'demo-ourplace',
    'node scripts/local.mjs --web',
  )
}
