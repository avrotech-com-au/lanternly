'use client'

import { useState } from 'react'

/** A value with a Copy button beside it. */
export function CopyText({ value }: { value: string }) {
  const [done, setDone] = useState(false)
  return (
    <span className="row" style={{ gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
      <code>{value}</code>
      <button type="button" className="btn" onClick={() => { void navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500) }) }}>{done ? 'Copied' : 'Copy'}</button>
    </span>
  )
}
