import { db } from '@/lib/db'
import { getServer, listServers, hasAddress } from '@/lib/clubs'
import { serverDomain, serviceDomains } from '@/lib/addresses'
import { listForwards } from '@/lib/forwards'
import { KEEP_DAYS, activeMoveOf, keptMoveOf, listMoves, moveTargets, projectNeeds, type Move } from '@/lib/moves'
import type { Project } from '@/lib/projects'
import { servicesOf } from '@/lib/services'
import { REDIRECT_DAYS } from '@/lib/forwards'
import { cancelMoveAction, cleanUpMoveAction, moveBackAction, startMoveAction, switchMoveAction } from '@/app/admin/(console)/projects/moveActions'
import { ActionForm } from './ActionForm'
import { OperationLog } from './OperationLog'
import { Popup } from './Popup'
import { fmtTime } from './ui'
import { getSettings } from '@/lib/settings'

/** "Move to another server…" for the project's More menu. Owners only. */
export function MoveProjectMenu({ project }: { project: Project }) {
  const from = getServer(project.serverId)
  const targets = moveTargets(project, listServers())
  const usable = targets.filter((t) => !t.problem)
  const services = servicesOf(project.id)
  const needs = projectNeeds(project.id)
  const moving = activeMoveOf(project.id)
  const first = usable[0]?.server
  const named = services.filter(hasAddress)
  const tz = (getSettings().defaultTimezone || 'UTC').split('/').pop()!.replace(/_/g, ' ')
  return (
    <Popup menu label="Move to another server…" title={`Move ${project.displayName} to another server`} icon="servers"
      subtitle="Everything in the project moves together and keeps its name. It keeps running while it is copied; visitors see a short pause at the switch.">
      {moving ? <p className="muted">This project is already moving ({moving.statusLabel}). Its progress is on this page.</p>
        : targets.length === 0 ? <p className="muted">There is no other server yet. Add one on the Servers page first.</p>
        : usable.length === 0 ? (
          <>
            <p className="muted">No server can take it now:</p>
            <ul className="small" style={{ paddingLeft: 18 }}>{targets.map((t) => <li key={t.server.id}><strong>{t.server.name}</strong>: {t.problem}</li>)}</ul>
          </>
        ) : (
        <ActionForm action={startMoveAction} submit="Start copying" busy="Starting…">
          <input type="hidden" name="projectId" value={project.id} />
          <div className="field"><label htmlFor="mv-server">Move to</label>
            <select id="mv-server" name="serverId" defaultValue={first?.id}>
              {targets.map(({ server, problem }) => <option key={server.id} value={server.id} disabled={!!problem}>{server.name} ({serverDomain(server)}){problem ? ' – can’t take it' : ''}</option>)}
            </select>
            <div className="help">It needs {needs.memoryMb.toLocaleString('en')} MB of memory{needs.places ? ` and ${needs.places} site place${needs.places === 1 ? '' : 's'}` : ''}. Now on {from?.name ?? '?'}.</div>
          </div>
          {targets.filter((t) => t.problem).map((t) => <p key={t.server.id} className="help">{t.server.name}: {t.problem}</p>)}
          <p className="small" style={{ fontWeight: 600, margin: '10px 0 4px' }}>What moves</p>
          <ul className="small" style={{ margin: '0 0 10px', paddingLeft: 18 }}>
            {services.map((c) => <li key={c.id}>{c.displayName || c.name} <span className="muted">({c.kind === 'postgres' ? 'database' : c.kind === 'minio' ? 'storage' : c.kind === 'app' ? 'app, started from the same image' : 'site'})</span></li>)}
          </ul>
          {named.length > 0 && first && (
            <p className="help">New addresses: {named.slice(0, 3).map((c) => <span key={c.id} className="mono">{c.name}.{serverDomain(first)} </span>)}{named.length > 3 ? '…' : ''}.
              The old <span className="mono">*.{serverDomain(from)}</span> addresses redirect there for {REDIRECT_DAYS} days. Custom domains keep working: the old server passes them on until their DNS points at the new server.</p>
          )}
          <fieldset className="field" style={{ border: 0, padding: 0, margin: '0 0 14px' }}>
            <legend style={{ fontWeight: 600, fontSize: 13, marginBottom: 6 }}>When to switch</legend>
            <label className="module" style={{ marginBottom: 6 }}><input type="radio" name="switch" value="manual" defaultChecked /><span><strong>When I press Switch</strong><span className="muted small">The copy waits, ready, and stays up to date at the switch.</span></span></label>
            <label className="module" style={{ marginBottom: 6 }}><input type="radio" name="switch" value="ready" /><span><strong>As soon as the copy is ready</strong><span className="muted small">Usually a few minutes; longer for big sites.</span></span></label>
            <label className="module"><input type="radio" name="switch" value="at" /><span><strong>At a set time</strong><span className="muted small">For a quiet hour ({tz} time). <input type="datetime-local" name="switchAt" style={{ maxWidth: 220, marginTop: 4 }} /></span></span></label>
          </fieldset>
          <p className="help">The pause is usually 1 to 3 minutes. The old copy stays on {from?.name ?? 'the old server'}, stopped, for {KEEP_DAYS} days so you can move back.</p>
          <div className="field"><label htmlFor="mv-confirm">Type <span className="mono">{project.name}</span> to confirm</label><input id="mv-confirm" name="confirm" type="text" autoComplete="off" style={{ maxWidth: 260 }} /></div>
        </ActionForm>
      )}
    </Popup>
  )
}

const STEPS: { key: string; label: string }[] = [
  { key: 'copying', label: 'Copy while it runs' }, { key: 'ready', label: 'Ready to switch' }, { key: 'switching', label: 'Switch (short pause)' }, { key: 'moved', label: 'Moved' },
]

