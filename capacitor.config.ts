import type { CapacitorConfig } from '@capacitor/cli'
const config: CapacitorConfig = {
  appId: 'app.ourplace.together',
  appName: 'OurPlace',
  webDir: 'dist',
  backgroundColor: '#111118',
  server: { androidScheme: 'https', iosScheme: 'capacitor' },
  plugins: {
    SystemBars: { insetsHandling: 'native', style: 'DARK' },
    PushNotifications: { presentationOptions: ['alert', 'sound', 'badge'] },
  },
  android: { allowMixedContent: false },
}
export default config
