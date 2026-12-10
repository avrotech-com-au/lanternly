import { synergyCall, SynergyError } from './client'

// Reading a Synergy Wholesale account: every service and the prices to work out
// what they cost. Answers are cleaned straight away: domain passwords (EPP
// codes), contacts, hosting passwords and certificate files are dropped here
// and never stored or shown.

type Creds = { resellerId: string; apiKey: string }

export type SwDomain = { name: string; status: string; expiry: string | null; autoRenew: boolean; nameServers: string[]; idProtect: boolean; created: string | null }
export type SwHosting = {
  id: string; domain: string; username: string; product: string; plan: string; status: string; server: string
  /** Months per billing period (1 = monthly). */
  billingMonths: number; nextRenewal: string | null; diskUsedMb: number | null; diskLimitMb: number | null; created: string | null
  /** An email hosting mailbox (its username is the address). */
  email: boolean
}
export type SwPackage = { name: string; product: string; price: number }
export type SwCert = { id: string; productId: string; commonName: string; status: string; start: string | null; expire: string | null }
export type SwSubscription = { client: string; company: string; product: string; quantity: number; monthlyCost: number; status: string }

/** Everything read in one go (no secrets in it). */
export type SynergyRead = {
  balance: number | null
  domains: SwDomain[]
  domainRenew: Record<string, number>
  hosting: SwHosting[]
  packages: SwPackage[]
  certs: SwCert[]
  sslPrices: Record<string, { name: string; price: number }>
  subscriptions: SwSubscription[]
  /** Parts Synergy didn't answer (the rest is still shown). */
  notes: string[]
}

const str = (v: unknown) => (v === null || v === undefined || typeof v === 'object' ? '' : String(v).trim())
const num = (v: unknown): number | null => { const s = str(v).replace(/[^0-9.\-]/g, ''); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? n : null }
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v : v && typeof v === 'object' ? Object.values(v as object) : []).filter((x): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x))
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.map(str).filter(Boolean) : str(v) ? str(v).split(/[,\s]+/).filter(Boolean) : [])
/** A date as YYYY-MM-DD, or null. */
export function isoDay(v: unknown): string | null {
  const s = str(v)
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  const au = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s)
  if (au) return `${au[3]}-${au[2].padStart(2, '0')}-${au[1].padStart(2, '0')}`
  return null
}
const truthy = (v: unknown) => /^(1|true|yes|on|enabled)$/i.test(str(v))

export function cleanDomain(d: Record<string, unknown>): SwDomain | null {
  const name = str(d.domainName ?? d.domain).toLowerCase()
  if (!name) return null
  return { name, status: str(d.domain_status ?? d.status), expiry: isoDay(d.domain_expiry ?? d.expiry), autoRenew: truthy(d.autoRenew), nameServers: strList(d.nameServers), idProtect: truthy(d.idProtect), created: isoDay(d.createdDate) }
}

export function cleanHosting(h: Record<string, unknown>, packages: SwPackage[]): SwHosting | null {
  const id = str(h.hoid ?? h.identifier ?? h.id)
  const username = str(h.username)
  const domain = str(h.domain).toLowerCase()
  if (!id && !username && !domain) return null
  const plan = str(h.plan ?? h.planName)
  const product = str(h.product) || packages.find((p) => p.name === plan)?.product || ''
  const email = /email|mail/i.test(product) || /email|mail/i.test(plan)
  const months = num(h.billingPeriod)
  return {
    id: id || username || domain, domain: domain || (username.includes('@') ? username.split('@')[1].toLowerCase() : ''), username, product, plan,
    status: str(h.serviceStatus ?? h.status), server: str(h.server), billingMonths: months && months > 0 ? Math.round(months) : 1,
    nextRenewal: isoDay(h.nextRenewalDue ?? h.nextRenewal), diskUsedMb: num(h.diskUsage), diskLimitMb: num(h.diskLimit), created: isoDay(h.createdDate), email,
  }
}

export function cleanCert(c: Record<string, unknown>): SwCert | null {
  const id = str(c.certID ?? c.certId)
  if (!id) return null
  return { id, productId: str(c.productID ?? c.productId), commonName: str(c.commonName), status: str(c.status), start: isoDay(c.startDate), expire: isoDay(c.expireDate ?? c.expiryDate) }
}

