// Practice mode (DEPLOYER_FAKE_ENGINE=1): made-up Railway answers in the shape
// Railway sends, so every Railway screen works without an account. Any token works.

const edges = <T>(xs: T[]) => ({ edges: xs.map((node) => ({ node })) })
const MIN = 43_200

export function fakeRailwayAnswer(query: string, at = new Date(), vars: Record<string, unknown> = {}): { data?: unknown; errors?: { message: string }[] } {
  const op = /query (\w+)/.exec(query)?.[1]
  const start = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1))
  const end = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1))
  const share = Math.max(0.02, (at.getTime() - start.getTime()) / (end.getTime() - start.getTime()))
  switch (op) {
    case 'DeployerToken': return { data: { apiToken: { workspaces: [{ id: 'practice-ws', name: 'Practice workspace' }] } } }
    case 'DeployerMe': return { data: { me: { workspaces: [{ id: 'practice-ws', name: 'Practice workspace' }] } } }
    case 'DeployerWorkspace': return { data: { workspace: { id: 'practice-ws', name: 'Practice workspace', plan: 'PRO', projects: edges([
      { id: 'practice-shop', name: 'Shop', services: edges([{ id: 'shop-web', name: 'web' }, { id: 'shop-db', name: 'Postgres' }]), environments: edges(FAKE_ENVS['practice-shop'].map(({ id, name, isEphemeral }) => ({ id, name, isEphemeral }))) },
      { id: 'practice-api', name: 'Booking API', services: edges([{ id: 'api-web', name: 'api' }, { id: 'api-worker', name: 'worker' }]), environments: edges(FAKE_ENVS['practice-api'].map(({ id, name, isEphemeral }) => ({ id, name, isEphemeral }))) },
      { id: 'practice-old', name: 'Old experiments', services: edges([{ id: 'old-web', name: 'web' }]), environments: edges(FAKE_ENVS['practice-old'].map(({ id, name, isEphemeral }) => ({ id, name, isEphemeral }))) }]) } } }
    case 'DeployerBilling': return { data: { workspace: { plan: 'PRO', customer: { currentUsage: Math.round(31 * share * 100) / 100, billingPeriod: { start: start.toISOString(), end: end.toISOString() } } } } }
    case 'DeployerUsage': return { data: { usage: [
      { measurement: 'CPU_USAGE', value: 0.6 * MIN * share, tags: { projectId: 'practice-shop' } },
      { measurement: 'MEMORY_USAGE_GB', value: 1.2 * MIN * share, tags: { projectId: 'practice-shop' } },
      { measurement: 'DISK_USAGE_GB', value: 5 * MIN * share, tags: { projectId: 'practice-shop' } },
      { measurement: 'CPU_USAGE', value: 0.2 * MIN * share, tags: { projectId: 'practice-api' } },
      { measurement: 'MEMORY_USAGE_GB', value: 0.5 * MIN * share, tags: { projectId: 'practice-api' } },
      { measurement: 'NETWORK_TX_GB', value: 30 * share, tags: { projectId: 'practice-old' } }] } }
    case 'DeployerEstimate': return { data: { estimatedUsage: [
      { measurement: 'CPU_USAGE', estimatedValue: 0.6 * MIN, projectId: 'practice-shop' },
      { measurement: 'MEMORY_USAGE_GB', estimatedValue: 1.2 * MIN, projectId: 'practice-shop' },
      { measurement: 'CPU_USAGE', estimatedValue: 0.2 * MIN, projectId: 'practice-api' },
      { measurement: 'MEMORY_USAGE_GB', estimatedValue: 0.5 * MIN, projectId: 'practice-api' }] } }
    case 'DeployerDeployments': {
      const sid = String(vars.serviceId ?? '')
      const ago = (h: number) => new Date(at.getTime() - h * 3_600_000).toISOString()
      const bad = sid === 'api-web' ? 'FAILED' : sid === 'api-worker' ? 'CRASHED' : 'SUCCESS'
      return { data: { deployments: edges([
        { id: `${sid}-d`, status: bad, createdAt: ago(2), statusUpdatedAt: ago(1.9), staticUrl: null, meta: { commitMessage: 'Tidy the booking form', branch: 'main', commitHash: 'a1b2c3d4e5' } },
        { id: `${sid}-old`, status: 'REMOVED', createdAt: ago(30), statusUpdatedAt: ago(2), staticUrl: null, meta: { commitMessage: 'Add Stripe receipts', branch: 'main', commitHash: 'f6e5d4c3b2' } },
        { id: `${sid}-older`, status: 'REMOVED', createdAt: ago(80), statusUpdatedAt: ago(30), staticUrl: null, meta: { commitMessage: 'First deploy', branch: 'main', commitHash: '0011223344' } }]) } }
    }
    case 'DeployerDeployLogs': case 'DeployerBuildLogs': {
      const build = op === 'DeployerBuildLogs'
      const n = Math.min(Number(vars.limit ?? 100), 60)
      const filter = String(vars.filter ?? '').toLowerCase()
      const t0 = at.getTime() - n * 4000
      const sample = build
        ? ['Using Nixpacks', 'install: npm ci', 'added 812 packages in 21s', 'build: npm run build', 'Compiled successfully', 'Publishing image']
        : ['Server listening on :8080', 'GET /api/health 200 3ms', 'Connected to Postgres at postgres://app:s3cretpass@db.railway.internal:5432/app', 'STRIPE_SECRET_KEY=sk_live_51abcdefghijk loaded', 'Warning: slow query (812 ms)', 'Error: connect ECONNREFUSED 10.0.0.4:6379']
      const lines = Array.from({ length: n }, (_, i) => {
        const message = sample[i % sample.length]
        return { timestamp: new Date(t0 + i * 4000).toISOString(), message, severity: /^Error/.test(message) ? 'error' : /^Warning/.test(message) ? 'warn' : 'info' }
      }).filter((l) => !filter || l.message.toLowerCase().includes(filter))
      return { data: build ? { buildLogs: lines } : { deploymentLogs: lines } }
    }
    case 'DeployerHttpLogs': {
      const n = Math.min(Number(vars.beforeLimit ?? 100), 40)
      const paths = ['/', '/api/health', '/book', '/api/slots?day=today', '/favicon.ico']
      return { data: { httpLogs: Array.from({ length: n }, (_, i) => ({
        timestamp: new Date(at.getTime() - (n - i) * 7000).toISOString(), method: i % 7 === 3 ? 'POST' : 'GET', path: paths[i % paths.length],
        httpStatus: i % 11 === 5 ? 500 : i % 9 === 4 ? 404 : 200, totalDuration: 20 + ((i * 37) % 400), host: 'example.org', srcIp: '203.0.113.9', edgeRegion: 'asia-southeast1' })) } }
    }
    case 'DeployerMetrics': {
      const start = Date.parse(String(vars.startDate ?? at.toISOString()))
      const step = Number(vars.sampleRateSeconds ?? 900) * 1000
      const pts = (f: (i: number) => number) => { const out: { ts: number; value: number }[] = []; for (let t = start, i = 0; t <= at.getTime(); t += step, i++) out.push({ ts: Math.floor(t / 1000), value: f(i) }); return out }
      return { data: { metrics: [
        { measurement: 'CPU_USAGE', values: pts((i) => 0.05 + 0.04 * Math.abs(Math.sin(i / 5)) + (i % 17 === 0 ? 0.2 : 0)) },
        { measurement: 'MEMORY_USAGE_GB', values: pts((i) => 0.31 + 0.02 * Math.sin(i / 9)) },
        { measurement: 'NETWORK_TX_GB', values: pts((i) => 0.0004 * (1 + Math.sin(i / 4))) }] } }
    }
    default: return { errors: [{ message: `Practice mode has no answer for ${op}` }] }
  }
}

