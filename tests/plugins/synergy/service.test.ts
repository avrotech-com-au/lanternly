import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { freshEnv } from '../../setup'
import { db } from '@/lib/db'
import { getSettings, saveSettings } from '@/lib/settings'
import { setPluginOn } from '@/plugins'
import { hostingCosts } from '@/plugins/server'
import { setSynergyFetchForTests } from '@/plugins/synergy/client'
import { fakeSynergyAnswer, soapAnswer } from '@/plugins/synergy/fake'
import { latestSynergySnapshot, refreshSynergy, setSynergyAlertSenderForTests, synergySummary } from '@/plugins/synergy/service'

let sent: { command: string; body: string; action: string }[] = []
let loginOk = true
let noM365 = false

beforeEach(() => {
  freshEnv()
  sent = []; loginOk = true; noM365 = false
  setSynergyFetchForTests(async (_url, init) => {
    const command = /<ns1:([A-Za-z_]+)>/.exec(init.body)?.[1] ?? ''
    sent.push({ command, body: init.body, action: init.headers.soapaction })
    const text = noM365 && command === 'subscriptionListClients' ? soapAnswer(command, { status: 'ERR_SUBSCRIPTIONLISTCLIENTS_FAILED', errorMessage: 'Failed to retrieve subscriptions' }) : loginOk ? fakeSynergyAnswer(command, /<identifier[^>]*>([^<]*)</.exec(init.body)?.[1] ?? '') : soapAnswer(command, { status: 'ERR_LOGIN_FAILED', errorMessage: 'Unable to login to Synergy Wholesale system' })
    return { ok: true, status: 200, text: async () => text }
  })
  setSynergyAlertSenderForTests(() => {})
  setPluginOn('synergy', true)
  saveSettings({ synergyResellerId: '1234', synergyApiKey: 'key_0123456789abcdef' })
})
afterEach(() => { setSynergyFetchForTests(undefined); setSynergyAlertSenderForTests(undefined) })

describe('reading Synergy Wholesale', () => {
  it('reads an account with no Microsoft 365 clients (not a login problem)', async () => {
    noM365 = true
    expect(await refreshSynergy('test')).toBeNull()
    const row = db().prepare('SELECT data FROM synergy_snapshots WHERE ok = 1').get() as { data: string }
    const data = JSON.parse(row.data)
    expect(data.subscriptions).toEqual([])
    expect(data.domains.length).toBeGreaterThan(0)
    expect(data.notes.join(' ')).not.toMatch(/Microsoft 365/)
  })

  it('keeps the API key encrypted', () => {
    expect(getSettings().synergyApiKey).toBe('key_0123456789abcdef')
    const raw = db().prepare("SELECT value FROM settings WHERE key = 'synergyApiKey'").get() as { value: string }
    expect(raw.value).not.toContain('key_0123456789abcdef')
  })

  it('reads the account with lookups only and keeps no passwords', async () => {
    expect(await refreshSynergy('test')).toBeNull()
    expect(sent.every((s) => s.action === `"urn:WholesaleSystem#${s.command}"`)).toBe(true)
    expect(new Set(sent.map((s) => s.command))).toEqual(new Set(['balanceQuery', 'listDomains', 'getDomainPricing', 'hostingListPackages', 'listHosting', 'SSL_listAllCerts', 'getSSLPricing', 'subscriptionListClients', 'subscriptionListClientSubscriptions']))
    const row = db().prepare('SELECT data FROM synergy_snapshots WHERE ok = 1').get() as { data: string }
    expect(row.data).not.toMatch(/never-kept|domainPassword|password|csr|contacts/)
    const snap = latestSynergySnapshot()!
    expect(snap.balance).toBe(412.6)
    expect(snap.domains).toHaveLength(5)
    expect(snap.hosting.filter((h) => h.email)).toHaveLength(4)
    const sum = synergySummary()!
    expect(sum.mail.map((g) => g.domain)).toEqual(['harbourtech.com.au', 'riverside.com.au'])
    expect(sum.m365.reduce((n, m) => n + m.quantity, 0)).toBe(4)
    expect(hostingCosts().find((c) => c.name === 'Synergy Wholesale')).toMatchObject({ currency: 'AUD', projected: sum.monthly })
  })

  it('notes a refused login once and keeps the last reading', async () => {
    await refreshSynergy('test')
    loginOk = false
    const error = await refreshSynergy('test')
    expect(error).toMatch(/Unable to login/)
    expect(getSettings().synergyKeyBroken).toBe(true)
    expect(latestSynergySnapshot()?.balance).toBe(412.6)
    loginOk = true
    expect(await refreshSynergy('test')).toBeNull()
    expect(getSettings().synergyKeyBroken).toBe(false)
  })
})
