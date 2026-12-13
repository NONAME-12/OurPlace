const { contextBridge, ipcRenderer } = require('electron')
const names = [
  'setup',
  'choose',
  'forget',
  'autostart',
  'scan',
  'read',
  'stream',
  'next',
  'stop',
  'subtitles',
  'clear',
]
contextBridge.exposeInMainWorld(
  'ourPlaceHost',
  Object.fromEntries(
    names.map((name) => [name, (...args) => ipcRenderer.invoke('host:' + name, ...args)]),
  ),
)
