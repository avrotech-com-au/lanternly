// Practice mode (DEPLOYER_FAKE_ENGINE=1): a pretend Synergy Wholesale account,
// answered as SOAP so the real reader (soap.ts, api.ts) is exercised.

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Plain data as a SOAP-encoded value (lists as SOAP-ENC arrays of item). */
export function toSoapXml(name: string, v: unknown): string {
  if (v === null || v === undefined) return `<${name} xsi:nil="true"/>`
  if (Array.isArray(v)) return `<${name} SOAP-ENC:arrayType="xsd:anyType[${v.length}]" xsi:type="SOAP-ENC:Array">${v.map((x) => toSoapXml('item', x)).join('')}</${name}>`
  if (typeof v === 'object') return `<${name} xsi:type="SOAP-ENC:Struct">${Object.entries(v as Record<string, unknown>).map(([k, x]) => toSoapXml(k, x)).join('')}</${name}>`
  return `<${name} xsi:type="xsd:string">${esc(String(v))}</${name}>`
}

/** A whole SOAP answer for a command. */
export function soapAnswer(command: string, value: Record<string, unknown>): string {
  return '<?xml version="1.0" encoding="UTF-8"?><SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns1="urn:WholesaleSystem" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:SOAP-ENC="http://schemas.xmlsoap.org/soap/encoding/">'
    + `<SOAP-ENV:Body><ns1:${command}Response>${toSoapXml('return', value)}</ns1:${command}Response></SOAP-ENV:Body></SOAP-ENV:Envelope>`
}

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10)