/** The price lists as numbers. */
export function domainRenewPrices(rows: Record<string, unknown>[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const r of rows) {
    const tld = str(r.tld).replace(/^\./, '').toLowerCase()
    const price = num(r.renew ?? r.renew_1_year ?? r.renewal)
    if (tld && price !== null) out[tld] = price
  }
  return out
}

async function part<T>(notes: string[], what: string, f: () => Promise<T>, fallback: T): Promise<T> {
  try { return await f() } catch (err) {
    if (err instanceof SynergyError && err.unauthorized) throw err
    notes.push(`${what}: ${(err as Error).message.replace(/^Synergy Wholesale said: /, '')}`)
    return fallback
  }
}

/** Every domain (500 a page). */
async function allDomains(creds: Creds): Promise<SwDomain[]> {
  const out: SwDomain[] = []
  for (let page = 1; page <= 40; page++) {
    const a = await synergyCall(creds, 'listDomains', { page, limit: 500 })
    const rows = list(a.domainList)
    for (const r of rows) { const d = cleanDomain(r); if (d) out.push(d) }
    if (rows.length < 500) break
  }
  return out
}

/** The balance only: what "Test" checks. */
export async function readBalance(creds: Creds): Promise<number | null> {
  return num((await synergyCall(creds, 'balanceQuery')).balance)
}

/** Reads the whole account. Throws only when Synergy refuses the login; other gaps go in notes. */
export async function readSynergy(creds: Creds): Promise<SynergyRead> {
  const notes: string[] = []
  const balance = await readBalance(creds)
  const domains = await part(notes, 'Domains', () => allDomains(creds), [])
  const domainRenew = await part(notes, 'Domain prices', async () => domainRenewPrices(list((await synergyCall(creds, 'getDomainPricing')).pricing)), {})
  const packages = await part(notes, 'Hosting prices', async () => list((await synergyCall(creds, 'hostingListPackages')).packages)
    .map((p) => ({ name: str(p.name), product: str(p.product), price: num(p.price) ?? 0 })).filter((p) => p.name), [] as SwPackage[])
  const hosting = await part(notes, 'Hosting and email', async () => list((await synergyCall(creds, 'listHosting')).hoidList)
    .map((h) => cleanHosting(h, packages)).filter((h): h is SwHosting => !!h), [])
  const certs = await part(notes, 'SSL certificates', async () => list((await synergyCall(creds, 'SSL_listAllCerts')).certs)
    .map(cleanCert).filter((c): c is SwCert => !!c), [])
  const sslPrices = await part(notes, 'SSL prices', async () => Object.fromEntries(list((await synergyCall(creds, 'getSSLPricing')).pricing)
    .map((p) => [str(p.productID ?? p.productId), { name: str(p.productName ?? p.name), price: num(p.price) ?? 0 }] as const).filter(([k]) => k)), {} as SynergyRead['sslPrices'])
  const subscriptions = await part(notes, 'Microsoft 365', async () => {
    const out: SwSubscription[] = []
    for (let page = 1; page <= 20; page++) {
      let a: Record<string, unknown>
      try { a = await synergyCall(creds, 'subscriptionListClients', { page }) } catch (err) {
        // Accounts without Microsoft 365 clients answer "Failed to retrieve subscriptions": that's none, not a fault.
        if (err instanceof SynergyError && !err.unauthorized && /failed to retrieve/i.test(err.message)) break
        throw err
      }
      // Synergy lists clients as a list of lists on some accounts: flatten one level.
      const clients = list(Array.isArray(a.clientsList) ? (a.clientsList as unknown[]).flat() : a.clientsList)
      for (const c of clients) {
        const id = str(c.clientId ?? c.identifier)
        if (!id) continue
        const subs = list((await synergyCall(creds, 'subscriptionListClientSubscriptions', { identifier: id })).subscriptionList)
        for (const s of subs) out.push({ client: str(c.name) || id, company: str(c.company), product: str(s.productName), quantity: num(s.quantity) ?? 1, monthlyCost: num(s.monthlyCost) ?? 0, status: str(s.subscriptionStatus ?? s.status) })
      }
      if (clients.length < 50) break
    }
    return out
  }, [])
  return { balance, domains, domainRenew, hosting, packages, certs, sslPrices, subscriptions, notes }
}
