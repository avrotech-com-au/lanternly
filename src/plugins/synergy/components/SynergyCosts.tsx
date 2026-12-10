import Link from 'next/link'
import { ActionButton } from '@/components/Popup'
import { fmtTime } from '@/components/ui'
import { getSettings } from '@/lib/settings'
import { refreshSynergyAction } from '../actions'
import { synergyConnected } from '../config'
import { aud, lastSynergyAttempt, synergySummary } from '../service'

/** Costs page: the Synergy Wholesale section (owners only, like the page). */
export function SynergyCosts() {
  const s = getSettings()
  const connected = synergyConnected()
  const sum = synergySummary()
  const attempt = lastSynergyAttempt()
  const head = (
    <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
      <h2 style={{ margin: 0 }}><span className="lbl lbl-blue">Synergy</span> Synergy Wholesale</h2>
      <div className="row" style={{ gap: 8 }}>
        {connected && <ActionButton action={refreshSynergyAction} label="Read Synergy now" short="Refresh" busy="Asking Synergy…" icon="refresh" />}
        <Link className="btn" href="/admin/synergy">Open the page</Link>
      </div>
    </div>
  )
  if (!connected && !sum) return <div className="card">{head}<p className="muted small">Not connected. Connect your reseller account under <Link href="/admin/settings/plugins/synergy">Settings › Plugins › Synergy Wholesale</Link>.</p></div>
  if (!sum) return <div className="card">{head}{attempt && !attempt.ok ? <div className="notice bad" style={{ marginTop: 12 }}>Synergy couldn&apos;t be read ({fmtTime(attempt.fetchedAt)}): {attempt.error}</div> : <p className="muted small">Nothing read yet.</p>}</div>
  const over = s.synergyBudget > 0 && sum.monthly > s.synergyBudget
  return (
    <div className="card">
      {head}
      <p className="muted small" style={{ marginTop: 6 }}>In A$ incl. GST, as Synergy bills from the prepaid balance. Read {fmtTime(sum.fetchedAt)}.</p>
      {over && <div className="notice warn">Over the Synergy budget: {aud(sum.monthly)} a month against {aud(s.synergyBudget)}.</div>}
      {sum.topUpBy && <div className="notice bad">The balance ({aud(sum.balance ?? 0)}) runs out by {sum.topUpBy}: top up before then.</div>}
      <div className="grid cols-3" style={{ margin: '12px 0' }}>
        <div className="card" style={{ marginBottom: 0 }}><div className="stat">{aud(sum.monthly)}</div><div className="stat-label">a month, all services</div></div>
        <div className="card" style={{ marginBottom: 0 }}><div className="stat">{aud(sum.due30)}</div><div className="stat-label">falls due in the next 30 days</div></div>
        <div className="card" style={{ marginBottom: 0 }}><div className="stat">{sum.balance !== null ? aud(sum.balance) : '–'}</div><div className="stat-label">prepaid balance</div></div>
      </div>
      <div className="table-wrap"><table className="pc pc-quiet">
        <thead><tr><th>Service</th><th style={{ textAlign: 'right' }}>How many</th><th style={{ textAlign: 'right' }}>A month</th></tr></thead>
        <tbody>{sum.byKind.filter((k) => k.count > 0 || k.monthly > 0).map((k) => (
          <tr key={k.kind}><td className="pc-title"><Link href={`/admin/synergy#${k.kind}`}>{k.label}</Link></td><td className="pc-break" aria-hidden="true" /><td style={{ textAlign: 'right' }} data-label="How many">{k.count}</td><td className="pc-end" style={{ textAlign: 'right' }}><strong>{aud(k.monthly)}</strong></td></tr>
        ))}</tbody>
      </table></div>
    </div>
  )
}
