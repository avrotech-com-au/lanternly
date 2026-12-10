import { MEASUREMENTS, type Measurement } from './api'

// Pure maths for Railway's costs and alerts (tested in tests/plugins/railway/report.test.ts).
// Railway bills in US$; summaries are in the snapshot's currency at its rate.

/**
 * US$ per unit, from Railway's pricing page (December 2026): CPU US$20 per vCPU a
 * month, memory US$10 per GB a month, volumes and backups US$0.15 per GB a month
 * (all reported per minute), outbound network US$0.05 per GB. When Railway shares
 * the billed amount, usage is scaled to it, so a price change here only moves the
 * split between projects, not the totals.
 */
export const PRICE_USD: Record<Measurement, number> = {
  CPU_USAGE: 20 / 43_200,
  MEMORY_USAGE_GB: 10 / 43_200,
  DISK_USAGE_GB: 0.15 / 43_200,
  NETWORK_TX_GB: 0.05,
  BACKUP_USAGE_GB: 0.15 / 43_200,
}
export const MEASUREMENT_LABEL: Record<Measurement, string> = {
  CPU_USAGE: 'CPU', MEMORY_USAGE_GB: 'Memory', DISK_USAGE_GB: 'Volumes', NETWORK_TX_GB: 'Network out', BACKUP_USAGE_GB: 'Backups',
}

export type Usage = Partial<Record<Measurement, number>>

export type RailwaySnapshot = {
  fetchedAt: string
  /** Currency shown and units of it per US$. */
  currency: string
  rate: number
  rateSource: string
  plan: string
  /** US$ billed this period so far (null = Railway didn't say). */
  currentUsage: number | null
  periodStart: string | null
  periodEnd: string | null
  usage: Record<string, Usage>
  estimate: Record<string, Usage>
  /** The projects followed when this was read. */
  projects: { id: string; name: string }[]
  notes: string[]
}

/** What one earlier reading needs to give for the pace and the daily spend. */
export type Reading = { fetchedAt: string; periodStart: string; soFarUsd: number }

const DAY = 86_400_000
const r2 = (n: number) => Math.round(n * 100) / 100

/** US$ of one project's usage at Railway's prices. */
export function priceOf(u: Usage | undefined): number {
  if (!u) return 0
  return MEASUREMENTS.reduce((sum, m) => sum + (u[m] ?? 0) * PRICE_USD[m], 0)
}

/** The billing period: Railway's dates, else the calendar month (UTC) of the reading. */
export function periodOf(s: Pick<RailwaySnapshot, 'fetchedAt' | 'periodStart' | 'periodEnd'>): { start: string; end: string } {
  if (s.periodStart && s.periodEnd) return { start: s.periodStart, end: s.periodEnd }
  const d = new Date(s.fetchedAt)
  return { start: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)).toISOString(), end: new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)).toISOString() }
}

/** US$ so far this period: what Railway billed, else usage at its prices. */
export function soFarUsd(s: RailwaySnapshot): number {
  if (s.currentUsage !== null && s.currentUsage !== undefined) return s.currentUsage
  return Object.values(s.usage).reduce((n, u) => n + priceOf(u), 0)
}

export type ProjectLine = { id: string; name: string; soFar: number; projected: number; parts: { label: string; pct: number }[] }

export type RailwaySummary = {
  currency: string
  rate: number
  periodStart: string
  periodEnd: string
  /** Usage so far this period (what you'd pay without the plan's minimum). */
  soFar: number
  /** Usage the period will come to, and how that was worked out. */
  projectedUsage: number
  projectionFrom: 'pace' | 'straight line' | 'railway' | 'so far'
  paceDays: number
  /** What you'll pay: the larger of the plan's included usage and the projected usage. */
  projectedBill: number
  /** The plan's included usage, in the currency. */
  included: number
  /** Railway's own estimate for the period (scaled like the usage), or null. */
  railwayEstimate: number | null
  /** The followed projects, then "Other projects" when the rest of the workspace costs something. */
  projects: ProjectLine[]
  /** The billed amount was used to scale usage (prices only split it). */
  calibrated: boolean
  /** The last reading of the period before, or null. */
  lastPeriod: number | null
  /** Spend each day this period (from the readings), oldest first. */
  daily: { day: string; amount: number }[]
  notes: string[]
}

