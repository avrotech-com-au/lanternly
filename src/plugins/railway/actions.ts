'use server'

import { revalidatePath } from 'next/cache'
import { audit } from '@/lib/audit'
import { pluginOffError, requireOwner } from '@/lib/guards'
import { listProjects } from '@/lib/projects'
import { getSettings, saveSettings } from '@/lib/settings'
import { currencySymbol } from '../aws/money'
import { costCurrency } from '../aws/costs/service'
import { readBilling, tokenWorkspaces, workspaceProjects } from './api'
import { pickEnvironment, type FollowedProject } from './config'
import { priceOf } from './report'
import { refreshRailwayCosts, runRailwayAlerts, syncRailwayStatus } from './service'

// Settings › Plugins › Railway and the Railway buttons on Costs. Owners only.
// Nothing here changes anything on Railway: it saves the deployer's own choices and reads.

type FormState = { error?: string; ok?: string } | undefined
const str = (form: FormData, key: string) => String(form.get(key) ?? '').trim()
const PAGES = ['/admin/settings/plugins/railway', '/admin/monitor', '/admin/costs']
const refresh = () => { for (const p of PAGES) revalidatePath(p) }
const usd = (n: number) => `US$${n.toFixed(2)}`

export async function connectRailwayAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireOwner()
  const off = pluginOffError('railway')
  if (off) return { error: off }
  const token = str(form, 'railwayToken')
  if (!token) return { error: 'Paste the token Railway showed when you made it.' }
  if (token.length < 20 || token.length > 200 || /\s/.test(token)) return { error: 'That doesn\'t look like a Railway token: it is one long word of letters, digits and dashes.' }
  let workspaces
  try { workspaces = await tokenWorkspaces(token) } catch (err) { return { error: (err as Error).message } }
  if (!workspaces.length) return { error: 'Railway accepted the token but shows no workspace for it. Make a workspace token (Account settings › Tokens, pick the workspace).' }
  const ws = workspaces[0]
  saveSettings({ railwayToken: token, railwayWorkspaceId: ws.id, railwayWorkspaceName: ws.name, railwayTokenBroken: false })
  await audit(admin, 'railway', { detail: `Railway token saved (workspace ${ws.name})` })
  refresh()
  const more = workspaces.length > 1 ? ` The token reaches ${workspaces.length} workspaces; ${ws.name} is used. A workspace token is safer: it reaches one.` : ''
  return { ok: `Connected to the ${ws.name} workspace. Now tick the projects to follow.${more}` }
}

export async function testRailwayAction(_prev: FormState): Promise<FormState> {
  await requireOwner()
  const off = pluginOffError('railway')
  if (off) return { error: off }
  const s = getSettings()
  if (!s.railwayToken || !s.railwayWorkspaceId) return { error: 'Connect a token first.' }
  try {
    const ws = await workspaceProjects(s.railwayToken, s.railwayWorkspaceId)
    const bill = await readBilling(s.railwayToken, s.railwayWorkspaceId)
    const listed = Object.values(bill.usage).reduce((n, u) => n + priceOf(u), 0)
    const billed = bill.currentUsage === null ? 'not shared with this token' : usd(bill.currentUsage)
    saveSettings({ railwayTokenBroken: false, ...(ws.plan ? { railwayPlanSeen: ws.plan } : {}) })
    refresh()
    const n = ws.projects.length
    return { ok: `Railway answered: workspace ${ws.name || s.railwayWorkspaceName}, ${ws.plan || 'plan not shared'}, ${n} project${n === 1 ? '' : 's'}. This billing period: billed so far ${billed}; usage at Railway's list prices ${usd(listed)}. Compare with Railway › Workspace › Usage.${bill.notes.length ? ` ${bill.notes.join(' ')}` : ''}` }
  } catch (err) {
    return { error: (err as Error).message }
  }
}

export async function removeRailwayTokenAction(_prev: FormState): Promise<FormState> {
  const admin = await requireOwner()
  saveSettings({ railwayToken: '', railwayWorkspaceId: '', railwayWorkspaceName: '', railwayTokenBroken: false })
  await syncRailwayStatus()
  await audit(admin, 'railway', { detail: 'Railway token removed' })
  refresh()
  return { ok: 'Token removed. Railway projects left Monitoring; costs read so far stay on Costs.' }
}

