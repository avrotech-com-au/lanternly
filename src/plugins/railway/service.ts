import { ownerEmails } from '@/lib/auth'
import { db, now } from '@/lib/db'
import { mailReady, sendMail } from '@/lib/mail'
import { alertRecipients, cleanSiteUrl, listWatched, syncManagedSites, type WatchedSite } from '@/lib/monitor'
import { displayLocale, getSettings, saveSettings } from '@/lib/settings'
import { pluginOn } from '@/plugins'
import { costCurrency, displayRate } from '../aws/costs/service'
import { currencyOf, fmtMoney } from '../aws/money'
import { projectServices, readBilling, type ServiceState } from './api'
import { RailwayError } from './client'
import { PLAN_INCLUDED_USD, effectivePlan, followedProjects, railwayConnected } from './config'
import { dueRailwayAlerts, parseRailwayAlertState, periodOf, soFarUsd, summariseRailway, type RailwayAlert, type RailwaySnapshot, type RailwaySummary, type Reading } from './report'

// Reading Railway: services and deploys every 5 minutes (Monitoring), costs every
// hour (Costs). Everything here only reads from Railway; what it writes is the
// deployer's own copy (railway_services, railway_snapshots, Monitoring rows).
// The money conversion is the AWS plugin's (same currency and rate as Costs).

export const STATUS_EVERY_MS = 5 * 60_000
export const COSTS_EVERY_MS = 60 * 60_000

// ---------- services and deploys ----------

export type RailwayService = {
  projectId: string; serviceId: string; projectName: string; serviceName: string
  environmentId: string; environmentName: string; primary: boolean; ephemeral: boolean
  domain: string; status: string; at: string | null; stillRunning: boolean
}
type ServiceRow = {
  project_id: string; service_id: string; project_name: string; service_name: string; environment_id: string; environment_name: string
  env_primary: number; env_ephemeral: number
  domain: string; deploy_status: string; deploy_at: string | null; still_running: number; alert_state: string; updated_at: string
}
const toService = (r: ServiceRow): RailwayService => ({
  projectId: r.project_id, serviceId: r.service_id, projectName: r.project_name, serviceName: r.service_name,
  environmentId: r.environment_id, environmentName: r.environment_name, primary: !!r.env_primary, ephemeral: !!r.env_ephemeral, domain: r.domain, status: r.deploy_status, at: r.deploy_at, stillRunning: !!r.still_running,
})

// The followed-before environment first, then the others, PR previews last.
const ORDER = 'env_primary DESC, env_ephemeral, environment_name COLLATE NOCASE, service_name COLLATE NOCASE'

export function listRailwayServices(projectId?: string): RailwayService[] {
  const rows = (projectId
    ? db().prepare(`SELECT * FROM railway_services WHERE project_id = ? ORDER BY ${ORDER}`).all(projectId)
    : db().prepare(`SELECT * FROM railway_services ORDER BY project_name COLLATE NOCASE, ${ORDER}`).all()) as ServiceRow[]
  return rows.map(toService)
}

/**
 * The Monitoring row key of a service with a web address. The environment
 * followed before environments could be picked keeps the old key, so its
 * Monitoring history stays; other environments add @<environment id>.
 */
export const watchKey = (s: Pick<RailwayService, 'projectId' | 'serviceId' | 'environmentId' | 'primary'>) =>
  s.primary ? `${s.projectId}/${s.serviceId}` : `${s.projectId}/${s.serviceId}@${s.environmentId}`
/** The service's page on the deployer (other environments than the primary carry ?env=). */
export const serviceHref = (s: Pick<RailwayService, 'projectId' | 'serviceId' | 'environmentId' | 'primary'>, extra = '') => {
  const q = [...(s.primary ? [] : [`env=${encodeURIComponent(s.environmentId)}`]), ...(extra ? [extra] : [])].join('&')
  return `/admin/railway/${encodeURIComponent(s.projectId)}/${encodeURIComponent(s.serviceId)}${q ? `?${q}` : ''}`
}
/**
 * The Monitoring row of each followed service with a web address, by watchKey():
 * the plugin's own row, or the row that already watched that address (added by
 * hand or a deployer site), which the plugin links to and leaves as it is.
 */
