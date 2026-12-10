import { railwayQuery } from './client'
import { chosenEnvironments, pickEnvironment, type FollowedProject } from './config'

export { pickEnvironment }

// Railway's answers, shaped for the deployer. Every call goes through client.ts.

export type Workspace = { id: string; name: string }
export type EnvChoice = { id: string; name: string; isEphemeral: boolean }
export type ProjectChoice = { id: string; name: string; services: string[]; environments: EnvChoice[] }
export type ServiceState = {
  serviceId: string; serviceName: string; environmentId: string; environmentName: string
  /** The environment followed before environments could be picked (its Monitoring rows keep their keys). */
  primary: boolean
  /** A PR preview environment. */
  ephemeral: boolean
  /** The address to check: a custom domain first, else Railway's own; '' = no web address. */
  domain: string
  /** The latest deployment's status (SUCCESS, CRASHED, FAILED, BUILDING…), '' = never deployed. */
  status: string
  at: string | null
  /** The latest deployment failed but an earlier one is still serving. */
  stillRunning: boolean
}

type Edges<T> = { edges?: { node?: T | null }[] | null } | null | undefined
const nodes = <T>(c: Edges<T>): T[] => (c?.edges ?? []).map((e) => e?.node).filter((n): n is T => !!n)

/** The workspace a token belongs to (a workspace token has one; an account token's first). */
export async function tokenWorkspaces(token: string): Promise<Workspace[]> {
  try {
    const d = await railwayQuery<{ apiToken?: { workspaces?: Workspace[] } }>(token, 'token')
    const list = d.apiToken?.workspaces ?? []
    if (list.length) return list
  } catch (err) {
    if ((err as { unauthorized?: boolean }).unauthorized) throw err
  }
  const d = await railwayQuery<{ me?: { workspaces?: Workspace[] } }>(token, 'me')
  return d.me?.workspaces ?? []
}

export async function workspaceProjects(token: string, workspaceId: string): Promise<{ name: string; plan: string; projects: ProjectChoice[] }> {
  type P = { id: string; name: string; services?: Edges<{ id: string; name: string }>; environments?: Edges<{ id: string; name: string; isEphemeral?: boolean }> }
  const d = await railwayQuery<{ workspace?: { name?: string; plan?: string; projects?: Edges<P> } }>(token, 'workspace', { workspaceId })
  const projects = nodes(d.workspace?.projects).map((p) => ({ id: p.id, name: p.name, services: nodes(p.services).map((s) => s.name),
    environments: nodes(p.environments).map((e) => ({ id: e.id, name: e.name, isEphemeral: !!e.isEphemeral })) }))
  projects.sort((a, b) => a.name.localeCompare(b.name))
  return { name: d.workspace?.name ?? '', plan: d.workspace?.plan ?? '', projects }
}

type Instance = {
  serviceId: string; serviceName: string
  domains?: { serviceDomains?: { domain: string }[]; customDomains?: { domain: string }[] } | null
  latestDeployment?: { id: string; status: string; createdAt: string; statusUpdatedAt?: string | null } | null
  activeDeployments?: { id: string; status: string }[] | null
}
type Env = { id: string; name: string; isEphemeral?: boolean; serviceInstances?: Edges<Instance> }

/** One project's services in the environments picked for it (each service once per environment). */
export async function projectServices(token: string, projectId: string, choice: Pick<FollowedProject, 'envs' | 'known' | 'newEnvs' | 'previews'> = { envs: [], known: [], newEnvs: false, previews: false }): Promise<{ name: string; services: ServiceState[] }> {
  const d = await railwayQuery<{ project?: { name?: string; environments?: Edges<Env> } }>(token, 'project', { id: projectId })
  const envs = nodes(d.project?.environments)
  const primary = pickEnvironment(envs)
  const services: ServiceState[] = []
  for (const env of chosenEnvironments(envs, choice)) {
    for (const i of nodes(env.serviceInstances)) {
      const custom = i.domains?.customDomains?.[0]?.domain ?? ''
      const own = i.domains?.serviceDomains?.[0]?.domain ?? ''
      const latest = i.latestDeployment
      const status = String(latest?.status ?? '')
      const stillRunning = status === 'FAILED' && (i.activeDeployments ?? []).some((a) => a.id !== latest?.id && a.status === 'SUCCESS')
      services.push({
        serviceId: i.serviceId, serviceName: i.serviceName, environmentId: env.id, environmentName: env.name, primary: env === primary, ephemeral: !!env.isEphemeral,
        domain: (custom || own).toLowerCase(), status, at: latest?.statusUpdatedAt || latest?.createdAt || null, stillRunning,
      })
    }
  }
  services.sort((a, b) => a.environmentName.localeCompare(b.environmentName) || a.serviceName.localeCompare(b.serviceName))
  return { name: d.project?.name ?? '', services }
}

