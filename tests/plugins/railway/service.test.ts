import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { freshEnv } from '../../setup'
import { getSettings, saveSettings } from '@/lib/settings'
import { listWatched, removeWatched, addWatched, getWatched } from '@/lib/monitor'
import { setSiteLabels } from '@/lib/monitorLabels'
import { setPluginOn } from '@/plugins'
import { hostingCosts, watchedVisible } from '@/plugins/server'
import { setRailwayFetchForTests } from '@/plugins/railway/client'
import { workspaceProjects, pickEnvironment } from '@/plugins/railway/api'
import { chosenEnvironments, parseFollowed } from '@/plugins/railway/config'
import { listRailwayServices, railwaySites, serviceHref, watchKey, railwaySummary, refreshRailwayCosts, setRailwayAlertSenderForTests, syncRailwayStatus } from '@/plugins/railway/service'
import type { RailwayAlert } from '@/plugins/railway/report'

type Answer = { status?: number; body: unknown }
let sent: { query: string; variables: Record<string, unknown>; auth: string }[] = []
let deploy = 'SUCCESS'
let stagingDeploy = 'SUCCESS'
let tokenOk = true
const alerts: RailwayAlert[] = []

function answer(query: string): Answer {
  if (!tokenOk) return { status: 401, body: {} }
  const op = /query (\w+)/.exec(query)?.[1]
  const edges = <T>(xs: T[]) => ({ edges: xs.map((node) => ({ node })) })
  switch (op) {
    case 'DeployerToken': return { body: { data: { apiToken: { workspaces: [{ id: 'ws1', name: 'Avrotech' }] } } } }
    case 'DeployerWorkspace': return { body: { data: { workspace: { id: 'ws1', name: 'Avrotech', plan: 'PRO', projects: edges([
      { id: 'p1', name: 'Club site', services: edges([{ id: 's1', name: 'web' }, { id: 's2', name: 'Postgres' }]), environments: edges([{ id: 'e0', name: 'pr-12', isEphemeral: true }, { id: 'e1', name: 'production', isEphemeral: false }, { id: 'e2', name: 'staging', isEphemeral: false }]) },
      { id: 'p2', name: 'Side project', services: edges([]) }]) } } } }
    case 'DeployerProject': return { body: { data: { project: { id: 'p1', name: 'Club site', environments: edges([
      { id: 'e0', name: 'pr-12', isEphemeral: true, serviceInstances: edges([]) },
      { id: 'e1', name: 'production', isEphemeral: false, serviceInstances: edges([
        { serviceId: 's1', serviceName: 'web', domains: { serviceDomains: [{ domain: 'web-production.up.railway.app' }], customDomains: [{ domain: 'club.example.com' }] },
          latestDeployment: { id: 'd2', status: deploy, createdAt: '2026-12-10T00:00:00Z' }, activeDeployments: deploy === 'FAILED' ? [{ id: 'd1', status: 'SUCCESS' }] : [{ id: 'd2', status: deploy }] },
        { serviceId: 's2', serviceName: 'Postgres', domains: { serviceDomains: [], customDomains: [] }, latestDeployment: { id: 'd3', status: 'SUCCESS', createdAt: '2026-12-01T00:00:00Z' }, activeDeployments: [] },
      ]) },
      { id: 'e2', name: 'staging', isEphemeral: false, serviceInstances: edges([
        { serviceId: 's1', serviceName: 'web', domains: { serviceDomains: [{ domain: 'web-staging.up.railway.app' }], customDomains: [] },
          latestDeployment: { id: 'd9', status: stagingDeploy, createdAt: '2026-12-11T00:00:00Z' }, activeDeployments: [{ id: 'd9', status: stagingDeploy }] },
      ]) }]) } } } }
    case 'DeployerBilling': return { body: { data: { workspace: { plan: 'PRO', customer: { currentUsage: 12, billingPeriod: { start: '2026-12-01T00:00:00Z', end: '2026-12-31T00:00:00Z' } } } } } }
    case 'DeployerUsage': return { body: { data: { usage: [
      { measurement: 'CPU_USAGE', value: 7200, tags: { projectId: 'p1' } },
      { measurement: 'MEMORY_USAGE_GB', value: 14400, tags: { projectId: 'p1' } },
      { measurement: 'NETWORK_TX_GB', value: 10, tags: { projectId: 'p2' } }] } } }
    case 'DeployerEstimate': return { body: { errors: [{ message: 'Not Found' }], data: null } }
    default: return { status: 400, body: { errors: [{ message: `unknown ${op}` }] } }
  }
}