export function railwaySites(services = listRailwayServices()): Map<string, WatchedSite> {
  const all = listWatched()
  const own = new Map(all.filter((w) => w.managedBy === 'railway').map((w) => [w.managedKey, w]))
  const byUrl = new Map(all.filter((w) => w.managedBy !== 'railway').map((w) => [w.url, w]))
  const out = new Map<string, WatchedSite>()
  for (const s of services) {
    if (!s.domain) continue
    const key = watchKey(s)
    const site = own.get(key) ?? byUrl.get(cleanSiteUrl(`https://${s.domain}`) ?? '')
    if (site) out.set(key, site)
  }
  return out
}
export const projectOfKey = (key: string) => key.split('/')[0] ?? ''

/** How a deploy status reads: kind = the badge colour, bad = counts as a problem (and alerts). */
export function deployLook(status: string, stillRunning = false): { text: string; kind: 'ok' | 'warn' | 'bad' | 'info' | ''; bad: boolean } {
  switch (status) {
    case 'SUCCESS': return { text: 'Deployed', kind: 'ok', bad: false }
    case 'CRASHED': return { text: 'Crashed', kind: 'bad', bad: true }
    case 'FAILED': return stillRunning ? { text: 'Failed, old one running', kind: 'warn', bad: true } : { text: 'Deploy failed', kind: 'bad', bad: true }
    case 'SLEEPING': return { text: 'Sleeping', kind: '', bad: false }
    case 'BUILDING': return { text: 'Building', kind: 'info', bad: false }
    case 'DEPLOYING': case 'INITIALIZING': return { text: 'Deploying', kind: 'info', bad: false }
    case 'QUEUED': case 'WAITING': return { text: 'Waiting', kind: 'info', bad: false }
    case 'NEEDS_APPROVAL': return { text: 'Needs approval', kind: 'warn', bad: false }
    case 'REMOVED': case 'REMOVING': return { text: 'Removed', kind: '', bad: false }
    case 'SKIPPED': return { text: 'Skipped', kind: '', bad: false }
    case '': return { text: 'Not deployed', kind: '', bad: false }
    default: return { text: status.charAt(0) + status.slice(1).toLowerCase(), kind: '', bad: false }
  }
}
/** Statuses that settle whether a service is fine (the in-between ones keep the last answer). */
const SETTLED = new Set(['SUCCESS', 'CRASHED', 'FAILED', 'SLEEPING', 'REMOVED'])

type Sender = (a: RailwayAlert) => Promise<void> | void
type Status = { at: string; error: string } | null
const g = globalThis as unknown as { __railwaySender?: Sender; __railwayStatus?: Status; __railwayStatusTimer?: NodeJS.Timeout; __railwayCostsTimer?: NodeJS.Timeout; __railwayBusy?: boolean }
/** Tests only: catch alerts instead of emailing them. */
export function setRailwayAlertSenderForTests(f: Sender | undefined) { g.__railwaySender = f }
/** When services were last read, and what went wrong (in memory: a restart reads again within minutes). */
export const lastStatusRead = (): Status => g.__railwayStatus ?? null

async function send(a: RailwayAlert, to = alertRecipients()) {
  if (g.__railwaySender) return g.__railwaySender(a)
  if (!mailReady()) return
  const error = await sendMail(to, a.subject, a.text)
  if (error) console.error(`[railway] alert not sent: ${error}`)
}

