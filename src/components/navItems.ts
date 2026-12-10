import type { IconName } from './Icon'

// The console's pages, shared by the side menu, the phone tab bar and the phone Home page.
// No 'use client' here, so server pages can call these too.

/** A side-menu page. Plugins add theirs (see menu in src/plugins/types.ts); `before` puts one ahead of a core page in its group. */
export type NavItem = { href: string; label: string; icon: IconName; group: string; also?: string[]; before?: string }
export type Item = NavItem

const ITEMS: Item[] = [
  { href: '/admin/projects', label: 'Projects', icon: 'project', group: 'Operate' },
  { href: '/admin/services', label: 'Sites', icon: 'sites', group: 'Operate', also: ['/admin/clubs', '/admin/apps'] },
  { href: '/admin/monitor', label: 'Monitoring', icon: 'monitor', group: 'Operate' },
  { href: '/admin/backups', label: 'Backups', icon: 'backups', group: 'Operate' },
  { href: '/admin/activity', label: 'Activity', icon: 'activity', group: 'Observe' },
  { href: '/admin/people', label: 'People', icon: 'people', group: 'Infrastructure' },
  { href: '/admin/servers', label: 'Servers', icon: 'servers', group: 'Infrastructure' },
  { href: '/admin/settings', label: 'Settings', icon: 'settings', group: 'Infrastructure' },
  { href: '/admin/account', label: 'Your account', icon: 'key', group: 'You' },
]
/** The core's pages with the plugins' pages put in their groups. */
function withPluginItems(extra: Item[]): Item[] {
  const all = [...ITEMS]
  for (const item of extra) {
    const at = item.before ? all.findIndex((i) => i.href === item.before) : -1
    const lastOfGroup = all.map((i) => i.group).lastIndexOf(item.group)
    all.splice(at >= 0 ? at : lastOfGroup >= 0 ? lastOfGroup + 1 : all.length, 0, item)
  }
  return all
}
/** The menu for one person: only the pages their role can open (see lib/access.ts). */
export const itemsFor = (pages?: string[], sitesLabel = 'Sites', extra: Item[] = []) =>
  (pages ? withPluginItems(extra).filter((i) => pages.includes(i.href)) : withPluginItems(extra)).map((i) => (i.href === '/admin/services' ? { ...i, label: sitesLabel } : i))


/** What the phone's round + button offers, for owners: the same forms as the pages' own buttons. */
export const NEW_THINGS: { href: string; label: string; icon: IconName }[] = [
  { href: '/admin/clubs/new', label: 'New site', icon: 'globe' },
  { href: '/admin/projects#new', label: 'New project', icon: 'project' },
  { href: '/admin/servers#add', label: 'Add a server', icon: 'servers' },
  { href: '/admin/people#invite', label: 'Invite someone', icon: 'people' },
]

