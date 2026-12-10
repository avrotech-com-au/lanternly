import { afterEach, describe, expect, it } from 'vitest'
import { createAdmin, rememberDays, renewRemembered, setAdminPassword } from '@/lib/auth'
import { db } from '@/lib/db'
import { freshEnv } from './setup'

freshEnv()

const DAY = 86400000
const expiry = (hash: string) => (db().prepare('SELECT expires_at FROM sessions WHERE token_hash = ?').get(hash) as { expires_at: string } | undefined)?.expires_at

describe('remember this device', () => {
  afterEach(() => { delete process.env.DEPLOYER_REMEMBER_DAYS })

  it('defaults to 30 days; 0 turns it off; capped at a year', () => {
    expect(rememberDays()).toBe(30)
    process.env.DEPLOYER_REMEMBER_DAYS = '0'
    expect(rememberDays()).toBe(0)
    process.env.DEPLOYER_REMEMBER_DAYS = 'off'
    expect(rememberDays()).toBe(0)
    process.env.DEPLOYER_REMEMBER_DAYS = '7'
    expect(rememberDays()).toBe(7)
    process.env.DEPLOYER_REMEMBER_DAYS = '9999'
    expect(rememberDays()).toBe(365)
  })

  it('slides the session to 30 days from use, at most once an hour', () => {
    const id = createAdmin('remember@example.com', '', 'a long enough password')
    const t0 = Date.UTC(2026, 11, 1)
    const start = new Date(t0 + 30 * DAY).toISOString()
    db().prepare("INSERT INTO sessions (token_hash, admin_id, second_factor, expires_at, created_at, remember) VALUES ('r1', ?, 1, ?, '2026-12-01', 1)").run(id, start)
    renewRemembered('r1', start, t0 + 30 * 60000) // half an hour later: no write
    expect(expiry('r1')).toBe(start)
    renewRemembered('r1', start, t0 + 20 * DAY) // used 20 days later
    expect(expiry('r1')).toBe(new Date(t0 + 50 * DAY).toISOString())
    process.env.DEPLOYER_REMEMBER_DAYS = '0'
    renewRemembered('r1', expiry('r1')!, t0 + 40 * DAY) // switched off: runs out on its date
    expect(expiry('r1')).toBe(new Date(t0 + 50 * DAY).toISOString())
  })

  it('a password change ends remembered sessions too', () => {
    const id = createAdmin('remember2@example.com', '', 'a long enough password')
    db().prepare("INSERT INTO sessions (token_hash, admin_id, second_factor, expires_at, created_at, remember) VALUES ('r2', ?, 1, '2999-01-01', '2026-12-01', 1)").run(id)
    setAdminPassword(id, 'a brand new long password')
    expect(expiry('r2')).toBeUndefined()
  })
})
