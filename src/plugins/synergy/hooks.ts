import type { PluginHooks } from '../types'
import { startSynergyScheduler, synergySummary } from './service'

// The Synergy Wholesale plugin's answers to the core (see PluginHooks). Its page parts are in ./parts.ts.

export const synergyHooks: PluginHooks = {
  start() {
    startSynergyScheduler()
  },
  hostingCost() {
    const sum = synergySummary()
    if (!sum) return null
    const at = new Date()
    const days = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate()
    return { name: 'Synergy Wholesale', soFar: Math.round(sum.monthly * (at.getUTCDate() / days) * 100) / 100, projected: sum.monthly, currency: 'AUD' }
  },
}
