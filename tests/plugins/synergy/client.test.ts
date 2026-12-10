import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { COMMANDS, SYNERGY_API, isLoginStatus, isReadOnlyCommand } from '@/plugins/synergy/client'
import { buildEnvelope, readAnswer } from '@/plugins/synergy/soap'

function filesUnder(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? filesUnder(p) : /\.(ts|tsx|mjs|js)$/.test(e.name) ? [p] : []
  })
}

// Synergy's real answer to a wrong login (seen 2026-12-08), for the reader.
const LOGIN_FAILED = '<?xml version="1.0" encoding="UTF-8"?>\n<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns1="urn:WholesaleSystem" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:SOAP-ENC="http://schemas.xmlsoap.org/soap/encoding/" SOAP-ENV:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><SOAP-ENV:Body><ns1:listDomainsResponse xmlns:ns1="urn:WholesaleSystem"><return xsi:type="tns:bulkDomainInfoResponse"><status xsi:type="xsd:string">ERR_LOGIN_FAILED</status><errorMessage xsi:type="xsd:string">Unable to login to Synergy Wholesale system</errorMessage></return></ns1:listDomainsResponse></SOAP-ENV:Body></SOAP-ENV:Envelope>'

describe('Synergy client is read only', () => {
  it('every command on the list only looks things up', () => {
    for (const c of COMMANDS) expect(isReadOnlyCommand(c), c).toBe(true)
  })

  it('refuses anything else', () => {
    for (const c of ['domainRegister', 'renewDomain', 'updateNameServers', 'hostingCreateService', 'hostingTerminateService', 'deleteDomain', 'transferDomain', 'SSL_purchaseSSLCertificate', 'hostingGetService', 'hostingGetLogin', 'enableAutoRenewal', 'listDomainsAndDelete']) {
      expect(isReadOnlyCommand(c), c).toBe(false)
    }
  })

  it('no other file talks to Synergy, and none sends requests', () => {
    const root = path.resolve(__dirname, '../../../src')
    const callers = filesUnder(root).filter((f) => fs.readFileSync(f, 'utf8').includes('api.synergywholesale.com'))
    expect(callers.map((f) => path.relative(root, f))).toEqual([path.join('plugins', 'synergy', 'client.ts')])
    expect(SYNERGY_API).toBe('https://api.synergywholesale.com/')
    for (const f of filesUnder(path.resolve(root, 'plugins/synergy'))) {
      if (f.endsWith('client.ts')) continue
      expect(fs.readFileSync(f, 'utf8'), f).not.toMatch(/\bfetch\(/)
    }
  })
})

describe('SOAP', () => {
  it('builds the envelope Synergy expects', () => {
    const xml = buildEnvelope('listDomains', { resellerID: '123', apiKey: 'a<b&c', page: 2 })
    expect(xml).toContain('<ns1:listDomains><request xsi:type="ns1:listDomainsRequest">')
    expect(xml).toContain('<resellerID xsi:type="xsd:string">123</resellerID>')
    expect(xml).toContain('<apiKey xsi:type="xsd:string">a&lt;b&amp;c</apiKey>')
    expect(xml).toContain('<page xsi:type="xsd:int">2</page>')
    expect(() => buildEnvelope('list Domains', {})).toThrow()
    expect(() => buildEnvelope('x', { 'a b': '1' })).toThrow()
  })

  it('reads a real answer', () => {
    const a = readAnswer(LOGIN_FAILED)
    expect(a).toEqual({ value: { status: 'ERR_LOGIN_FAILED', errorMessage: 'Unable to login to Synergy Wholesale system' } })
  })

  it('reads arrays, maps, nil and faults, and refuses DTDs', () => {
    const xml = '<E:Envelope xmlns:E="x"><E:Body><r><return><list SOAP-ENC:arrayType="x[2]" xsi:type="SOAP-ENC:Array"><item><a>1</a></item><item><a>2&amp;3</a></item></list><map xsi:type="ns2:Map"><item><key>k</key><value>v</value></item></map><none xsi:nil="true"/><empty xsi:type="SOAP-ENC:Array"/></return></r></E:Body></E:Envelope>'
    expect(readAnswer(xml)).toEqual({ value: { list: [{ a: '1' }, { a: '2&3' }], map: { k: 'v' }, none: null, empty: [] } })
    expect(readAnswer('<E:Envelope><E:Body><E:Fault><faultstring>Bad</faultstring></E:Fault></E:Body></E:Envelope>')).toEqual({ fault: 'Bad' })
    expect(() => readAnswer('<!DOCTYPE x [<!ENTITY e "x">]><x/>')).toThrow()
    expect(() => readAnswer('<a><b></a>')).toThrow()
  })

  it('tells a refused login from other errors by whole words', () => {
    for (const st of ['ERR_LOGIN_FAILED', 'ERR_IP_NOT_ALLOWED', 'ERR_AUTHENTICATION_FAILED', 'ERR_ACCESS_DENIED']) expect(isLoginStatus(st)).toBe(true)
    for (const st of ['ERR_SUBSCRIPTIONLISTCLIENTS_FAILED', 'ERR_SUBSCRIPTION_LIST_FAILED', 'ERR_SHIPPING', 'OK', 'ERR_DOMAIN_NOT_FOUND']) expect(isLoginStatus(st)).toBe(false)
  })
})