/** What Railway charges per unit, US$ (pricing page, December 2026). Usage is reported per minute. */
export const MEASUREMENTS = ['CPU_USAGE', 'MEMORY_USAGE_GB', 'DISK_USAGE_GB', 'NETWORK_TX_GB', 'BACKUP_USAGE_GB'] as const
export type Measurement = (typeof MEASUREMENTS)[number]

export type BillingRead = {
  plan: string
  /** US$ this billing period so far, as Railway bills it (null when the token can't read billing). */
  currentUsage: number | null
  periodStart: string | null
  periodEnd: string | null
  /** Usage this period by project and measurement (Railway's units). */
  usage: Record<string, Partial<Record<Measurement, number>>>
  /** Railway's estimate for the whole period, same shape. */
  estimate: Record<string, Partial<Record<Measurement, number>>>
  /** Parts Railway didn't answer. */
  notes: string[]
}

export async function readBilling(token: string, workspaceId: string): Promise<BillingRead> {
  const notes: string[] = []
  const out: BillingRead = { plan: '', currentUsage: null, periodStart: null, periodEnd: null, usage: {}, estimate: {}, notes }
  try {
    const d = await railwayQuery<{ workspace?: { plan?: string; customer?: { currentUsage?: number; billingPeriod?: { start: string; end: string } } | null } }>(token, 'billing', { workspaceId }, { partial: true })
    out.plan = d.workspace?.plan ?? ''
    const c = d.workspace?.customer
    if (c && typeof c.currentUsage === 'number') out.currentUsage = c.currentUsage
    out.periodStart = c?.billingPeriod?.start ?? null
    out.periodEnd = c?.billingPeriod?.end ?? null
    if (!c) notes.push('Railway didn\'t share the billing period and billed amount with this token, so they are worked out from usage.')
  } catch (err) {
    if ((err as { unauthorized?: boolean }).unauthorized) throw err
    notes.push(`Billing: ${(err as Error).message}`)
  }
  const measurements = [...MEASUREMENTS]
  const usage = await railwayQuery<{ usage?: { measurement: string; value: number; tags?: { projectId?: string | null } }[] }>(token, 'usage', { workspaceId, measurements })
  for (const u of usage.usage ?? []) {
    const pid = u.tags?.projectId
    if (!pid || !(MEASUREMENTS as readonly string[]).includes(u.measurement)) continue
    const m = u.measurement as Measurement
    out.usage[pid] = { ...out.usage[pid], [m]: (out.usage[pid]?.[m] ?? 0) + Number(u.value || 0) }
  }
  try {
    const est = await railwayQuery<{ estimatedUsage?: { measurement: string; estimatedValue: number; projectId: string }[] }>(token, 'estimate', { workspaceId, measurements })
    for (const e of est.estimatedUsage ?? []) {
      if (!e.projectId || !(MEASUREMENTS as readonly string[]).includes(e.measurement)) continue
      const m = e.measurement as Measurement
      out.estimate[e.projectId] = { ...out.estimate[e.projectId], [m]: (out.estimate[e.projectId]?.[m] ?? 0) + Number(e.estimatedValue || 0) }
    }
  } catch (err) {
    if ((err as { unauthorized?: boolean }).unauthorized) throw err
    notes.push(`Railway's estimate: ${(err as Error).message}`)
  }
  return out
}

// ---------- the service page: deployments, logs, usage (read when shown, never stored) ----------