beforeEach(() => {
  freshEnv()
  sent = []; deploy = 'SUCCESS'; stagingDeploy = 'SUCCESS'; tokenOk = true; alerts.length = 0
  setRailwayFetchForTests(async (_url, init) => {
    const body = JSON.parse(init.body) as { query: string; variables: Record<string, unknown> }
    sent.push({ ...body, auth: init.headers.authorization })
    const a = answer(body.query)
    return { ok: (a.status ?? 200) < 400, status: a.status ?? 200, json: async () => a.body }
  })
  setRailwayAlertSenderForTests((a) => { alerts.push(a) })
  setPluginOn('railway', true)
  saveSettings({ railwayToken: 'tok_0123456789abcdefghij', railwayWorkspaceId: 'ws1', railwayWorkspaceName: 'Avrotech', costCurrency: 'AUD', costRate: 1.5,
    railwayProjects: JSON.stringify([{ id: 'p1', name: 'Club site', link: 0 }]) })
})
afterEach(() => { setRailwayFetchForTests(undefined); setRailwayAlertSenderForTests(undefined) })

describe('reading Railway', () => {
  it('keeps the token encrypted and sends it as a bearer token', async () => {
    expect(getSettings().railwayToken).toBe('tok_0123456789abcdefghij')
    const ws = await workspaceProjects(getSettings().railwayToken, 'ws1')
    expect(ws.projects.map((p) => p.name)).toEqual(['Club site', 'Side project'])
    expect(sent[0].auth).toBe('Bearer tok_0123456789abcdefghij')
    expect(sent.every((s) => s.query.trimStart().startsWith('query'))).toBe(true)
  })

  it('picks production over PR environments', () => {
    expect(pickEnvironment([{ name: 'pr-1', isEphemeral: true }, { name: 'staging' }, { name: 'production' }])?.name).toBe('production')
    expect(pickEnvironment([{ name: 'pr-1', isEphemeral: true }, { name: 'staging' }])?.name).toBe('staging')
  })

  it('picks the environments ticked, new ones when asked, and PR previews only when asked', () => {
    const envs = [{ id: 'e0', name: 'pr-12', isEphemeral: true }, { id: 'e1', name: 'production' }, { id: 'e2', name: 'staging' }, { id: 'e3', name: 'client-prod' }]
    const ids = (c: Parameters<typeof chosenEnvironments>[1]) => chosenEnvironments(envs, c).map((e) => e.id)
    // Saved before environments could be picked: production only.
    const [old] = parseFollowed(JSON.stringify([{ id: 'p1', name: 'Club site', link: 0 }]))
    expect(old).toMatchObject({ envs: [], known: [], newEnvs: false, previews: false })
    expect(ids(old)).toEqual(['e1'])
    expect(ids({ envs: ['e2', 'e3'], known: ['e1', 'e2', 'e3'], newEnvs: false, previews: false })).toEqual(['e2', 'e3'])
    // e3 appeared after saving: followed only with newEnvs; an unticked known one stays off.
    expect(ids({ envs: ['e1'], known: ['e1', 'e2'], newEnvs: true, previews: false })).toEqual(['e1', 'e3'])
    expect(ids({ envs: ['e1'], known: ['e1'], newEnvs: false, previews: true })).toEqual(['e0', 'e1'])
  })

  it('follows several environments: a row and Monitoring check each, production keeps its key', async () => {
    saveSettings({ railwayProjects: JSON.stringify([{ id: 'p1', name: 'Club site', link: 0, envs: ['e1', 'e2'], known: ['e1', 'e2'] }]) })
    expect(await syncRailwayStatus()).toBeNull()
    const services = listRailwayServices('p1')
    expect(services.map((s) => `${s.environmentName}/${s.serviceName}`)).toEqual(['production/Postgres', 'production/web', 'staging/web'])
    const prodWeb = services.find((s) => s.primary && s.serviceName === 'web')!
    const stagingWeb = services.find((s) => !s.primary)!
    expect(watchKey(prodWeb)).toBe('p1/s1')
    expect(watchKey(stagingWeb)).toBe('p1/s1@e2')
    expect(serviceHref(prodWeb)).toBe('/admin/railway/p1/s1')
    expect(serviceHref(stagingWeb, 'tab=logs')).toBe('/admin/railway/p1/s1?env=e2&tab=logs')
    const rows = listWatched().filter((w) => w.managedBy === 'railway').map((w) => [w.managedKey, w.name, w.url])
    expect(rows).toEqual(expect.arrayContaining([['p1/s1', 'web (Club site)', 'https://club.example.com'], ['p1/s1@e2', 'web (Club site › staging)', 'https://web-staging.up.railway.app']]))

    // A broken staging deploy alerts for staging only.
    stagingDeploy = 'CRASHED'
    await syncRailwayStatus()
    expect(alerts.map((a) => a.subject)).toEqual(['Railway: web (staging) crashed'])

    // Unticking staging drops its row and check.
    saveSettings({ railwayProjects: JSON.stringify([{ id: 'p1', name: 'Club site', link: 0, envs: ['e1'], known: ['e1', 'e2'] }]) })
    await syncRailwayStatus()
    expect(listRailwayServices('p1').every((s) => s.environmentId === 'e1')).toBe(true)
    expect(listWatched().some((w) => w.managedKey === 'p1/s1@e2')).toBe(false)
  })

  it('puts web services on Monitoring and removes them when unfollowed', async () => {
    expect(await syncRailwayStatus()).toBeNull()
    const services = listRailwayServices('p1')
    expect(services.map((s) => s.serviceName)).toEqual(['Postgres', 'web'])
    expect(services.find((s) => s.serviceName === 'web')?.domain).toBe('club.example.com')
    const rows = listWatched().filter((w) => w.managedBy === 'railway')
    expect(rows.map((r) => [r.name, r.url])).toEqual([['web (Club site)', 'https://club.example.com']])
    removeWatched(rows[0].id) // a plugin's row can't be removed by hand
    expect(listWatched().some((w) => w.id === rows[0].id)).toBe(true)

    saveSettings({ railwayProjects: '[]' })
    await syncRailwayStatus()
    expect(listRailwayServices()).toEqual([])
    expect(listWatched().filter((w) => w.managedBy === 'railway')).toEqual([])
  })

  it('links to a site already watched by hand and leaves it exactly as it was', async () => {
    const hand = addWatched('Club prod', 'https://club.example.com')
    setSiteLabels(hand.id, ['prod'])
    expect(await syncRailwayStatus()).toBeNull()
    const after = getWatched(hand.id)!
    expect(after).toMatchObject({ name: 'Club prod', managedBy: '', managedKey: '' })
    expect(listWatched().filter((w) => w.managedBy === 'railway')).toEqual([])
    // The Railway page and Monitoring section show that row for the service.
    const web = listRailwayServices('p1').find((s) => s.serviceName === 'web')!
    expect(railwaySites().get(watchKey(web))?.id).toBe(hand.id)
    // Unfollowing never removes it.
    saveSettings({ railwayProjects: '[]' })
    await syncRailwayStatus()
    expect(getWatched(hand.id)?.name).toBe('Club prod')
  })

  it('emails when a deploy fails and when it is fixed, once each', async () => {
    await syncRailwayStatus()
    expect(alerts).toEqual([])
    deploy = 'FAILED'
    await syncRailwayStatus()
    await syncRailwayStatus()
    expect(alerts.map((a) => a.subject)).toEqual(['Railway: web (production) failed, old one running'])
    deploy = 'BUILDING'
    await syncRailwayStatus()
    deploy = 'SUCCESS'
    await syncRailwayStatus()
    expect(alerts.map((a) => a.subject)).toEqual(['Railway: web (production) failed, old one running', 'Railway: web (production) is back'])
  })

  it('marks the token broken and emails owners once when Railway refuses it', async () => {
    tokenOk = false
    expect(await syncRailwayStatus()).toMatch(/refused/)
    await syncRailwayStatus()
    expect(getSettings().railwayTokenBroken).toBe(true)
    expect(alerts.filter((a) => a.key === 'token')).toHaveLength(1)
    tokenOk = true
    await syncRailwayStatus()
    expect(getSettings().railwayTokenBroken).toBe(false)
  })
})