/** Railway refused the token: say so on the page, and email owners once. */
async function tokenRefused(err: unknown) {
  if (!(err instanceof RailwayError) || !err.unauthorized) return
  if (getSettings().railwayTokenBroken) return
  saveSettings({ railwayTokenBroken: true })
  await send({ key: 'token', subject: 'Railway refused the deployer\'s token',
    text: 'Railway no longer accepts the token saved under Settings › Plugins › Railway, so Railway projects aren\'t checked and their costs aren\'t read. Make a new workspace token in Railway (Account settings › Tokens) and paste it there.' }, ownerEmails())
}

/** Stores one project's services as read from Railway, and emails about deploys that broke or recovered. */
export async function recordProject(projectId: string, projectName: string, services: ServiceState[], at = now()): Promise<void> {
  const rowKey = (envId: string, serviceId: string) => `${envId}/${serviceId}`
  const before = new Map((db().prepare('SELECT * FROM railway_services WHERE project_id = ?').all(projectId) as ServiceRow[]).map((r) => [rowKey(r.environment_id, r.service_id), r]))
  const alertsOn = getSettings().railwayAlertDeploys
  for (const s of services) {
    const old = before.get(rowKey(s.environmentId, s.serviceId))
    const look = deployLook(s.status, s.stillRunning)
    const state = SETTLED.has(s.status) ? (look.bad ? 'bad' : 'ok') : old?.alert_state ?? ''
    db().prepare(`INSERT INTO railway_services (project_id, service_id, project_name, service_name, environment_id, environment_name, env_primary, env_ephemeral, domain, deploy_status, deploy_at, still_running, alert_state, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(project_id, environment_id, service_id) DO UPDATE SET project_name = excluded.project_name, service_name = excluded.service_name,
        environment_name = excluded.environment_name, env_primary = excluded.env_primary, env_ephemeral = excluded.env_ephemeral, domain = excluded.domain, deploy_status = excluded.deploy_status, deploy_at = excluded.deploy_at,
        still_running = excluded.still_running, alert_state = excluded.alert_state, updated_at = excluded.updated_at`)
      .run(projectId, s.serviceId, projectName, s.serviceName, s.environmentId, s.environmentName, s.primary ? 1 : 0, s.ephemeral ? 1 : 0, s.domain, s.status, s.at, s.stillRunning ? 1 : 0, state, at)
    if (!alertsOn || !old || old.alert_state === state || !old.alert_state) continue
    const where = `${s.serviceName} in ${projectName} (${s.environmentName})`
    if (state === 'bad') {
      await send({ key: `deploy-${s.environmentId}-${s.serviceId}`, subject: `Railway: ${s.serviceName} (${s.environmentName}) ${look.text.toLowerCase()}`,
        text: `${where} on Railway: ${look.text.toLowerCase()}.${s.status === 'FAILED' && s.stillRunning ? ' The deploy before it is still serving.' : ''}\n\nSee it in the Railway dashboard. You'll get another email when it is deployed again.` })
    } else if (state === 'ok') {
      await send({ key: `deploy-${s.environmentId}-${s.serviceId}`, subject: `Railway: ${s.serviceName} (${s.environmentName}) is back`, text: `${where} is deployed and running again on Railway.` })
    }
  }
  for (const [k, r] of before) if (!services.some((s) => rowKey(s.environmentId, s.serviceId) === k)) db().prepare('DELETE FROM railway_services WHERE project_id = ? AND environment_id = ? AND service_id = ?').run(projectId, r.environment_id, r.service_id)
}

