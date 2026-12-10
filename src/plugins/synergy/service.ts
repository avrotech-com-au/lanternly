import { ownerEmails } from '@/lib/auth'
import { db } from '@/lib/db'
import { mailReady, sendMail } from '@/lib/mail'
import { alertRecipients, listWatched } from '@/lib/monitor'
import { displayLocale, getSettings, saveSettings } from '@/lib/settings'
import { pluginOn } from '@/plugins'
import { fmtMoney } from '../aws/money'
import { readSynergy } from './api'
import { SynergyError } from './client'
import { synergyConnected } from './config'
import { dueSynergyAlerts, parseSynergyAlertState, summariseSynergy, type Site, type SynergyAlert, type SynergySnapshot, type SynergySummary } from './report'

// Reading Synergy Wholesale every 6 hours. Everything here only reads from
// Synergy; what it writes is the deployer's own copy (synergy_snapshots).
// Synergy bills in A$, so its money is always shown in A$.

export const READ_EVERY_MS = 6 * 60 * 60_000
const KEEP_DAYS = 400

type SnapRow = { id: number; fetched_at: string; ok: number; error: string; data: string; created_by: string }
export type SynergyAttempt = { fetchedAt: string; ok: boolean; error: string; by: string }

export function latestSynergySnapshot(): SynergySnapshot | null {
  const row = db().prepare('SELECT * FROM synergy_snapshots WHERE ok = 1 ORDER BY id DESC LIMIT 1').get() as SnapRow | undefined
  if (!row) return null
  try { return JSON.parse(row.data) as SynergySnapshot } catch { return null }
}
export function lastSynergyAttempt(): SynergyAttempt | null {
  const row = db().prepare('SELECT * FROM synergy_snapshots ORDER BY id DESC LIMIT 1').get() as SnapRow | undefined
  return row ? { fetchedAt: row.fetched_at, ok: !!row.ok, error: row.error, by: row.created_by } : null
}

/** Today in the deployer's time zone… close enough: Synergy's dates are days in Australia. */
export const todayIso = (at = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at)

/** The sites and services on this deployer, by web address (for "Used by"). */
export function deployerSites(): Site[] {
  const out: Site[] = []
  for (const w of listWatched()) {
    try { out.push({ name: w.name, host: new URL(w.url).hostname }) } catch { /* not a URL */ }
  }
  return out
}

/** The latest reading summed up, or null before the first. */
export function synergySummary(at = new Date()): SynergySummary | null {
  const snap = latestSynergySnapshot()
  if (!snap) return null
  const s = getSettings()
  return summariseSynergy(snap, { today: todayIso(at), pricesIncludeGst: s.synergyPricesIncludeGst, sites: deployerSites(), lowBalanceDays: s.synergyBalanceDays })
}

export const aud = (n: number) => fmtMoney(n, 'AUD', displayLocale())

type Sender = (a: SynergyAlert) => Promise<void> | void
const g = globalThis as unknown as { __synergySender?: Sender; __synergyTimer?: NodeJS.Timeout; __synergyBusy?: boolean }
/** Tests only: catch alerts instead of emailing them. */
export function setSynergyAlertSenderForTests(f: Sender | undefined) { g.__synergySender = f }

async function send(a: SynergyAlert, to = alertRecipients()) {
  if (g.__synergySender) return g.__synergySender(a)
  if (!mailReady()) return
  const error = await sendMail(to, a.subject, a.text)
  if (error) console.error(`[synergy] alert not sent: ${error}`)
}

/** Synergy refused the login: say so on the page, and email owners once. */
async function loginRefused(err: unknown) {
  if (!(err instanceof SynergyError) || !err.unauthorized) return
  if (getSettings().synergyKeyBroken) return
  saveSettings({ synergyKeyBroken: true })
  await send({ key: 'login', subject: 'Synergy Wholesale refused the deployer',
    text: 'Synergy Wholesale no longer accepts the reseller ID and API key saved under Settings › Plugins › Synergy Wholesale, or no longer allows the deployer\'s address, so domains, email and costs aren\'t read. Check Account Functions › API Information in Synergy, then press Test there.' }, ownerEmails())
}

function prune(at: Date) {
  // Every reading of the last 2 days, then the last good one of each day.
  const cutoff = new Date(at.getTime() - 48 * 3_600_000).toISOString()
  db().prepare(`DELETE FROM synergy_snapshots WHERE fetched_at < ? AND id NOT IN (
    SELECT MAX(id) FROM synergy_snapshots WHERE ok = 1 GROUP BY substr(fetched_at, 1, 10))`).run(cutoff)
  db().prepare('DELETE FROM synergy_snapshots WHERE fetched_at < ?').run(new Date(at.getTime() - KEEP_DAYS * 86_400_000).toISOString())
}

/** Reads the whole account and keeps it. Returns null when done, else why not. */
export async function refreshSynergy(by = 'schedule', at = new Date()): Promise<string | null> {
  const s = getSettings()
  if (!synergyConnected()) return 'Connect Synergy Wholesale first (Settings › Plugins › Synergy Wholesale).'
  let snap: SynergySnapshot
  try {
    const read = await readSynergy({ resellerId: s.synergyResellerId, apiKey: s.synergyApiKey })
    snap = { ...read, fetchedAt: at.toISOString() }
  } catch (err) {
    await loginRefused(err)
    db().prepare('INSERT INTO synergy_snapshots (fetched_at, ok, error, created_by) VALUES (?, 0, ?, ?)').run(at.toISOString(), (err as Error).message, by)
    prune(at)
    return (err as Error).message
  }
  db().prepare('INSERT INTO synergy_snapshots (fetched_at, ok, data, created_by) VALUES (?, 1, ?, ?)').run(snap.fetchedAt, JSON.stringify(snap), by)
  if (s.synergyKeyBroken) saveSettings({ synergyKeyBroken: false })
  prune(at)
  await runSynergyAlerts(at)
  return null
}

/** Emails the alerts that are due, once each. */
export async function runSynergyAlerts(at = new Date()): Promise<SynergyAlert[]> {
  const s = getSettings()
  const sum = synergySummary(at)
  if (!sum) return []
  const { alerts, state } = dueSynergyAlerts(sum, parseSynergyAlertState(s.synergyAlertState), {
    domains: s.synergyAlertDomains, balance: s.synergyAlertBalance, ssl: s.synergyAlertSsl, status: s.synergyAlertStatus, budget: s.synergyBudget,
  }, aud, at.toISOString())
  for (const a of alerts) await send(a)
  saveSettings({ synergyAlertState: JSON.stringify(state) })
  return alerts
}

/** Reads every 6 hours while the plugin is on and connected. DEPLOYER_SYNERGY=off stops it. */
export function startSynergyScheduler() {
  if (g.__synergyTimer || /^(0|false|no|off)$/i.test(process.env.DEPLOYER_SYNERGY || '')) return
  const tick = async () => {
    if (g.__synergyBusy || !pluginOn('synergy') || !synergyConnected()) return
    const last = lastSynergyAttempt()
    if (last && Date.now() - new Date(last.fetchedAt).getTime() < READ_EVERY_MS - 60_000) return
    g.__synergyBusy = true
    try { const e = await refreshSynergy('schedule'); if (e) console.error('[synergy]', e) } catch (err) { console.error('[synergy]', (err as Error).message) } finally { g.__synergyBusy = false }
  }
  g.__synergyTimer = setInterval(() => void tick(), 10 * 60_000)
  g.__synergyTimer.unref?.()
  setTimeout(() => void tick(), 60_000).unref?.()
}
