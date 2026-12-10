'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import type { LogKind, LogLine } from '../api'
import { readRailwayLogsAction } from '../logActions'

const FOLLOW_MS = 5000
const LEVEL_COLOUR: Record<LogLine['level'], string> = { error: '#f87171', warn: '#fbbf24', info: '#d4d4d8' }
const time = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString(undefined, { hour12: false }) }

/** A Railway service's logs: deploy, build or HTTP, for a picked deployment. Follow asks again every 5 seconds. */
export function RailwayLogs({ projectId, serviceId, environmentId, name, deployments, initial }: { projectId: string; serviceId: string; environmentId: string; name: string; deployments: { id: string; label: string }[]; initial?: string }) {
  const [kind, setKind] = useState<LogKind>('deploy')
  const [deploymentId, setDeploymentId] = useState(deployments.some((d) => d.id === initial) ? initial! : deployments[0]?.id ?? '')
  const [level, setLevel] = useState<'all' | 'warn' | 'error'>('all')
  const [filter, setFilter] = useState('')
  const [lines, setLines] = useState<LogLine[] | null>(null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [follow, setFollow] = useState(false)
  const box = useRef<HTMLPreElement>(null)
  const stick = useRef(true)

  const load = async (quiet = false) => {
    if (!deploymentId) return
    if (!quiet) setBusy(true)
    const a = await readRailwayLogsAction(projectId, serviceId, environmentId, deploymentId, kind, filter).catch(() => ({ error: 'Couldn\'t reach the deployer.' } as { error: string; lines?: undefined }))
    if (a.error) { setNote(a.error); if (!quiet) setLines([]) } else { setLines(a.lines ?? []); setNote(a.lines?.length ? '' : 'Nothing logged.') }
    setBusy(false)
  }
  // Read again when the choice changes.
  useEffect(() => { void load() }, [kind, deploymentId]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!follow) return
    const t = setInterval(() => void load(true), FOLLOW_MS)
    return () => clearInterval(t)
  }, [follow, kind, deploymentId, filter]) // eslint-disable-line react-hooks/exhaustive-deps

  const shown = useMemo(() => (lines ?? []).filter((l) => level === 'all' || (level === 'error' ? l.level === 'error' : l.level !== 'info')), [lines, level])
  useEffect(() => { if (box.current && stick.current) box.current.scrollTop = box.current.scrollHeight }, [shown])
  const onScroll = () => { const b = box.current; if (b) stick.current = b.scrollHeight - b.scrollTop - b.clientHeight < 40 }

  const download = () => {
    const blob = new Blob([shown.map((l) => `${l.at} ${l.level.toUpperCase()} ${l.text}`).join('\n')], { type: 'text/plain' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `${name}-${kind}-logs-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.txt`
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
  }

  if (!deployments.length) return <p className="muted small">This service has no deployments to read logs from.</p>
  return (
    <div>
      <div className="log-tools">
        <div className="tabs-row" role="tablist" aria-label="Which log" style={{ margin: 0 }}>
          {(['deploy', 'build', 'http'] as const).map((k) => (
            <a key={k} href="#logs" role="tab" aria-selected={kind === k} className={kind === k ? 'on' : undefined} onClick={(e) => { e.preventDefault(); setKind(k) }}>{k === 'deploy' ? 'Deploy' : k === 'build' ? 'Build' : 'HTTP'}</a>
          ))}
        </div>
        <select value={deploymentId} onChange={(e) => setDeploymentId(e.target.value)} aria-label="Deployment" style={{ width: 'auto', maxWidth: 320 }}>
          {deployments.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}
        </select>
        <select value={level} onChange={(e) => setLevel(e.target.value as typeof level)} aria-label="Level" style={{ width: 'auto' }}>
          <option value="all">All levels</option><option value="warn">Warnings and errors</option><option value="error">Errors only</option>
        </select>
        <form onSubmit={(e) => { e.preventDefault(); void load() }} style={{ display: 'contents' }}>
          <input type="search" placeholder="Search Railway's logs" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Search the logs" />
        </form>
        <button type="button" onClick={() => void load()} disabled={busy}>{busy ? 'Reading…' : 'Refresh'}</button>
        <button type="button" className={follow ? 'primary' : undefined} onClick={() => setFollow((f) => !f)} aria-pressed={follow}>
          {follow ? <><span className="live-dot" aria-hidden="true" />Following · Stop</> : 'Follow'}
        </button>
        <button type="button" onClick={download} disabled={!shown.length}>Download</button>
      </div>
      {note && <p className="muted small" role="status" style={{ margin: '0 0 8px' }}>{note}</p>}
      {lines !== null && (
        <pre className="log" ref={box} onScroll={onScroll} style={{ maxHeight: 480 }} aria-live="off">
          {shown.length ? shown.map((l, i) => <div key={i} style={{ color: LEVEL_COLOUR[l.level] }}><span style={{ opacity: 0.55 }}>{time(l.at)} </span>{l.text}</div>) : (busy ? 'Reading…' : 'No lines.')}
        </pre>
      )}
      <p className="help" style={{ marginTop: 8 }}>The last {500} lines, read from Railway when shown (Follow reads again every 5 seconds). Never stored. Passwords, tokens and secret settings are blanked out. Reading logs is recorded in the access log.</p>
    </div>
  )
}
