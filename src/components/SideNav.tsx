'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { Icon, type IconName } from './Icon'

import { type Item, NEW_THINGS, itemsFor } from './navItems'

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`)
const isActive = (item: Item, path: string) =>
  under(path, item.href) || (item.also ?? []).some((a) => under(path, a))

function Badge({ item, down }: { item: Item; down: number }) {
  return item.href === '/admin/monitor' && down > 0 ? <em className="nav-count" title={`${down} down`}>{down}</em> : null
}

/** The console's side menu, grouped, with the page you're on marked. */
/** sitesLabel: a plugin's name for the list ("Sites" with Avrosphere sites), else "Services" (see src/plugins). */
export function SideNav({ down = 0, pages, sitesLabel, extra }: { down?: number; pages?: string[]; sitesLabel?: string; extra?: Item[] }) {
  const path = usePathname() || ''
  let group = ''
  return (
    <>
      {itemsFor(pages, sitesLabel, extra).map((item) => {
        const active = isActive(item, path)
        const head = item.group !== group ? <div className="nav-group">{(group = item.group)}</div> : null
        return (
          <div key={item.href} className="nav-wrap">
            {head}
            <Link className={active ? 'nav active' : 'nav'} aria-current={active ? 'page' : undefined} href={item.href}>
              <Icon name={item.icon} size={17} /><span>{item.label}</span><Badge item={item} down={down} />
            </Link>
          </div>
        )
      })}
    </>
  )
}

/** Where you are, for the top bar: "Sites", or "Sites / Site" on a page under it. */
export function TopCrumbs({ sitesLabel, extra }: { sitesLabel?: string; extra?: Item[] }) {
  const path = usePathname() || ''
  const item = itemsFor(undefined, sitesLabel, extra).find((i) => isActive(i, path))
  if (!item) return path === '/admin/home' ? <div className="crumbs"><b>Home</b></div> : null
  const sub = path === item.href ? null
    : path === '/admin/clubs/new' ? 'New site'
    : under(path, '/admin/settings/plugins') ? 'Plugins'
    : item.href === '/admin/services' ? (sitesLabel === 'Services' ? 'Service' : 'Site')
    : item.href === '/admin/monitor' ? 'Site'
    : null
  return (
    <div className="crumbs">
      {sub ? <><Link href={item.href}>{item.label}</Link><i aria-hidden="true">/</i><b>{sub}</b></> : <b>{item.label}</b>}
    </div>
  )
}

/** Phone only: the round + and search buttons at the top right, like the GitHub app. */
export function TopActions({ canCreate }: { canCreate: boolean }) {
  const path = usePathname() || ''
  return (
    <div className="top-round" key={path}>
      {canCreate && (
        <details className="top-pop">
          <summary aria-label="New"><Icon name="plus" size={20} /></summary>
          <div className="top-sheet">
            {NEW_THINGS.map((t) => <Link key={t.href} href={t.href} className="nav"><Icon name={t.icon} size={17} /><span>{t.label}</span></Link>)}
          </div>
        </details>
      )}
      <details className="top-pop">
        <summary aria-label="Search"><Icon name="search" size={20} /></summary>
        <div className="top-sheet">
          <form action="/admin/projects" className="top-search">
            <input type="search" name="q" placeholder="Search projects and services" aria-label="Search projects and services" autoFocus enterKeyHint="search" />
          </form>
        </div>
      </details>
    </div>
  )
}

/** Which phone tab a page belongs to: its own tab, else Home (every other page is reached from Home). */
function tabOf(path: string): string {
  for (const t of ['/admin/projects', '/admin/monitor', '/admin/account']) if (under(path, t)) return t
  return '/admin/home'
}

/** Phone only: a floating tab bar (Home, Projects, Alerts, You). Everything else is on Home. */
export function TabBar({ down = 0, email, role, signOut, pages }: { down?: number; email: string; role: string; signOut: React.ReactNode; pages?: string[] }) {
  const path = usePathname() || ''
  const on = tabOf(path)
  const can = (href: string) => !pages || pages.includes(href)
  const tab = (href: string, label: string, icon: IconName, badge?: number) => (
    <Link key={href} href={href} className={on === href ? 'tab active' : 'tab'} aria-current={on === href ? 'page' : undefined}>
      <span className="tab-icon"><Icon name={icon} size={23} />{badge ? <em className="nav-count" title={`${badge} down`}>{badge}</em> : null}</span>{label}
    </Link>
  )
  return (
    <nav className="tabbar" aria-label="Deployer">
      {tab('/admin/home', 'Home', 'home')}
      {can('/admin/projects') && tab('/admin/projects', 'Projects', 'project')}
      {can('/admin/monitor') && tab('/admin/monitor', 'Alerts', 'bell', down)}
      <details className={on === '/admin/account' ? 'tab-more active' : 'tab-more'} key={`more:${path}`}>
        <summary className="tab"><span className="tab-icon"><Icon name="user" size={23} /></span>You</summary>
        <div className="tab-sheet">
          <div className="who">{email}<small className="role-chip">{role}</small></div>
          <Link href="/admin/account" className={on === '/admin/account' ? 'nav active' : 'nav'}><Icon name="key" size={17} /><span>Your account</span></Link>
          {signOut}
        </div>
      </details>
    </nav>
  )
}
