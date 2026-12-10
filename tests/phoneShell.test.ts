import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

// iOS (26.x) can leave a position: fixed bar stuck mid-screen after the keyboard or the status bar
// changes the viewport. On phones the console scrolls its content column instead of the page, and
// the tab bar floats over its foot, placed absolutely inside the shell (never position: fixed).
const css = fs.readFileSync(path.join(__dirname, '../src/app/globals.css'), 'utf8')
const phone = css.slice(css.indexOf('@media (max-width: 760px) {\n  /* The page itself never scrolls on phones'))
const block = phone.slice(0, phone.indexOf('\n}\n'))
const rule = (sel: string) => block.match(new RegExp(`\\n\\s*${sel.replace('.', '\\.')} \\{([^}]*)\\}`))?.[1] ?? ''

describe('phone console shell', () => {
  it('floats the tab bar inside the shell, not with position: fixed', () => {
    expect(block).toContain('.tabbar {')
    expect(rule('.tabbar')).not.toMatch(/position:\s*fixed/)
    expect(rule('.tabbar')).toMatch(/position:\s*absolute/)
    expect(rule('.shell')).toMatch(/position:\s*relative/)
    // The content scrolls under the bar, so it ends with room for it.
    expect(rule('.main')).toMatch(/padding:[^;]*calc\(\d+px \+ env\(safe-area-inset-bottom\)\)/)
    expect(rule('.shell')).toMatch(/height:\s*100dvh/)
    expect(rule('.shell')).toMatch(/overflow:\s*hidden/)
  })
  it('scrolls the content column, so the sticky top bar stays put', () => {
    expect(rule('.col')).toMatch(/overflow-y:\s*auto/)
    expect(css).toMatch(/\.topbar \{[^}]*position: sticky; top: 0/)
  })
})
