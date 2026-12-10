import { db, now } from './db'
import { randomPassword } from './crypto'
import { clubCount, getClub, getServer, hasAddress, isApp, isPostgres, isStorage, listClubs, memoryUsed, reservedMb, updateClub, type Club } from './clubs'
import { runner, type ServerRow } from './engine'
import { addressesOn, serverDomain, serviceDomains } from './addresses'
import { getProject, type Project } from './projects'
import { servicesOf, serviceText } from './services'
import { appSettingsText, registryText } from './apps/config'
import { storageLines } from './storage/service'
import { REDIRECT_DAYS, dropForwards, listForwards, pushForwards, setForward, tidyForwards } from './forwards'
import { backupsReady, runBackup, runRestore } from './backups/run'

// Moving a whole project (sites, apps, image services, PostgreSQL, S3 storage)
// to another server, keeping each service's name:
//
//   1. copy   (the project keeps running): each service with data is created on
//             the new server under the same name, backed up and restored there.
//             Avrosphere copies stay paused with their background jobs held.
//   2. switch (the only downtime): the old services are paused (databases made
//             read-only), backed up and restored once more (only new files go
//             across), then started on the new server with its addresses; apps
//             start there from the same image. Any failure before they all
//             answer puts the old services back. Then the old ones are retired
//             (stopped, data kept) and the old server keeps answering their old
//             addresses: <name>.<old domain> redirects for 30 days, custom
//             domains are passed on until their DNS points at the new server.
//   3. keep   for KEEP_DAYS: "Move back" is a move the other way that reuses the
//             old copies; "Clean up" (or the daily check after KEEP_DAYS)
//             removes them.
//
// Each phase is one "move" operation in the queue (ops.ts), run against the
// project's first service, so nothing else runs on the servers meanwhile.

export type MoveStatus = 'copying' | 'ready' | 'switching' | 'moved' | 'failed' | 'cancelled' | 'moved-back' | 'cleaned'
/** ready: switch as soon as the copy is ready; at: at switchAt; manual: when someone presses Switch. */
export type SwitchMode = 'ready' | 'at' | 'manual'
export type MovePhase = 'copy' | 'switch' | 'discard' | 'cleanup'
export type MovedService = { id: number; name: string; kind: string; reused?: boolean }

export type Move = {
  id: number; projectId: number; projectName: string; fromServerId: number; toServerId: number
  status: MoveStatus; switchMode: SwitchMode; switchAt: string | null; services: MovedService[]
  pausedMs: number | null; error: string; createdBy: string; createdAt: string
  copiedAt: string | null; switchedAt: string | null; keepUntil: string | null; finishedAt: string | null
  statusLabel: string
}

/** Old copies stay on the old server this long after a move (Move back works until then). */
export const KEEP_DAYS = 7

type Row = {
  id: number; project_id: number; from_server_id: number; to_server_id: number; status: string; switch_mode: string; switch_at: string | null
  services: string; paused_ms: number | null; error: string; created_by: string; created_at: string
  copied_at: string | null; switched_at: string | null; keep_until: string | null; finished_at: string | null
}

const LABELS: Record<MoveStatus, string> = {
  copying: 'copying while it keeps running', ready: 'copy ready, waiting for the switch', switching: 'switching (paused)',
  moved: 'moved', failed: 'stopped, nothing changed', cancelled: 'cancelled', 'moved-back': 'moved back', cleaned: 'moved, old copy removed',
}

function toMove(r: Row): Move {
  let services: MovedService[] = []
  try { services = JSON.parse(r.services) } catch { /* keep empty */ }
  const status = r.status as MoveStatus
  return {
    id: r.id, projectId: r.project_id, projectName: getProject(r.project_id)?.displayName ?? `project ${r.project_id}`,
    fromServerId: r.from_server_id, toServerId: r.to_server_id, status, switchMode: r.switch_mode as SwitchMode, switchAt: r.switch_at,
    services, pausedMs: r.paused_ms, error: r.error, createdBy: r.created_by, createdAt: r.created_at,
    copiedAt: r.copied_at, switchedAt: r.switched_at, keepUntil: r.keep_until, finishedAt: r.finished_at, statusLabel: LABELS[status] ?? status,
  }
}

