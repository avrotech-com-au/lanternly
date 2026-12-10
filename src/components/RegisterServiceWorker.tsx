'use client'
import { useEffect } from 'react'

/** Registers /sw.js for the console, which makes it installable as an app (Android "Install app"). */
export function RegisterServiceWorker() {
  useEffect(() => {
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return
    navigator.serviceWorker.register('/sw.js', { scope: '/admin' }).catch(() => {})
  }, [])
  return null
}
