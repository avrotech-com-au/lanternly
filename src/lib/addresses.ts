import { getServer } from './clubs'
import { clubDomains } from './clubEnv'
import type { ServerRow } from './engine'
import { getSettings } from './settings'

// Where a service answers. Each server can have its own domain (1.avro.site,
// 2.avro.site), set under Servers, so a service is <name>.<server domain>; a
// server without one uses the base domain from Settings, as before. A server
// renamed away from the base domain can keep <name>.<base domain> working too
// (its base_alias: the base domain's wildcard DNS record still points there).

type ServerDomainFields = Pick<ServerRow, 'domain' | 'base_alias'>

/** The domain a server's services live under. */
export function serverDomain(server: ServerDomainFields | null | undefined, base = getSettings().baseDomain): string {
  return server?.domain || base
}

/** The base domain, when the server still answers under it beside its own domain; else ''. */
export function serverAlias(server: ServerDomainFields | null | undefined, base = getSettings().baseDomain): string {
  return server?.domain && server.base_alias && server.domain !== base ? base : ''
}

type Addressed = { name: string; customDomains: string[]; appPublic?: boolean; serverId?: number }

/** A service's addresses on a given server (main first). */
export function addressesOn(club: Addressed, server: ServerDomainFields | null | undefined, base = getSettings().baseDomain): string[] {
  return clubDomains(club, serverDomain(server, base), serverAlias(server, base))
}

/** A service's addresses on its own server (main first): custom domains, then <name>.<server domain>. */
export function serviceDomains(club: Addressed, base = getSettings().baseDomain): string[] {
  return addressesOn(club, club.serverId ? getServer(club.serverId) : null, base)
}

/** <name>.<server domain>: the address the deployer gives a service. */
export function subdomainOf(club: { name: string; serverId?: number }): string {
  return `${club.name}.${serverDomain(club.serverId ? getServer(club.serverId) : null)}`
}

/** The domain a new service on this server (or the server picked for it) gets. */
export function domainForNew(server: ServerDomainFields | null | undefined): string {
  return serverDomain(server)
}

/**
 * The domain shown after the name on a "New …" form: the asked project's server's,
 * else the server a new service would be put on (pickServer), else the base domain.
 */
export async function newServiceDomain(projectId = 0, forApps = false): Promise<string> {
  const { getProject } = await import('./projects')
  const { pickServer } = await import('./clubs')
  const project = projectId ? getProject(projectId) : null
  return serverDomain(project ? getServer(project.serverId) : pickServer({ forApps }))
}
