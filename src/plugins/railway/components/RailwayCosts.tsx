import Link from 'next/link'
import { displayLocale, getSettings } from '@/lib/settings'
import { ActionButton } from '@/components/Popup'
import { fmtTime } from '@/components/ui'
import { costCurrency } from '../../aws/costs/service'
import { currencyOf, currencySymbol } from '../../aws/money'
import { refreshRailwayAction } from '../actions'
import { effectivePlan, followedProjects, planLabel, railwayConnected } from '../config'
import { lastRailwayAttempt, latestRailwaySnapshot, railwayMoney, railwaySummary } from '../service'

const dayName = (iso: string) => new Intl.DateTimeFormat(displayLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(iso))
const lastDay = (endIso: string) => dayName(new Date(new Date(endIso).getTime() - 1).toISOString())

/** Costs page: the Railway section (owners only, like the page). */
export function RailwayCosts() {
  const s = getSettings()
  const connected = railwayConnected()
  const sum = railwaySummary()
  const snap = latestRailwaySnapshot()
  const attempt = lastRailwayAttempt()
  const plan = effectivePlan()
  const head = (
    <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <h2 style={{ margin: 0 }}><span className="lbl lbl-purple">Railway</span> {s.railwayWorkspaceName || 'Railway'}{plan ? <span className="muted small" style={{ fontWeight: 400 }}> · {planLabel(plan)} plan</span> : null}</h2>
      <div className="row" style={{ gap: 8 }}>
        {connected && <ActionButton action={refreshRailwayAction} label="Read Railway now" short="Refresh" busy="Asking Railway…" icon="refresh" />}
        <Link className="btn" href="/admin/settings/plugins/railway">Railway settings</Link>
      </div>
    </div>
  )
  if (!connected) return <div className="card">{head}<p className="muted small">Not connected. Connect a workspace token under <Link href="/admin/settings/plugins/railway">Settings › Plugins › Railway</Link> and pick the projects to follow.</p></div>
  if (!sum || !snap) return <div className="card">{head}{attempt && !attempt.ok ? <div className="notice bad" style={{ marginTop: 12 }}>Railway couldn&apos;t be read ({fmtTime(attempt.fetchedAt)}): {attempt.error}</div> : <p className="muted small">No numbers yet: costs are read every hour. Press <strong>Read Railway now</strong>.</p>}</div>

  const fmt = railwayMoney(sum.currency)
  const budget = sum.currency === costCurrency() ? s.railwayBudget : 0
  const pct = budget > 0 ? Math.round((sum.soFar / budget) * 100) : null
  const over = budget > 0 && sum.projectedBill > budget
  const minimum = sum.included > 0 && sum.projectedUsage < sum.included
  const projWhy = sum.projectionFrom === 'pace' ? `at the last ${sum.paceDays} days' pace` : sum.projectionFrom === 'straight line' ? 'straight line from the period so far' : sum.projectionFrom === 'railway' ? "Railway's own estimate" : 'too early to tell: so far only'
  const followed = new Set(followedProjects().map((p) => p.id))
  return (
    <div className="card">
      {head}
      <p className="muted small" style={{ marginTop: 6 }}>Billing period {dayName(sum.periodStart)} to {lastDay(sum.periodEnd)}. {sum.currency === 'USD' ? 'In US$, as Railway bills.' : `In ${currencySymbol(currencyOf(sum.currency))} at ${sum.rate.toFixed(4)} per US$ (the same rate as the rest of Costs).`}</p>
      {attempt && !attempt.ok && <div className="notice bad">The last read ({fmtTime(attempt.fetchedAt)}) failed: {attempt.error} The numbers below are from {fmtTime(snap.fetchedAt)}.</div>}
      {(over || (pct !== null && pct >= 80)) && <div className={`notice ${pct !== null && pct >= 100 ? 'bad' : 'warn'}`}>{pct !== null && pct >= 100 ? `Over the Railway budget: ${fmt(sum.soFar)} of ${fmt(budget)}.` : pct !== null && pct >= 80 ? `${pct}% of the Railway budget is used.` : `Heading over the Railway budget: ${fmt(sum.projectedBill)} against ${fmt(budget)}.`}</div>}
      <div className="grid cols-3" style={{ margin: '12px 0' }}>
        <div className="card" style={{ marginBottom: 0 }}><div className="stat">{fmt(sum.soFar)}</div><div className="stat-label">usage so far this period{sum.calibrated ? ', as Railway billed' : ''}</div></div>
        <div className="card" style={{ marginBottom: 0 }}><div className="stat" style={over ? { color: 'var(--bad)' } : undefined}>{fmt(sum.projectedBill)}</div><div className="stat-label">you&apos;ll pay this period{minimum ? `: the ${planLabel(plan)} plan's ${fmt(sum.included)}, usage stays under it (${fmt(sum.projectedUsage)})` : ` (usage ${projWhy})`}</div></div>
        <div className="card" style={{ marginBottom: 0 }}><div className="stat">{sum.lastPeriod !== null ? fmt(sum.lastPeriod) : '–'}</div><div className="stat-label">{sum.lastPeriod !== null ? 'usage last period' : 'last period (not read yet)'}{budget > 0 ? `. Budget ${fmt(budget)}${pct !== null ? `, ${pct}% used` : ''}` : ''}</div></div>
      </div>
      {budget > 0 && pct !== null && <div className={`bar${pct >= 100 ? ' high' : ''}`} style={{ marginBottom: 12 }} title={`${pct}% of the Railway budget`}><span style={{ width: `${Math.min(100, pct)}%` }} /></div>}
      <div className="table-wrap"><table className="pc pc-quiet">
        <thead><tr><th>Project</th><th>Made of</th><th style={{ textAlign: 'right' }}>So far</th><th style={{ textAlign: 'right' }}>Whole period</th></tr></thead>
        <tbody>
          {sum.projects.map((p) => (
            <tr key={p.id}>
              <td className="pc-title">{p.id !== 'other' && followed.has(p.id) ? <a href={`https://railway.com/project/${encodeURIComponent(p.id)}`} target="_blank" rel="noreferrer">{p.name}</a> : <span className={p.id === 'other' ? 'muted' : undefined}>{p.name}</span>}{p.id === 'other' && <div className="muted small">projects you don&apos;t follow</div>}</td>
              <td className="pc-break" aria-hidden="true" />
              <td className="muted small" data-label="Made of">{p.parts.length ? p.parts.slice(0, 3).map((x) => `${x.label} ${x.pct}%`).join(', ') : '–'}</td>
              <td style={{ textAlign: 'right' }} data-label="So far">{fmt(p.soFar)}</td>
              <td className="pc-end" style={{ textAlign: 'right' }}><strong>{fmt(p.projected)}</strong></td>
            </tr>
          ))}
          {!sum.projects.length && <tr><td colSpan={4} className="muted">No usage yet this period.</td></tr>}
        </tbody>
      </table></div>
      <p className="help">
        Usage is CPU, memory, volumes, backups and data sent out, at Railway&apos;s prices{sum.calibrated ? ', scaled to what Railway has billed' : ''}. Per project &quot;Whole period&quot; splits the projection by {sum.railwayEstimate !== null ? "Railway's estimate" : 'usage so far'}.
        {sum.railwayEstimate !== null && <> Railway&apos;s own estimate for the period: {fmt(sum.railwayEstimate)}.</>}
        {sum.included > 0 && <> The {planLabel(plan)} plan costs {fmt(sum.included)} a period and includes that much usage, so you pay whichever is more.</>}
        {' '}Read {fmtTime(snap.fetchedAt)}, every hour.
        {sum.notes.length > 0 && <> {sum.notes.join(' ')}</>}
      </p>
    </div>
  )
}
