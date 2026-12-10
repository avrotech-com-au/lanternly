import Link from 'next/link'
import { requireOwner, requirePluginPage } from '@/lib/guards'
import { displayLocale, getSettings } from '@/lib/settings'
import { ActionButton, Toolbar } from '@/components/Popup'
import { fmtTime } from '@/components/ui'
import { refreshSynergyAction } from '../actions'
import { synergyConnected } from '../config'
import { KIND_LABEL, type ServiceKind, type SynergySummary } from '../report'
import { aud, lastSynergyAttempt, synergySummary } from '../service'

const SYNERGY_URL = 'https://manage.synergywholesale.com/'
const COLOURS: Record<ServiceKind, string> = { domains: 'var(--accent)', email: 'var(--lbl-blue)', hosting: 'var(--lbl-purple)', ssl: 'var(--ok)', m365: 'var(--bad)' }
const SECTIONS: { id: string; label: string }[] = [
  { id: 'costs', label: 'Costs' }, { id: 'due', label: 'Falls due' }, { id: 'domains', label: 'Domains' }, { id: 'email', label: 'Email accounts' },
  { id: 'hosting', label: 'Hosting' }, { id: 'ssl', label: 'SSL' }, { id: 'm365', label: 'Microsoft 365' },
]

const day = (iso: string | null) => (iso ? new Intl.DateTimeFormat(displayLocale(), { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`)) : '–')
const monthName = (key: string) => new Intl.DateTimeFormat(displayLocale(), { month: 'long', timeZone: 'UTC' }).format(new Date(`${key}-01T00:00:00Z`))
const money = (n: number | null) => (n === null ? '–' : aud(n))
const gb = (mb: number | null) => (mb === null ? '–' : mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`)
const statusKind = (s: string) => (!s || /^(active|ok|completed|issued|valid)$/i.test(s) ? 'ok' : /suspend|hold|expired|cancel|terminat|fail/i.test(s) ? 'bad' : 'warn')
const Status = ({ s }: { s: string }) => <span className={`badge ${statusKind(s)}`}>{s || 'Active'}</span>

function Days({ n }: { n: number | null }) {
  if (n === null) return null
  const kind = n < 0 ? 'bad' : n <= 30 ? 'warn' : ''
  return <div className={`small ${kind ? '' : 'muted'}`} style={kind ? { color: `var(--${kind})` } : undefined}>{n < 0 ? `${-n} day${n === -1 ? '' : 's'} ago` : n === 0 ? 'today' : `in ${n} day${n === 1 ? '' : 's'}`}</div>
}

function Usage({ used, limit }: { used: number | null; limit: number | null }) {
  if (used === null) return <span className="muted">–</span>
  const pct = limit ? Math.round((used / limit) * 100) : null
  return (
    <div style={{ minWidth: 110 }}>
      <div className="small">{gb(used)}{limit ? ` of ${gb(limit)}` : ''}</div>
      {pct !== null && <div className={`bar${pct >= 90 ? ' high' : pct >= 75 ? ' warn' : ''}`} style={{ marginTop: 4 }} title={`${pct}% used`}><span style={{ width: `${Math.min(100, pct)}%` }} /></div>}
    </div>
  )
}

const match = (q: string, ...texts: (string | null | undefined)[]) => !q || texts.some((t) => (t ?? '').toLowerCase().includes(q))

function Costs({ sum, gstNote }: { sum: SynergySummary; gstNote: string }) {
  const total = sum.monthly || 1
  return (
    <div className="card" id="costs">
      <h2>Costs by service</h2>
      <div style={{ display: 'flex', height: 10, borderRadius: 999, overflow: 'hidden', background: 'var(--surface-2)', margin: '4px 0 12px' }} role="img" aria-label="Share of the monthly cost by service">
        {sum.byKind.filter((k) => k.monthly > 0).map((k) => <span key={k.kind} title={`${k.label}: ${aud(k.monthly)}`} style={{ width: `${(k.monthly / total) * 100}%`, background: COLOURS[k.kind] }} />)}
      </div>
      <div className="table-wrap"><table className="pc pc-quiet">
        <thead><tr><th>Service</th><th style={{ textAlign: 'right' }}>How many</th><th style={{ textAlign: 'right' }}>A month ex GST</th><th style={{ textAlign: 'right' }}>A month incl. GST</th><th style={{ textAlign: 'right' }}>A year</th></tr></thead>
        <tbody>
          {sum.byKind.map((k) => (
            <tr key={k.kind}>
              <td className="pc-title"><span aria-hidden="true" style={{ display: 'inline-block', width: 10, height: 10, borderRadius: 3, background: COLOURS[k.kind], marginRight: 8 }} /><a href={`#${k.kind}`}>{k.label}</a></td>
              <td className="pc-break" aria-hidden="true" />
              <td style={{ textAlign: 'right' }} data-label="How many">{k.count}</td>
              <td style={{ textAlign: 'right' }} data-label="Ex GST">{aud(k.monthlyEx)}</td>
              <td style={{ textAlign: 'right' }} data-label="Incl. GST">{aud(k.monthly)}</td>
              <td className="pc-end" style={{ textAlign: 'right' }}><strong>{aud(k.yearly)}</strong></td>
            </tr>
          ))}
          <tr><td className="pc-title"><strong>All services</strong></td><td className="pc-break" aria-hidden="true" /><td /><td style={{ textAlign: 'right' }} data-label="Ex GST"><strong>{aud(sum.monthlyEx)}</strong></td><td style={{ textAlign: 'right' }} data-label="Incl. GST"><strong>{aud(sum.monthly)}</strong></td><td className="pc-end" style={{ textAlign: 'right' }}><strong>{aud(Math.round(sum.monthly * 1200) / 100)}</strong></td></tr>
        </tbody>
      </table></div>
      <p className="help">Domains and SSL are paid yearly and shown here as a month&apos;s share. Hosting and email package prices are counted as monthly prices. {gstNote}</p>
    </div>
  )
}

function FallsDue({ sum }: { sum: SynergySummary }) {
  const soon = sum.charges.slice(0, 12)
  return (
    <div className="card" id="due">
      <h2>What falls due</h2>
      <div className="grid cols-3" style={{ marginBottom: 12 }}>
        {sum.months.map((m) => <div key={m.key} className="card" style={{ marginBottom: 0 }}><div className="stat">{aud(m.total)}</div><div className="stat-label">{monthName(m.key)} · {m.count} renewal{m.count === 1 ? '' : 's'}</div></div>)}
      </div>
      {soon.length ? (
        <div className="table-wrap"><table className="pc pc-tl">
          <thead><tr><th>When</th><th>What</th><th>Kind</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
          <tbody>{soon.map((c, i) => (
            <tr key={i}>
              <td className="pc-sub">{day(c.date)}</td>
              <td className="pc-title">{c.what}{c.maybe && <div className="muted small">only if renewed</div>}</td>
              <td className="muted small" data-label="Kind">{KIND_LABEL[c.kind]}</td>
              <td className="pc-end" style={{ textAlign: 'right' }}>{c.amount ? aud(c.amount) : <span className="muted">price unknown</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
      ) : <p className="muted small">Nothing renews in the next 12 months.</p>}
      <p className="help">Auto-renewing domains, hosting and email at their renewal dates, Microsoft 365 on the 1st of each month. Synergy takes renewals from the prepaid balance.</p>
    </div>
  )
}

/** The Synergy Wholesale page: the whole account on one page, read only. Owners only. */
export default async function SynergyPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireOwner()
  requirePluginPage('/admin/synergy')
  const q = String((await searchParams).q ?? '').trim().toLowerCase()
  const s = getSettings()
  const connected = synergyConnected()
  const sum = synergySummary()
  const attempt = lastSynergyAttempt()
  const head = (
    <div className="page-head">
      <div>
        <h1>Synergy Wholesale <span className="badge info" style={{ verticalAlign: 'middle' }}>Read only</span></h1>
        <p className="muted">{connected ? `Reseller ${s.synergyResellerId}` : 'Not connected'}{sum ? ` · read ${fmtTime(sum.fetchedAt)}, every 6 hours` : ''}</p>
      </div>
      <Toolbar>
        {connected && <ActionButton action={refreshSynergyAction} label="Read Synergy now" short="Refresh" busy="Asking Synergy…" icon="refresh" />}
        <a className="btn" href={SYNERGY_URL} target="_blank" rel="noreferrer">Open Synergy</a>
        <Link className="btn" href="/admin/settings/plugins/synergy">Settings</Link>
      </Toolbar>
    </div>
  )
  if (!connected && !sum) return <>{head}<div className="card"><p>Connect your reseller account under <Link href="/admin/settings/plugins/synergy">Settings › Plugins › Synergy Wholesale</Link>. Synergy only answers addresses on its list, so allow the deployer&apos;s address there first.</p></div></>
  if (!sum) return <>{head}<div className="card">{attempt && !attempt.ok ? <div className="notice bad">Synergy couldn&apos;t be read ({fmtTime(attempt.fetchedAt)}): {attempt.error}</div> : <p className="muted">Nothing read yet. Press <strong>Read Synergy now</strong>.</p>}</div></>

  const gstNote = s.synergyPricesIncludeGst ? 'Synergy\'s prices are taken as including GST (Settings).' : 'Synergy\'s prices are ex GST; 10% GST is added (Settings).'
  const low = sum.topUpBy !== null && sum.attention.some((a) => a.kind === 'balance')
  const budgetOver = s.synergyBudget > 0 && sum.monthly > s.synergyBudget
  const domains = sum.domains.filter((d) => match(q, d.name, ...d.usedBy))
  const mail = sum.mail.map((g) => ({ ...g, mailboxes: g.mailboxes.filter((m) => match(q, m.address, g.domain, m.plan)) })).filter((g) => g.mailboxes.length)
  const hosting = sum.hosting.filter((h) => match(q, h.domain, h.plan, h.username, ...h.usedBy))
  const certs = sum.certs.filter((c) => match(q, c.commonName, c.product))
  const m365 = sum.m365.filter((m) => match(q, m.client, m.company, m.product))

  return (
    <>
      {head}
      {s.synergyKeyBroken && <div className="notice bad">Synergy refused the login, so this is the last good reading. Check <Link href="/admin/settings/plugins/synergy">Settings › Plugins › Synergy Wholesale</Link>.</div>}
      {attempt && !attempt.ok && !s.synergyKeyBroken && <div className="notice warn">The last read ({fmtTime(attempt.fetchedAt)}) failed: {attempt.error} Shown: the reading from {fmtTime(sum.fetchedAt)}.</div>}
      {sum.attention.length > 0 && (
        <div className={`notice ${sum.attention.some((a) => a.level === 'bad') ? 'bad' : 'warn'}`}>
          <strong>Needs a look ({sum.attention.length})</strong>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{sum.attention.slice(0, 8).map((a) => <li key={a.key}>{a.text}</li>)}</ul>
          {sum.attention.length > 8 && <div className="small">and {sum.attention.length - 8} more below.</div>}
        </div>
      )}

      <div className="grid cols-3" style={{ marginBottom: 16 }}>
        <div className="card" style={{ marginBottom: 0 }}><div className="stat" style={low ? { color: 'var(--bad)' } : undefined}>{money(sum.balance)}</div><div className="stat-label">prepaid balance{sum.topUpBy ? `: top up by ${day(sum.topUpBy)}` : ', covers the next 12 months'}</div></div>
        <div className="card" style={{ marginBottom: 0 }}><div className="stat" style={budgetOver ? { color: 'var(--bad)' } : undefined}>{aud(sum.monthly)}</div><div className="stat-label">a month, all services incl. GST{s.synergyBudget > 0 ? ` (budget ${aud(s.synergyBudget)})` : ''}</div></div>
        <div className="card" style={{ marginBottom: 0 }}><div className="stat">{aud(sum.due30)}</div><div className="stat-label">falls due in the next 30 days · {aud(sum.next12)} over 12 months</div></div>
      </div>

      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'center', marginBottom: 14 }}>
        <nav className="tabs-row" style={{ flexWrap: 'wrap', margin: 0 }} aria-label="Sections">{SECTIONS.map((x) => <a key={x.id} href={`#${x.id}`}>{x.label}</a>)}</nav>
        <form method="get" style={{ marginLeft: 'auto' }}><input type="search" name="q" defaultValue={q} placeholder="Search domains, mailboxes…" aria-label="Search" style={{ minWidth: 220 }} /></form>
      </div>

      {!q && <Costs sum={sum} gstNote={gstNote} />}
      {!q && <FallsDue sum={sum} />}

      <div className="card" id="domains">
        <h2>Domains <span className="muted small" style={{ fontWeight: 400 }}>{domains.length}</span></h2>
        {domains.length ? <div className="table-wrap"><table className="pc">
          <thead><tr><th>Domain</th><th>Expires</th><th>Auto-renew</th><th>Mailboxes</th><th>Status</th><th>Used by</th><th style={{ textAlign: 'right' }}>Renewal a year</th></tr></thead>
          <tbody>{domains.map((d) => (
            <tr key={d.name}>
              <td className="pc-title"><strong>{d.name}</strong>{d.idProtect && <div className="muted small">ID protection</div>}</td>
              <td data-label="Expires">{day(d.expiry)}<Days n={d.daysLeft} /></td>
              <td data-label="Auto-renew">{d.autoRenew ? <span className="badge ok">On</span> : <span className={`badge ${d.daysLeft !== null && d.daysLeft <= 60 ? 'warn' : ''}`}>Off</span>}</td>
              <td data-label="Mailboxes">{d.mailboxes ? <a href="#email">{d.mailboxes}</a> : <span className="muted">0</span>}</td>
              <td data-label="Status"><Status s={d.daysLeft !== null && d.daysLeft < 0 ? 'Expired' : d.status} /></td>
              <td className="small" data-label="Used by">{d.usedBy.length ? d.usedBy.slice(0, 2).join(', ') + (d.usedBy.length > 2 ? ` +${d.usedBy.length - 2}` : '') : <span className="muted">–</span>}</td>
              <td className="pc-end" style={{ textAlign: 'right' }}>{money(d.renewal)}</td>
            </tr>
          ))}</tbody>
        </table></div> : <p className="muted small">{q ? 'No domain matches.' : 'No domains in this account.'}</p>}
      </div>

      <div className="card" id="email">
        <h2>Email accounts <span className="muted small" style={{ fontWeight: 400 }}>{mail.reduce((n, g) => n + g.mailboxes.length, 0)}</span></h2>
        {mail.length ? mail.map((g) => (
          <div key={g.domain} style={{ marginBottom: 14 }}>
            <div className="row" style={{ justifyContent: 'space-between', alignItems: 'baseline', gap: 8 }}>
              <h3 style={{ margin: '6px 0' }}>{g.domain} <span className="muted small" style={{ fontWeight: 400 }}>{g.mailboxes.length} mailbox{g.mailboxes.length === 1 ? '' : 'es'}</span></h3>
              <span className="small"><strong>{aud(g.monthly)}</strong> a month</span>
            </div>
            <div className="table-wrap"><table className="pc">
              <thead><tr><th>Mailbox</th><th>Plan</th><th>Used</th><th>Renews</th><th>Status</th><th style={{ textAlign: 'right' }}>A month</th></tr></thead>
              <tbody>{g.mailboxes.map((m) => (
                <tr key={m.id}>
                  <td className="pc-title"><strong>{m.address}</strong></td>
                  <td className="small" data-label="Plan">{m.plan || '–'}</td>
                  <td data-label="Used"><Usage used={m.usedMb} limit={m.limitMb} /></td>
                  <td className="small" data-label="Renews">{day(m.nextRenewal)}</td>
                  <td data-label="Status"><Status s={m.status} /></td>
                  <td className="pc-end" style={{ textAlign: 'right' }}>{money(m.monthly)}</td>
                </tr>
              ))}</tbody>
            </table></div>
          </div>
        )) : <p className="muted small">{q ? 'No mailbox matches.' : 'No email hosting in this account.'}</p>}
        <p className="help">Each Synergy email hosting service is one mailbox; its cost is its package price. Forwarders and aliases cost nothing and aren&apos;t listed.</p>
      </div>

      <div>
        <div className="card" id="hosting">
          <h2>Hosting <span className="muted small" style={{ fontWeight: 400 }}>{hosting.length}</span></h2>
          {hosting.length ? <div className="table-wrap"><table className="pc">
            <thead><tr><th>Service</th><th>Used</th><th>Renews</th><th style={{ textAlign: 'right' }}>A month</th></tr></thead>
            <tbody>{hosting.map((h) => (
              <tr key={h.id}>
                <td className="pc-title"><strong>{h.domain || h.username}</strong><div className="muted small">{[h.plan, h.server].filter(Boolean).join(' · ')}{h.usedBy.length ? ` · ${h.usedBy[0]}` : ''}</div>{statusKind(h.status) !== 'ok' && <Status s={h.status} />}</td>
                <td data-label="Used"><Usage used={h.diskUsedMb} limit={h.diskLimitMb} /></td>
                <td className="small" data-label="Renews">{day(h.nextRenewal)}{h.billingMonths > 1 ? <div className="muted">every {h.billingMonths} months</div> : null}</td>
                <td className="pc-end" style={{ textAlign: 'right' }}>{money(h.monthly)}</td>
              </tr>
            ))}</tbody>
          </table></div> : <p className="muted small">{q ? 'No hosting matches.' : 'No web hosting in this account.'}</p>}
        </div>
        <div className="card" id="ssl">
          <h2>SSL certificates <span className="muted small" style={{ fontWeight: 400 }}>{certs.length}</span></h2>
          {certs.length ? <div className="table-wrap"><table className="pc">
            <thead><tr><th>Certificate</th><th>Expires</th><th style={{ textAlign: 'right' }}>A year</th></tr></thead>
            <tbody>{certs.map((c) => (
              <tr key={c.id}>
                <td className="pc-title"><strong>{c.commonName || c.id}</strong><div className="muted small">{c.product || `product ${c.productId}`}</div>{statusKind(c.status) !== 'ok' && <Status s={c.status} />}</td>
                <td data-label="Expires">{day(c.expire)}<Days n={c.daysLeft} /></td>
                <td className="pc-end" style={{ textAlign: 'right' }}>{money(c.yearly)}</td>
              </tr>
            ))}</tbody>
          </table></div> : <p className="muted small">{q ? 'No certificate matches.' : 'No SSL certificates bought through Synergy.'}</p>}
        </div>
      </div>

      <div className="card" id="m365">
        <h2>Microsoft 365 <span className="muted small" style={{ fontWeight: 400 }}>{m365.reduce((n, m) => n + m.quantity, 0)} licences</span></h2>
        {m365.length ? <div className="table-wrap"><table className="pc">
          <thead><tr><th>Customer</th><th>Product</th><th style={{ textAlign: 'right' }}>Licences</th><th style={{ textAlign: 'right' }}>Each</th><th>Status</th><th style={{ textAlign: 'right' }}>A month</th></tr></thead>
          <tbody>{m365.map((m, i) => (
            <tr key={i}>
              <td className="pc-title"><strong>{m.client}</strong>{m.company && m.company !== m.client && <div className="muted small">{m.company}</div>}</td>
              <td className="small" data-label="Product">{m.product}</td>
              <td style={{ textAlign: 'right' }} data-label="Licences">{m.quantity}</td>
              <td style={{ textAlign: 'right' }} data-label="Each">{aud(m.each)}</td>
              <td data-label="Status"><Status s={m.status} /></td>
              <td className="pc-end" style={{ textAlign: 'right' }}><strong>{aud(m.monthly)}</strong></td>
            </tr>
          ))}</tbody>
        </table></div> : <p className="muted small">{q ? 'Nothing matches.' : 'No Microsoft 365 subscriptions.'}</p>}
      </div>

      {sum.notes.length > 0 && <p className="help">Not everything was answered: {sum.notes.join(' ')}</p>}
      <p className="help">Read only: the deployer never registers, renews or changes anything at Synergy. To act, use <a href={SYNERGY_URL} target="_blank" rel="noreferrer">Synergy Wholesale</a>. {gstNote}</p>
    </>
  )
}
