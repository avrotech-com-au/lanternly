import Link from 'next/link'
import { requireAdmin } from '@/lib/auth'
import { adminCount } from '@/lib/auth'
import { canBuildInProject, canSeeProject, canSeeSite, isOwner, pagesFor } from '@/lib/access'
import { listClubs, listServers } from '@/lib/clubs'
import { listProjects } from '@/lib/projects'
import { projectHealth } from '@/lib/projectCanvas'
import { toNode } from '@/lib/projectNodes'
import { isChecked, listWatched } from '@/lib/monitor'
import { OP_LABELS, listOperations, type OpStatus } from '@/lib/ops'
import { listBackups } from '@/lib/backups/records'
import { getSettings } from '@/lib/settings'
import { enabledPlugins, pagesWithPlugins, pluginMenu, servicesLabel } from '@/plugins'
import { Icon, type IconName } from '@/components/Icon'
import { NEW_THINGS, itemsFor } from '@/components/navItems'
import { fmtTime } from '@/components/ui'

export const metadata = { title: 'Home' }
export const dynamic = 'force-dynamic'

/** "just now", "12 min ago", "3 h ago", "2 days ago", then the date. */
function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return ''
  const min = Math.round((now - new Date(iso).getTime()) / 60_000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min} min ago`
  if (min < 24 * 60) return `${Math.round(min / 60)} h ago`
  if (min < 7 * 24 * 60) { const d = Math.round(min / (24 * 60)); return `${d} day${d === 1 ? '' : 's'} ago` }
  return fmtTime(iso)
}

/** Each page's tile colour, like the GitHub app's coloured icons. Plugin pages without one get grey. */
const TILE: Record<string, string> = {
  '/admin/projects': 'orange', '/admin/services': 'blue', '/admin/monitor': 'green', '/admin/backups': 'purple',
  '/admin/activity': 'slate', '/admin/costs': 'yellow', '/admin/people': 'teal', '/admin/servers': 'ink',
  '/admin/settings': 'slate', '/admin/assistant': 'pink',
}
const OP_TILE: Record<OpStatus, [string, IconName]> = {
  done: ['green', 'check'], failed: ['red', 'close'], running: ['blue', 'refresh'], queued: ['blue', 'clock'], cancelled: ['slate', 'close'],
}

function Row({ href, tile, icon, title, sub, end }: { href: string; tile: string; icon: IconName; title: string; sub?: string; end?: React.ReactNode }) {
  return (
    <Link href={href} className="hl-row">
      <span className={`hl-tile t-${tile}`}><Icon name={icon} size={17} /></span>
      <span className="hl-text"><span className="hl-title">{title}</span>{sub && <span className="hl-sub">{sub}</span>}</span>
      {end !== undefined && <span className="hl-end">{end}</span>}
      <span className="hl-chev"><Icon name="next" size={16} /></span>
    </Link>
  )
}

/**
 * Home: the phone's first screen (GitHub-app style). Anything down on top, then every page
 * this person can open in its side-menu group with a number, their projects, shortcuts and
 * recent activity. Only what they can see is counted or listed.
 */
export default async function HomePage() {
  const admin = await requireAdmin()
  const owner = isOwner(admin)
  const plugins = enabledPlugins()
  const pages = pagesWithPlugins(pagesFor(admin), plugins, owner)
  const items = itemsFor(pages, servicesLabel(plugins), pluginMenu(plugins)).filter((i) => i.group !== 'You')

  const clubs = listClubs()
  const visibleClubs = clubs.filter((c) => canSeeSite(admin, c.id))
  const watched = listWatched().filter((s) => (owner || canSeeSite(admin, s.clubId)) && isChecked(s))
  const down = watched.filter((s) => s.status === 'down')
  const servers = owner ? listServers() : []
  const serverName = new Map(servers.map((s) => [s.id, s.name]))

  const baseDomain = getSettings().baseDomain
  const projects = listProjects()
    .map((p) => ({ ...p, services: clubs.filter((c) => c.projectId === p.id) }))
    .filter((p) => canSeeProject(admin, p.id, p.services.map((c) => c.id)))
    .map((p) => {
      const shown = p.services.filter((c) => canSeeSite(admin, c.id) || canBuildInProject(admin, p.id))
      const ids = new Set(shown.map((c) => c.id))
      const health = projectHealth(shown.map((c) => toNode(c, baseDomain, p.services, ids, false).tone))
      return { p, shown, health, attention: health.tone === 'bad' || health.tone === 'warn' }
    })
  const topProjects = [...projects].sort((a, b) => Number(b.attention) - Number(a.attention)).slice(0, 5)

  const lastBackup = owner ? listBackups({ status: 'ready', limit: 1 })[0] : undefined
  const recent = listOperations({ limit: 60 }).filter((o) => owner || canSeeSite(admin, o.clubId)).slice(0, 3)

  const detail: Record<string, React.ReactNode> = {
    '/admin/projects': projects.length,
    '/admin/services': visibleClubs.length,
    '/admin/monitor': down.length ? <em className="hl-badge">{down.length} down</em> : watched.length ? 'All up' : undefined,
    '/admin/backups': lastBackup ? ago(lastBackup.finishedAt ?? lastBackup.startedAt) : undefined,
    '/admin/servers': owner ? servers.length : undefined,
    '/admin/people': owner ? adminCount() : undefined,
  }
  const groups = [...new Set(items.map((i) => i.group))]

  return (
    <div className="home">
      {down.slice(0, 3).map((s) => (
        <Link key={s.id} href={`/admin/monitor/${s.id}`} className="hl-alert">
          <span className="hl-tile t-red"><Icon name="monitor" size={17} /></span>
          <span className="hl-text"><b>{s.name} is down</b><span>{s.statusSince ? `Since ${ago(s.statusSince)}` : 'Not answering'}{s.lastError ? ` · ${s.lastError}` : ''}</span></span>
          <span className="hl-open">Open</span>
        </Link>
      ))}
      {down.length > 3 && <Link href="/admin/monitor" className="hl-more">{down.length - 3} more down · Monitoring</Link>}

      {groups.map((g) => (
        <section key={g} className="hl-section">
          <h2>{g}</h2>
          <div className="hl-group">
            {items.filter((i) => i.group === g).map((i) => (
              <Row key={i.href} href={i.href} tile={TILE[i.href] ?? 'slate'} icon={i.icon} title={i.label} end={detail[i.href]} />
            ))}
          </div>
        </section>
      ))}

      {topProjects.length > 0 && (
        <section className="hl-section">
          <h2>Projects{projects.length > topProjects.length && <Link href="/admin/projects">See all {projects.length}</Link>}</h2>
          <div className="hl-group">
            {topProjects.map(({ p, shown, health }) => (
              <Link key={p.id} href={`/admin/projects/${p.id}`} className="hl-row">
                <span className={`hl-dot ${health.tone || 'none'}`} aria-label={health.label} />
                <span className="hl-text"><span className="hl-title">{p.displayName}</span>
                  <span className="hl-sub">{[`${shown.length} service${shown.length === 1 ? '' : 's'}`, serverName.get(p.serverId), health.tone && health.tone !== 'ok' ? health.label : ''].filter(Boolean).join(' · ')}</span></span>
                <span className="hl-chev"><Icon name="next" size={16} /></span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {owner && (
        <section className="hl-section">
          <h2>Shortcuts</h2>
          <div className="hl-chips">
            {NEW_THINGS.map((t) => (
              <Link key={t.href} href={t.href} className="hl-chip"><span><Icon name={t.icon} size={19} /></span>{t.label}</Link>
            ))}
          </div>
        </section>
      )}

      {recent.length > 0 && pages.includes('/admin/activity') && (
        <section className="hl-section">
          <h2>Recent activity<Link href="/admin/activity">See all</Link></h2>
          <div className="hl-group">
            {recent.map((o) => {
              const [tile, icon] = OP_TILE[o.status] ?? ['slate', 'activity']
              const when = ago(o.finishedAt ?? o.startedAt ?? o.createdAt)
              const state = o.status === 'done' ? '' : o.status === 'failed' ? 'Failed' : o.status === 'running' ? 'Running' : o.status === 'queued' ? 'Waiting' : 'Cancelled'
              return <Row key={o.id} href={`/admin/activity?op=${o.id}`} tile={tile} icon={icon} title={`${OP_LABELS[o.kind]}: ${o.clubName}`} sub={[state, when].filter(Boolean).join(' · ')} />
            })}
          </div>
        </section>
      )}
    </div>
  )
}