/** Spend per UTC day in this period, from the readings (each day's last reading less the day before's). */
export function dailySpend(readings: Reading[], periodStart: string): { day: string; amount: number }[] {
  const inPeriod = readings.filter((r) => r.periodStart === periodStart).sort((a, b) => a.fetchedAt.localeCompare(b.fetchedAt))
  const lastOfDay = new Map<string, number>()
  for (const r of inPeriod) lastOfDay.set(r.fetchedAt.slice(0, 10), r.soFarUsd)
  const out: { day: string; amount: number }[] = []
  let before = 0
  for (const [day, total] of [...lastOfDay.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    out.push({ day, amount: Math.max(0, total - before) })
    before = total
  }
  return out
}

export function summariseRailway(s: RailwaySnapshot, readings: Reading[], includedUsd: number): RailwaySummary {
  const notes = [...s.notes]
  const { start, end } = periodOf(s)
  const at = new Date(s.fetchedAt).getTime()
  const startMs = new Date(start).getTime(), endMs = new Date(end).getTime()
  const periodDays = Math.max(1, (endMs - startMs) / DAY)
  const elapsed = Math.max(0, (at - startMs) / DAY)
  const daysLeft = Math.max(0, (endMs - at) / DAY)

  const priced = Object.values(s.usage).reduce((n, u) => n + priceOf(u), 0)
  let factor = 1
  let calibrated = false
  if (s.currentUsage !== null && s.currentUsage !== undefined && priced > 0.01) {
    const f = s.currentUsage / priced
    if (f >= 0.25 && f <= 4) { factor = f; calibrated = true }
    else notes.push('Usage at Railway\'s list prices is far from what Railway billed, so the split between projects is rough.')
  }
  const soFar = soFarUsd(s)

  const estimatePriced = Object.values(s.estimate).reduce((n, u) => n + priceOf(u), 0)
  const railwayEstimate = estimatePriced > 0 ? estimatePriced * factor : null

  // The pace: the reading closest to 7 days back (at least 2), same period.
  const back = readings
    .filter((r) => r.periodStart === start && at - new Date(r.fetchedAt).getTime() >= 2 * DAY && at - new Date(r.fetchedAt).getTime() <= 8 * DAY)
    .sort((a, b) => Math.abs(at - new Date(a.fetchedAt).getTime() - 7 * DAY) - Math.abs(at - new Date(b.fetchedAt).getTime() - 7 * DAY))[0]
  let projectedUsage: number, projectionFrom: RailwaySummary['projectionFrom'], paceDays = 0
  if (back) {
    paceDays = (at - new Date(back.fetchedAt).getTime()) / DAY
    projectedUsage = soFar + Math.max(0, (soFar - back.soFarUsd) / paceDays) * daysLeft
    projectionFrom = 'pace'
  } else if (elapsed >= 1) {
    projectedUsage = (soFar / elapsed) * periodDays
    projectionFrom = 'straight line'
  } else if (railwayEstimate !== null) {
    projectedUsage = railwayEstimate
    projectionFrom = 'railway'
  } else {
    projectedUsage = soFar
    projectionFrom = 'so far'
  }

  // Per project: the followed ones, and the rest of the workspace as one line.
  const followed = new Set(s.projects.map((p) => p.id))
  const ids = [...s.projects.map((p) => p.id)]
  const others = Object.keys({ ...s.usage, ...s.estimate }).filter((id) => !followed.has(id))
  const soFarOf = (u: Usage | undefined) => priceOf(u) * factor
  const otherSoFar = others.reduce((n, id) => n + soFarOf(s.usage[id]), 0)
  const shareBase = estimatePriced > 0 ? estimatePriced : priced
  const shareOf = (id: string) => (shareBase > 0 ? priceOf(estimatePriced > 0 ? s.estimate[id] : s.usage[id]) / shareBase : 0)
  const parts = (u: Usage | undefined) => {
    const total = priceOf(u)
    if (!u || total <= 0) return []
    return MEASUREMENTS.map((m) => ({ label: MEASUREMENT_LABEL[m], pct: Math.round(((u[m] ?? 0) * PRICE_USD[m] / total) * 100) })).filter((p) => p.pct > 0).sort((a, b) => b.pct - a.pct)
  }
  const lines: ProjectLine[] = ids.map((id) => ({ id, name: s.projects.find((p) => p.id === id)?.name ?? id, soFar: soFarOf(s.usage[id]), projected: projectedUsage * shareOf(id), parts: parts(s.usage[id]) }))
  const otherShare = others.reduce((n, id) => n + shareOf(id), 0)
  if (otherSoFar >= 0.005 || otherShare * projectedUsage >= 0.005) lines.push({ id: 'other', name: 'Other projects', soFar: otherSoFar, projected: projectedUsage * otherShare, parts: [] })
  // Without a split (nothing priced yet), the totals still stand.
  if (shareBase <= 0 && lines.length === 1) lines[0].projected = projectedUsage

  const rate = s.rate || 1
  const prev = readings.filter((r) => new Date(r.periodStart).getTime() < startMs).sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt))[0]
  return {
    currency: s.currency, rate, periodStart: start, periodEnd: end,
    soFar: r2(soFar * rate), projectedUsage: r2(projectedUsage * rate), projectionFrom, paceDays: Math.round(paceDays),
    projectedBill: r2(Math.max(includedUsd, projectedUsage) * rate), included: r2(includedUsd * rate),
    railwayEstimate: railwayEstimate === null ? null : r2(railwayEstimate * rate),
    projects: lines.map((l) => ({ ...l, soFar: r2(l.soFar * rate), projected: r2(Math.max(l.soFar, l.projected) * rate) })),
    calibrated, lastPeriod: prev ? r2(prev.soFarUsd * rate) : null,
    daily: dailySpend([...readings, { fetchedAt: s.fetchedAt, periodStart: start, soFarUsd: soFar }], start).map((d) => ({ day: d.day, amount: r2(d.amount * rate) })),
    notes,
  }
}

