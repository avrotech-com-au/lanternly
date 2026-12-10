import dns from 'node:dns/promises'
import { db, now } from './db'
import { getServer, listServers } from './clubs'
import { runner, type ServerRow } from './engine'

// Addresses a server keeps answering for services that moved to another server
// (lib/moves.ts). DNS for them still points at the old server:
//   redirect: <name>.<old server domain> → https://<new address> (same path), for 30 days.
//   proxy:    a custom domain is passed to the new server (HTTPS checked there,
//             certificate requests let through) until its DNS points at the new
//             server; checked daily, then dropped.
// The server gets its whole list each time (clubctl forwards), so the list here
// is the truth.

export type ForwardKind = 'redirect' | 'proxy'
export type Forward = {
  id: number; serverId: number; host: string; kind: ForwardKind; target: string
  clubId: number | null; moveId: number | null; expiresAt: string | null; checkedAt: string | null; createdAt: string
}
type Row = { id: number; server_id: number; host: string; kind: string; target: string; club_id: number | null; move_id: number | null; expires_at: string | null; checked_at: string | null; created_at: string }
const toForward = (r: Row): Forward => ({
  id: r.id, serverId: r.server_id, host: r.host, kind: r.kind as ForwardKind, target: r.target, clubId: r.club_id, moveId: r.move_id,
  expiresAt: r.expires_at, checkedAt: r.checked_at, createdAt: r.created_at,
})

/** Redirects of old addresses last this long after a move. */
export const REDIRECT_DAYS = 30

export function listForwards(serverId?: number): Forward[] {
  const rows = serverId
    ? db().prepare('SELECT * FROM forwards WHERE server_id = ? ORDER BY host').all(serverId)
    : db().prepare('SELECT * FROM forwards ORDER BY server_id, host').all()
  return (rows as Row[]).map(toForward)
}

/** Adds (or replaces) what a server does with one address. */
export function setForward(f: { serverId: number; host: string; kind: ForwardKind; target: string; clubId?: number | null; moveId?: number | null; expiresAt?: string | null }) {
  db().prepare(`INSERT INTO forwards (server_id, host, kind, target, club_id, move_id, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (server_id, host) DO UPDATE SET kind = excluded.kind, target = excluded.target, club_id = excluded.club_id, move_id = excluded.move_id, expires_at = excluded.expires_at, checked_at = NULL`)
    .run(f.serverId, f.host, f.kind, f.target, f.clubId ?? null, f.moveId ?? null, f.expiresAt ?? null, now())
}

/** Stops a server answering these addresses for someone else (it serves them itself again, or nobody needs them). */
export function dropForwards(serverId: number, hosts: string[]): number {
  let n = 0
  for (const h of hosts) n += db().prepare('DELETE FROM forwards WHERE server_id = ? AND host = ?').run(serverId, h).changes
  return n
}

/** The lines clubctl forwards reads: "redirect HOST TARGET" or "proxy HOST IP". */
export function forwardLines(serverId: number): string {
  return listForwards(serverId).map((f) => `${f.kind} ${f.host} ${f.target}\n`).join('')
}

/** Sends a server its whole list. Returns false (with the reason in out) when the server refused. */
export async function pushForwards(server: ServerRow, out: (chunk: string) => void = () => undefined): Promise<boolean> {
  const result = await runner()(server, ['forwards'], forwardLines(server.id), out)
  if (result.code !== 0 && /unknown command/.test(result.output)) {
    out(`!! ${server.name} has an older clubctl without forwards. Re-run the "Set up a VM" workflow for it.\n`)
  }
  return result.code === 0
}

async function resolves(host: string): Promise<string[]> {
  try {
    return await Promise.race([dns.resolve4(host), new Promise<string[]>((_, reject) => setTimeout(() => reject(new Error('timeout')), 5000))])
  } catch {
    return []
  }
}

/**
 * Daily: drops redirects past their date and custom domains whose DNS now points
 * at the server the service moved to, then sends each changed server its list.
 */
export async function tidyForwards(at = new Date(), lookup: (host: string) => Promise<string[]> = resolves): Promise<{ dropped: number }> {
  const changed = new Set<number>()
  let dropped = 0
  for (const f of listForwards()) {
    if (f.kind === 'redirect' && f.expiresAt && f.expiresAt <= at.toISOString()) {
      db().prepare('DELETE FROM forwards WHERE id = ?').run(f.id); changed.add(f.serverId); dropped++; continue
    }
    if (f.kind === 'proxy') {
      const ips = await lookup(f.host)
      if (ips.length && ips.includes(f.target) && !ips.includes(getServer(f.serverId)?.public_ip ?? '-')) {
        db().prepare('DELETE FROM forwards WHERE id = ?').run(f.id); changed.add(f.serverId); dropped++; continue
      }
      db().prepare('UPDATE forwards SET checked_at = ? WHERE id = ?').run(at.toISOString(), f.id)
    }
  }
  for (const id of changed) {
    const server = listServers().find((s) => s.id === id)
    if (server) await pushForwards(server).catch(() => false)
  }
  return { dropped }
}

/** Custom domains still passed on by another server: the service's owner still has to change their DNS. */
export function waitingDomains(clubId: number): Forward[] {
  return (db().prepare("SELECT * FROM forwards WHERE club_id = ? AND kind = 'proxy' ORDER BY host").all(clubId) as Row[]).map(toForward)
}
