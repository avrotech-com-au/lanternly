import { type Access, canSeeProject, isOwner } from '@/lib/access'
import { serviceIds } from '@/lib/projects'
import type { FollowedProject } from './config'

/**
 * Who sees a followed Railway project on Monitoring: owners, and the people who
 * can see the deployer project it is linked to (Settings › Plugins › Railway).
 * Costs stay owners only, like the Costs page.
 */
export function canSeeRailwayProject(p: Access, project: FollowedProject | undefined): boolean {
  if (isOwner(p)) return true
  if (!project || !project.link) return false
  return canSeeProject(p, project.link, serviceIds(project.link))
}
