import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  workers: 1,
  fullyParallel: false,
  timeout: 150000,
  expect: { timeout: 12000 },
  reporter: 'list',
  use: {
    actionTimeout: 15000,
    baseURL: 'http://127.0.0.1:5183',
    headless: true,
    channel: 'chromium',
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      args: [
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-gpu',
        '--disable-backgrounding-occluded-windows',
      ],
    },
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'node node_modules/vite/bin/vite.js --mode e2e --port 5183',
    url: 'http://127.0.0.1:5183',
    reuseExistingServer: false,
    timeout: 60000,
  },
})
