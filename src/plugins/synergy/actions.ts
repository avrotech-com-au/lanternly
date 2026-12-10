'use server'

import { revalidatePath } from 'next/cache'
import { audit } from '@/lib/audit'
import { pluginOffError, requireOwner } from '@/lib/guards'
import { getSettings, saveSettings } from '@/lib/settings'
import { readBalance } from './api'
import { refreshSynergy, runSynergyAlerts, aud } from './service'

// Settings › Plugins › Synergy Wholesale and the "Read Synergy now" buttons. Owners only.
// Nothing here changes anything at Synergy: it saves the deployer's own choices and reads.

type FormState = { error?: string; ok?: string } | undefined
const str = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
const PAGES = ['/admin/settings/plugins/synergy', '/admin/synergy', '/admin/monitor', '/admin/costs']
const refresh = () => { for (const p of PAGES) revalidatePath(p) }

export async function connectSynergyAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireOwner()
  const off = pluginOffError('synergy')
  if (off) return { error: off }
  const resellerId = str(form, 'synergyResellerId')
  const apiKey = str(form, 'synergyApiKey') || getSettings().synergyApiKey
  if (!/^\d{1,12}$/.test(resellerId)) return { error: 'The reseller ID is the number Synergy shows at the top of the dashboard.' }
  if (!apiKey) return { error: 'Paste the API key from Account Functions › API Information.' }
  if (apiKey.length < 10 || apiKey.length > 200 || /\s/.test(apiKey)) return { error: 'That doesn\'t look like a Synergy API key: it is one long word of letters and digits.' }
  let balance: number | null
  try { balance = await readBalance({ resellerId, apiKey }) } catch (err) { return { error: (err as Error).message } }
  saveSettings({ synergyResellerId: resellerId, synergyApiKey: apiKey, synergyKeyBroken: false })
  await audit(admin, 'synergy', { detail: `Synergy Wholesale connected (reseller ${resellerId})` })
  const readError = await refreshSynergy(admin.email)
  refresh()
  if (readError) return { error: `Connected (balance ${balance !== null ? aud(balance) : 'unknown'}), but the first full read failed: ${readError}` }
  return { ok: `Connected. Balance ${balance !== null ? aud(balance) : 'unknown'}. Everything has been read: see the Synergy Wholesale page.` }
}

export async function testSynergyAction(_prev: FormState): Promise<FormState> {
  await requireOwner()
  const off = pluginOffError('synergy')
  if (off) return { error: off }
  const s = getSettings()
  if (!s.synergyResellerId || !s.synergyApiKey) return { error: 'Connect first.' }
  try {
    const balance = await readBalance({ resellerId: s.synergyResellerId, apiKey: s.synergyApiKey })
    if (s.synergyKeyBroken) saveSettings({ synergyKeyBroken: false })
    refresh()
    return { ok: `Synergy answered. Balance ${balance !== null ? aud(balance) : 'not shared'}. Compare with the balance on Synergy's dashboard.` }
  } catch (err) {
    return { error: (err as Error).message }
  }
}

export async function disconnectSynergyAction(_prev: FormState): Promise<FormState> {
  const admin = await requireOwner()
  saveSettings({ synergyResellerId: '', synergyApiKey: '', synergyKeyBroken: false })
  await audit(admin, 'synergy', { detail: 'Synergy Wholesale disconnected' })
  refresh()
  return { ok: 'Disconnected. Nothing more is read; the last reading stays on the page. Delete or change the API key at Synergy too.' }
}

export async function saveSynergyChoicesAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireOwner()
  const off = pluginOffError('synergy')
  if (off) return { error: off }
  const before = getSettings()
  const raw = str(form, 'synergyBudget')
  const budget = raw ? Number(raw.replace(/[^0-9.\-]/g, '')) : 0
  if (!(Number.isFinite(budget) && budget >= 0 && budget <= 10_000_000)) return { error: 'The budget is an amount in A$, like 150, or empty for none.' }
  const days = Number(str(form, 'synergyBalanceDays') || 30)
  if (!(Number.isInteger(days) && days >= 1 && days <= 365)) return { error: 'Warn about the balance between 1 and 365 days ahead.' }
  const gst = str(form, 'synergyPricesIncludeGst') === 'yes'
  const rounded = Math.round(budget * 100) / 100
  saveSettings({
    synergyBudget: rounded, synergyBalanceDays: days, synergyPricesIncludeGst: gst,
    synergyAlertDomains: form.get('synergyAlertDomains') === 'on', synergyAlertBalance: form.get('synergyAlertBalance') === 'on',
    synergyAlertSsl: form.get('synergyAlertSsl') === 'on', synergyAlertStatus: form.get('synergyAlertStatus') === 'on',
    ...(rounded !== before.synergyBudget ? { synergyAlertState: '' } : {}),
  })
  await audit(admin, 'synergy', { detail: 'Synergy Wholesale budget, prices and alerts' })
  await runSynergyAlerts()
  refresh()
  return { ok: 'Saved.' }
}

export async function refreshSynergyAction(_prev: FormState): Promise<FormState> {
  const admin = await requireOwner()
  const off = pluginOffError('synergy')
  if (off) return { error: off }
  const error = await refreshSynergy(admin.email)
  refresh()
  return error ? { error } : { ok: 'Read Synergy Wholesale again.' }
}
