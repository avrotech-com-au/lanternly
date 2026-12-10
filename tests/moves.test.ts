import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '@/lib/db'
import { deleteServer, getClub, getServer, insertClub, saveServer, type Club } from '@/lib/clubs'
import { fakeCalls, fakeClubOn, fakeClubs, fakeFailures, fakeForwards } from '@/lib/engine'
import { hasPendingOperation, listOperations, queueMovePhase, queueRestart, whenIdle } from '@/lib/ops'
import { addressesOn, serverDomain, serviceDomains } from '@/lib/addresses'
import { listForwards, tidyForwards } from '@/lib/forwards'
import { createProjectRow, getProject } from '@/lib/projects'
import { createDatabase } from '@/lib/postgres/service'
import { createStorage } from '@/lib/storage/service'
import { LocalStore, setBackupStoreForTests } from '@/lib/backups/store'
import { getMove, insertMove, keptMoveOf, moveProblem, moveTick, zonedToUtc } from '@/lib/moves'
import { saveSettings } from '@/lib/settings'
import { freshEnv } from './setup'

let s1 = 0
let s2 = 0
const server = (name: string, ip: string, domain = '') =>
  saveServer({ name, host: ip, port: 22, username: 'deployer', hostKey: 'ssh-ed25519 AAAAtest', publicIp: ip, maxClubs: 5, acceptsNew: true, domain })

/** A project on S1 with a site (custom domain), a database, storage on the web and an app. */
async function project() {
  const projectId = createProjectRow({ name: 'rotten', displayName: 'Rotten', serverId: s1 })
  const site = insertClub({
    name: 'rotten', displayName: 'Rotten', serverId: s1, status: 'running', image: 'img:1', modules: [], customDomains: ['rotten.com.au'], secrets: {}, extraEnv: '',
    timezone: 'Australia/Sydney', memoryMb: 700, ownerEmail: 'o@example.com', ownerName: 'O', notes: '', projectId,
  })
  fakeClubs().set('rotten', { state: 'running', image: 'img:1', domains: 'rotten.com.au,rotten.avro.site', db: Buffer.from('site data v1'), files: new Map([['media/a.jpg', Buffer.from('A')]]), secrets: { PAYLOAD_SECRET: 'abc123' }, serverId: s1 })
  const p = getProject(projectId)!
  const dbMade = createDatabase(p, { name: 'rotten-db' }, 'a@x'); if ('error' in dbMade) throw new Error(dbMade.error)
  const s3Made = createStorage(p, { name: 'rotten-files', web: true }, 'a@x'); if ('error' in s3Made) throw new Error(s3Made.error)
  await whenIdle()
  const app = insertClub({
    name: 'rotten-api', displayName: 'API', serverId: s1, status: 'running', image: 'ghcr.io/x/api:1', modules: [], customDomains: [], secrets: {}, extraEnv: '',
    timezone: 'Australia/Sydney', memoryMb: 256, ownerEmail: '', ownerName: '', notes: '', kind: 'app', appRepo: 'o/r', appBranch: 'main', appPort: 3000, appHealthPath: '/', projectId,
  })
  fakeClubs().set('rotten-api', { kind: 'app', state: 'running', image: 'ghcr.io/x/api:1', domains: 'rotten-api.avro.site', serverId: s1 })
  for (const n of ['rotten-db', 'rotten-files']) fakeClubs().get(n)!.serverId = s1
  return { projectId, site, app, dbId: dbMade.club.id, s3Id: s3Made.club.id }
}

beforeEach(() => {
  const dir = freshEnv()
  fakeClubs().clear(); fakeFailures().clear(); fakeCalls().length = 0; fakeForwards().clear()
  ;(globalThis as unknown as { __fakeOther?: Map<string, unknown> }).__fakeOther?.clear()
  setBackupStoreForTests(new LocalStore(path.join(dir, 'bucket')))
  saveSettings({ baseDomain: 'avro.site', defaultImage: 'img:1' })
  s1 = server('S1', '10.0.0.1')
  s2 = server('S2', '10.0.0.2', '2.avro.site')
})

