import { Capacitor } from '@capacitor/core'
import { createRoot } from 'react-dom/client'
import App from './App'
import './style.css'
createRoot(document.getElementById('root')!).render(<App />)
// A tapped notification focuses this window and names the place to open.
const openable = /^\/(home(\?chat=1)?|plans|invites\/[\w-]{16,80})$/
navigator.serviceWorker?.addEventListener('message', (event) => {
  const to = event.data?.type === 'ourplace-open' ? String(event.data.to) : ''
  if (openable.test(to)) location.hash = '#' + to
})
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
