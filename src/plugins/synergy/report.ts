import type { SwCert, SwDomain, SwHosting, SynergyRead } from './api'
import { DOMAIN_ALERT_DAYS, SSL_ALERT_DAYS, withGst } from './config'

// Pure sums over one reading of a Synergy Wholesale account: what each kind of
// service costs, what falls due when, when the balance runs out, and what needs
// attention. No database, no network (tests/plugins/synergy/report.test.ts).
//
// Assumptions, shown on the page: hosting and email package prices are a
// month's price (a service billed every 12 months pays 12 of them at renewal);
// domain and SSL prices are a year's; Microsoft 365 monthlyCost is per licence.

export type SynergySnapshot = SynergyRead & { fetchedAt: string }
export type ServiceKind = 'domains' | 'email' | 'hosting' | 'ssl' | 'm365'
export const KIND_LABEL: Record<ServiceKind, string> = { domains: 'Domains', email: 'Email accounts', hosting: 'Hosting', ssl: 'SSL certificates', m365: 'Microsoft 365' }
const KINDS: ServiceKind[] = ['domains', 'email', 'hosting', 'ssl', 'm365']

export type Charge = { date: string; kind: ServiceKind; what: string; amount: number; maybe?: boolean }
export type Attention = { key: string; level: 'bad' | 'warn'; kind: ServiceKind | 'balance'; text: string }
export type Site = { name: string; host: string }

export type DomainRow = SwDomain & { daysLeft: number | null; renewal: number | null; mailboxes: number; usedBy: string[] }
export type Mailbox = { id: string; address: string; plan: string; status: string; usedMb: number | null; limitMb: number | null; monthly: number | null; nextRenewal: string | null }
export type MailGroup = { domain: string; mailboxes: Mailbox[]; monthly: number }
export type HostingRow = SwHosting & { monthly: number | null; usedBy: string[] }
export type CertRow = SwCert & { product: string; yearly: number | null; daysLeft: number | null }
export type M365Row = { client: string; company: string; product: string; quantity: number; each: number; monthly: number; status: string }

export type SynergySummary = {
  fetchedAt: string
  balance: number | null
  /** A month of everything, incl. GST (and ex GST). */
  monthly: number
  monthlyEx: number
  byKind: { kind: ServiceKind; label: string; count: number; monthly: number; monthlyEx: number; yearly: number }[]
  due30: number
  next12: number
  charges: Charge[]
  months: { key: string; total: number; count: number }[]
  /** The day the balance no longer covers what falls due (null = covers the next 12 months). */
  topUpBy: string | null
  domains: DomainRow[]
  mail: MailGroup[]
  hosting: HostingRow[]
  certs: CertRow[]
  m365: M365Row[]
  attention: Attention[]
  notes: string[]
}

