import type { DeployerPlugin } from '../types'

/**
 * Synergy Wholesale: shows everything in a Synergy Wholesale reseller account,
 * read only: domains, email accounts, hosting, SSL certificates, Microsoft 365,
 * the balance and what it all costs. The deployer only ever sends lookup
 * commands (see ./client.ts).
 */
export const synergyPlugin: DeployerPlugin = {
  id: 'synergy',
  name: 'Synergy Wholesale',
  by: 'built in',
  icon: 'globe',
  description: 'Shows your Synergy Wholesale account on one page: domains, email accounts, hosting, SSL and Microsoft 365, the balance, what each costs and what falls due. Emails before a domain expires or the balance runs low. Read only: it never changes anything at Synergy.',
  adds: ['Synergy Wholesale page', 'Costs: Synergy section', 'Monitoring: renewals that need a look', 'Read only'],
  pages: ['/admin/synergy', '/admin/costs'],
  menu: [
    { href: '/admin/synergy', label: 'Synergy Wholesale', icon: 'globe', group: 'Observe' },
    { href: '/admin/costs', label: 'Costs', icon: 'dollar', group: 'Observe' },
  ],
  settingsHref: '/admin/settings/plugins/synergy',
  settingsIntro: 'Connect your Synergy Wholesale reseller account. The deployer only reads from it.',
  whenOff: 'The Synergy Wholesale page and its Costs section go, and nothing is read from Synergy. The API key and your choices are kept for when it is back on.',
}
