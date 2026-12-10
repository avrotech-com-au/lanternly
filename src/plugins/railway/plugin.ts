import type { DeployerPlugin } from '../types'

/**
 * Railway: follows projects you host on Railway, read only. Their services show
 * on Monitoring (with Railway's deploy status) and their costs on Costs. The
 * deployer only ever asks Railway questions (see ./client.ts).
 */
export const railwayPlugin: DeployerPlugin = {
  id: 'railway',
  name: 'Railway',
  by: 'built in',
  icon: 'rocket',
  description: 'Follows the Railway projects you pick: a Railway page with every service, its deployments, logs and usage; deploys on Monitoring; costs and projection on Costs. Read only: it never changes anything on Railway.',
  adds: ['Railway page: services, deployments, logs, usage', 'Monitoring: Railway projects', 'Costs: Railway section', 'Read only'],
  pages: ['/admin/railway', '/admin/costs'],
  menu: [
    { href: '/admin/railway', label: 'Railway', icon: 'rocket', group: 'Observe' },
    { href: '/admin/costs', label: 'Costs', icon: 'dollar', group: 'Observe' },
  ],
  settingsHref: '/admin/settings/plugins/railway',
  settingsIntro: 'Connect a Railway workspace and pick the projects to follow. The deployer only reads from Railway.',
  whenOff: 'The Railway page goes, Railway projects leave Monitoring and Costs, and nothing is read from Railway. The token and your choices are kept for when it is back on.',
}
