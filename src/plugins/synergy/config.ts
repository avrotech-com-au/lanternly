import { getSettings } from '@/lib/settings'

// The Synergy Wholesale plugin's choices, read from Settings.

export const synergyConnected = (): boolean => { const s = getSettings(); return !!(s.synergyResellerId && s.synergyApiKey) }

/** GST in Australia: Synergy's prices are ex GST unless the owner says otherwise. */
export const GST_RATE = 0.1

/** Price as paid: adds GST when Synergy's prices are ex GST. */
export function withGst(n: number, pricesIncludeGst: boolean): number {
  return pricesIncludeGst ? n : Math.round(n * (1 + GST_RATE) * 100) / 100
}
/** Price without GST. */
export function exGst(n: number, pricesIncludeGst: boolean): number {
  return pricesIncludeGst ? Math.round((n / (1 + GST_RATE)) * 100) / 100 : n
}

/** Days before a domain expires (without auto-renew) that an email goes out. */
export const DOMAIN_ALERT_DAYS = [60, 30, 14, 3] as const
/** Days before an SSL certificate expires that an email goes out. */
export const SSL_ALERT_DAYS = 30
