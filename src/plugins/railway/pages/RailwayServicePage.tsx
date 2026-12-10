import Link from 'next/link'
import { notFound } from 'next/navigation'
import { getSettings } from '@/lib/settings'
import { fmtTime } from '@/components/ui'
import { serviceDeployments, serviceUsage, type Deployment, type UsageSeries } from '../api'
import { RailwayLogs } from '../components/RailwayLogs'
import { deployLook, railwaySites, serviceHref, watchKey } from '../service'
import { railwayServiceFor } from '../viewer'

const TABS = [{ id: 'overview', label: 'Overview' }, { id: 'deployments', label: 'Deployments' }, { id: 'logs', label: 'Logs' }, { id: 'usage', label: 'Usage' }] as const
type Tab = (typeof TABS)[number]['id']

const label = (d: Deployment) => `${fmtTime(d.createdAt)} · ${deployLook(d.status).text}${d.message ? ` · ${d.message.slice(0, 50)}` : ''}`

/** A line chart of one measurement over the last 24 hours (SVG, no library). */
function Chart({ series, title, unit, digits = 2 }: { series: UsageSeries | undefined; title: string; unit: string; digits?: number }) {
  const pts = series?.points ?? []
  if (pts.length < 2) return <div className="card" style={{ marginBottom: 0 }}><h3 style={{ marginTop: 0 }}>{title}</h3><p className="muted small">No numbers from Railway.</p></div>
  const W = 480, H = 140, P = 4
  const t0 = pts[0].at, t1 = pts[pts.length - 1].at
  const max = Math.max(...pts.map((p) => p.value)) || 1
  const x = (t: number) => P + ((t - t0) / (t1 - t0 || 1)) * (W - 2 * P)
  const y = (v: number) => H - P - (v / max) * (H - 2 * P)
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.at).toFixed(1)},${y(p.value).toFixed(1)}`).join(' ')
  const now = pts[pts.length - 1].value
  const avg = pts.reduce((n, p) => n + p.value, 0) / pts.length
  return (
    <div className="card" style={{ marginBottom: 0 }}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
        <h3 style={{ margin: 0 }}>{title}</h3>
        <span className="small"><strong>{now.toFixed(digits)} {unit}</strong> <span className="muted">now · peak {max.toFixed(digits)} · average {avg.toFixed(digits)}</span></span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" height={H} role="img" aria-label={`${title}: now ${now.toFixed(digits)} ${unit}, peak ${max.toFixed(digits)} ${unit} over the last 24 hours`} style={{ marginTop: 8, display: 'block' }}>
        <line x1={P} x2={W - P} y1={H - P} y2={H - P} stroke="var(--line)" strokeWidth="1" />
        <path d={`${line} L${x(t1).toFixed(1)},${H - P} L${x(t0).toFixed(1)},${H - P} Z`} fill="var(--accent)" opacity="0.12" />
        <path d={line} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" />
      </svg>
      <div className="row muted small" style={{ justifyContent: 'space-between' }}><span>24 h ago</span><span>now</span></div>
    </div>
  )
}

/** One Railway service: overview, deployments, logs and usage. Read only. */
export default async function RailwayServicePage({ params, searchParams }: { params: Promise<{ project: string; service: string }>; searchParams: Promise<{ tab?: string; deployment?: string; env?: string }> }) {
  const { project: projectId, service: serviceId } = await params
  const sp = await searchParams
  const found = await railwayServiceFor(decodeURIComponent(projectId), decodeURIComponent(serviceId), typeof sp.env === 'string' ? sp.env : '')
  if (!found) notFound()
  const { service: s, project } = found
  const tab: Tab = (TABS.find((t) => t.id === sp.tab)?.id ?? 'overview') as Tab
  const token = getSettings().railwayToken
  const look = deployLook(s.status, s.stillRunning)
  const site = railwaySites([s]).get(watchKey(s))
  const base = serviceHref(s)
  const tabHref = (q: string) => serviceHref(s, q)

  let deployments: Deployment[] = []
  let error = ''
  if (tab !== 'usage') { try { deployments = await serviceDeployments(token, s.projectId, s.serviceId, s.environmentId) } catch (err) { error = (err as Error).message } }
  let usage: UsageSeries[] = []
  if (tab === 'usage') { try { usage = await serviceUsage(token, s.projectId, s.serviceId, s.environmentId, new Date(Date.now() - 24 * 3_600_000)) } catch (err) { error = (err as Error).message } }
  const series = (m: string) => usage.find((u) => u.measurement === m)

  return (
    <>
      <div className="page-head">
        <div>
          <p className="small" style={{ marginBottom: 4 }}><Link href="/admin/railway">Railway</Link> › {project.name} › <Link href={`/admin/railway?env=${encodeURIComponent(s.environmentId)}`}>{s.environmentName}</Link></p>
          <h1>{s.serviceName} <span className={`badge ${look.kind}`} style={{ verticalAlign: 'middle' }}>{look.text}</span></h1>
          <p className="muted">{s.environmentName}{s.ephemeral ? ' (PR preview)' : ''}{s.domain ? <> · <a href={`https://${s.domain}`} target="_blank" rel="noreferrer">{s.domain}</a></> : ' · no web address'}</p>
        </div>
        <div className="toolbar"><a className="btn" href={`https://railway.com/project/${encodeURIComponent(s.projectId)}/service/${encodeURIComponent(s.serviceId)}`} target="_blank" rel="noreferrer">Open in Railway</a></div>
      </div>
      <nav className="tabs-row" aria-label="Service">{TABS.map((t) => <Link key={t.id} href={t.id === 'overview' ? base : tabHref(`tab=${t.id}`)} className={tab === t.id ? 'on' : undefined} aria-current={tab === t.id ? 'page' : undefined}>{t.label}</Link>)}</nav>
      {error && <div className="notice bad">Railway didn&apos;t answer: {error}</div>}

      {tab === 'overview' && (
        <div className="card">
          <dl className="summary">
            <dt>Deploy</dt><dd>{look.text}{s.at ? `, ${fmtTime(s.at)}` : ''}{s.stillRunning ? '. The deploy before it is still serving.' : ''}</dd>
            {deployments[0] && <><dt>Latest change</dt><dd>{deployments[0].message || '–'}{deployments[0].commit ? <span className="muted"> · {deployments[0].branch ? `${deployments[0].branch} ` : ''}{deployments[0].commit}</span> : null}</dd></>}
            <dt>Web address</dt><dd>{s.domain ? <a href={`https://${s.domain}`} target="_blank" rel="noreferrer">{s.domain}</a> : 'None: Railway status only'}</dd>
            <dt>Monitoring</dt><dd>{site ? <><Link href={`/admin/monitor/${site.id}`}>{site.status === 'up' ? 'Up' : site.status === 'down' ? 'Down' : 'Not checked yet'}</Link> · checked like any site</> : 'Not checked (no web address)'}</dd>
            <dt>Environment</dt><dd>{s.environmentName}</dd>
          </dl>
          <p className="small"><Link href={tabHref('tab=logs')}>Read its logs</Link> · <Link href={tabHref('tab=deployments')}>Deployments</Link> · <Link href={tabHref('tab=usage')}>Usage</Link></p>
        </div>
      )}

      {tab === 'deployments' && (
        <div className="card">
          <h2>Deployments</h2>
          {deployments.length ? <div className="table-wrap"><table className="pc pc-tl">
            <thead><tr><th>When</th><th>Change</th><th>Status</th><th /></tr></thead>
            <tbody>{deployments.map((d) => { const l = deployLook(d.status); return (
              <tr key={d.id}>
                <td className="pc-sub">{fmtTime(d.createdAt)}</td>
                <td className="pc-title">{d.message || <span className="muted">no message</span>}{d.commit && <div className="muted small">{d.branch ? `${d.branch} · ` : ''}{d.commit}</div>}</td>
                <td data-label="Status"><span className={`badge ${l.kind}`}>{l.text}</span></td>
                <td className="pc-end"><Link href={tabHref(`tab=logs&deployment=${encodeURIComponent(d.id)}`)}>Logs</Link></td>
              </tr>
            ) })}</tbody>
          </table></div> : <p className="muted small">No deployments.</p>}
        </div>
      )}

      {tab === 'logs' && (
        <div className="card" id="logs">
          <h2>Logs</h2>
          <RailwayLogs projectId={s.projectId} serviceId={s.serviceId} environmentId={s.environmentId} name={s.serviceName} deployments={deployments.map((d) => ({ id: d.id, label: label(d) }))} initial={sp.deployment} />
        </div>
      )}

      {tab === 'usage' && (
        <>
          <div className="grid cols-2">
            <Chart series={series('CPU_USAGE')} title="CPU" unit="vCPU" />
            <Chart series={series('MEMORY_USAGE_GB')} title="Memory" unit="GB" />
          </div>
          <div style={{ height: 16 }} />
          <Chart series={series('NETWORK_TX_GB')} title="Data sent out" unit="GB" digits={4} />
          <p className="help">The last 24 hours, every 15 minutes, as Railway measures it. Costs are on <Link href="/admin/costs">Costs</Link> (owners).</p>
        </>
      )}
    </>
  )
}