export function getMove(id: number): Move | null {
  const r = db().prepare('SELECT * FROM moves WHERE id = ?').get(id) as Row | undefined
  return r ? toMove(r) : null
}
export function listMoves(projectId: number, limit = 10): Move[] {
  return (db().prepare('SELECT * FROM moves WHERE project_id = ? ORDER BY id DESC LIMIT ?').all(projectId, limit) as Row[]).map(toMove)
}
/** Moves still under way (copying, waiting for the switch, switching). */
export function activeMoves(): Move[] {
  return (db().prepare("SELECT * FROM moves WHERE status IN ('copying', 'ready', 'switching') ORDER BY id").all() as Row[]).map(toMove)
}
export const isActive = (m: Pick<Move, 'status'>) => m.status === 'copying' || m.status === 'ready' || m.status === 'switching'
export function activeMoveOf(projectId: number): Move | null {
  return activeMoves().find((m) => m.projectId === projectId) ?? null
}
/** The project's last finished move whose old copies are still kept (Move back / Clean up). */
export function keptMoveOf(projectId: number): Move | null {
  const r = db().prepare("SELECT * FROM moves WHERE project_id = ? AND status = 'moved' ORDER BY id DESC LIMIT 1").get(projectId) as Row | undefined
  return r ? toMove(r) : null
}
/** A service whose project is copying or switching can't take other changes meanwhile. */
export function serviceMoving(club: Pick<Club, 'projectId'>): boolean {
  if (!club.projectId) return false
  return !!db().prepare("SELECT 1 FROM moves WHERE project_id = ? AND status IN ('copying', 'switching') LIMIT 1").get(club.projectId)
}

function updateMove(id: number, patch: Partial<{ status: MoveStatus; services: MovedService[]; pausedMs: number; error: string; copiedAt: string; switchedAt: string; keepUntil: string | null; finishedAt: string; switchMode: SwitchMode; switchAt: string | null }>) {
  const cols: Record<string, string> = { status: 'status', services: 'services', pausedMs: 'paused_ms', error: 'error', copiedAt: 'copied_at', switchedAt: 'switched_at', keepUntil: 'keep_until', finishedAt: 'finished_at', switchMode: 'switch_mode', switchAt: 'switch_at' }
  const sets: string[] = []; const vals: unknown[] = []
  for (const [k, v] of Object.entries(patch)) {
    if (!(k in cols)) continue
    sets.push(`${cols[k]} = ?`); vals.push(k === 'services' ? JSON.stringify(v) : v)
  }
  if (sets.length) db().prepare(`UPDATE moves SET ${sets.join(', ')} WHERE id = ?`).run(...vals, id)
}

// ── Checks ───────────────────────────────────────────────────────────────────
/** Databases and storage first (apps link to them), then sites, then apps. */
const ORDER = (c: Club) => (isPostgres(c) ? 0 : isStorage(c) ? 1 : isApp(c) ? 3 : 2)
export const inMoveOrder = (cs: Club[]) => [...cs].sort((a, b) => ORDER(a) - ORDER(b) || a.name.localeCompare(b.name))
const hasData = (c: Club) => !isApp(c)

/** What a project needs on another server: memory and site places. */
export function projectNeeds(projectId: number): { memoryMb: number; places: number; sites: boolean } {
  const services = servicesOf(projectId)
  return {
    memoryMb: services.reduce((t, c) => t + c.memoryMb, 0),
    places: services.filter((c) => !isPostgres(c) && !isStorage(c)).length,
    sites: services.some((c) => !isApp(c) && !isPostgres(c) && !isStorage(c)),
  }
}