const DAY = 86_400_000
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`)
export const daysBetween = (from: string, to: string) => Math.round((dayMs(to) - dayMs(from)) / DAY)
const addMonths = (d: string, n: number) => { const x = new Date(dayMs(d)); x.setUTCMonth(x.getUTCMonth() + n); return x.toISOString().slice(0, 10) }
const round2 = (n: number) => Math.round(n * 100) / 100
const isActive = (status: string) => !status || /^(active|ok|completed|issued|valid)$/i.test(status)

/** The domain's renewal price for a year, by its longest matching ending (com.au before au). */
export function renewPriceOf(domain: string, prices: Record<string, number>): number | null {
  const parts = domain.toLowerCase().split('.')
  for (let i = 1; i < parts.length; i++) { const tld = parts.slice(i).join('.'); if (tld in prices) return prices[tld] }
  return null
}

/** The sites on this deployer that use a domain (the domain itself or a subdomain). */
export function sitesUsing(domain: string, sites: Site[]): string[] {
  const d = domain.toLowerCase()
  const out = sites.filter((s) => { const h = s.host.toLowerCase(); return h === d || h.endsWith(`.${d}`) }).map((s) => s.name)
  return [...new Set(out)]
}

/** One reading summed up. today = YYYY-MM-DD; pricesIncludeGst = Synergy's prices already have GST. */
export function summariseSynergy(snap: SynergySnapshot, opts: { today: string; pricesIncludeGst: boolean; sites?: Site[]; lowBalanceDays?: number }): SynergySummary {
  const { today, pricesIncludeGst } = opts
  const sites = opts.sites ?? []
  const inc = (n: number) => withGst(n, pricesIncludeGst)
  const end = addMonths(today, 12)
  const charges: Charge[] = []
  const monthlyEx: Record<ServiceKind, number> = { domains: 0, email: 0, hosting: 0, ssl: 0, m365: 0 }
  const counts: Record<ServiceKind, number> = { domains: 0, email: 0, hosting: 0, ssl: 0, m365: 0 }
  const notes = [...snap.notes]
  const unpriced = new Set<string>()

  // Domains: a year's renewal each.
  const mailCount = new Map<string, number>()
  for (const h of snap.hosting) if (h.email) mailCount.set(h.domain, (mailCount.get(h.domain) ?? 0) + 1)
  const domains: DomainRow[] = snap.domains.map((d) => {
    const daysLeft = d.expiry ? daysBetween(today, d.expiry) : null
    const price = renewPriceOf(d.name, snap.domainRenew)
    const live = daysLeft === null || daysLeft >= 0
    if (live) { counts.domains++; if (price !== null) monthlyEx.domains += price / 12; else unpriced.add(`.${d.name.split('.').slice(1).join('.')}`) }
    if (d.autoRenew && d.expiry && live && d.expiry <= end) charges.push({ date: d.expiry, kind: 'domains', what: d.name, amount: price !== null ? inc(price) : 0 })
    return { ...d, daysLeft, renewal: price !== null ? inc(price) : null, mailboxes: mailCount.get(d.name) ?? 0, usedBy: sitesUsing(d.name, sites) }
  }).sort((a, b) => (a.expiry ?? '9999').localeCompare(b.expiry ?? '9999'))
  if (unpriced.size) notes.push(`No renewal price for ${[...unpriced].join(', ')}: those domains count as A$0.`)

  // Hosting and email: a month's package price, paid per billing period.
  const priceOf = (h: SwHosting) => snap.packages.find((p) => p.name === h.plan)?.price ?? null
  const mailGroups = new Map<string, Mailbox[]>()
  const hosting: HostingRow[] = []
  for (const h of snap.hosting) {
    const price = priceOf(h)
    const kind: ServiceKind = h.email ? 'email' : 'hosting'
    const active = isActive(h.status)
    if (active) { counts[kind]++; if (price !== null) monthlyEx[kind] += price }
    if (active && price !== null && h.nextRenewal) {
      for (let d = h.nextRenewal; d <= end; d = addMonths(d, h.billingMonths)) if (d >= today) charges.push({ date: d, kind, what: h.email ? h.username : `${h.plan || 'Hosting'} (${h.domain})`, amount: round2(inc(price) * h.billingMonths) })
    }
    if (h.email) {
      const list = mailGroups.get(h.domain) ?? []
      list.push({ id: h.id, address: h.username, plan: h.plan, status: h.status, usedMb: h.diskUsedMb, limitMb: h.diskLimitMb, monthly: price !== null ? inc(price) : null, nextRenewal: h.nextRenewal })
      mailGroups.set(h.domain, list)
    } else hosting.push({ ...h, monthly: price !== null ? inc(price) : null, usedBy: sitesUsing(h.domain, sites) })
  }
  const mail: MailGroup[] = [...mailGroups.entries()].map(([domain, mailboxes]) => ({
    domain, mailboxes: mailboxes.sort((a, b) => a.address.localeCompare(b.address)),
    monthly: round2(mailboxes.filter((m) => isActive(m.status)).reduce((n, m) => n + (m.monthly ?? 0), 0)),
  })).sort((a, b) => a.domain.localeCompare(b.domain))

  // SSL: a year's price; renewing isn't automatic, so its charge is "if renewed".
  const certs: CertRow[] = snap.certs.map((c) => {
    const p = snap.sslPrices[c.productId]
    const daysLeft = c.expire ? daysBetween(today, c.expire) : null
    const live = isActive(c.status) && (daysLeft === null || daysLeft >= 0)
    if (live) { counts.ssl++; if (p) monthlyEx.ssl += p.price / 12 }
    if (live && p && c.expire && c.expire <= end) charges.push({ date: c.expire, kind: 'ssl', what: c.commonName, amount: inc(p.price), maybe: true })
    return { ...c, product: p?.name ?? '', yearly: p ? inc(p.price) : null, daysLeft }
  }).sort((a, b) => (a.expire ?? '9999').localeCompare(b.expire ?? '9999'))

  // Microsoft 365: monthly, per licence, charged on the 1st.
  const m365: M365Row[] = snap.subscriptions.map((s) => ({ client: s.client, company: s.company, product: s.product, quantity: s.quantity, each: inc(s.monthlyCost), monthly: round2(inc(s.monthlyCost) * s.quantity), status: s.status }))
  const m365Ex = snap.subscriptions.filter((s) => isActive(s.status)).reduce((n, s) => n + s.monthlyCost * s.quantity, 0)
  monthlyEx.m365 = m365Ex
  counts.m365 = snap.subscriptions.filter((s) => isActive(s.status)).reduce((n, s) => n + s.quantity, 0)
  if (m365Ex > 0) {
    const first = new Date(dayMs(today)); first.setUTCDate(1); first.setUTCMonth(first.getUTCMonth() + 1)
    for (let d = first.toISOString().slice(0, 10); d <= end; d = addMonths(d, 1)) charges.push({ date: d, kind: 'm365', what: 'Microsoft 365 licences', amount: round2(inc(m365Ex)) })
  }

  charges.sort((a, b) => a.date.localeCompare(b.date) || a.what.localeCompare(b.what))
  const in30 = new Date(dayMs(today) + 30 * DAY).toISOString().slice(0, 10)
  const due30 = round2(charges.filter((c) => c.date <= in30).reduce((n, c) => n + c.amount, 0))
  const next12 = round2(charges.reduce((n, c) => n + c.amount, 0))
  const months = [0, 1, 2].map((i) => {
    const key = addMonths(`${today.slice(0, 7)}-01`, i).slice(0, 7)
    const list = charges.filter((c) => c.date.startsWith(key))
    return { key, total: round2(list.reduce((n, c) => n + c.amount, 0)), count: list.length }
  })
  let topUpBy: string | null = null
  if (snap.balance !== null) {
    let spent = 0
    for (const c of charges) { if (c.maybe) continue; spent += c.amount; if (spent > snap.balance + 0.005) { topUpBy = c.date; break } }
  }

  const byKind = KINDS.map((kind) => ({ kind, label: KIND_LABEL[kind], count: counts[kind], monthlyEx: round2(monthlyEx[kind]), monthly: round2(inc(monthlyEx[kind])), yearly: round2(inc(monthlyEx[kind]) * 12) }))
  const totalEx = round2(byKind.reduce((n, k) => n + k.monthlyEx, 0))
  const total = round2(byKind.reduce((n, k) => n + k.monthly, 0))

  // What needs attention.
  const attention: Attention[] = []

  for (const d of domains) {
    if (d.daysLeft !== null && d.daysLeft < 0) attention.push({ key: `domain-expired-${d.name}`, level: 'bad', kind: 'domains', text: `${d.name} expired on ${d.expiry}.` })
    else if (d.daysLeft !== null && !d.autoRenew && d.daysLeft <= DOMAIN_ALERT_DAYS[0]) attention.push({ key: `domain-${d.name}`, level: d.daysLeft <= 14 ? 'bad' : 'warn', kind: 'domains', text: `${d.name} expires in ${d.daysLeft} day${d.daysLeft === 1 ? '' : 's'} and won't renew by itself (auto-renew is off).` })
    if (d.status && !/^(ok|active|clientTransferProhibited|serverTransferProhibited|registered)$/i.test(d.status) && !(d.daysLeft !== null && d.daysLeft < 0)) attention.push({ key: `domain-status-${d.name}-${d.status}`, level: 'warn', kind: 'domains', text: `${d.name} is ${d.status}.` })
  }
  for (const h of snap.hosting) {
    if (!isActive(h.status)) attention.push({ key: `status-${h.id}-${h.status}`, level: 'warn', kind: h.email ? 'email' : 'hosting', text: `${h.email ? h.username : `${h.plan || 'Hosting'} for ${h.domain}`} is ${h.status.toLowerCase()}.` })
    else if (h.diskUsedMb !== null && h.diskLimitMb && h.diskUsedMb / h.diskLimitMb >= 0.9) attention.push({ key: `full-${h.id}`, level: 'warn', kind: h.email ? 'email' : 'hosting', text: `${h.email ? h.username : h.domain} is ${Math.round((h.diskUsedMb / h.diskLimitMb) * 100)}% full.` })
  }
  for (const c of certs) if (c.daysLeft !== null && c.daysLeft >= 0 && c.daysLeft <= SSL_ALERT_DAYS && isActive(c.status)) attention.push({ key: `ssl-${c.id}`, level: 'warn', kind: 'ssl', text: `The SSL certificate for ${c.commonName} expires in ${c.daysLeft} day${c.daysLeft === 1 ? '' : 's'}.` })
  const lowDays = opts.lowBalanceDays ?? 30
  if (topUpBy && daysBetween(today, topUpBy) <= lowDays) attention.unshift({ key: `balance-${topUpBy}`, level: 'bad', kind: 'balance', text: `The balance runs out by ${topUpBy}: top up before then or renewals will fail.` })

  return { fetchedAt: snap.fetchedAt, balance: snap.balance, monthly: total, monthlyEx: totalEx, byKind, due30, next12, charges, months, topUpBy, domains, mail, hosting, certs, m365, attention, notes }
}

