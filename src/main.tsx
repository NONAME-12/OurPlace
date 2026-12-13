import { Capacitor } from '@capacitor/core'
import { createRoot } from 'react-dom/client'
import App from './App'
import './style.css'
createRoot(document.getElementById('root')!).render(<App />)
if (
  import.meta.env.PROD &&
  !window.ourPlaceHost &&
  !Capacitor.isNativePlatform() &&
  'serviceWorker' in navigator
)
  window.addEventListener('load', () => {
    void navigator.serviceWorker
      .register(import.meta.env.BASE_URL + 'sw.js', { scope: import.meta.env.BASE_URL })
      .then((reg) => {
        const announce = () => window.dispatchEvent(new CustomEvent('ourplace-update', { detail: reg }))
        if (reg.waiting) announce()
        reg.addEventListener('updatefound', () => {
          const sw = reg.installing
          sw?.addEventListener('statechange', () => {
            if (sw.state === 'installed' && navigator.serviceWorker.controller) announce()
          })
        })
      })
      .catch(() => {})
  })
