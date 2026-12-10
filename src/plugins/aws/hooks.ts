import type { PluginHooks } from '../types'
import { currentEstimate } from './costs/estimate'
import { creditSummary, summarise } from './costs/report'
import { latestSnapshot, moneyFormatter, startCostScheduler, typedCredits } from './costs/service'
import { isBeingDeleted, startProvisionScheduler } from './provision/jobs'

// The AWS plugin's answers to the core (see PluginHooks). Its Servers page parts are in ./parts.ts.

export const awsHooks: PluginHooks = {
  start() {
    startCostScheduler()
    startProvisionScheduler()
  },
  projectCosts() {
    const est = currentEstimate()
    if (!est) return new Map()
    const fmt = moneyFormatter()
    return new Map(est.projects.map((p) => [p.id, fmt(p.total)]))
  },
  hostingCost() {
    // What you pay AWS this month: the same numbers as the top of the Costs page.
    const snap = latestSnapshot()
    if (!snap) return null
    const now = new Date()
    const sum = summarise(snap, now)
    const cr = creditSummary(snap, now, typedCredits())
    return { name: 'AWS', soFar: sum.monthToDate, projected: cr.payForecast ?? sum.forecast, currency: sum.currency }
  },
  serverBusy: (serverId) => (isBeingDeleted(serverId) ? 'This server is being deleted.' : null),
}
