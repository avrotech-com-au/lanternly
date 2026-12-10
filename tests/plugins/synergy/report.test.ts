import { describe, expect, it } from 'vitest'
import { dueSynergyAlerts, renewPriceOf, sitesUsing, summariseSynergy, type SynergySnapshot } from '@/plugins/synergy/report'

const snap = (over: Partial<SynergySnapshot> = {}): SynergySnapshot => ({
  fetchedAt: '2026-12-08T00:00:00Z', balance: 100, notes: [],
  domains: [
    { name: 'club.com.au', status: 'ok', expiry: '2027-01-02', autoRenew: true, nameServers: [], idProtect: false, created: null },
    { name: 'side.com', status: 'ok', expiry: '2026-12-28', autoRenew: false, nameServers: [], idProtect: false, created: null },
    { name: 'gone.com', status: 'ok', expiry: '2026-12-01', autoRenew: false, nameServers: [], idProtect: false, created: null },
  ],
  domainRenew: { 'com.au': 11, com: 17, au: 99 },
  hosting: [
    { id: 'h1', domain: 'club.com.au', username: 'a@club.com.au', product: 'Email Hosting', plan: 'Email 5GB', status: 'Active', server: '', billingMonths: 1, nextRenewal: '2026-12-20', diskUsedMb: 4800, diskLimitMb: 5120, created: null, email: true },
    { id: 'h2', domain: 'club.com.au', username: 'b@club.com.au', product: 'Email Hosting', plan: 'Email 5GB', status: 'Suspended', server: '', billingMonths: 1, nextRenewal: '2026-12-20', diskUsedMb: 1, diskLimitMb: 5120, created: null, email: true },
    { id: 'h3', domain: 'club.com.au', username: 'club', product: 'Custom Hosting', plan: 'cPanel', status: 'Active', server: '', billingMonths: 12, nextRenewal: '2027-02-01', diskUsedMb: 10, diskLimitMb: 100, created: null, email: false },
  ],
  packages: [{ name: 'Email 5GB', product: 'Email Hosting', price: 2.5 }, { name: 'cPanel', product: 'Custom Hosting', price: 10 }],
  certs: [{ id: 'c1', productId: '61', commonName: 'club.com.au', status: 'COMPLETED', start: null, expire: '2026-12-30' }],
  sslPrices: { 61: { name: 'RapidSSL', price: 24 } },
  subscriptions: [{ client: 'Club', company: '', product: 'M365 Basic', quantity: 2, monthlyCost: 8, status: 'Active' }],
  ...over,
})

describe('Synergy sums', () => {
  it('picks the longest matching domain ending, and the sites that use a domain', () => {
    expect(renewPriceOf('club.com.au', { au: 1, 'com.au': 11 })).toBe(11)
    expect(renewPriceOf('x.nz', { au: 1 })).toBeNull()
    expect(sitesUsing('club.com.au', [{ name: 'Club', host: 'www.club.com.au' }, { name: 'Other', host: 'notclub.com.au' }])).toEqual(['Club'])
  })

  it('costs each kind a month, with GST added to ex-GST prices', () => {
    const s = summariseSynergy(snap(), { today: '2026-12-08', pricesIncludeGst: false })
    const k = Object.fromEntries(s.byKind.map((x) => [x.kind, x]))
    expect(k.domains.count).toBe(2) // the expired one doesn't count
    expect(k.domains.monthlyEx).toBeCloseTo((11 + 17) / 12, 2)
    expect(k.email.count).toBe(1) // the suspended mailbox isn't charged
    expect(k.email.monthlyEx).toBe(2.5)
    expect(k.hosting.monthlyEx).toBe(10)
    expect(k.ssl.monthlyEx).toBe(2)
    expect(k.m365).toMatchObject({ count: 2, monthlyEx: 16, monthly: 17.6 })
    expect(s.monthly).toBeCloseTo(s.monthlyEx * 1.1, 1)
    const incl = summariseSynergy(snap(), { today: '2026-12-08', pricesIncludeGst: true })
    expect(incl.monthly).toBe(incl.monthlyEx)
  })

  it('groups mailboxes by domain and lists what falls due', () => {
    const s = summariseSynergy(snap(), { today: '2026-12-08', pricesIncludeGst: false })
    expect(s.mail).toHaveLength(1)
    expect(s.mail[0].mailboxes.map((m) => m.address)).toEqual(['a@club.com.au', 'b@club.com.au'])
    expect(s.mail[0].monthly).toBe(2.75)
    // Mailbox 20 Dec (2.75), M365 1 Jan (17.60), domain 2 Jan (12.10) are within 30 days; the SSL renewal is "maybe".
    expect(s.charges.slice(0, 4).map((c) => c.what)).toEqual(['a@club.com.au', 'club.com.au', 'Microsoft 365 licences', 'club.com.au'])
    expect(s.due30).toBeCloseTo(2.75 + 26.4 + 17.6 + 12.1, 2)
    expect(s.charges.filter((c) => c.kind === 'hosting')[0]).toMatchObject({ date: '2027-02-01', amount: 132 })
  })

  it('says when the balance runs out and what needs a look', () => {
    const s = summariseSynergy(snap({ balance: 25 }), { today: '2026-12-08', pricesIncludeGst: false })
    expect(s.topUpBy).toBe('2027-01-02') // 2.75 + 17.60 + 12.10 > 25 on 2 Jan (the SSL renewal isn't automatic)
    const keys = s.attention.map((a) => a.key)
    expect(keys[0]).toBe('balance-2027-01-02')
    expect(keys).toEqual(expect.arrayContaining(['domain-side.com', 'domain-expired-gone.com', 'status-h2-Suspended', 'full-h1', 'ssl-c1']))
    expect(summariseSynergy(snap({ balance: 10_000 }), { today: '2026-12-08', pricesIncludeGst: false }).topUpBy).toBeNull()
  })

  it('emails each alert once, and not what was wrong on the first reading', () => {
    const on = { domains: true, balance: true, ssl: true, status: true, budget: 20 }
    const money = (n: number) => `A$${n.toFixed(2)}`
    const first = dueSynergyAlerts(summariseSynergy(snap(), { today: '2026-12-08', pricesIncludeGst: false }), { primed: false, sent: {} }, on, money, '2026-12-08T00:00:00Z')
    expect(first.alerts).toEqual([])
    expect(first.state.primed).toBe(true)
    // Ten days later side.com crosses 14 days, and the budget month changes.
    const later = summariseSynergy(snap(), { today: '2026-12-18', pricesIncludeGst: false })
    const second = dueSynergyAlerts(later, first.state, on, money, '2027-01-02T00:00:00Z')
    expect(second.alerts.map((a) => a.key)).toEqual(expect.arrayContaining(['domain-side.com-14', 'budget-2027-01']))
    expect(second.alerts.some((a) => a.key.startsWith('status-h2'))).toBe(false)
    const third = dueSynergyAlerts(later, second.state, on, money, '2027-01-02T01:00:00Z')
    expect(third.alerts).toEqual([])
  })
})
