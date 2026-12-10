import type { PluginParts } from '../types'
import { SynergyCosts } from './components/SynergyCosts'
import { SynergyMonitorNotices } from './components/SynergyMonitor'
import { SynergySettings } from './components/SynergySettings'

/** Synergy Wholesale on Monitoring and Costs, and the plugin's settings page. */
export const synergyParts: PluginParts = {
  monitor: { Notices: SynergyMonitorNotices },
  costs: { Section: SynergyCosts },
  Settings: SynergySettings,
}