/** Why the project can't go to that server now, or null. */
export function moveProblem(project: Project, to: ServerRow | null): string | null {
  if (!to) return 'Pick a server.'
  const from = getServer(project.serverId)
  if (!from) return "The project's server no longer exists."
  if (to.id === from.id) return `${project.displayName} is already on ${to.name}.`
  if (activeMoveOf(project.id)) return 'This project is already moving.'
  const services = servicesOf(project.id)
  if (!services.length) return 'The project has no services to move.'
  const stuck = services.find((c) => c.status !== 'running' && c.status !== 'paused')
  if (stuck) return `${stuck.displayName || stuck.name} is ${stuck.status}. Fix or remove it first.`
  if (services.some(hasData) && !backupsReady()) return 'Moving copies data through the backup bucket: set up backups (Backups page) first.'
  if (serverDomain(to) === serverDomain(from)) return `${to.name} and ${from.name} share ${serverDomain(to)}. Give ${to.name} its own domain (Servers → Edit, for example 2.${serverDomain(from)}) and its DNS record first.`
  if (services.some((c) => c.customDomains.length) && !to.public_ip) return `${to.name} has no public IP saved (Servers → Edit), so custom domains can't be passed to it.`
  const needs = projectNeeds(project.id)
  if (needs.sites && to.purpose === 'apps') return `${to.name} is for apps only; this project has a site.`
  if (needs.places && clubCount(to.id) + needs.places > to.max_clubs) return `${to.name} has ${Math.max(0, to.max_clubs - clubCount(to.id))} site places left and this project needs ${needs.places}.`
  const total = to.memory_mb ?? 0
  if (total > 0) {
    const free = total - reservedMb(to) - memoryUsed(to.id)
    if (needs.memoryMb > free) return `${to.name} has ${Math.max(0, free)} MB of memory left for services, and this project needs ${needs.memoryMb} MB.`
  }
  return null
}

/** Servers the project could move to, each with the reason it can't (null = it can). */
export function moveTargets(project: Project, servers: ServerRow[]): { server: ServerRow; problem: string | null }[] {
  return servers.filter((s) => s.id !== project.serverId).map((s) => ({ server: s, problem: moveProblem(project, s) }))
}

