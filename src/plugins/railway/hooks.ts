import type { PluginHooks } from '../types'
import { canSeeRailwayProject } from './access'
import { followedProjects } from './config'
import { projectOfKey, railwaySummary, startRailwayScheduler } from './service'

// The Railway plugin's answers to the core (see PluginHooks). Its page parts are in ./parts.ts.

export const railwayHooks: PluginHooks = {
  start() {
    startRailwayScheduler()
  },
  watchedVisible(p, site) {
    const id = projectOfKey(site.managedKey)
    return canSeeRailwayProject(p, followedProjects().find((x) => x.id === id))
  },
  hostingCost() {
    const sum = railwaySummary()
    if (!sum) return null
    return { name: 'Railway', soFar: sum.soFar, projected: sum.projectedBill, currency: sum.currency }
  },
}