/** Reads every followed project and keeps Monitoring's rows for their web services in step. */
export async function syncRailwayStatus(at = now()): Promise<string | null> {
  const s = getSettings()
  const followed = followedProjects()
  // Projects no longer followed (or not connected): their rows go.
  const keep = railwayConnected() ? followed.map((p) => p.id) : []
  const stale = (db().prepare('SELECT DISTINCT project_id FROM railway_services').all() as { project_id: string }[]).map((r) => r.project_id).filter((id) => !keep.includes(id))
  for (const id of stale) db().prepare('DELETE FROM railway_services WHERE project_id = ?').run(id)
  if (!keep.length) { syncManagedSites('railway', []); g.__railwayStatus = { at, error: '' }; return null }
  const errors: string[] = []
  for (const p of followed) {
    try {
      const read = await projectServices(s.railwayToken, p.id, p)
      await recordProject(p.id, read.name || p.name, read.services, at)
    } catch (err) {
      await tokenRefused(err)
      errors.push(`${p.name}: ${(err as Error).message}`)
      if (err instanceof RailwayError && err.unauthorized) break
    }
  }
  const followedNames = new Map(followed.map((p) => [p.id, p.name]))
  syncManagedSites('railway', listRailwayServices().filter((x) => x.domain && followedNames.has(x.projectId)).map((x) => ({
    key: watchKey(x), name: x.primary ? `${x.serviceName} (${x.projectName})` : `${x.serviceName} (${x.projectName} › ${x.environmentName})`, url: `https://${x.domain}`,
  })))
  if (!errors.length && s.railwayTokenBroken) saveSettings({ railwayTokenBroken: false })
  const error = errors.join(' ')
  g.__railwayStatus = { at, error }
  return error || null
}

// ---------- costs ----------

const KEEP_ALL_HOURS = 48
const KEEP_DAYS = 400

type SnapRow = { id: number; fetched_at: string; ok: number; error: string; data: string; created_by: string }
export type RailwayAttempt = { fetchedAt: string; ok: boolean; error: string; by: string }

export function latestRailwaySnapshot(): RailwaySnapshot | null {
  const row = db().prepare('SELECT * FROM railway_snapshots WHERE ok = 1 ORDER BY id DESC LIMIT 1').get() as SnapRow | undefined
  if (!row) return null
  try { return JSON.parse(row.data) as RailwaySnapshot } catch { return null }
}
export function lastRailwayAttempt(): RailwayAttempt | null {
  const row = db().prepare('SELECT * FROM railway_snapshots ORDER BY id DESC LIMIT 1').get() as SnapRow | undefined
  return row ? { fetchedAt: row.fetched_at, ok: !!row.ok, error: row.error, by: row.created_by } : null
}
/** Every good reading kept, as the pace and daily spend need them. */
export function railwayReadings(): Reading[] {
  const rows = db().prepare('SELECT data FROM railway_snapshots WHERE ok = 1 ORDER BY id').all() as { data: string }[]
  const out: Reading[] = []
  for (const r of rows) {
    try { const s = JSON.parse(r.data) as RailwaySnapshot; out.push({ fetchedAt: s.fetchedAt, periodStart: periodOf(s).start, soFarUsd: soFarUsd(s) }) } catch { /* skip */ }
  }
  return out
}

/** The summary of the latest reading (in its currency), or null before the first. */
export function railwaySummary(): RailwaySummary | null {
  const snap = latestRailwaySnapshot()
  if (!snap) return null
  const readings = railwayReadings().filter((r) => r.fetchedAt !== snap.fetchedAt)
  return summariseRailway(snap, readings, PLAN_INCLUDED_USD[effectivePlan()] ?? 0)
}

export const railwayMoney = (currency: string) => { const locale = displayLocale(); return (n: number) => fmtMoney(n, currencyOf(currency), locale) }

/** Keeps every reading of the last 2 days, then the last one of each day for 400 days. */
function prune(at: Date) {
  const cutoff = new Date(at.getTime() - KEEP_ALL_HOURS * 3_600_000).toISOString()
  db().prepare(`DELETE FROM railway_snapshots WHERE fetched_at < ? AND id NOT IN (
    SELECT MAX(id) FROM railway_snapshots WHERE ok = 1 GROUP BY substr(fetched_at, 1, 10))`).run(cutoff)
  db().prepare('DELETE FROM railway_snapshots WHERE fetched_at < ?').run(new Date(at.getTime() - KEEP_DAYS * 86_400_000).toISOString())
}