describe('costs', () => {
  it('reads the period, converts to A$ and adds itself to All hosting', async () => {
    expect(await refreshRailwayCosts('test', new Date('2026-12-11T00:00:00Z'))).toBeNull()
    const sum = railwaySummary()!
    expect(sum.currency).toBe('AUD')
    expect(sum.soFar).toBe(18) // US$12 billed × 1.5
    expect(sum.calibrated).toBe(true)
    expect(sum.projects.map((p) => p.name)).toEqual(['Club site', 'Other projects'])
    expect(sum.projectedBill).toBeGreaterThanOrEqual(30) // Pro includes US$20
    expect(sum.notes.join(' ')).toMatch(/estimate/)
    expect(hostingCosts().find((c) => c.name === 'Railway')?.soFar).toBe(18)
  })

  it('is off when the plugin is off', async () => {
    await refreshRailwayCosts('test', new Date('2026-12-11T00:00:00Z'))
    setPluginOn('railway', false)
    expect(hostingCosts().find((c) => c.name === 'Railway')).toBeUndefined()
  })
})

describe('who sees Railway rows', () => {
  it('owners, and people on the linked deployer project', async () => {
    await syncRailwayStatus()
    const row = listWatched().find((w) => w.managedBy === 'railway')!
    expect(watchedVisible({ role: 'owner', allSites: true, siteIds: [] }, row)).toBe(true)
    expect(watchedVisible({ role: 'viewer', allSites: false, siteIds: [] }, row)).toBe(false)
    saveSettings({ railwayProjects: JSON.stringify([{ id: 'p1', name: 'Club site', link: 7 }]) })
    expect(watchedVisible({ role: 'viewer', allSites: false, siteIds: [], projectIds: [7] }, row)).toBe(true)
    setPluginOn('railway', false)
    expect(watchedVisible({ role: 'owner', allSites: true, siteIds: [] }, row)).toBe(false)
  })
})

