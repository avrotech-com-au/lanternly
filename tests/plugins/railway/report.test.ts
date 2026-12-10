import { describe, expect, it } from 'vitest'
import { dailySpend, dueRailwayAlerts, PRICE_USD, priceOf, summariseRailway, type RailwaySnapshot } from '@/plugins/railway/report'

const MIN = 43_200 // minutes in 30 days
const snap = (over: Partial<RailwaySnapshot> = {}): RailwaySnapshot => ({
  fetchedAt: '2026-12-11T00:00:00.000Z', currency: 'AUD', rate: 1.5, rateSource: 'typed', plan: 'PRO',
  currentUsage: null, periodStart: '2026-12-01T00:00:00.000Z', periodEnd: '2026-12-31T00:00:00.000Z',
  usage: { p1: { CPU_USAGE: 0.5 * MIN / 3, MEMORY_USAGE_GB: 1 * MIN / 3 }, p2: { NETWORK_TX_GB: 20 } },
  estimate: {}, projects: [{ id: 'p1', name: 'Club site' }], notes: [], ...over,
})

describe('prices', () => {
  it('prices per-minute usage like Railway', () => {
    // half a vCPU and 1 GB for a whole month = US$10 + US$10
    expect(priceOf({ CPU_USAGE: 0.5 * MIN, MEMORY_USAGE_GB: MIN })).toBeCloseTo(20, 5)
    expect(priceOf({ NETWORK_TX_GB: 10 })).toBeCloseTo(10 * PRICE_USD.NETWORK_TX_GB, 5)
    expect(priceOf(undefined)).toBe(0)
  })
})

describe('summary', () => {
  it('projects in a straight line, adds the Pro minimum and splits projects', () => {
    const sum = summariseRailway(snap(), [], 20)
    // p1 a third of a month = 20/3 US$; p2 = US$1
    expect(sum.soFar).toBeCloseTo((20 / 3 + 1) * 1.5, 1)
    expect(sum.projectionFrom).toBe('straight line')
    expect(sum.projectedUsage).toBeCloseTo((20 / 3 + 1) * 3 * 1.5, 0)
    expect(sum.projectedBill).toBe(Math.max(20 * 1.5, sum.projectedUsage))
    expect(sum.projects.map((p) => p.name)).toEqual(['Club site', 'Other projects'])
    expect(sum.projects[0].parts[0].label).toBe('CPU')
  })

  it('uses the pace of the last week when there is a reading', () => {
    const readings = [{ fetchedAt: '2026-12-04T00:00:00.000Z', periodStart: '2026-12-01T00:00:00.000Z', soFarUsd: 7 }]
    const sum = summariseRailway(snap({ currentUsage: 14 }), readings, 20)
    expect(sum.projectionFrom).toBe('pace')
    expect(sum.paceDays).toBe(7)
    // US$1 a day for the 20 days left
    expect(sum.projectedUsage).toBeCloseTo((14 + 20) * 1.5, 1)
    expect(sum.calibrated).toBe(true)
    // the billed amount is used as the total, prices only split it
    expect(sum.projects.reduce((n, p) => n + p.soFar, 0)).toBeCloseTo(14 * 1.5, 1)
  })

  it('pays the plan price while usage stays under it', () => {
    const sum = summariseRailway(snap({ usage: { p1: { NETWORK_TX_GB: 1 } } }), [], 20)
    expect(sum.projectedBill).toBe(30)
    expect(sum.included).toBe(30)
  })

  it('daily spend from the readings', () => {
    const r = (at: string, usd: number) => ({ fetchedAt: at, periodStart: 'p', soFarUsd: usd })
    expect(dailySpend([r('2026-12-01T05:00:00Z', 1), r('2026-12-01T20:00:00Z', 2), r('2026-12-02T20:00:00Z', 5)], 'p')).toEqual([{ day: '2026-12-01', amount: 2 }, { day: '2026-12-02', amount: 3 }])
  })
})

describe('budget alerts', () => {
  const fmt = (n: number) => `A$${n.toFixed(2)}`
  it('sends each level once per period, and the projection once', () => {
    const sum = summariseRailway(snap({ currentUsage: 30 }), [], 20) // A$45 so far
    const first = dueRailwayAlerts(sum, 50, { period: '', sent: [], spikeDay: '' }, fmt, new Date('2026-12-11T00:00:00Z'))
    expect(first.alerts.map((a) => a.key)).toEqual(['actual-80', 'forecast'])
    expect(first.state.sent).toEqual(expect.arrayContaining(['actual-50', 'actual-80', 'forecast']))
    const again = dueRailwayAlerts(sum, 50, first.state, fmt, new Date('2026-12-11T00:00:00Z'))
    expect(again.alerts).toEqual([])
    const nextPeriod = dueRailwayAlerts({ ...sum, periodStart: '2027-01-01T00:00:00.000Z' }, 50, first.state, fmt, new Date('2027-01-11T00:00:00Z'))
    expect(nextPeriod.alerts.length).toBeGreaterThan(0)
  })
  it('no budget, no budget alerts', () => {
    const sum = summariseRailway(snap({ currentUsage: 30 }), [], 20)
    expect(dueRailwayAlerts(sum, 0, { period: '', sent: [], spikeDay: '' }, fmt).alerts).toEqual([])
  })
})