/** Reads this billing period's costs from Railway and keeps them. Returns null when done, else why not. */
export async function refreshRailwayCosts(by = 'schedule', at = new Date()): Promise<string | null> {
  const s = getSettings()
  if (!railwayConnected()) return 'Connect Railway first (Settings › Plugins › Railway).'
  let snap: RailwaySnapshot
  try {
    const [bill, rate] = await Promise.all([readBilling(s.railwayToken, s.railwayWorkspaceId), displayRate()])
    snap = {
      fetchedAt: at.toISOString(), currency: rate.currency, rate: rate.rate, rateSource: rate.rateSource,
      plan: bill.plan, currentUsage: bill.currentUsage, periodStart: bill.periodStart, periodEnd: bill.periodEnd,
      usage: bill.usage, estimate: bill.estimate, projects: followedProjects().map((p) => ({ id: p.id, name: p.name })), notes: bill.notes,
    }
  } catch (err) {
    await tokenRefused(err)
    db().prepare('INSERT INTO railway_snapshots (fetched_at, ok, error, created_by) VALUES (?, 0, ?, ?)').run(at.toISOString(), (err as Error).message, by)
    prune(at)
    return (err as Error).message
  }
  db().prepare('INSERT INTO railway_snapshots (fetched_at, ok, data, created_by) VALUES (?, 1, ?, ?)').run(snap.fetchedAt, JSON.stringify(snap), by)
  if (snap.plan && snap.plan !== s.railwayPlanSeen) saveSettings({ railwayPlanSeen: snap.plan })
  prune(at)
  await runRailwayAlerts(at)
  return null
}

/** Emails the budget alerts that are due, once each. */
export async function runRailwayAlerts(at = new Date()): Promise<RailwayAlert[]> {
  const s = getSettings()
  const sum = railwaySummary()
  if (!sum || !s.railwayAlertBudget) return []
  // The budget is in the Costs currency: not compared with numbers read in another one.
  const budget = sum.currency === costCurrency() ? s.railwayBudget : 0
  const { alerts, state } = dueRailwayAlerts(sum, budget, parseRailwayAlertState(s.railwayAlertState), railwayMoney(sum.currency), at)
  for (const a of alerts) await send(a)
  saveSettings({ railwayAlertState: JSON.stringify(state) })
  return alerts
}

// ---------- timers ----------

/** Services every 5 minutes, costs every hour, while the plugin is on and connected. DEPLOYER_RAILWAY=off stops both. */
export function startRailwayScheduler() {
  if (g.__railwayStatusTimer || /^(0|false|no|off)$/i.test(process.env.DEPLOYER_RAILWAY || '')) return
  const ready = () => pluginOn('railway') && railwayConnected()
  const status = async () => {
    if (g.__railwayBusy || !ready()) return
    g.__railwayBusy = true
    try { const e = await syncRailwayStatus(); if (e) console.error('[railway]', e) } catch (err) { console.error('[railway]', (err as Error).message) } finally { g.__railwayBusy = false }
  }
  const costs = async () => {
    if (!ready()) return
    const last = lastRailwayAttempt()
    if (last && Date.now() - new Date(last.fetchedAt).getTime() < COSTS_EVERY_MS - 60_000) return
    try { const e = await refreshRailwayCosts('schedule'); if (e) console.error('[railway] costs:', e) } catch (err) { console.error('[railway] costs:', (err as Error).message) }
  }
  g.__railwayStatusTimer = setInterval(() => void status(), STATUS_EVERY_MS)
  g.__railwayStatusTimer.unref?.()
  g.__railwayCostsTimer = setInterval(() => void costs(), 5 * 60_000)
  g.__railwayCostsTimer.unref?.()
  setTimeout(() => { void status(); void costs() }, 30_000).unref?.()
}
