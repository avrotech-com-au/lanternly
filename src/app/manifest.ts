import type { MetadataRoute } from 'next'
import { getSettings } from '@/lib/settings'

export const dynamic = 'force-dynamic'

/**
 * Web app manifest, so Android Chrome (and desktop Chrome/Edge) offer "Install app" for the admin.
 * The app is the console only: it opens on /admin and stays inside /admin in its own window.
 * Name comes from Settings > Branding, like the page titles.
 */
export default function manifest(): MetadataRoute.Manifest {
  const s = getSettings()
  const name = s.brandTagline ? `${s.brandName} ${s.brandTagline}` : s.brandName
  return {
    id: '/admin',
    name,
    short_name: s.brandName.slice(0, 12) || 'Deployer',
    description: 'Run and watch your sites.',
    start_url: '/admin',
    scope: '/admin',
    display: 'standalone',
    orientation: 'any',
    background_color: '#0b0b0d',
    theme_color: '#0b0b0d',
    icons: [
      { src: '/pwa/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/pwa/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/pwa/maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: '/pwa/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  }
}