describe('addresses per server', () => {
  it('uses the server domain, and keeps the old name only when asked', () => {
    const a = { name: 'shop', kind: 'avrosphere', customDomains: ['shop.com'], serverId: s2 } as unknown as Club
    expect(serverDomain(getServer(s1))).toBe('avro.site')
    expect(serverDomain(getServer(s2))).toBe('2.avro.site')
    expect(serviceDomains(a)).toEqual(['shop.com', 'shop.2.avro.site'])
    saveServer({ ...{ id: s2, name: 'S2', host: '10.0.0.2', port: 22, username: 'deployer', hostKey: 'k', publicIp: '10.0.0.2', maxClubs: 5, acceptsNew: true }, domain: '2.avro.site', baseAlias: true })
    expect(serviceDomains(a)).toEqual(['shop.com', 'shop.2.avro.site', 'shop.avro.site'])
    expect(addressesOn(a, getServer(s1)!)).toEqual(['shop.com', 'shop.avro.site'])
  })

  it('reads a switch time in the club time zone', () => {
    expect(zonedToUtc('2026-12-05T22:30', 'Australia/Melbourne')).toBe('2026-12-05T11:30:00.000Z') // AEDT
    expect(zonedToUtc('2026-06-05T22:30', 'Australia/Melbourne')).toBe('2026-06-05T12:30:00.000Z') // AEST
    expect(zonedToUtc('nope', 'UTC')).toBe('')
  })
})

describe('restarts after a server change', () => {
  it('queues behind a running change, so a quick change back is never lost', async () => {
    const { site } = await project()
    // Something is already running for the site (say the restart from a first save).
    db().prepare("INSERT INTO operations (club_id, club_name, kind, status, batch, payload_enc, created_by, created_at) VALUES (?, ?, 'backup', 'running', '', '', 'a@x', ?)").run(site.id, site.name, new Date().toISOString())
    expect(hasPendingOperation(site.id)).toBe(true)
    db().prepare("UPDATE servers SET domain = '9.avro.site' WHERE id = ?").run(s1)
    expect(queueRestart(getClub(site.id)!, 'a@x')).toBe('queued')
    db().prepare("UPDATE servers SET domain = '' WHERE id = ?").run(s1)
    // The change back while that restart runs gets its own restart (before, it was skipped).
    expect(queueRestart(getClub(site.id)!, 'a@x')).toBe('queued')
    await whenIdle()
    expect(listOperations({ clubId: site.id }).filter((o) => o.kind === 'configure')).toHaveLength(2)
    expect(fakeClubs().get('rotten')!.domains).toBe(serviceDomains(getClub(site.id)!).join(','))
    expect(fakeClubs().get('rotten')!.domains).toContain('rotten.avro.site')
    expect(fakeClubs().get('rotten')!.domains).not.toContain('9.avro.site')
  })

  it('adds nothing when a restart is already waiting, since it reads the settings when it runs', async () => {
    const { site } = await project()
    db().prepare("INSERT INTO operations (club_id, club_name, kind, status, batch, payload_enc, created_by, created_at) VALUES (?, ?, 'configure', 'queued', '', '', 'a@x', ?)").run(site.id, site.name, new Date().toISOString())
    expect(queueRestart(getClub(site.id)!, 'a@x')).toBe('already')
  })
})

describe('moving a project', () => {
  it('refuses servers that share a domain, and checks room', async () => {
    const { projectId } = await project()
    const p = getProject(projectId)!
    const s3 = server('S3', '10.0.0.3')
    expect(moveProblem(p, getServer(s3))).toMatch(/share avro.site/)
    expect(moveProblem(p, getServer(s1))).toMatch(/already on S1/)
    expect(moveProblem(p, getServer(s2))).toBeNull()
    saveServer({ id: s2, name: 'S2', host: '10.0.0.2', port: 22, username: 'deployer', hostKey: 'k', publicIp: '10.0.0.2', maxClubs: 5, acceptsNew: true, memoryMb: 1024, domain: '2.avro.site' })
    expect(moveProblem(p, getServer(s2))).toMatch(/memory/)
  })


  it('stops with a clear message when a server has an old clubctl', async () => {
    const { projectId } = await project()
    fakeFailures().add('features')
    const move = insertMove({ projectId, fromServerId: s1, toServerId: s2, switchMode: 'manual', createdBy: 'a@x' })
    queueMovePhase(move, 'copy', 'a@x'); await whenIdle()
    expect(getMove(move.id)).toMatchObject({ status: 'failed' })
    expect(getMove(move.id)!.error).toMatch(/Set up a VM/)
    expect(db().prepare('SELECT COUNT(*) AS n FROM moves').get()).toEqual({ n: 1 })
  })
})
