'use server'

import { audit } from '@/lib/audit'
import { getSettings } from '@/lib/settings'
import { readLogs, serviceDeployments, type LogKind, type LogLine } from './api'
import { maskLogLine } from './mask'
import { railwayServiceFor } from './viewer'

// The log viewer on a Railway service's page. Reads from Railway each time it is
// asked (Follow asks every 5 seconds); lines are masked and never stored.

export type LogAnswer = { lines?: LogLine[]; error?: string; at?: string }

const g = globalThis as unknown as { __railwayLogDeploys?: Map<string, { ids: Set<string>; at: number }>; __railwayLogSeen?: Map<string, number> }
const deploysCache = () => (g.__railwayLogDeploys ??= new Map())
const seen = () => (g.__railwayLogSeen ??= new Map())

/** Whether a deployment belongs to the service (Railway's list, remembered for a minute). */
async function ownsDeployment(token: string, projectId: string, serviceId: string, environmentId: string, deploymentId: string): Promise<boolean> {
  const key = `${projectId}/${serviceId}/${environmentId}`
  const hit = deploysCache().get(key)
  if (hit && Date.now() - hit.at < 60_000 && hit.ids.has(deploymentId)) return true
  const list = await serviceDeployments(token, projectId, serviceId, environmentId)
  const ids = new Set(list.map((d) => d.id))
  deploysCache().set(key, { ids, at: Date.now() })
  return ids.has(deploymentId)
}

export async function readRailwayLogsAction(projectId: string, serviceId: string, environmentId: string, deploymentId: string, kind: LogKind, filter: string): Promise<LogAnswer> {
  const found = await railwayServiceFor(String(projectId), String(serviceId), String(environmentId ?? ''))
  if (!found) return { error: 'Not found.' }
  if (!['deploy', 'build', 'http'].includes(kind)) return { error: 'Pick deploy, build or HTTP logs.' }
  const text = String(filter ?? '').slice(0, 200)
  const token = getSettings().railwayToken
  const { admin, service } = found
  try {
    if (!(await ownsDeployment(token, service.projectId, service.serviceId, service.environmentId, String(deploymentId)))) return { error: 'That deployment isn\'t one of this service\'s.' }
    const lines = await readLogs(token, String(deploymentId), kind, text)
    // Read logs go in the audit log, once per person and service every 15 minutes.
    const key = `${admin.id}/${service.environmentId}/${service.serviceId}`
    if (Date.now() - (seen().get(key) ?? 0) > 15 * 60_000) {
      seen().set(key, Date.now())
      await audit(admin, 'viewed-logs', { detail: `Railway ${service.projectName} › ${service.environmentName} › ${service.serviceName} (${kind} logs)` })
    }
    return { lines: lines.map((l) => ({ ...l, text: maskLogLine(l.text, [token]) })), at: new Date().toISOString() }
  } catch (err) {
    return { error: (err as Error).message }
  }
}
