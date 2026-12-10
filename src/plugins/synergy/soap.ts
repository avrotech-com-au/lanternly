// SOAP for Synergy Wholesale's API, by hand: the request envelope and a small
// XML reader for the answer. Pure (no network); client.ts sends what this builds.
//
// Synergy's service is rpc/encoded (namespace urn:WholesaleSystem). Every
// command takes one struct named `request` and answers one struct named
// `return`, e.g. { status: 'OK', errorMessage: '', balance: '412.60' }.

export const SOAP_NS = 'urn:WholesaleSystem'

export type SoapValue = string | number | boolean | string[]

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const NAME = /^[A-Za-z_][A-Za-z0-9_]*$/

/** The SOAP envelope for one command. Parameter names must be plain words. */
export function buildEnvelope(command: string, params: Record<string, SoapValue>): string {
  if (!NAME.test(command)) throw new Error(`Not a command name: ${command}`)
  const parts = Object.entries(params).map(([k, v]) => {
    if (!NAME.test(k)) throw new Error(`Not a parameter name: ${k}`)
    if (Array.isArray(v)) return `<${k} xsi:type="SOAP-ENC:Array" SOAP-ENC:arrayType="xsd:string[${v.length}]">${v.map((x) => `<item xsi:type="xsd:string">${esc(String(x))}</item>`).join('')}</${k}>`
    if (typeof v === 'number') return `<${k} xsi:type="xsd:int">${Math.trunc(v)}</${k}>`
    if (typeof v === 'boolean') return `<${k} xsi:type="xsd:boolean">${v ? 'true' : 'false'}</${k}>`
    return `<${k} xsi:type="xsd:string">${esc(v)}</${k}>`
  }).join('')
  return '<?xml version="1.0" encoding="UTF-8"?>'
    + `<SOAP-ENV:Envelope xmlns:SOAP-ENV="http://schemas.xmlsoap.org/soap/envelope/" xmlns:ns1="${SOAP_NS}" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:SOAP-ENC="http://schemas.xmlsoap.org/soap/encoding/" SOAP-ENV:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">`
    + `<SOAP-ENV:Body><ns1:${command}><request xsi:type="ns1:${command}Request">${parts}</request></ns1:${command}></SOAP-ENV:Body></SOAP-ENV:Envelope>`
}

// ---------- a small XML reader ----------

export type XmlNode = { name: string; attrs: Record<string, string>; children: XmlNode[]; text: string }

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
function decode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m
    }
    return ENTITIES[e] ?? m
  })
}

/** Parses XML into nodes (no DTDs, no namespaces resolved: names keep their prefix). Throws on broken XML. */
export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: '#root', attrs: {}, children: [], text: '' }
  const stack: XmlNode[] = [root]
  let i = 0
  const n = xml.length
  while (i < n) {
    const lt = xml.indexOf('<', i)
    if (lt < 0) { stack[stack.length - 1].text += decode(xml.slice(i)); break }
    if (lt > i) stack[stack.length - 1].text += decode(xml.slice(i, lt))
    if (xml.startsWith('<?', lt)) { const e = xml.indexOf('?>', lt); if (e < 0) throw new Error('Broken XML'); i = e + 2; continue }
    if (xml.startsWith('<!--', lt)) { const e = xml.indexOf('-->', lt); if (e < 0) throw new Error('Broken XML'); i = e + 3; continue }
    if (xml.startsWith('<![CDATA[', lt)) { const e = xml.indexOf(']]>', lt); if (e < 0) throw new Error('Broken XML'); stack[stack.length - 1].text += xml.slice(lt + 9, e); i = e + 3; continue }
    if (xml.startsWith('<!', lt)) throw new Error('XML with a DTD is not accepted')
    const gt = xml.indexOf('>', lt)
    if (gt < 0) throw new Error('Broken XML')
    const inner = xml.slice(lt + 1, gt)
    i = gt + 1
    if (inner.startsWith('/')) {
      const name = inner.slice(1).trim()
      const top = stack.pop()
      if (!top || top.name !== name || !stack.length) throw new Error('Broken XML: tags don\'t match')
      continue
    }
    const selfClosing = inner.endsWith('/')
    const body = selfClosing ? inner.slice(0, -1) : inner
    const m = /^([^\s/>]+)/.exec(body)
    if (!m) throw new Error('Broken XML')
    const node: XmlNode = { name: m[1], attrs: {}, children: [], text: '' }
    const attrRe = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g
    let a: RegExpExecArray | null
    while ((a = attrRe.exec(body.slice(m[1].length)))) node.attrs[a[1]] = decode(a[3] ?? a[4] ?? '')
    stack[stack.length - 1].children.push(node)
    if (!selfClosing) stack.push(node)
  }
  if (stack.length !== 1) throw new Error('Broken XML: unclosed tags')
  return root
}

const local = (name: string) => name.slice(name.indexOf(':') + 1)
const attrLocal = (node: XmlNode, key: string): string | undefined => {
  for (const [k, v] of Object.entries(node.attrs)) if (local(k) === key) return v
  return undefined
}

/**
 * A SOAP-encoded value as plain data: a struct becomes an object, an array
 * (SOAP-ENC:Array, or children all called "item") a list, an Apache Map
 * (item/key/value) an object, anything else its text. xsi:nil is null.
 */
export function toValue(node: XmlNode): unknown {
  if (attrLocal(node, 'nil') === 'true') return null
  const type = attrLocal(node, 'type') ?? ''
  const kids = node.children
  if (!kids.length) return /Array$/.test(type) ? [] : node.text.trim()
  const isMap = /:Map$|^Map$/.test(type) || kids.every((k) => local(k.name) === 'item' && k.children.some((c) => local(c.name) === 'key') && k.children.some((c) => local(c.name) === 'value'))
  if (isMap && kids.length) {
    const out: Record<string, unknown> = {}
    for (const k of kids) {
      const key = k.children.find((c) => local(c.name) === 'key')
      const value = k.children.find((c) => local(c.name) === 'value')
      if (key) out[key.text.trim()] = value ? toValue(value) : null
    }
    return out
  }
  if (/Array$/.test(type) || kids.every((k) => local(k.name) === 'item')) return kids.map(toValue)
  const out: Record<string, unknown> = {}
  for (const k of kids) out[local(k.name)] = toValue(k)
  return out
}

/** The `return` of a SOAP answer, or the fault's text. Throws when the answer isn't SOAP. */
export function readAnswer(xml: string): { value: Record<string, unknown> } | { fault: string } {
  const root = parseXml(xml)
  const env = root.children.find((c) => local(c.name) === 'Envelope')
  const body = env?.children.find((c) => local(c.name) === 'Body')
  if (!body) throw new Error('The answer has no SOAP body.')
  const first = body.children[0]
  if (!first) throw new Error('The SOAP body is empty.')
  if (local(first.name) === 'Fault') {
    const text = first.children.find((c) => local(c.name) === 'faultstring')?.text.trim()
    return { fault: text || 'SOAP fault' }
  }
  const ret = first.children[0]
  const value = ret ? toValue(ret) : {}
  return { value: value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {} }
}
