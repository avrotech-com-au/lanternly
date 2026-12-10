import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { QUERIES, RAILWAY_API, isReadOnlyDocument } from '@/plugins/railway/client'

function filesUnder(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name)
    return e.isDirectory() ? filesUnder(p) : /\.(ts|tsx|mjs|js)$/.test(e.name) ? [p] : []
  })
}

describe('Railway client is read only', () => {
  it('every named question is a plain query', () => {
    for (const [name, doc] of Object.entries(QUERIES)) {
      expect(isReadOnlyDocument(doc), name).toBe(true)
      expect(doc, name).not.toMatch(/\bmutation\b|\bsubscription\b/i)
    }
  })

  it('refuses anything that is not a query', () => {
    expect(isReadOnlyDocument('mutation { projectDelete(id: "x") }')).toBe(false)
    expect(isReadOnlyDocument('subscription { deploymentLogs }')).toBe(false)
    expect(isReadOnlyDocument('{ me { id } }')).toBe(false)
    expect(isReadOnlyDocument('query A { me { id } } mutation B { x }')).toBe(false)
    expect(isReadOnlyDocument('# comment\nquery A { me { id } }')).toBe(true)
  })

  it('no other file talks to Railway', () => {
    const root = path.resolve(__dirname, '../../../src')
    const callers = filesUnder(root).filter((f) => fs.readFileSync(f, 'utf8').includes('backboard.railway'))
    expect(callers.map((f) => path.relative(root, f))).toEqual([path.join('plugins', 'railway', 'client.ts')])
    expect(RAILWAY_API).toBe('https://backboard.railway.com/graphql/v2')
  })

  it('only client.ts builds queries or sends documents', () => {
    const dir = path.resolve(__dirname, '../../../src/plugins/railway')
    for (const f of filesUnder(dir)) {
      if (f.endsWith('client.ts')) continue
      const text = fs.readFileSync(f, 'utf8')
      expect(text, f).not.toMatch(/\bfetch\(/)
      expect(text, f).not.toMatch(/\bmutation\b/)
    }
  })
})