export const FAKE_SYNERGY: Record<string, (identifier: string) => Record<string, unknown>> = {
  balanceQuery: () => ({ status: 'OK', balance: '412.60' }),
  listDomains: () => ({
    status: 'OK', page: '1', limit: '500',
    domainList: [
      { domainName: 'harbourtech.com.au', domain_status: 'ok', domain_expiry: `${day(212)} 10:00:00`, autoRenew: '1', nameServers: ['ns1.nameserver.net.au', 'ns2.nameserver.net.au'], idProtect: '', createdDate: '2019-03-02', domainPassword: 'never-kept', contacts: { registrant: { email: 'x@example.com' } } },
      { domainName: 'clubpages.site', domain_status: 'ok', domain_expiry: `${day(48)} 10:00:00`, autoRenew: '1', nameServers: ['ns1.nameserver.net.au'], idProtect: 'Enabled', createdDate: '2025-01-15' },
      { domainName: 'riverside.com.au', domain_status: 'ok', domain_expiry: `${day(26)} 10:00:00`, autoRenew: '0', nameServers: ['ns1.nameserver.net.au'], createdDate: '2021-06-01' },
      { domainName: 'lakesidetennis.org.au', domain_status: 'ok', domain_expiry: `${day(301)} 10:00:00`, autoRenew: '1', nameServers: ['ns1.nameserver.net.au'], createdDate: '2023-09-12' },
      { domainName: 'oldproject.com', domain_status: 'clientHold', domain_expiry: `${day(-9)} 10:00:00`, autoRenew: '0', nameServers: [], createdDate: '2020-01-20' },
    ],
  }),
  getDomainPricing: () => ({
    status: 'OK',
    pricing: [
      { tld: 'com.au', minPeriod: '1', register_1_year: '11.00', renew: '11.00' },
      { tld: 'org.au', minPeriod: '1', renew: '11.00' },
      { tld: 'site', minPeriod: '1', renew: '32.50' },
      { tld: 'com', minPeriod: '1', renew: '16.95' },
    ],
  }),
  listHosting: () => ({
    status: 'OK',
    hoidList: [
      { hoid: '9001', domain: 'harbourtech.com.au', username: 'owner@harbourtech.com.au', password: 'never-kept', product: 'Email Hosting', plan: 'Email 5GB', serviceStatus: 'Active', server: 'mail1', billingPeriod: '1', nextRenewalDue: day(18), diskUsage: '1830', diskLimit: '5120', createdDate: '2019-03-05' },
      { hoid: '9002', domain: 'harbourtech.com.au', username: 'support@harbourtech.com.au', product: 'Email Hosting', plan: 'Email 5GB', serviceStatus: 'Active', server: 'mail1', billingPeriod: '1', nextRenewalDue: day(18), diskUsage: '4870', diskLimit: '5120', createdDate: '2019-03-05' },
      { hoid: '9003', domain: 'riverside.com.au', username: 'sales@riverside.com.au', product: 'Email Hosting', plan: 'Email 10GB', serviceStatus: 'Active', server: 'mail2', billingPeriod: '12', nextRenewalDue: day(140), diskUsage: '2100', diskLimit: '10240', createdDate: '2021-06-03' },
      { hoid: '9004', domain: 'riverside.com.au', username: 'info@riverside.com.au', product: 'Email Hosting', plan: 'Email 5GB', serviceStatus: 'Suspended', server: 'mail2', billingPeriod: '1', nextRenewalDue: day(-3), diskUsage: '120', diskLimit: '5120', createdDate: '2021-06-03' },
      { hoid: '9100', domain: 'lakesidetennis.org.au', username: 'lakesidetennis', product: 'Custom Hosting', plan: 'cPanel Starter', serviceStatus: 'Active', server: 'syd-cp4', billingPeriod: '12', nextRenewalDue: day(75), diskUsage: '640', diskLimit: '10240', bandwidth: '3.2', createdDate: '2023-09-12' },
    ],
  }),
  hostingListPackages: () => ({
    status: 'OK',
    packages: [
      { name: 'Email 5GB', product: 'Email Hosting', price: '2.50' },
      { name: 'Email 10GB', product: 'Email Hosting', price: '4.00' },
      { name: 'cPanel Starter', product: 'Custom Hosting', price: '9.95' },
    ],
  }),
  SSL_listAllCerts: () => ({
    status: 'OK',
    certs: [
      { certID: '5501', productID: '61', commonName: 'lakesidetennis.org.au', status: 'COMPLETED', startDate: day(-340), expireDate: day(25), orderDate: day(-341), csr: 'never-kept' },
      { certID: '5502', productID: '62', commonName: '*.riverside.com.au', status: 'COMPLETED', startDate: day(-100), expireDate: day(265) },
    ],
  }),
  getSSLPricing: () => ({ status: 'OK', pricing: [{ productID: '61', productName: 'RapidSSL', price: '19.00' }, { productID: '62', productName: 'RapidSSL Wildcard', price: '165.00' }] }),
  subscriptionListClients: () => ({ status: 'OK', clientsList: [{ clientId: 'C100', name: 'Riverside Traders', company: 'Riverside Traders Pty Ltd', status: 'Active', totalSubscriptions: '2' }] }),
  subscriptionListClientSubscriptions: (identifier) => identifier === 'C100'
    ? { status: 'OK', subscriptionList: [
      { subscriptionId: 'S1', productName: 'Microsoft 365 Business Basic', productType: 'M365', monthlyCost: '8.25', quantity: '3', subscriptionStatus: 'Active' },
      { subscriptionId: 'S2', productName: 'Exchange Online (Plan 1)', productType: 'M365', monthlyCost: '5.95', quantity: '1', subscriptionStatus: 'Active' },
    ] }
    : { status: 'OK', subscriptionList: [] },
  listMailForwards: () => ({ status: 'OK', forwards: [] }),
}

export function fakeSynergyAnswer(command: string, identifier = ''): string {
  const f = FAKE_SYNERGY[command]
  if (!f) return soapAnswer(command, { status: 'ERR_UNKNOWN_COMMAND', errorMessage: 'Not in practice mode' })
  return soapAnswer(command, f(identifier))
}
