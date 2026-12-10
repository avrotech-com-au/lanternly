import type { PluginParts } from '../types'
import { RailwayCosts } from './components/RailwayCosts'
import { RailwayMonitorNotices, RailwayMonitorSection } from './components/RailwayMonitor'
import { RailwaySettings } from './components/RailwaySettings'

/** Railway on Monitoring and Costs, and the plugin's settings page. */
export const railwayParts: PluginParts = {
  monitor: { Notices: RailwayMonitorNotices, Section: RailwayMonitorSection },
  costs: { Section: RailwayCosts },
  Settings: RailwaySettings,
}
