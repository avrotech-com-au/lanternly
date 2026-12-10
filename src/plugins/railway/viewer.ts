import { requireAdmin, type Admin } from '@/lib/auth'
import { pluginOn } from '@/plugins'
import { canSeeRailwayProject } from './access'
import { followedProjects, railwayConnected, type FollowedProject } from './config'
import { listRailwayServices, type RailwayService } from './service'

/**
 * One followed Railway service in one environment ('' = the primary one), for the person asking: owners, and people who
 * can see the deployer project it is linked to. null = not theirs, not
 * followed, or the plugin is off (pages answer "not found").
 */
export async function railwayServiceFor(projectId: string, serviceId: string, environmentId = ''): Promise<{ admin: Admin; project: FollowedProject; service: RailwayService } | null> {
  const admin = await requireAdmin()
  if (!pluginOn('railway') || !railwayConnected()) return null
  const project = followedProjects().find((p) => p.id === projectId)
  if (!project || !canSeeRailwayProject(admin, project)) return null
  const service = listRailwayServices(projectId).find((s) => s.serviceId === serviceId && (environmentId ? s.environmentId === environmentId : s.primary))
  return service ? { admin, project, service } : null
}

/** The followed projects this person may see. */
export function visibleRailwayProjects(admin: Admin): FollowedProject[] {
  if (!pluginOn('railway') || !railwayConnected()) return []
  return followedProjects().filter((p) => canSeeRailwayProject(admin, p))
}
