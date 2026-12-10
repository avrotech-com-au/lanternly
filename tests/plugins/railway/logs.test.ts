import { describe, expect, it } from 'vitest'
import { QUERIES, isReadOnlyDocument } from '@/plugins/railway/client'
import { fakeRailwayAnswer } from '@/plugins/railway/fake'
import { maskLogLine } from '@/plugins/railway/mask'

describe('Railway logs', () => {
  it('the log, deployment and usage questions are plain queries', () => {
    for (const k of ['deployments', 'deployLogs', 'buildLogs', 'httpLogs', 'metrics'] as const) expect(isReadOnlyDocument(QUERIES[k]), k).toBe(true)
  })

  it('blanks out secrets before a line is shown', () => {
    expect(maskLogLine('Connected to postgres://app:s3cretpass@db.internal:5432/app')).toBe('Connected to postgres://app:••••@db.internal:5432/app')
    expect(maskLogLine('STRIPE_SECRET_KEY=sk_live_51abcdefghijk loaded')).toBe('STRIPE_SECRET_KEY=•••• loaded')
    expect(maskLogLine('Authorization: Bearer abcdefghijklmnop1234')).not.toContain('abcdefghijklmnop1234')
    expect(maskLogLine('token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop')).toBe('token ••••')
    expect(maskLogLine('db_password: "hunter2x"')).toBe('db_password: "••••"')
    expect(maskLogLine('the token value tok_0123456789 leaked', ['tok_0123456789'])).toBe('the token value •••• leaked')
    expect(maskLogLine('GET /api/health 200 3ms')).toBe('GET /api/health 200 3ms')
  })

  it('practice mode answers the new questions', () => {
    const logs = fakeRailwayAnswer(QUERIES.deployLogs, new Date(), { deploymentId: 'x', limit: 20, filter: '' }) as { data: { deploymentLogs: unknown[] } }
    expect(logs.data.deploymentLogs.length).toBe(20)
    const http = fakeRailwayAnswer(QUERIES.httpLogs, new Date(), { beforeLimit: 10 }) as { data: { httpLogs: unknown[] } }
    expect(http.data.httpLogs.length).toBe(10)
  })
})
