import '@fontsource-variable/inter'
import '@fontsource-variable/jetbrains-mono'
import type { Viewport } from 'next'
import { RegisterServiceWorker } from '@/components/RegisterServiceWorker'

// Colours the installed app's status bar and the Android address bar to match the console.
export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f4f4f5' },
    { media: '(prefers-color-scheme: dark)', color: '#0b0b0d' },
  ],
}

/** Everything under /admin (console, sign-in, setup) gets the console look; the public pages keep theirs. */
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <div className="adm"><RegisterServiceWorker />{children}</div>
}