export type Deployment = { id: string; status: string; createdAt: string; updatedAt: string | null; commit: string; message: string; branch: string }

export async function serviceDeployments(token: string, projectId: string, serviceId: string, environmentId: string): Promise<Deployment[]> {
  type D = { id: string; status: string; createdAt: string; statusUpdatedAt?: string | null; meta?: Record<string, unknown> | null }
  const d = await railwayQuery<{ deployments?: Edges<D> }>(token, 'deployments', { projectId, serviceId, environmentId })
  return nodes(d.deployments).map((x) => {
    const meta = x.meta && typeof x.meta === 'object' ? x.meta : {}
    const s = (k: string) => (typeof meta[k] === 'string' ? String(meta[k]) : '')
    return { id: x.id, status: x.status, createdAt: x.createdAt, updatedAt: x.statusUpdatedAt ?? null, commit: s('commitHash').slice(0, 7), message: s('commitMessage').split('\n')[0].slice(0, 140), branch: s('branch') }
  })
}

export type LogKind = 'deploy' | 'build' | 'http'
export type LogLine = { at: string; level: 'error' | 'warn' | 'info'; text: string }
export const LOG_LIMIT = 500

const levelOf = (severity: string, text: string): LogLine['level'] => {
  const s = severity.toLowerCase()
  if (s.startsWith('err') || /^(error|fatal|panic)\b/i.test(text)) return 'error'
  if (s.startsWith('warn') || /^warn(ing)?\b/i.test(text)) return 'warn'
  return 'info'
}

/** The last lines of one deployment's deploy, build or HTTP log (oldest first). */
export async function readLogs(token: string, deploymentId: string, kind: LogKind, filter = ''): Promise<LogLine[]> {
  if (kind === 'http') {
    type H = { timestamp: string; method: string; path: string; httpStatus: number; totalDuration: number; host?: string; srcIp?: string; edgeRegion?: string }
    const d = await railwayQuery<{ httpLogs?: H[] }>(token, 'httpLogs', { deploymentId, beforeLimit: LOG_LIMIT, filter })
    return (d.httpLogs ?? []).map((h) => ({
      at: h.timestamp, level: h.httpStatus >= 500 ? 'error' : h.httpStatus >= 400 ? 'warn' : 'info',
      text: `${h.method} ${h.path} ${h.httpStatus} ${Math.round(h.totalDuration)}ms${h.srcIp ? ` from ${h.srcIp}` : ''}${h.edgeRegion ? ` (${h.edgeRegion})` : ''}`,
    } as LogLine)).sort((a, b) => a.at.localeCompare(b.at))
  }
  type L = { timestamp: string; message: string; severity?: string | null }
  const name = kind === 'build' ? 'buildLogs' : 'deployLogs'
  const d = await railwayQuery<{ deploymentLogs?: L[]; buildLogs?: L[] }>(token, name, { deploymentId, limit: LOG_LIMIT, filter })
  const rows = (kind === 'build' ? d.buildLogs : d.deploymentLogs) ?? []
  return rows.map((l) => ({ at: l.timestamp, level: levelOf(String(l.severity ?? ''), l.message), text: l.message })).sort((a, b) => a.at.localeCompare(b.at))
}

export type UsageSeries = { measurement: string; points: { at: number; value: number }[] }

/** CPU (vCPU), memory (GB) and data sent (GB) for one service since a time. */
export async function serviceUsage(token: string, projectId: string, serviceId: string, environmentId: string, since: Date, sampleRateSeconds = 900): Promise<UsageSeries[]> {
  const d = await railwayQuery<{ metrics?: { measurement: string; values?: { ts: number; value: number }[] }[] }>(token, 'metrics', {
    projectId, serviceId, environmentId, startDate: since.toISOString(), measurements: ['CPU_USAGE', 'MEMORY_USAGE_GB', 'NETWORK_TX_GB'], sampleRateSeconds,
  })
  return (d.metrics ?? []).map((m) => ({ measurement: m.measurement, points: (m.values ?? []).map((v) => ({ at: v.ts * 1000, value: Number(v.value) || 0 })) }))
}