/** Practice projects' environments: production, a client copy and staging, plus a PR preview. */
const FAKE_ENVS: Record<string, { id: string; name: string; isEphemeral: boolean }[]> = {
  'practice-shop': [{ id: 'practice-shop-prod', name: 'production', isEphemeral: false }, { id: 'practice-shop-staging', name: 'staging', isEphemeral: false }, { id: 'practice-shop-pr-12', name: 'shop-pr-12', isEphemeral: true }],
  'practice-api': [{ id: 'practice-api-prod', name: 'production', isEphemeral: false }, { id: 'practice-api-acme', name: 'acme-prod', isEphemeral: false }, { id: 'practice-api-staging', name: 'staging', isEphemeral: false }],
  'practice-old': [{ id: 'practice-old-prod', name: 'production', isEphemeral: false }],
}

/** One project's services in every environment, by its id (the variables carry it, not the query). */
export function fakeRailwayProject(id: string, at = new Date()): { data: unknown } {
  const day = (n: number) => new Date(at.getTime() - n * 86_400_000).toISOString()
  const inst = (serviceId: string, serviceName: string, domain: string, status: string, ago: number, old = false) => ({
    serviceId, serviceName, domains: { serviceDomains: domain ? [{ domain }] : [], customDomains: [] },
    latestDeployment: { id: `${serviceId}-d`, status, createdAt: day(ago) }, activeDeployments: old ? [{ id: `${serviceId}-old`, status: 'SUCCESS' }] : [{ id: `${serviceId}-d`, status }],
  })
  const services: Record<string, ReturnType<typeof inst>[]> = {
    'practice-shop-prod': [inst('shop-web', 'web', 'example.com', 'SUCCESS', 2), inst('shop-db', 'Postgres', '', 'SUCCESS', 20)],
    'practice-shop-staging': [inst('shop-web', 'web', 'shop-staging.up.railway.app', 'SUCCESS', 1), inst('shop-db', 'Postgres', '', 'SUCCESS', 20)],
    'practice-shop-pr-12': [inst('shop-web', 'web', 'shop-pr-12.up.railway.app', 'BUILDING', 0.01)],
    'practice-api-prod': [inst('api-web', 'api', 'example.org', 'FAILED', 0.1, true), inst('api-worker', 'worker', '', 'CRASHED', 1)],
    'practice-api-acme': [inst('api-web', 'api', 'api-acme.up.railway.app', 'SUCCESS', 3), inst('api-worker', 'worker', '', 'SUCCESS', 3)],
    'practice-api-staging': [inst('api-web', 'api', 'api-staging.up.railway.app', 'SLEEPING', 9)],
    'practice-old-prod': [inst('old-web', 'web', '', 'SLEEPING', 40)],
  }
  const names: Record<string, string> = { 'practice-shop': 'Shop', 'practice-api': 'Booking API', 'practice-old': 'Old experiments' }
  const envs = FAKE_ENVS[id]
  if (!envs) return { data: { project: null } }
  return { data: { project: { id, name: names[id], environments: edges(envs.map((e) => ({ ...e, serviceInstances: edges(services[e.id] ?? []) }))) } } }
}