export async function saveRailwayProjectsAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireOwner()
  const off = pluginOffError('railway')
  if (off) return { error: off }
  const s = getSettings()
  if (!s.railwayToken || !s.railwayWorkspaceId) return { error: 'Connect a token first.' }
  // Only projects Railway lists for this workspace can be followed.
  let listed
  try { listed = (await workspaceProjects(s.railwayToken, s.railwayWorkspaceId)).projects } catch (err) { return { error: (err as Error).message } }
  const deployerProjects = new Set(listProjects().map((p) => p.id))
  const picked = new Set(form.getAll('project').map(String))
  const next: FollowedProject[] = listed.filter((p) => picked.has(p.id)).map((p) => {
    const link = Number(str(form, `link-${p.id}`))
    const lasting = p.environments.filter((e) => !e.isEphemeral)
    const ticked = new Set(form.getAll(`env-${p.id}`).map(String))
    let envs = lasting.filter((e) => ticked.has(e.id)).map((e) => e.id)
    const newEnvs = form.get(`newEnvs-${p.id}`) === 'on'
    // Nothing ticked: the environment followed before (production, else the first).
    if (!envs.length && !newEnvs) { const first = pickEnvironment(lasting); if (first) envs = [first.id] }
    return { id: p.id, name: p.name, link: deployerProjects.has(link) ? link : 0, envs, known: lasting.map((e) => e.id), newEnvs, previews: form.get(`previews-${p.id}`) === 'on' }
  })
  saveSettings({ railwayProjects: JSON.stringify(next) })
  const envName = (pid: string, id: string) => listed.find((p) => p.id === pid)?.environments.find((e) => e.id === id)?.name ?? id
  const what = (p: FollowedProject) => `${p.name} (${[...p.envs.map((e) => envName(p.id, e)), ...(p.newEnvs ? ['new ones'] : []), ...(p.previews ? ['PR previews'] : [])].join(', ')})`
  await audit(admin, 'railway', { detail: next.length ? `Railway projects followed: ${next.map(what).join('; ')}` : 'No Railway projects followed' })
  const statusError = await syncRailwayStatus()
  const costsError = next.length ? await refreshRailwayCosts(admin.email) : null
  refresh()
  if (statusError || costsError) return { error: `Saved, but Railway didn't answer everything: ${[statusError, costsError].filter(Boolean).join(' ')}` }
  return { ok: next.length ? `Following ${next.length} project${next.length === 1 ? '' : 's'}. They are on Monitoring and Costs now.` : 'No projects followed.' }
}

export async function saveRailwayBillingAction(_prev: FormState, form: FormData): Promise<FormState> {
  const admin = await requireOwner()
  const off = pluginOffError('railway')
  if (off) return { error: off }
  const before = getSettings()
  const plan = str(form, 'railwayPlan')
  if (!['', 'pro', 'hobby', 'free'].includes(plan)) return { error: 'Pick a plan from the list.' }
  const raw = str(form, 'railwayBudget')
  const budget = raw ? Number(raw.replace(/[^0-9.\-]/g, '')) : 0
  const sym = currencySymbol(costCurrency())
  if (!(Number.isFinite(budget) && budget >= 0 && budget <= 100_000_000)) return { error: `The budget is an amount in ${sym}, like 100, or empty for none.` }
  const rounded = Math.round(budget * 100) / 100
  saveSettings({
    railwayPlan: plan, railwayBudget: rounded,
    railwayAlertDeploys: form.get('railwayAlertDeploys') === 'on', railwayAlertBudget: form.get('railwayAlertBudget') === 'on',
    ...(rounded !== before.railwayBudget ? { railwayAlertState: '' } : {}),
  })
  await audit(admin, 'railway', { detail: 'Railway plan, budget and alerts' })
  await runRailwayAlerts()
  refresh()
  return { ok: rounded ? `Saved. The Railway budget is ${sym}${rounded} a month.` : 'Saved. No Railway budget.' }
}

export async function refreshRailwayAction(_prev: FormState): Promise<FormState> {
  const admin = await requireOwner()
  const off = pluginOffError('railway')
  if (off) return { error: off }
  const statusError = await syncRailwayStatus()
  const costsError = await refreshRailwayCosts(admin.email)
  refresh()
  if (statusError || costsError) return { error: [statusError, costsError].filter(Boolean).join(' ') }
  return { ok: 'Read Railway again.' }
}
