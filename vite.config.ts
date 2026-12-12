import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), 'VITE_'), ...process.env }
  const base = mode === 'e2e' || mode === 'demo' ? '/' : env.VITE_BASE_PATH || '/'
  const title = env.VITE_APP_NAME || 'OurPlace'
  return {
    base,
    plugins: [
      react(),
      {
        name: 'ourplace-shell',
        transformIndexHtml(html) {
          return html.replace(
            '<title>OurPlace</title>',
            '<title>' + title.replace(/[<>&]/g, '') + '</title>',
          )
        },
        generateBundle(_, bundle) {
          const files = [
            'index.html',
            'app.webmanifest',
            'icon-192.png',
            'icon-512.png',
            'evening.webp',
            ...Object.keys(bundle).filter((k) => /\.(js|css|woff2)$/.test(k)),
          ]
          const template = readFileSync('public/sw.js', 'utf8')
          const version = createHash('sha256')
            .update(template + files.join() + title)
            .digest('hex')
            .slice(0, 12)
          this.emitFile({
            type: 'asset',
            fileName: 'sw.js',
            source: template
              .replace("'__VERSION__'", JSON.stringify(version))
              .replace("['__PRECACHE__']", JSON.stringify(files)),
          })
          const manifest = JSON.parse(readFileSync('public/app.webmanifest', 'utf8'))
          this.emitFile({
            type: 'asset',
            fileName: 'app.webmanifest',
            source: JSON.stringify({ ...manifest, name: title, short_name: title }),
          })
        },
      },
    ],
    build: {
      target: 'es2022',
      rollupOptions: {
        output: { manualChunks: { firebase: ['firebase/app', 'firebase/auth', 'firebase/database'] } },
      },
    },
    optimizeDeps: { include: ['mp4box'] },
    server: {
      ...(mode === 'e2e' ? { hmr: false, watch: null } : {}),
      host: '127.0.0.1',
      port: 5173,
      strictPort: true,
    },
  }
})
