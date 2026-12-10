import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireAdmin } from '@/lib/auth'
import { isOwner } from '@/lib/access'
import type { WatchedSite } from '@/lib/monitor'
import { pluginOn } from '@/plugins'
import { ActionButton, Toolbar } from '@/components/Popup'
import { fmtTime } from '@/components/ui'
import { refreshRailwayAction } from '../actions'
import { railwayConnected } from '../config'
import { deployLook, lastStatusRead, listRailwayServices, railwayMoney, railwaySites, railwaySummary, serviceHref, watchKey, type RailwayService } from '../service'
import { visibleRailwayProjects } from '../viewer'

const ago = (iso: string | null) => {
  if (!iso) return '–'
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`
}
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

type Params = { env?: string; project?: string; show?: string; previews?: string; q?: string }
type Env = { id: string; name: string; ephemeral: boolean; services: RailwayService[]; problems: number }

/**
 * Railway: a tree of followed projects › environments on the left (red dot = a
 * problem), one list of services on the right with problems first. Picking an
 * environment or project narrows the list. Read only.
 */
export default async function RailwayPage({ searchParams }: { searchParams: Promise<Params> }) {
  const admin = await requireAdmin()
  if (!pluginOn('railway')) notFound()
  const owner = isOwner(admin)
  const projects = visibleRailwayProjects(admin)
  if (!owner && !projects.length) notFound()
  const sp = await searchParams
  const one = (v: unknown) => (typeof v === 'string' ? v : '')
  const pickedEnv = one(sp.env)
  const pickedProject = one(sp.project)
  const show = one(sp.show) === 'problems' ? 'problems' : one(sp.show) === 'web' ? 'web' : 'all'
  const previews = one(sp.previews) === '1'
  const q = one(sp.q).trim().slice(0, 80).toLowerCase()

  const status = lastStatusRead()
  const sum = owner ? railwaySummary() : null
  const fmt = sum ? railwayMoney(sum.currency) : null
  const watched = railwaySites()
  const siteOf = (s: RailwayService): WatchedSite | undefined => watched.get(watchKey(s))
  const isDown = (s: RailwayService) => siteOf(s)?.status === 'down'
  const isProblem = (s: RailwayService) => deployLook(s.status, s.stillRunning).bad || isDown(s)

  const all = listRailwayServices().filter((s) => projects.some((p) => p.id === s.projectId))
  const shown = all.filter((s) => previews || !s.ephemeral || s.environmentId === pickedEnv)
  const hiddenPreviews = new Set(all.filter((s) => s.ephemeral && !previews).map((s) => s.environmentId)).size

  // The tree: projects in the order followed, environments as listed (primary first, previews last).
  const tree = projects.map((p) => {
    const envs: Env[] = []
    for (const s of shown.filter((x) => x.projectId === p.id)) {
      let e = envs.find((x) => x.id === s.environmentId)
      if (!e) { e = { id: s.environmentId, name: s.environmentName, ephemeral: s.ephemeral, services: [], problems: 0 }; envs.push(e) }
      e.services.push(s)
      if (isProblem(s)) e.problems++
    }
    return { ...p, envs, cost: sum?.projects.find((x) => x.id === p.id) }
  })

  const inScope = shown.filter((s) => (pickedEnv ? s.environmentId === pickedEnv : pickedProject ? s.projectId === pickedProject : true))
  const matches = inScope.filter((s) => !q || [s.serviceName, s.environmentName, s.projectName, s.domain].some((t) => t.toLowerCase().includes(q)))
  const problems = matches.filter(isProblem)
  const withWeb = matches.filter((s) => s.domain)
  const list = (show === 'problems' ? problems : show === 'web' ? withWeb : matches).slice()
    .sort((a, b) => Number(isProblem(b)) - Number(isProblem(a)) || a.projectName.localeCompare(b.projectName) || Number(b.primary) - Number(a.primary) || a.environmentName.localeCompare(b.environmentName) || a.serviceName.localeCompare(b.serviceName))

  const allProblems = shown.filter(isProblem)
  const envCount = new Set(shown.map((s) => s.environmentId)).size
  const scopeName = pickedEnv ? (() => { const s = shown.find((x) => x.environmentId === pickedEnv); return s ? `${s.projectName} › ${s.environmentName}` : '' })()
    : pickedProject ? projects.find((p) => p.id === pickedProject)?.name ?? '' : ''

  // Links keep the other choices.
  const href = (change: Partial<Params>) => {
    const next: Record<string, string> = { env: pickedEnv, project: pickedProject, show: show === 'all' ? '' : show, previews: previews ? '1' : '', q, ...Object.fromEntries(Object.entries(change).map(([k, v]) => [k, v ?? ''])) }
    const qs = Object.entries(next).filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')
    return `/admin/railway${qs ? `?${qs}` : ''}`
  }
  const dot = (problemsN: number, services: RailwayService[]) => problemsN ? 'bad' : services.every((s) => !s.status || s.status === 'SLEEPING' || s.status === 'REMOVED') ? 'idle' : ''

  return (
    <>
      <div className="page-head">
        <div>
          <h1>Railway <span className="badge info" style={{ verticalAlign: 'middle' }}>Read only</span></h1>
          <p className="muted">{plural(projects.length, 'project')} · {plural(envCount, 'environment')} · {plural(shown.length, 'service')}{status ? ` · read ${ago(status.at)}, every 5 minutes` : ''}</p>
        </div>
        {owner && <Toolbar>
          {railwayConnected() && <ActionButton action={refreshRailwayAction} label="Read Railway now" short="Refresh" busy="Asking Railway…" icon="refresh" />}
          <a className="btn" href="https://railway.com/dashboard" target="_blank" rel="noreferrer">Open Railway</a>
          <Link className="btn" href="/admin/settings/plugins/railway">Settings</Link>
        </Toolbar>}
      </div>
      {owner && !railwayConnected() && <div className="card"><p>Connect a Railway workspace token and pick projects and environments under <Link href="/admin/settings/plugins/railway">Settings › Plugins › Railway</Link>.</p></div>}
      {owner && status?.error && <div className="notice warn">Railway couldn&apos;t be read {ago(status.at)}: {status.error}</div>}
      {allProblems.length > 0 && <div className="notice bad"><strong>{plural(allProblems.length, 'needs', 'need')} a look:</strong> {allProblems.map((s) => `${s.serviceName} in ${s.projectName} › ${s.environmentName} ${isDown(s) && !deployLook(s.status, s.stillRunning).bad ? 'is down' : deployLook(s.status, s.stillRunning).text.toLowerCase()}`).join(' · ')}.</div>}

      <div className="grid cols-3" style={{ marginBottom: 16 }}>
        <div className="card" style={{ marginBottom: 0 }}><div className="stat">{shown.length}</div><div className="stat-label">services · {shown.length - allProblems.length} fine</div></div>
        <div className="card" style={{ marginBottom: 0 }}><div className="stat" style={allProblems.length ? { color: 'var(--bad)' } : undefined}>{allProblems.length}</div><div className="stat-label">need a look (failed, crashed or down)</div></div>
        {sum && fmt ? <div className="card" style={{ marginBottom: 0 }}><div className="stat">{fmt(sum.projectedBill)}</div><div className="stat-label">this billing period, so far {fmt(sum.soFar)} · <Link href="/admin/costs">Costs</Link></div></div>
          : <div className="card" style={{ marginBottom: 0 }}><div className="stat">{envCount}</div><div className="stat-label">environments in {plural(projects.length, 'project')}</div></div>}
      </div>

      <div className="rw-layout">
        <nav className="card rw-tree" aria-label="Projects and environments" style={{ marginBottom: 0 }}>
          <Link href={href({ env: '', project: '' })} className={`rw-item${!pickedEnv && !pickedProject ? ' on' : ''}`} aria-current={!pickedEnv && !pickedProject ? 'true' : undefined}>
            <span className={`rw-dot ${allProblems.length ? 'bad' : ''}`} aria-hidden="true" />Everything<span className={`rw-n ${allProblems.length ? 'bad' : ''}`}>{allProblems.length ? `${allProblems.length} of ${shown.length}` : shown.length}</span>
          </Link>
          {tree.map((p) => {
            const pOn = pickedProject === p.id && !pickedEnv
            const pProblems = p.envs.reduce((n, e) => n + e.problems, 0)
            return (
              <div key={p.id}>
                <h3><Link href={href({ project: p.id, env: '' })} className={`rw-item${pOn ? ' on' : ''}`} aria-current={pOn ? 'true' : undefined}>{p.name}{pProblems ? <span className="rw-n bad">{pProblems}</span> : null}</Link>
                  {p.cost && fmt ? <span className="rw-cost muted small">{fmt(p.cost.projected)}</span> : null}</h3>
                {p.envs.length === 0 && <p className="muted small" style={{ margin: '0 8px 6px 20px' }}>{status ? 'No services read.' : 'Not read yet.'}</p>}
                {p.envs.map((e) => {
                  const on = pickedEnv === e.id
                  return (
                    <Link key={e.id} href={href({ env: e.id, project: '' })} className={`rw-item rw-env${on ? ' on' : ''}`} aria-current={on ? 'true' : undefined}>
                      <span className={`rw-dot ${dot(e.problems, e.services)}`} aria-hidden="true" />
                      <span style={{ overflowWrap: 'anywhere' }}>{e.name}{e.ephemeral ? <span className="muted small"> · PR</span> : null}</span>
                      <span className={`rw-n ${e.problems ? 'bad' : ''}`}>{e.problems ? `${e.problems} of ${e.services.length}` : e.services.length}</span>
                    </Link>
                  )
                })}
              </div>
            )
          })}
          <p className="muted small" style={{ margin: '10px 8px 2px' }}>
            {hiddenPreviews ? <>{plural(hiddenPreviews, 'PR preview')} hidden · <Link href={href({ previews: '1' })}>show</Link></> : previews ? <Link href={href({ previews: '' })}>Hide PR previews</Link> : null}
            {owner && <>{hiddenPreviews || previews ? ' · ' : ''}<Link href="/admin/settings/plugins/railway">Pick environments</Link></>}
          </p>
        </nav>

        <section className="card" style={{ marginBottom: 0, minWidth: 0 }} aria-label="Services">
          <div className="rw-filters">
            {([['all', 'All', matches.length], ['problems', 'Problems', problems.length], ['web', 'With a web address', withWeb.length]] as const).map(([id, text, n]) => (
              <Link key={id} href={href({ show: id === 'all' ? '' : id })} className={`rw-chip${show === id ? ' on' : ''}`} aria-current={show === id ? 'true' : undefined}>{text} <span className="rw-n">{n}</span></Link>
            ))}
            <form className="rw-find" action="/admin/railway" method="get" role="search">
              {pickedEnv && <input type="hidden" name="env" value={pickedEnv} />}
              {pickedProject && <input type="hidden" name="project" value={pickedProject} />}
              {show !== 'all' && <input type="hidden" name="show" value={show} />}
              {previews && <input type="hidden" name="previews" value="1" />}
              <input type="search" name="q" defaultValue={q} placeholder="Find a service or environment" aria-label="Find a service or environment" />
              <button type="submit">Find</button>
            </form>
          </div>
          {scopeName && <p className="small" style={{ marginTop: 0 }}>Showing <strong>{scopeName}</strong> · <Link href={href({ env: '', project: '' })}>show everything</Link></p>}
          {list.length ? (
            <div className="table-wrap"><table className="pc">
              <thead><tr><th>Service</th><th>Project › environment</th><th>Status</th><th>Last deploy</th></tr></thead>
              <tbody>{list.map((s) => {
                const look = deployLook(s.status, s.stillRunning)
                const down = isDown(s)
                return (
                  <tr key={`${s.projectId}/${s.environmentId}/${s.serviceId}`}>
                    <td className="pc-title"><Link href={serviceHref(s)}><strong>{s.serviceName}</strong></Link><div className="muted small" style={{ overflowWrap: 'anywhere' }}>{s.domain || 'no web address'}</div></td>
                    <td data-label="Where">{s.projectName}<div className="muted small">{s.environmentName}{s.ephemeral ? ' (PR preview)' : ''}</div></td>
                    <td data-label="Status"><span className={`badge ${look.kind}`}>{look.text}</span>{down && <> <span className="badge bad">Down</span></>}</td>
                    <td data-label="Last deploy">{ago(s.at)}</td>
                  </tr>
                )
              })}</tbody>
            </table></div>
          ) : <p className="muted small">{show === 'problems' ? 'Nothing needs a look here.' : q ? 'No service matches.' : status ? 'No services read.' : 'Not read yet: Railway is read every 5 minutes.'}</p>}
        </section>
      </div>
      <p className="help">Read only: nothing here changes Railway. Open a service for its deployments, logs and usage. {owner ? 'Pick projects, environments and who besides owners sees each under Settings › Plugins › Railway.' : ''}{status ? ` Read ${fmtTime(status.at)}.` : ''}</p>
    </>
  )
}
