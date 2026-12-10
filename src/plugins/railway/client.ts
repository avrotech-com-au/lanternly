// The only code that talks to Railway. Read only by construction: it sends one
// of the named queries below and nothing else. Railway has no read-only tokens,
// so this is what keeps the deployer from ever changing anything there: any
// document that isn't a plain query is refused before it leaves the server
// (tests/plugins/railway/client.test.ts checks every query and that no other
// file calls Railway).

import { fakeRailwayAnswer, fakeRailwayProject } from './fake'

export const RAILWAY_API = 'https://backboard.railway.com/graphql/v2'

/** Every question the deployer asks Railway. */
export const QUERIES = {
  /** The workspace(s) a token belongs to. */
  token: `query DeployerToken { apiToken { workspaces { id name } } }`,
  /** An account token's workspaces (when apiToken isn't answered). */
  me: `query DeployerMe { me { workspaces { id name } } }`,
  /** The workspace's projects, their services and environments, for picking. */
  workspace: `query DeployerWorkspace($workspaceId: String!) { workspace(workspaceId: $workspaceId) { id name plan projects(first: 100) { edges { node { id name services(first: 100) { edges { node { id name } } } environments(first: 50) { edges { node { id name isEphemeral } } } } } } } }`,
  /** One project's environments, services, addresses and latest deployments. */
  project: `query DeployerProject($id: String!) { project(id: $id) { id name environments(first: 50) { edges { node { id name isEphemeral serviceInstances(first: 100) { edges { node { serviceId serviceName domains { serviceDomains { domain } customDomains { domain } } latestDeployment { id status createdAt statusUpdatedAt } activeDeployments { id status } } } } } } } } }`,
  /** The plan, what this billing period has cost so far and its dates. */
  billing: `query DeployerBilling($workspaceId: String!) { workspace(workspaceId: $workspaceId) { plan customer { currentUsage billingPeriod { start end } } } }`,
  /** Usage this billing period, per project. */
  usage: `query DeployerUsage($workspaceId: String!, $measurements: [MetricMeasurement!]!) { usage(workspaceId: $workspaceId, measurements: $measurements, groupBy: [PROJECT_ID]) { measurement value tags { projectId } } }`,
  /** Railway's own estimate for the whole billing period, per project. */
  estimate: `query DeployerEstimate($workspaceId: String!, $measurements: [MetricMeasurement!]!) { estimatedUsage(workspaceId: $workspaceId, measurements: $measurements) { measurement estimatedValue projectId } }`,
  /** A service's recent deployments in one environment (the service page). */
  deployments: `query DeployerDeployments($projectId: String!, $serviceId: String!, $environmentId: String!) { deployments(first: 20, input: { projectId: $projectId, serviceId: $serviceId, environmentId: $environmentId }) { edges { node { id status createdAt statusUpdatedAt staticUrl meta } } } }`,
  /** What a deployment's app printed (newest last). Shown, never stored. */
  deployLogs: `query DeployerDeployLogs($deploymentId: String!, $limit: Int!, $filter: String!) { deploymentLogs(deploymentId: $deploymentId, limit: $limit, filter: $filter) { timestamp message severity } }`,
  /** What a deployment's build printed. */
  buildLogs: `query DeployerBuildLogs($deploymentId: String!, $limit: Int!, $filter: String!) { buildLogs(deploymentId: $deploymentId, limit: $limit, filter: $filter) { timestamp message severity } }`,
  /** The web requests a deployment answered. */
  httpLogs: `query DeployerHttpLogs($deploymentId: String!, $beforeLimit: Int!, $filter: String!) { httpLogs(deploymentId: $deploymentId, beforeLimit: $beforeLimit, filter: $filter) { timestamp method path httpStatus totalDuration host srcIp edgeRegion } }`,
  /** CPU, memory and network of one service over a time range. */
  metrics: `query DeployerMetrics($projectId: String!, $serviceId: String!, $environmentId: String!, $startDate: DateTime!, $measurements: [MetricMeasurement!]!, $sampleRateSeconds: Int!) { metrics(projectId: $projectId, serviceId: $serviceId, environmentId: $environmentId, startDate: $startDate, measurements: $measurements, sampleRateSeconds: $sampleRateSeconds) { measurement values { ts value } } }`,
} as const

export type QueryName = keyof typeof QUERIES

/** A plain query: starts with `query`, has no mutation or subscription anywhere in it. */
export function isReadOnlyDocument(doc: string): boolean {
  const text = doc.replace(/#[^\n]*/g, ' ').trim()
  if (!/^query\b/.test(text)) return false
  return !/\b(mutation|subscription)\b/i.test(text)
}

export class RailwayError extends Error {
  /** Railway refused the token (401/403, or "Not Authorized"). */
  readonly unauthorized: boolean
  constructor(message: string, unauthorized = false) {
    super(message)
    this.unauthorized = unauthorized
  }
}

type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>
const g = globalThis as unknown as { __railwayFetch?: Fetcher }
const practiceMode = () => ['1', 'true', 'yes', 'on'].includes((process.env.DEPLOYER_FAKE_ENGINE || '').toLowerCase())
/** Practice mode answers from ./fake.ts, without the network. */
const practiceFetch: Fetcher = async (_url, init) => {
  const { query, variables } = JSON.parse(init.body) as { query: string; variables: Record<string, unknown> }
  const body = query.includes('DeployerProject') ? fakeRailwayProject(String(variables.id ?? '')) : fakeRailwayAnswer(query, new Date(), variables)
  return { ok: true, status: 200, json: async () => body }
}
/** Tests only: answer Railway's questions without the network. */
export function setRailwayFetchForTests(f: Fetcher | undefined) { g.__railwayFetch = f }

/**
 * Asks Railway one of the named questions with a token. Returns `data`, or throws
 * RailwayError. `partial` = keep the parts that were answered when Railway says
 * some of it isn't allowed (billing can be refused while projects aren't).
 */
export async function railwayQuery<T = Record<string, unknown>>(token: string, name: QueryName, variables: Record<string, unknown> = {}, opts: { partial?: boolean } = {}): Promise<T> {
  const query = QUERIES[name]
  if (!query || !isReadOnlyDocument(query)) throw new RailwayError('Refused: the deployer only reads from Railway.')
  if (!token) throw new RailwayError('No Railway token saved.', true)
  const doFetch: Fetcher = g.__railwayFetch ?? (practiceMode() ? practiceFetch : (url, init) => fetch(url, init))
  let res: Awaited<ReturnType<Fetcher>>
  try {
    res = await doFetch(RAILWAY_API, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ query, variables }),
      signal: AbortSignal.timeout(20_000),
    })
  } catch (err) {
    throw new RailwayError(`Railway couldn't be reached: ${(err as Error).message}`)
  }
  if (res.status === 401 || res.status === 403) throw new RailwayError('Railway refused the token. Make a new one and paste it in.', true)
  let body: { data?: T | null; errors?: { message?: string }[] }
  try { body = (await res.json()) as typeof body } catch { throw new RailwayError(`Railway answered ${res.status} with something that isn't JSON.`) }
  const errors = (body.errors ?? []).map((e) => String(e.message ?? '').trim()).filter(Boolean)
  if (errors.length && (!opts.partial || !body.data)) {
    const text = errors.slice(0, 2).join(' ')
    throw new RailwayError(`Railway said: ${text}`, /not authori[sz]ed|unauthori[sz]ed|invalid token|forbidden/i.test(text))
  }
  if (!res.ok && !body.data) throw new RailwayError(`Railway answered ${res.status}.`)
  return (body.data ?? {}) as T
}
