const {
  app,
  BrowserWindow,
  Tray,
  Menu,
  dialog,
  ipcMain,
  protocol,
  net,
  session,
  nativeImage,
} = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const test = !app.isPackaged && process.env.OURPLACE_HOST_TEST === '1'
const origin = test ? 'http://127.0.0.1:5183/' : 'ourplace://app/'
if (test) app.setPath('userData', path.resolve('.local/host-e2e-' + process.pid))
if (!app.requestSingleInstanceLock()) app.quit()
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'ourplace',
    privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true },
  },
])
let win,
  tray,
  library,
  roots = [],
  quitting = false
const show = () => {
  win?.show()
  win?.focus()
}
app.on('second-instance', show)
app.on('before-quit', () => {
  quitting = true
  library?.close()
})
app.whenReady().then(async () => {
  const { Library } = await import('./library.mjs')
  library = new Library()
  const base = path.resolve(__dirname, 'web')
  const prefs = path.join(app.getPath('userData'), 'folders.json')
  if (test) roots = [fs.realpathSync('.local/media')]
  else if (fs.existsSync(prefs)) roots = JSON.parse(fs.readFileSync(prefs, 'utf8'))
  const persist = () => fs.writeFileSync(prefs, JSON.stringify(roots), { mode: 0o600 })
  protocol.handle('ourplace', (req) => {
    const u = new URL(req.url)
    const target = path.resolve(
      base,
      '.' + decodeURIComponent(u.pathname === '/' ? '/index.html' : u.pathname),
    )
    if (u.hostname !== 'app' || !target.startsWith(base + path.sep))
      return new Response('', { status: 403 })
    return net.fetch(pathToFileURL(target).href)
  })
  session.defaultSession.setPermissionRequestHandler((_c, _p, cb) => cb(false))
  const handlers = {
    setup: () => ({
      folders: roots.map((p) => path.basename(p)),
      autostart: app.getLoginItemSettings().openAtLogin,
    }),
    async choose() {
      const { canceled, filePaths } = await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
      if (canceled) return
      const dir = fs.realpathSync(filePaths[0])
      if (path.parse(dir).root === dir || dir.startsWith('\\\\'))
        throw Error('Выберите отдельную локальную папку')
      if (!roots.includes(dir)) {
        roots.push(dir)
        persist()
      }
    },
    forget(i) {
      if (Number.isInteger(i) && i >= 0 && i < roots.length) {
        library.close()
        library.files.clear()
        roots.splice(i, 1)
        persist()
      }
    },
    autostart(v) {
      if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: v === true, args: ['--tray'] })
    },
    scan: () => library.scan(roots),
    read: (...args) => library.range(...args),
    stream: (...args) => library.stream(...args),
    next: (token) => library.next(token),
    stop: (token) => library.stop(token),
    subtitles: (...args) => library.subtitles(...args),
    clear: () => library.close(),
  }
  for (const [name, fn] of Object.entries(handlers))
    ipcMain.handle('host:' + name, async (event, ...args) => {
      if (
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame ||
        !event.senderFrame.url.startsWith(origin)
      )
        throw Error('Доступ запрещён')
      try {
        return await fn(...args)
      } catch {
        throw Error('Не удалось прочитать медиаданные. Проверьте папку, FFmpeg и FFprobe.')
      }
    })
  const icon = nativeImage.createFromPath(
    test ? path.resolve('public/icon-192.png') : path.join(base, 'icon-192.png'),
  )
  win = new BrowserWindow({
    title: 'OurPlace Host',
    show: !test && !process.argv.includes('--tray'),
    width: 1040,
    height: 800,
    backgroundColor: '#111118',
    icon,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(origin)) e.preventDefault()
  })
  win.webContents.on('render-process-gone', () => library.close())
  win.on('close', (e) => {
    if (!quitting && !test) {
      e.preventDefault()
      win.hide()
    }
  })
  if (!test) {
    tray = new Tray(icon.resize({ width: 24, height: 24 }))
    tray.setToolTip('OurPlace Host')
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Открыть OurPlace Host', click: show },
        { label: 'Выход', click: () => app.quit() },
      ]),
    )
    tray.on('double-click', show)
  }
  await win.loadURL(origin)
})