// ---------- alert emails ----------

export type SynergyAlert = { key: string; subject: string; text: string }
/** Which alerts went out (key → when), and whether the first reading has been seen. */
export type SynergyAlertState = { primed: boolean; sent: Record<string, string> }
export function parseSynergyAlertState(json: string): SynergyAlertState {
  try { const s = JSON.parse(json || '{}') as Partial<SynergyAlertState>; return { primed: !!s.primed, sent: s.sent && typeof s.sent === 'object' ? s.sent : {} } } catch { return { primed: false, sent: {} } }
}

export type AlertChoices = { domains: boolean; balance: boolean; ssl: boolean; status: boolean; budget: number }

/**
 * The alerts that are due, once each. A domain alerts again at each of 60, 30,
 * 14 and 3 days. The first reading only notes what is already wrong (it's on
 * the page): emails start with what changes after it.
 */
export function dueSynergyAlerts(sum: SynergySummary, prev: SynergyAlertState, on: AlertChoices, money: (n: number) => string, at: string): { alerts: SynergyAlert[]; state: SynergyAlertState } {
  const want: SynergyAlert[] = []
  for (const a of sum.attention) {
    if (a.kind === 'balance') { if (on.balance) want.push({ key: a.key, subject: 'Synergy Wholesale: top up the balance', text: `${a.text}\n\nBalance now: ${sum.balance !== null ? money(sum.balance) : 'unknown'}. Due in the next 30 days: ${money(sum.due30)}.` }); continue }
    if (a.kind === 'domains' && a.key.startsWith('domain-') && !a.key.startsWith('domain-status-')) {
      if (!on.domains) continue
      const d = sum.domains.find((x) => a.key === `domain-${x.name}` || a.key === `domain-expired-${x.name}`)
      const step = d && d.daysLeft !== null && d.daysLeft >= 0 ? [...DOMAIN_ALERT_DAYS].reverse().find((n) => d.daysLeft! <= n) : 'expired'
      want.push({ key: `${a.key}-${step}`, subject: `Synergy Wholesale: ${d?.name ?? 'a domain'} ${step === 'expired' ? 'has expired' : 'is expiring'}`, text: `${a.text}\n\nRenew it in Synergy Wholesale, or turn auto-renew on, if it is still needed.` })
      continue
    }
    if (a.kind === 'ssl') { if (on.ssl) want.push({ key: a.key, subject: 'Synergy Wholesale: SSL certificate expiring', text: a.text }); continue }
    if (on.status) want.push({ key: a.key, subject: 'Synergy Wholesale: a service needs a look', text: a.text })
  }
  if (on.budget > 0 && sum.monthly > on.budget) want.push({ key: `budget-${at.slice(0, 7)}`, subject: 'Synergy Wholesale: over the monthly budget', text: `Synergy Wholesale services come to ${money(sum.monthly)} a month, over the budget of ${money(on.budget)}.` })

  const sent: Record<string, string> = {}
  const alerts: SynergyAlert[] = []
  for (const a of want) {
    if (prev.sent[a.key]) { sent[a.key] = prev.sent[a.key]; continue }
    sent[a.key] = at
    if (prev.primed) alerts.push(a)
  }
  return { alerts, state: { primed: true, sent } }
}
