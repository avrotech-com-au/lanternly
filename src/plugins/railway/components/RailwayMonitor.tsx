import Link from 'next/link'
import type { Access } from '@/lib/access'
import { isOwner } from '@/lib/access'
import { isChecked, uptime, type WatchedSite } from '@/lib/monitor'
import { ago, CertCell, StatusBadge } from '@/app/admin/(console)/monitor/shared'
import { canSeeRailwayProject } from '../access'
import { followedProjects, railwayConnected } from '../config'
import { deployLook, lastStatusRead, listRailwayServices, railwaySites, serviceHref, watchKey, type RailwayService } from '../service'

const railwayUrl = (projectId: string) => `https://railway.com/project/${encodeURIComponent(projectId)}`

function visible(access: Access) {
  if (!railwayConnected()) return []
  return followedProjects().filter((p) => canSeeRailwayProject(access, p))
}

/** Monitoring, top: Railway services whose deploy failed or crashed. */
export function RailwayMonitorNotices({ access }: { access: Access }) {
  const ids = new Set(visible(access).map((p) => p.id))
  const bad = listRailwayServices().filter((s) => ids.has(s.projectId) && deployLook(s.status, s.stillRunning).bad)
  const status = lastStatusRead()
  return (
    <>
      {bad.length > 0 && <div className="notice bad">Railway: {bad.map((s) => `${s.serviceName} (${s.projectName} › ${s.environmentName}) ${deployLook(s.status, s.stillRunning).text.toLowerCase()}`).join('; ')}.</div>}
      {isOwner(access) && status?.error && <div className="notice warn">Railway couldn&apos;t be read {ago(status.at)}: {status.error}</div>}
    </>
  )
}

function ServiceRow({ s, site }: { s: RailwayService; site: WatchedSite | undefined }) {
  const look = deployLook(s.status, s.stillRunning)
  const on = site ? isChecked(site) : false
  const week = site ? uptime(site.id, 24 * 7) : null
  return (
    <tr>
      <td>
        <Link href={serviceHref(s)}><strong>{s.serviceName}</strong></Link>
        <div className="muted small">{s.domain || 'no web address: Railway status only'} · {s.environmentName}{s.ephemeral ? ' (PR preview)' : ''}{site && <> · <Link href={`/admin/monitor/${site.id}`}>checks</Link></>}</div>
      </td>
      <td className="mon-status">
        {site ? <StatusBadge site={site} checked={on} /> : <span className={`badge ${look.kind}`}>{look.text}</span>}
        {site && on && site.status === 'down' && site.statusSince && <div className="muted small">since {ago(site.statusSince)}</div>}
      </td>
      <td className="mon-break" aria-hidden="true" />
      <td data-label="Deploy"><span className={`badge ${look.kind}`}>{look.text}</span>{s.at && <div className="muted small">{ago(s.at)}</div>}</td>
      <td data-label="Speed">{site && on && site.lastMs !== null && site.status !== 'down' ? `${site.lastMs} ms` : <span className="muted">–</span>}</td>
      <td data-label="Up, 7 days">{week?.percent == null ? <span className="muted">–</span> : `${week.percent}%`}</td>
      <td data-label="Version">{site?.version || <span className="muted">–</span>}</td>
      <td data-label="Certificate">{site ? <CertCell site={site} /> : <span className="muted">–</span>}</td>
    </tr>
  )
}

/** Monitoring: one group per followed Railway project the person can see. */
export function RailwayMonitorSection({ access }: { access: Access }) {
  const projects = visible(access)
  if (!projects.length) return null
  const sites = railwaySites()
  const status = lastStatusRead()
  return (
    <>
      {projects.map((p) => {
        const services = listRailwayServices(p.id)
        const bad = services.filter((s) => deployLook(s.status, s.stillRunning).bad).length
        const down = services.filter((s) => { const w = sites.get(watchKey(s)); return w && isChecked(w) && w.status === 'down' }).length
        return (
          <section className="card" key={p.id} aria-label={`Railway: ${p.name}`}>
            <h2 className="group-head">
              <span className="lbl lbl-purple">Railway</span> {p.name}
              <span className="muted small group-count">{services.length} service{services.length === 1 ? '' : 's'}</span>
              <span className="group-sum small">
                <span className={down ? 'bad-text' : 'muted'}>{down} down</span>
                <span className={bad ? 'bad-text' : 'muted'}>{bad} deploy problem{bad === 1 ? '' : 's'}</span>
                <Link href="/admin/railway">Railway page</Link>
                <a href={railwayUrl(p.id)} target="_blank" rel="noreferrer">Open in Railway</a>
              </span>
            </h2>
            {services.length === 0 ? <p className="muted small" style={{ margin: 0 }}>{status ? 'No services in the environments followed.' : 'Not read yet: Railway is read every 5 minutes.'}</p> : (
              <div className="table-wrap"><table className="mon-table">
                <colgroup><col /><col style={{ width: 105 }} /><col style={{ width: 190 }} /><col style={{ width: 75 }} /><col style={{ width: 85 }} /><col style={{ width: 90 }} /><col style={{ width: 110 }} /></colgroup>
                <thead><tr><th>Service</th><th>Status</th><th>Railway deploy</th><th>Speed</th><th>Up, 7 days</th><th>Version</th><th>Certificate</th></tr></thead>
                <tbody>{services.map((s) => <ServiceRow key={`${s.environmentId}/${s.serviceId}`} s={s} site={sites.get(watchKey(s))} />)}</tbody>
              </table></div>
            )}
          </section>
        )
      })}
      <p className="help">Railway services are read every 5 minutes{status ? ` (last ${ago(status.at)})` : ''}; ones with a web address are also checked like any site. Read only: the deployer changes nothing on Railway.</p>
    </>
  )
}