describe('an install from before environments could be picked', () => {
  it('keeps each service as the primary environment, so Monitoring keys stay', async () => {
    const { MIGRATIONS, resetDbForTests, db } = await import('@/lib/db')
    const Database = (await import('better-sqlite3')).default
    const path = await import('node:path')
    const at = MIGRATIONS.findIndex((m) => m.includes('railway_services_new'))
    expect(at).toBeGreaterThan(0)
    const dir = freshEnv()
    resetDbForTests()
    const old = new Database(path.join(dir, 'deployer.sqlite'))
    for (let i = 0; i < at; i++) old.exec(MIGRATIONS[i])
    old.pragma(`user_version = ${at}`)
    old.prepare("INSERT INTO railway_services (project_id, service_id, project_name, service_name, environment_id, environment_name, domain, deploy_status, alert_state, updated_at) VALUES ('p1', 's1', 'Club site', 'web', 'e1', 'production', 'club.example.com', 'SUCCESS', 'ok', '2026-12-07')").run()
    old.close()
    db()
    const [s] = listRailwayServices('p1')
    expect(s).toMatchObject({ environmentId: 'e1', primary: true, ephemeral: false, status: 'SUCCESS' })
    expect(watchKey(s)).toBe('p1/s1')
  })
})

describe('sites the Railway plugin took over before it only linked', () => {
  it('go back to being hand-added, with their labels and key', async () => {
    const { MIGRATIONS, resetDbForTests, db } = await import('@/lib/db')
    const Database = (await import('better-sqlite3')).default
    const path = await import('node:path')
    const at = MIGRATIONS.findIndex((m) => m.includes("UPDATE watched_sites SET managed_by = '', managed_key = ''"))
    expect(at).toBeGreaterThan(0)
    const dir = freshEnv()
    resetDbForTests()
    const old = new Database(path.join(dir, 'deployer.sqlite'))
    for (let i = 0; i < at; i++) old.exec(MIGRATIONS[i])
    old.pragma(`user_version = ${at}`)
    // Hand-added in November (labelled prod, with a key), taken over in December; and a row Railway made itself.
    old.prepare("INSERT INTO watched_sites (id, name, url, managed_by, managed_key, stats_key_enc, version, created_at) VALUES (1, 'web (avrosphere)', 'https://avrotech.au', 'railway', 'p1/s1', 'enc', '2.1.0', '2026-11-20T00:00:00.000Z')").run()
    old.prepare("INSERT INTO watched_sites (id, name, url, managed_by, managed_key, created_at) VALUES (2, 'api (Shop)', 'https://shop.example.com/', 'railway', 'p2/s2', '2026-12-08T03:20:00.000Z')").run()
    old.prepare("INSERT INTO monitor_labels (id, name, created_at) VALUES (1, 'prod', '2026-11-20')").run()
    old.prepare('INSERT INTO watched_site_labels (site_id, label_id) VALUES (1, 1)').run()
    old.prepare("INSERT INTO railway_snapshots (fetched_at, ok, data) VALUES ('2026-12-08T03:20:05.000Z', 1, '{}')").run()
    old.close()
    db()
    expect(getWatched(1)).toMatchObject({ name: 'avrotech.au', managedBy: '', managedKey: '', version: '2.1.0' })
    expect(getWatched(2)).toMatchObject({ name: 'api (Shop)', managedBy: 'railway' })
  })
})