// ---- budget alerts ----

export type RailwayAlertState = { period: string; sent: string[]; spikeDay: string }
export type RailwayAlert = { key: string; subject: string; text: string }
export const BUDGET_LEVELS = [50, 80, 100]

export function parseRailwayAlertState(json: string): RailwayAlertState {
  try {
    const v = JSON.parse(json || '{}') as Partial<RailwayAlertState>
    return { period: String(v.period ?? ''), sent: Array.isArray(v.sent) ? v.sent.map(String) : [], spikeDay: String(v.spikeDay ?? '') }
  } catch { return { period: '', sent: [], spikeDay: '' } }
}

/** The last whole day's spend against the average of up to 7 days before it. */
export function lastDaySpike(daily: { day: string; amount: number }[], today: string, min: number): { day: string; amount: number; averageBefore: number } | null {
  const whole = daily.filter((d) => d.day < today)
  if (whole.length < 3) return null
  const last = whole[whole.length - 1]
  const before = whole.slice(-8, -1)
  const avg = before.reduce((n, d) => n + d.amount, 0) / before.length
  return last.amount >= min && last.amount > 2 * avg ? { day: last.day, amount: last.amount, averageBefore: r2(avg) } : null
}

/** The budget alerts due now (each once per billing period; a spike once per day). */
export function dueRailwayAlerts(sum: RailwaySummary, budget: number, prev: RailwayAlertState, fmt: (n: number) => string, today = new Date()): { alerts: RailwayAlert[]; state: RailwayAlertState } {
  const state: RailwayAlertState = prev.period === sum.periodStart ? { ...prev, sent: [...prev.sent] } : { period: sum.periodStart, sent: [], spikeDay: prev.spikeDay }
  const alerts: RailwayAlert[] = []
  if (budget > 0) {
    const pct = (sum.soFar / budget) * 100
    const level = [...BUDGET_LEVELS].reverse().find((l) => pct >= l)
    if (level && !state.sent.includes(`actual-${level}`)) {
      for (const l of BUDGET_LEVELS) if (l <= level && !state.sent.includes(`actual-${l}`)) state.sent.push(`actual-${l}`)
      alerts.push({ key: `actual-${level}`, subject: level >= 100 ? `Railway is over budget: ${fmt(sum.soFar)}` : `Railway: ${level}% of the budget used`,
        text: `Railway has cost ${fmt(sum.soFar)} so far this billing period, ${Math.round(pct)}% of the ${fmt(budget)} budget. At this pace the period comes to about ${fmt(sum.projectedBill)}.` })
    }
    if (sum.projectedBill > budget && !state.sent.includes('forecast')) {
      state.sent.push('forecast')
      alerts.push({ key: 'forecast', subject: `Railway is heading over budget: about ${fmt(sum.projectedBill)}`,
        text: `At this pace Railway comes to about ${fmt(sum.projectedBill)} this billing period, over the ${fmt(budget)} budget. ${fmt(sum.soFar)} so far.` })
    }
  }
  const spike = lastDaySpike(sum.daily, today.toISOString().slice(0, 10), Math.max(1, sum.rate))
  if (spike && state.spikeDay !== spike.day) {
    state.spikeDay = spike.day
    alerts.push({ key: `spike-${spike.day}`, subject: `Railway spend jumped on ${spike.day}`,
      text: `Railway cost ${fmt(spike.amount)} on ${spike.day} (UTC), against ${fmt(spike.averageBefore)} a day the week before.` })
  }
  return { alerts, state }
}