function latestOp(moveId: number) {
  return db().prepare('SELECT id, status, log FROM operations WHERE batch = ? ORDER BY id DESC LIMIT 1').get(`move-${moveId}`) as { id: number; status: string; log: string } | undefined
}

function Timeline({ move }: { move: Move }) {
  const at = STEPS.findIndex((s) => s.key === move.status)
  return (
    <ol className="small" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, listStyle: 'none', padding: 0, margin: '0 0 12px' }}>
      {STEPS.map((s, i) => <li key={s.key} style={{ fontWeight: i === at ? 700 : 400, opacity: i > at ? 0.55 : 1 }}>{i < at ? '✓' : i === at ? '●' : '○'} {s.label}</li>)}
    </ol>
  )
}

/** Progress of a move under way, or what the last one left behind (old addresses, Move back, Clean up). */
export function ProjectMoveCard({ project, owner }: { project: Project; owner: boolean }) {
  const active = activeMoveOf(project.id)
  const kept = active ? null : keptMoveOf(project.id)
  const last = !active && !kept ? listMoves(project.id, 1).find((m) => m.status === 'failed' && Date.now() - Date.parse(m.finishedAt ?? m.createdAt) < KEEP_DAYS * 86_400_000) : null
  const move = active ?? kept ?? last
  if (!move) return null
  const from = getServer(move.fromServerId)
  const to = getServer(move.toServerId)
  const op = latestOp(move.id)

  if (active) {
    return (
      <div className="card" style={{ marginTop: 16 }}>
        <h2>Moving to {to?.name ?? '?'}</h2>
        <Timeline move={active} />
        <p className="muted small" style={{ marginTop: 0 }}>
          {active.status === 'copying' && `Copying from ${from?.name ?? '?'}. Everything keeps running there meanwhile.`}
          {active.status === 'ready' && (active.switchMode === 'at' && active.switchAt ? `The copy is ready. It switches at ${fmtTime(active.switchAt)}.` : active.switchMode === 'ready' ? 'The copy is ready; the switch starts next.' : 'The copy is ready. Switch when it suits you: the last changes are copied during a short pause.')}
          {active.status === 'switching' && 'Paused for the switch. If anything fails, it goes back to the old server by itself.'}
        </p>
        {owner && (
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {active.status === 'ready' && (
              <ActionForm action={switchMoveAction} submit="Switch now" busy="Switching…"><input type="hidden" name="moveId" value={active.id} /></ActionForm>
            )}
            {active.status !== 'switching' && (
              <ActionForm action={cancelMoveAction} submit="Stop and undo" busy="Stopping…" danger><input type="hidden" name="moveId" value={active.id} /></ActionForm>
            )}
          </div>
        )}
        {op && <OperationLog id={op.id} initialStatus={op.status} initialLog={op.log} />}
      </div>
    )
  }

  if (move.status === 'failed') {
    return (
      <div className="card" style={{ marginTop: 16 }}>
        <h2>The move to {to?.name ?? '?'} stopped</h2>
        <p className="muted small" style={{ marginTop: 0 }}>{move.error || 'It failed.'} {project.displayName} still runs on {getServer(project.serverId)?.name ?? '?'}.</p>
        {owner && <ActionForm action={cancelMoveAction} submit="Remove the unfinished copy" busy="Removing…"><input type="hidden" name="moveId" value={move.id} /></ActionForm>}
        {op && <details><summary className="small">Output</summary><OperationLog id={op.id} initialStatus={op.status} initialLog={op.log} /></details>}
      </div>
    )
  }

  // Moved, with the old copies still kept.
  const forwards = listForwards(move.fromServerId).filter((f) => f.moveId === move.id)
  const services = servicesOf(project.id)
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h2>Moved from {from?.name ?? '?'} {move.switchedAt ? `on ${fmtTime(move.switchedAt)}` : ''}</h2>
      <p className="muted small" style={{ marginTop: 0 }}>
        {move.pausedMs != null ? `Visitors were paused for ${Math.max(1, Math.round(move.pausedMs / 1000))} s. ` : ''}
        The old copy is kept, stopped, on {from?.name ?? 'the old server'} until {fmtTime(move.keepUntil)}.
      </p>
      {services.filter(hasAddress).length > 0 && (
        <div className="table-wrap"><table className="pc">
          <thead><tr><th>Service</th><th>Now at</th><th>Old addresses</th></tr></thead>
          <tbody>{services.filter(hasAddress).map((c) => {
            const mine = forwards.filter((f) => f.clubId === c.id)
            return (
              <tr key={c.id}>
                <td className="pc-title">{c.displayName || c.name}</td>
                <td className="small mono" data-label="Now at">{serviceDomains(c).join(', ')}</td>
                <td className="small" data-label="Old addresses">{mine.length === 0 ? 'None left' : mine.map((f) => (
                  <div key={f.host}><span className="mono">{f.host}</span> {f.kind === 'redirect' ? `redirects until ${fmtTime(f.expiresAt)}` : `passed on: point its DNS at ${to?.public_ip || 'the new server'}`}</div>
                ))}</td>
              </tr>
            )
          })}</tbody>
        </table></div>
      )}
      {owner && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 12 }}>
          <ActionForm action={moveBackAction} submit={`Move back to ${from?.name ?? 'the old server'}`} busy="Starting…"><input type="hidden" name="projectId" value={project.id} /></ActionForm>
          <ActionForm action={cleanUpMoveAction} submit="Remove the old copy now" busy="Removing…" danger><input type="hidden" name="moveId" value={move.id} /></ActionForm>
        </div>
      )}
    </div>
  )
}
