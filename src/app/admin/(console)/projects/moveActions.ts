'use server'

import { revalidatePath } from 'next/cache'
import { audit } from '@/lib/audit'
import { requireOwner } from '@/lib/guards'
import { getServer } from '@/lib/clubs'
import { getProject } from '@/lib/projects'
import { getSettings } from '@/lib/settings'
import { hasQueuedMove, queueMovePhase } from '@/lib/ops'
import { activeMoveOf, getMove, insertMove, keptMoveOf, moveProblem, zonedToUtc, type SwitchMode } from '@/lib/moves'

type FormState = { error?: string; ok?: string } | undefined

const str = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
const done = (projectId: number) => revalidatePath(`/admin/projects/${projectId}`)

/** Starts copying a project to another server (Move to another server…). */
export async function startMoveAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireOwner()
  const project = getProject(Number(str(form, 'projectId')))
  if (!project) return { error: 'That project no longer exists.' }
  const to = getServer(Number(str(form, 'serverId')))
  const problem = moveProblem(project, to)
  if (problem) return { error: problem }
  if (str(form, 'confirm') !== project.name) return { error: `Type ${project.name} to confirm.` }
  const mode = (['ready', 'at', 'manual'].includes(str(form, 'switch')) ? str(form, 'switch') : 'manual') as SwitchMode
  let switchAt: string | null = null
  if (mode === 'at') {
    switchAt = zonedToUtc(str(form, 'switchAt'), getSettings().defaultTimezone || 'UTC')
    if (!switchAt) return { error: 'Pick the date and time to switch.' }
    if (switchAt < new Date().toISOString()) return { error: 'That switch time has passed. Pick a later one.' }
  }
  const move = insertMove({ projectId: project.id, fromServerId: project.serverId, toServerId: to!.id, switchMode: mode, switchAt, createdBy: admin.email })
  queueMovePhase(move, 'copy', admin.email)
  await audit(admin, 'project', { detail: `Started moving ${project.name} from ${getServer(project.serverId)?.name ?? '?'} to ${to!.name}` })
  done(project.id)
  return { ok: `Copying ${project.displayName} to ${to!.name}. It keeps running meanwhile.` }
}

/** Switches now (a copy that is ready and waits for someone, or a set time). */
export async function switchMoveAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireOwner()
  const move = getMove(Number(str(form, 'moveId')))
  if (!move || move.status !== 'ready') return { error: 'That move is not waiting for its switch.' }
  if (hasQueuedMove(move.id)) return { error: 'The switch is already on its way.' }
  queueMovePhase(move, 'switch', admin.email)
  await audit(admin, 'project', { detail: `Switched ${move.projectName} to its new server` })
  done(move.projectId)
  return { ok: 'Switching. Visitors see a short pause.' }
}

/** Stops a move before its switch and removes the copy on the new server. */
export async function cancelMoveAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireOwner()
  const move = getMove(Number(str(form, 'moveId')))
  if (!move) return { error: 'That move no longer exists.' }
  if (move.status === 'switching') return { error: 'It is switching now. Wait a minute: if the switch fails, everything goes back by itself.' }
  if (move.status !== 'copying' && move.status !== 'ready' && move.status !== 'failed') return { error: `This move is ${move.statusLabel}.` }
  if (hasQueuedMove(move.id)) {
    if (move.status === 'copying') return { error: 'Wait for the copy step to finish, then cancel.' }
  }
  if (move.status !== 'failed') {
    const { db } = await import('@/lib/db')
    db().prepare("UPDATE moves SET status = 'cancelled' WHERE id = ?").run(move.id)
    db().prepare("UPDATE operations SET status = 'cancelled', log = 'Not run: the move was cancelled.' WHERE batch = ? AND status = 'queued'").run(`move-${move.id}`)
  }
  queueMovePhase(move, 'discard', admin.email)
  await audit(admin, 'project', { detail: `Cancelled moving ${move.projectName}` })
  done(move.projectId)
  return { ok: 'Cancelled. The copy on the new server is being removed; nothing changed for visitors.' }
}

/** Moves the project back to the server it came from, reusing the copies kept there. */
export async function moveBackAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireOwner()
  const project = getProject(Number(str(form, 'projectId')))
  if (!project) return { error: 'That project no longer exists.' }
  const kept = keptMoveOf(project.id)
  if (!kept) return { error: 'There is no recent move to undo.' }
  const to = getServer(kept.fromServerId)
  const problem = moveProblem(project, to)
  if (problem) return { error: problem }
  const move = insertMove({ projectId: project.id, fromServerId: project.serverId, toServerId: to!.id, switchMode: 'ready', createdBy: admin.email })
  queueMovePhase(move, 'copy', admin.email)
  await audit(admin, 'project', { detail: `Moving ${project.name} back to ${to!.name}` })
  done(project.id)
  return { ok: `Moving ${project.displayName} back to ${to!.name}. Only what changed since the move is copied.` }
}

/** Removes the old copies a move left on the old server now (instead of after the keep days). */
export async function cleanUpMoveAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireOwner()
  const move = getMove(Number(str(form, 'moveId')))
  if (!move || move.status !== 'moved') return { error: 'There are no old copies to remove.' }
  if (activeMoveOf(move.projectId)) return { error: 'The project is moving again; wait for that first.' }
  if (hasQueuedMove(move.id)) return { error: 'Already removing them.' }
  queueMovePhase(move, 'cleanup', admin.email)
  await audit(admin, 'project', { detail: `Removed the old copies of ${move.projectName}` })
  done(move.projectId)
  return { ok: 'Removing the old copies. Move back is no longer possible after this.' }
}
