// The only code that talks to Synergy Wholesale. Read only by construction:
// Synergy's API keys can do everything (register, renew, delete), so this file
// only ever sends one of the read commands listed below and refuses anything
// else before it leaves the server (tests/plugins/synergy/client.test.ts checks
// the list and that no other file calls Synergy).

import { fakeSynergyAnswer } from './fake'
import { buildEnvelope, readAnswer, SOAP_NS, type SoapValue } from './soap'

export const SYNERGY_API = 'https://api.synergywholesale.com/'

/**
 * Every command the deployer sends. Only lookups: none of them registers,
 * renews, changes or deletes anything, and none returns a password we keep
 * (answers are cleaned in api.ts).
 */
export const COMMANDS = [
  'balanceQuery',
  'listDomains',
  'getDomainPricing',
  'listHosting',
  'hostingListPackages',
  'SSL_listAllCerts',
  'getSSLPricing',
  'subscriptionListClients',
  'subscriptionListClientSubscriptions',
  'listMailForwards',
] as const

export type SynergyCommand = typeof COMMANDS[number]

/** A command name that only reads: on the list, and nothing that sounds like a change. */
export function isReadOnlyCommand(cmd: string): boolean {
  if (!(COMMANDS as readonly string[]).includes(cmd)) return false
  return !/(update|create|delete|remove|register|renew|transfer(?!red)|purchase|order|change|set|enable|disable|suspend|unsuspend|cancel|lock|unlock|add|modify|resend|reissue|revoke|move|push|terminate)/i.test(cmd.replace(/^(list|get|query|bulk)/i, ''))
}

export class SynergyError extends Error {
  /** Synergy refused the reseller ID / API key, or the deployer's address isn't allowed. */
  readonly unauthorized: boolean
  readonly status: string
  constructor(message: string, unauthorized = false, status = '') {
    super(message)
    this.unauthorized = unauthorized
    this.status = status
  }
}

type Fetcher = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; text: () => Promise<string> }>
const g = globalThis as unknown as { __synergyFetch?: Fetcher }
const practiceMode = () => ['1', 'true', 'yes', 'on'].includes((process.env.DEPLOYER_FAKE_ENGINE || '').toLowerCase())
/** Practice mode answers from ./fake.ts, without the network. */
const practiceFetch: Fetcher = async (_url, init) => {
  const cmd = /<ns1:([A-Za-z_]+)>/.exec(init.body)?.[1] ?? ''
  const identifier = /<identifier[^>]*>([^<]*)</.exec(init.body)?.[1] ?? ''
  return { ok: true, status: 200, text: async () => fakeSynergyAnswer(cmd, identifier) }
}
/** Tests only: answer Synergy's commands without the network. */
export function setSynergyFetchForTests(f: Fetcher | undefined) { g.__synergyFetch = f }

/**
 * A status that means Synergy refused the login or the deployer's address.
 * Matched on whole words of the status: "IP" inside SUBSCRIPTION once made a
 * failed Microsoft 365 lookup read as a bad login.
 */
export function isLoginStatus(status: string): boolean {
  const words = status.toUpperCase().split('_')
  if (words[0] !== 'ERR') return false
  return words.slice(1).some((w) => w === 'IP' || w === 'LOGIN' || w === 'ACCESS' || w.startsWith('AUTH'))
}

/**
 * Sends one read command with the reseller ID and API key. Returns the answer's
 * fields (status OK or an empty list), or throws SynergyError.
 */
export async function synergyCall(creds: { resellerId: string; apiKey: string }, command: SynergyCommand, params: Record<string, SoapValue> = {}): Promise<Record<string, unknown>> {
  if (!isReadOnlyCommand(command)) throw new SynergyError('Refused: the deployer only reads from Synergy Wholesale.')
  if (!creds.resellerId || !creds.apiKey) throw new SynergyError('No Synergy Wholesale reseller ID and API key saved.', true)
  const doFetch: Fetcher = g.__synergyFetch ?? (practiceMode() ? practiceFetch : (url, init) => fetch(url, init))
  const body = buildEnvelope(command, { resellerID: creds.resellerId, apiKey: creds.apiKey, ...params })
  let res: Awaited<ReturnType<Fetcher>>
  try {
    res = await doFetch(SYNERGY_API, {
      method: 'POST',
      headers: { 'content-type': 'text/xml; charset=utf-8', soapaction: `"${SOAP_NS}#${command}"` },
      body,
      signal: AbortSignal.timeout(30_000),
    })
  } catch (err) {
    throw new SynergyError(`Synergy Wholesale couldn't be reached: ${(err as Error).message}`)
  }
  const text = await res.text().catch(() => '')
  let answer: ReturnType<typeof readAnswer>
  try { answer = readAnswer(text) } catch { throw new SynergyError(`Synergy Wholesale answered ${res.status} with something that isn't SOAP.`) }
  if ('fault' in answer) throw new SynergyError(`Synergy Wholesale said: ${answer.fault.slice(0, 200)}`)
  const value = answer.value
  const status = String(value.status ?? '')
  const message = String(value.errorMessage ?? '').trim()
  if (status && !/^OK/i.test(status)) {
    // An empty list comes back as an error status on some commands: treat it as nothing found.
    if (/^ERR_.*(NO|NOT_FOUND|EMPTY)/i.test(status) && /no |not found|none/i.test(message)) return { ...value, empty: true }
    const unauthorized = isLoginStatus(status)
    const why = unauthorized ? `${message || status}. Check the reseller ID and API key, and that the deployer's address is allowed under Account Functions › API Information.` : `${message || status}`
    throw new SynergyError(`Synergy Wholesale said: ${why}`, unauthorized, status)
  }
  return value
}
