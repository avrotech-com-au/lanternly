import { describe, expect, it } from 'vitest'
import { pageOn, pagesWithPlugins, pluginMenu } from '@/plugins'

// Costs belongs to both the AWS and the Railway plugins: one page, one menu item, on with either.
describe('a page two plugins share', () => {
  it('is listed once and is on with either plugin', () => {
    const both = new Set(['aws', 'railway'])
    expect(pagesWithPlugins([], both).filter((p) => p === '/admin/costs')).toHaveLength(1)
    expect(pluginMenu(both).filter((m) => m.href === '/admin/costs')).toHaveLength(1)
    expect(pageOn('/admin/costs', new Set(['railway']))).toBe(true)
    expect(pageOn('/admin/costs', new Set(['aws']))).toBe(true)
    expect(pageOn('/admin/costs', new Set(['avrosphere']))).toBe(false)
  })
})