// ── Starting, switching, undoing ─────────────────────────────────────────────
export function insertMove(m: { projectId: number; fromServerId: number; toServerId: number; switchMode: SwitchMode; switchAt?: string | null; createdBy: string }): Move {
  const info = db().prepare('INSERT INTO moves (project_id, from_server_id, to_server_id, status, switch_mode, switch_at, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(m.projectId, m.fromServerId, m.toServerId, 'copying', m.switchMode, m.switchAt ?? null, m.createdBy, now())
  return getMove(Number(info.lastInsertRowid))!
}

/** The service the move's operations are filed under (the project's first). */
export function leadService(projectId: number): Club | null {
  return inMoveOrder(servicesOf(projectId))[0] ?? null
}

// ── Running a phase (called by the operations queue) ─────────────────────────
type Out = (chunk: string) => void
type Ctx = { move: Move; from: ServerRow; to: ServerRow; by: string; out: Out; say: (s: string) => void }

async function must(server: ServerRow, args: string[], stdin: string | undefined, out: Out, what: string) {
  const r = await runner()(server, args, stdin, out)
  if (r.code !== 0) throw new Error(`${what} failed on ${server.name} (see the output above).`)
  return r
}

/** Names of the services on a server, with their state (clubctl status). */
async function onServer(server: ServerRow, out: Out): Promise<Map<string, string>> {
  const r = await runner()(server, ['status'], undefined, () => undefined)
  if (r.code !== 0) { out(r.output); throw new Error(`Couldn't list the services on ${server.name}.`) }
  const m = new Map<string, string>()
  for (const line of r.output.split('\n')) {
    if (!line.startsWith('{')) continue
    try { const j = JSON.parse(line) as { name: string; state: string }; m.set(j.name, j.state) } catch { /* not JSON */ }
  }
  return m
}

/** Both servers have the clubctl a move needs. */
async function checkServers(c: Ctx) {
  for (const s of [c.from, c.to]) {
    const r = await runner()(s, ['features'], undefined, () => undefined)
    if (r.code !== 0 || !/restore-move/.test(r.output) || !/forwards/.test(r.output)) {
      throw new Error(`${s.name} has an older clubctl that can't move projects. Re-run the "Set up a VM" workflow for it, then try again.`)
    }
  }
}

/** The service as it will be on the new server. */
const there = (club: Club, to: ServerRow): Club => ({ ...club, serverId: to.id })
/** Only <name>.<new server's domain> while copying: custom domains still point at the old server. */
const copyAddress = (club: Club, to: ServerRow) => (hasAddress(club) ? `${club.name}.${serverDomain(to)}` : '-')

/** Makes the service on the new server (or wakes an old copy left there by an earlier move). Returns whether it was reused. */
async function ensureCopy(c: Ctx, club: Club, existing: Map<string, string>): Promise<boolean> {
  const { to, out } = c
  const at = there(club, to)
  const state = existing.get(club.name)
  if (state) {
    c.say(`${club.name}: using the copy already on ${to.name} (left by an earlier move)`)
    // Databases and storage must run to take a restore.
    if ((isPostgres(club) || isStorage(club)) && state !== 'running') await must(to, ['resume', club.name], undefined, out, `Starting ${club.name}`)
    return true
  }
  c.say(`${club.name}: making it on ${to.name}`)
  if (isPostgres(club)) {
    await must(to, ['db-create', club.name, club.image], `CLUBCTL_MEMORY_MB=${club.memoryMb}\n` + serviceText(at), out, `Creating ${club.name}`)
  } else if (isStorage(club)) {
    await must(to, ['s3-create', club.name, club.image, copyAddress(club, to)], storageLines(at) + serviceText(at), out, `Creating ${club.name}`)
  } else {
    // A plugin's kind (Avrosphere): its own create step, with a throwaway first admin (the restore replaces every user).
    const { serviceKind } = await import('@/plugins/server')
    const steps = serviceKind(club.kind)
    if (!steps) throw new Error(`${club.name} is a ${club.kind} service, and the plugin for it is missing.`)
    const before = getClub(club.id)
    const ok = await steps.runOp('create', { club: at, server: to, payload: { adminEmail: club.ownerEmail || c.by, adminPassword: randomPassword(20) }, createdBy: c.by, domains: copyAddress(club, to), run: runner(), out })
    // The create step marks the service running; it still runs (or is paused) on the old server.
    if (before) updateClub(club.id, { status: before.status })
    if (!ok) throw new Error(`Creating ${club.name} on ${to.name} failed (see the output above).`)
    // It waits, paused, until the switch: visitors keep using the old server.
    await must(to, ['pause', club.name], undefined, out, `Pausing the copy of ${club.name}`)
  }
  return false
}

/** Backs the service up on the old server and puts that backup on its copy. */
async function copyData(c: Ctx, club: Club) {
  const fresh = getClub(club.id) ?? club
  const backup = await runBackup(fresh, 'move', c.by, c.out, `Moving to ${c.to.name}`)
  await runRestore(there(fresh, c.to), backup, { move: true, by: c.by }, c.out)
}

async function phaseCopy(c: Ctx) {
  await checkServers(c)
  const project = getProject(c.move.projectId)!
  const existing = await onServer(c.to, c.out)
  const services: MovedService[] = []
  for (const club of inMoveOrder(servicesOf(project.id))) {
    if (!hasData(club)) { services.push({ id: club.id, name: club.name, kind: club.kind }); continue } // apps start at the switch
    c.say(`── ${club.displayName || club.name}`)
    const reused = await ensureCopy(c, club, existing)
    services.push({ id: club.id, name: club.name, kind: club.kind, reused })
    updateMove(c.move.id, { services })
    await copyData(c, club)
  }
  updateMove(c.move.id, { services, status: 'ready', copiedAt: now() })
  c.say(`The copy on ${c.to.name} is ready. ${project.displayName} still runs on ${c.from.name}.`)
}

/** The old services, as they were, back to work (a switch that didn't finish). */
async function putBack(c: Ctx, paused: Club[], readOnly: Club[]) {
  for (const db of readOnly) await runner()(c.from, ['db-readonly', db.name, 'off'], undefined, c.out).catch(() => undefined)
  for (const club of [...paused].reverse()) await runner()(c.from, ['resume', club.name], undefined, c.out).catch(() => undefined)
}

async function phaseSwitch(c: Ctx) {
  await checkServers(c)
  const project = getProject(c.move.projectId)!
  const services = inMoveOrder(servicesOf(project.id))
  const existing = await onServer(c.to, c.out)
  const moved: MovedService[] = [...c.move.services]
  // Anything added to the project since the copy is copied now, before the pause.
  for (const club of services) {
    if (moved.some((m) => m.id === club.id)) continue
    if (hasData(club)) {
      c.say(`── ${club.displayName || club.name} (new since the copy)`)
      const reused = await ensureCopy(c, club, existing)
      moved.push({ id: club.id, name: club.name, kind: club.kind, reused })
      await copyData(c, club)
    } else moved.push({ id: club.id, name: club.name, kind: club.kind })
  }
  updateMove(c.move.id, { services: moved })

  // 1. Pause: apps and sites stop, storage stops, databases stop taking writes.
  const started = Date.now()
  c.say(`Pausing ${project.displayName} on ${c.from.name}`)
  const paused: Club[] = []
  const readOnly: Club[] = []
  const wasRunning = new Set(services.filter((s) => s.status === 'running').map((s) => s.id))
  try {
    for (const club of [...services].reverse()) {
      if (!wasRunning.has(club.id)) continue
      if (isPostgres(club)) { await must(c.from, ['db-readonly', club.name, 'on'], undefined, c.out, `Stopping writes to ${club.name}`); readOnly.push(club) }
      else { await must(c.from, ['pause', club.name], undefined, c.out, `Pausing ${club.name}`); paused.push(club) }
    }
  } catch (err) {
    await putBack(c, paused, readOnly)
    throw err
  }

  // 2. Top up: one more backup and restore (only new files travel), then start everything on the new server.
  const oldServerOf = new Map(services.map((s) => [s.id, s.serverId]))
  const created: Club[] = []
  try {
    for (const club of services) {
      if (!hasData(club)) continue
      c.say(`── ${club.displayName || club.name}: last changes`)
      await copyData(c, club)
    }
    // The new server stops passing on any address it now serves itself (a move back).
    const coming = services.flatMap((s) => addressesOn(s, c.to))
    if (dropForwards(c.to.id, coming)) await pushForwards(c.to, c.out)
    // From here the services belong to the new server (their addresses follow it).
    db().prepare('UPDATE projects SET server_id = ? WHERE id = ?').run(c.to.id, project.id)
    for (const club of services) updateClub(club.id, { serverId: c.to.id })
    for (const club of services) {
      const fresh = getClub(club.id)!
      const domains = serviceDomains(fresh).join(',')
      if (isPostgres(fresh)) continue
      if (isStorage(fresh)) {
        await must(c.to, ['configure', fresh.name, domains || '-'], storageLines(fresh) + serviceText(fresh), c.out, `Giving ${fresh.name} its addresses`)
        if (!wasRunning.has(fresh.id)) await must(c.to, ['pause', fresh.name], undefined, c.out, `Pausing ${fresh.name}`)
        continue
      }
      if (isApp(fresh)) {
        if (existing.has(fresh.name)) await must(c.to, ['remove', fresh.name], undefined, c.out, `Removing the old copy of ${fresh.name}`)
        c.say(`${fresh.name}: starting ${fresh.image} on ${c.to.name}`)
        await must(c.to, ['app-create', fresh.name, fresh.image, domains || '-'], appSettingsText(fresh) + serviceText(fresh) + registryText(fresh), c.out, `Starting ${fresh.name}`)
        created.push(fresh)
        if (!wasRunning.has(fresh.id)) await must(c.to, ['pause', fresh.name], undefined, c.out, `Pausing ${fresh.name}`)
        continue
      }
      const { serviceKind } = await import('@/plugins/server')
      const ok = await serviceKind(fresh.kind)?.runOp('configure', { club: fresh, server: c.to, payload: {}, createdBy: c.by, domains, run: runner(), out: c.out })
      if (!ok) throw new Error(`Giving ${fresh.name} its addresses on ${c.to.name} failed (see the output above).`)
      if (wasRunning.has(fresh.id)) {
        await must(c.to, ['resume', fresh.name], undefined, c.out, `Starting ${fresh.name}`)
        await must(c.to, ['jobs-resume', fresh.name], undefined, c.out, `Letting ${fresh.name}'s background jobs run`)
      }
    }
  } catch (err) {
    c.say('!! The switch did not finish: putting everything back on the old server')
    for (const club of services) updateClub(club.id, { serverId: oldServerOf.get(club.id) ?? c.from.id })
    db().prepare('UPDATE projects SET server_id = ? WHERE id = ?').run(c.from.id, project.id)
    for (const club of services) {
      if (isPostgres(club)) continue
      if (created.some((x) => x.id === club.id)) { await runner()(c.to, ['remove', club.name], undefined, c.out).catch(() => undefined); continue }
      if (!isApp(club)) await runner()(c.to, ['pause', club.name], undefined, c.out).catch(() => undefined)
    }
    await putBack(c, paused, readOnly)
    throw err
  }

  // 3. The old services stop for good there, and the old server passes their old addresses on.
  const pausedMs = Date.now() - started
  for (const club of services) {
    const r = await runner()(c.from, ['retire', club.name], undefined, c.out)
    if (r.code !== 0) c.say(`!! Couldn't stop the old ${club.name} on ${c.from.name}; its old addresses may show the paused page until it is cleaned up.`)
  }
  const until = new Date(Date.now() + REDIRECT_DAYS * 86_400_000).toISOString()
  for (const club of services) {
    if (!hasAddress(club)) continue
    const fresh = getClub(club.id)!
    const newAddresses = serviceDomains(fresh)
    if (!newAddresses.length) continue
    for (const host of addressesOn(club, c.from)) {
      // Custom domains keep their name: the old server passes them on until their DNS changes.
      if (club.customDomains.includes(host)) setForward({ serverId: c.from.id, host, kind: 'proxy', target: c.to.public_ip, clubId: club.id, moveId: c.move.id })
      else if (!newAddresses.includes(host)) setForward({ serverId: c.from.id, host, kind: 'redirect', target: newAddresses.find((h) => !club.customDomains.includes(h)) ?? newAddresses[0], clubId: club.id, moveId: c.move.id, expiresAt: until })
    }
  }
  if (listForwards(c.from.id).length) {
    if (!(await pushForwards(c.from, c.out))) c.say(`!! ${c.from.name} refused the list of old addresses; they don't answer until that is fixed.`)
  }
  // A move back: the move it undoes keeps no old copies any more (they are the live services again).
  db().prepare("UPDATE moves SET status = 'moved-back', keep_until = NULL WHERE project_id = ? AND status = 'moved' AND id <> ?").run(project.id, c.move.id)
  updateMove(c.move.id, { status: 'moved', switchedAt: now(), pausedMs, keepUntil: new Date(Date.now() + KEEP_DAYS * 86_400_000).toISOString(), services: moved })
  try { (await import('./monitor')).syncDeployerSites() } catch { /* monitoring catches up on its own */ }
  c.say(`Moved ${project.displayName} to ${c.to.name}. Visitors were paused for ${Math.round(pausedMs / 1000)} s.`)
}

/** Removes the copy made on the new server by a move that won't switch (cancelled or failed). Copies left by an earlier move are only stopped again. */
async function phaseDiscard(c: Ctx) {
  for (const s of [...c.move.services].reverse()) {
    const club = getClub(s.id)
    if (club && club.serverId === c.to.id) continue // it lives there: never touch it
    if (s.reused) await runner()(c.to, ['retire', s.name], undefined, c.out)
    else await runner()(c.to, ['remove', s.name], undefined, c.out)
  }
  updateMove(c.move.id, { status: 'cancelled', finishedAt: now() })
  c.say(`Removed the copy on ${c.to.name}.`)
}

/** Removes the old copies a finished move left on the old server. */
async function phaseCleanup(c: Ctx) {
  for (const s of [...c.move.services].reverse()) {
    const club = getClub(s.id)
    if (club && club.serverId === c.from.id) continue // it lives there again: never touch it
    const r = await runner()(c.from, ['remove', s.name], undefined, c.out)
    if (r.code !== 0 && !/no such club/.test(r.output)) throw new Error(`Removing the old ${s.name} on ${c.from.name} failed (see the output above).`)
  }
  updateMove(c.move.id, { status: 'cleaned', keepUntil: null, finishedAt: now() })
  c.say(`Removed the old copies on ${c.from.name}.`)
}

/** Runs one phase of a move. Returns false when it failed (the move says why). */
export async function runMovePhase(moveId: number, phase: MovePhase, by: string, out: Out): Promise<boolean> {
  const move = getMove(moveId)
  if (!move) { out('That move no longer exists.\n'); return false }
  const from = getServer(move.fromServerId)
  const to = getServer(move.toServerId)
  if (!from || !to) { out('One of the two servers no longer exists.\n'); return false }
  const ctx: Ctx = { move, from, to, by, out, say: (s: string) => out(`==> ${s}\n`) }
  try {
    if (phase === 'copy') {
      if (move.status !== 'copying') { out(`This move is ${move.statusLabel}.\n`); return false }
      await phaseCopy(ctx)
      const now2 = getMove(moveId)!
      if (now2.switchMode === 'ready') { const { queueMovePhase } = await import('./ops'); queueMovePhase(now2, 'switch', by) }
      return true
    }
    if (phase === 'switch') {
      if (move.status !== 'ready') { out(`This move is ${move.statusLabel}.\n`); return false }
      updateMove(moveId, { status: 'switching' })
      ctx.move = getMove(moveId)!
      await phaseSwitch(ctx)
      return true
    }
    if (phase === 'discard') { await phaseDiscard(ctx); return true }
    if (phase === 'cleanup') {
      if (move.status !== 'moved') { out(`This move is ${move.statusLabel}; there is nothing to clean up.\n`); return false }
      await phaseCleanup(ctx); return true
    }
    out(`Unknown step ${phase}.\n`)
    return false
  } catch (err) {
    out(`!! ${(err as Error).message}\n`)
    if (phase === 'copy' || phase === 'switch') updateMove(moveId, { status: 'failed', error: (err as Error).message, finishedAt: now() })
    else updateMove(moveId, { error: (err as Error).message })
    return false
  }
}

// ── Timers ───────────────────────────────────────────────────────────────────
/** Every minute: switches that are due. Hourly: old copies past their keep date, and the forwarded addresses. */
export async function moveTick(at = new Date()) {
  const { queueMovePhase, hasQueuedMove } = await import('./ops')
  for (const m of activeMoves()) {
    if (m.status === 'ready' && m.switchMode === 'at' && m.switchAt && m.switchAt <= at.toISOString() && !hasQueuedMove(m.id)) queueMovePhase(m, 'switch', 'schedule')
  }
  for (const r of db().prepare("SELECT * FROM moves WHERE status = 'moved' AND keep_until IS NOT NULL AND keep_until <= ?").all(at.toISOString()) as Row[]) {
    const m = toMove(r)
    if (!hasQueuedMove(m.id)) queueMovePhase(m, 'cleanup', 'schedule')
  }
}

export function startMoveTimers() {
  const g = globalThis as unknown as { __moveTimer?: NodeJS.Timeout; __forwardTimer?: NodeJS.Timeout }
  if (g.__moveTimer || process.env.DEPLOYER_MOVES === 'off') return
  g.__moveTimer = setInterval(() => { moveTick().catch((e) => console.error('[deployer] moves:', (e as Error).message)) }, 60_000)
  g.__forwardTimer = setInterval(() => { tidyForwards().catch((e) => console.error('[deployer] forwards:', (e as Error).message)) }, 6 * 3_600_000)
}

/** Services on a server that the deployer still lists there, for the Servers page. */
export const servicesOn = (serverId: number) => listClubs().filter((c) => c.serverId === serverId)

/** After a restart: a move whose phase was cut short stops (its operation was marked failed). */
export function recoverInterruptedMoves() {
  const rows = db().prepare("SELECT * FROM moves WHERE status IN ('copying', 'switching')").all() as Row[]
  for (const r of rows) {
    const queued = db().prepare("SELECT 1 FROM operations WHERE batch = ? AND status = 'queued' LIMIT 1").get(`move-${r.id}`)
    if (queued) continue
    const msg = r.status === 'switching'
      ? 'The deployer restarted during the switch. Check which server each service runs on (Servers page) before trying again.'
      : 'The deployer restarted while copying. Start the move again; the copy made so far is reused.'
    db().prepare("UPDATE moves SET status = 'failed', error = ?, finished_at = ? WHERE id = ?").run(msg, now(), r.id)
  }
}

/** A datetime-local value ("2026-12-05T22:30") read in a time zone, as an ISO time; '' when it isn't one. */
export function zonedToUtc(local: string, timeZone: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(local)
  if (!m) return ''
  const wall = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])
  const offsetAt = (t: number) => {
    let parts: Intl.DateTimeFormatPart[]
    try { parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(t)) }
    catch { return 0 }
    const v = (k: string) => Number(parts.find((p) => p.type === k)?.value)
    return Date.UTC(v('year'), v('month') - 1, v('day'), v('hour'), v('minute')) - t
  }
  // Two passes settle daylight-saving changes.
  let t = wall - offsetAt(wall)
  t = wall - offsetAt(t)
  return new Date(t).toISOString()
}
