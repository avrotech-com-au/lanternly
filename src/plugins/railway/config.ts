import { getSettings } from '@/lib/settings'

// The Railway plugin's choices, read from Settings.

/**
 * A followed Railway project. link = the deployer project whose people may see it (0 = owners only).
 * envs = environment ids ticked; known = every lasting environment there was when saved,
 * so newEnvs (follow new environments automatically) can tell new ones from unticked ones;
 * previews = also PR previews. No envs and no newEnvs = the one environment followed
 * before environments could be picked (production, else the first lasting one).
 */
export type FollowedProject = { id: string; name: string; link: number; envs: string[]; known: string[]; newEnvs: boolean; previews: boolean }

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x).slice(0, 100) : [])

export function parseFollowed(json: string): FollowedProject[] {
  try {
    const list = JSON.parse(json || '[]') as unknown
    if (!Array.isArray(list)) return []
    return list
      .filter((p): p is Record<string, unknown> => !!p && typeof p === 'object' && typeof (p as { id?: unknown }).id === 'string')
      .map((p) => ({
        id: String(p.id), name: String(p.name ?? p.id), link: Number.isInteger(Number(p.link)) && Number(p.link) > 0 ? Number(p.link) : 0,
        envs: ids(p.envs), known: ids(p.known), newEnvs: p.newEnvs === true, previews: p.previews === true,
      }))
  } catch { return [] }
}

type EnvLike = { id: string; name: string; isEphemeral?: boolean }

/** The environment followed before environments could be picked: "production", else the first lasting one. */
export function pickEnvironment<T extends { name: string; isEphemeral?: boolean }>(envs: T[]): T | null {
  const lasting = envs.filter((e) => !e.isEphemeral)
  return lasting.find((e) => e.name.toLowerCase() === 'production') ?? lasting[0] ?? envs[0] ?? null
}

/** Which of a project's environments to read, as ticked in Settings (Railway's order kept). */
export function chosenEnvironments<T extends EnvLike>(envs: T[], p: Pick<FollowedProject, 'envs' | 'known' | 'newEnvs' | 'previews'>): T[] {
  const primary = pickEnvironment(envs)
  const picked = new Set(p.envs)
  const known = new Set(p.known)
  const legacy = !p.envs.length && !p.newEnvs
  return envs.filter((e) => {
    if (e.isEphemeral) return p.previews
    if (legacy) return e === primary
    return picked.has(e.id) || (p.newEnvs && !known.has(e.id))
  })
}

export const followedProjects = (): FollowedProject[] => parseFollowed(getSettings().railwayProjects)

export const railwayToken = (): string => getSettings().railwayToken

/** Connected: a token and the workspace it reads. */
export const railwayConnected = (): boolean => { const s = getSettings(); return !!(s.railwayToken && s.railwayWorkspaceId) }

/** The plan the projection uses: the one picked, else the one Railway reports. */
export function effectivePlan(s = getSettings()): 'pro' | 'hobby' | 'free' | '' {
  const picked = s.railwayPlan.toLowerCase()
  if (picked === 'pro' || picked === 'hobby' || picked === 'free') return picked
  const seen = s.railwayPlanSeen.toLowerCase()
  return seen === 'pro' || seen === 'hobby' || seen === 'free' ? seen : ''
}

/**
 * US$ of usage a plan includes each billing period (Railway's pricing page,
 * December 2026): Pro US$20 a month including US$20 of usage, Hobby US$5
 * including US$5. You pay the larger of that and your usage.
 */
export const PLAN_INCLUDED_USD: Record<string, number> = { pro: 20, hobby: 5, free: 0, '': 0 }
export const planLabel = (plan: string) => (plan === 'pro' ? 'Pro' : plan === 'hobby' ? 'Hobby' : plan === 'free' ? 'Free' : 'Unknown plan')
