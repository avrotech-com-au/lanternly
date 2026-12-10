import Link from 'next/link'
import { mailReady } from '@/lib/mail'
import { alertRecipients } from '@/lib/monitor'
import { getSettings } from '@/lib/settings'
import { ActionForm } from '@/components/ActionForm'
import { ActionButton, Popup, Toolbar } from '@/components/Popup'
import { fmtTime } from '@/components/ui'
import { connectSynergyAction, disconnectSynergyAction, saveSynergyChoicesAction, testSynergyAction } from '../actions'
import { DOMAIN_ALERT_DAYS, SSL_ALERT_DAYS, synergyConnected } from '../config'
import { lastSynergyAttempt } from '../service'
import { CopyText } from './CopyText'

function AllowAddress() {
  const ip = getSettings().provisionDeployerIp
  return (
    <div className="notice" style={{ marginTop: 12 }}>
      <strong>Allow the deployer&apos;s address first.</strong> Synergy only answers addresses on its list. In Synergy, open <strong>Account Functions › API Information</strong>, add {ip ? 'this address' : 'the deployer server\'s public IP address'} and save.
      {ip ? <div style={{ marginTop: 6 }}><CopyText value={ip} /></div> : <div className="small muted" style={{ marginTop: 6 }}>The address isn&apos;t saved in the deployer yet (Servers › AWS sets it). It is the public IP of the machine that runs this admin.</div>}
    </div>
  )
}

function ConnectForm({ submit, resellerId }: { submit: string; resellerId: string }) {
  return (
    <ActionForm action={connectSynergyAction} submit={submit} busy="Asking Synergy…">
      <div className="grid cols-2">
        <div className="field"><label htmlFor="synergyResellerId">Reseller ID</label>
          <input id="synergyResellerId" name="synergyResellerId" inputMode="numeric" defaultValue={resellerId} autoComplete="off" required style={{ maxWidth: 200 }} />
          <div className="help">The number at the top of Synergy&apos;s dashboard.</div></div>
        <div className="field"><label htmlFor="synergyApiKey">API key</label>
          <input id="synergyApiKey" name="synergyApiKey" type="password" autoComplete="off" spellCheck={false} placeholder={resellerId ? 'leave empty to keep the saved key' : ''} required={!resellerId} />
          <div className="help">From Account Functions › API Information. Kept encrypted and only ever sent to Synergy.</div></div>
      </div>
    </ActionForm>
  )
}

/** Settings › Plugins › Synergy Wholesale: the login, budget, prices and alerts. */
export function SynergySettings() {
  const s = getSettings()
  const connected = synergyConnected()
  const attempt = lastSynergyAttempt()
  return (
    <>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ marginBottom: 4 }}>Synergy Wholesale account <span className="badge info">Read only</span></h2>
            <p className="muted small" style={{ marginTop: 0 }}>Synergy&apos;s API keys can do everything, so the deployer keeps itself to reading: it only sends lookup commands (balance, domains, hosting, SSL, Microsoft 365, prices) and refuses anything else. Domain passwords and mailbox passwords Synergy sends back are dropped, never kept.</p>
          </div>
          {connected && <Toolbar>
            <ActionButton action={testSynergyAction} label="Test" busy="Asking Synergy…" icon="refresh" />
            <Popup label="Change login" short="Change" icon="key" subtitle="A new reseller ID or API key.">
              <ConnectForm submit="Save and connect" resellerId={s.synergyResellerId} />
            </Popup>
            <Popup label="Disconnect" icon="close" danger subtitle="The deployer stops reading Synergy. The last reading stays on the page.">
              <ActionForm action={disconnectSynergyAction} submit="Disconnect" danger><p className="small" style={{ marginTop: 0 }}>Nothing changes at Synergy.</p></ActionForm>
            </Popup>
          </Toolbar>}
        </div>
        {s.synergyKeyBroken && <div className="notice bad">Synergy refused the login. The API key may have changed, or the deployer&apos;s address was taken off the list. Check Account Functions › API Information and press <strong>Change login</strong>.</div>}
        {connected ? (
          <dl className="summary">
            <dt>Reseller ID</dt><dd>{s.synergyResellerId}</dd>
            <dt>API key</dt><dd>Saved, encrypted</dd>
            <dt>Read</dt><dd>{attempt ? `${fmtTime(attempt.fetchedAt)}${attempt.ok ? '' : `, failed: ${attempt.error}`}` : 'Not yet'} · every 6 hours · <Link href="/admin/synergy">Synergy Wholesale page</Link></dd>
          </dl>
        ) : (
          <>
            <AllowAddress />
            <ConnectForm submit="Connect" resellerId="" />
          </>
        )}
      </div>

      <div className="card">
        <h2>Prices, budget and alerts</h2>
        {!mailReady() && <div className="notice warn">Outgoing email isn&apos;t set up yet (<Link href="/admin/settings">Settings</Link>), so alerts can&apos;t be sent.</div>}
        <ActionForm action={saveSynergyChoicesAction} submit="Save" busy="Saving…">
          <div className="grid cols-3">
            <div className="field"><label htmlFor="synergyPricesIncludeGst">Synergy&apos;s prices</label>
              <select id="synergyPricesIncludeGst" name="synergyPricesIncludeGst" defaultValue={s.synergyPricesIncludeGst ? 'yes' : 'no'}>
                <option value="no">Are ex GST: add 10%</option>
                <option value="yes">Already include GST</option>
              </select>
              <div className="help">Check one price against an invoice from Synergy.</div></div>
            <div className="field"><label htmlFor="synergyBudget">Monthly budget (A$, incl. GST)</label>
              <input id="synergyBudget" name="synergyBudget" type="text" inputMode="decimal" defaultValue={s.synergyBudget || ''} placeholder="none" style={{ maxWidth: 160 }} /></div>
            <div className="field"><label htmlFor="synergyBalanceDays">Warn when the balance won&apos;t last (days)</label>
              <input id="synergyBalanceDays" name="synergyBalanceDays" type="number" min={1} max={365} defaultValue={s.synergyBalanceDays} style={{ maxWidth: 120 }} /></div>
          </div>
          <label className="small" style={{ fontWeight: 400, display: 'block' }}><input type="checkbox" name="synergyAlertDomains" defaultChecked={s.synergyAlertDomains} /> Email when a domain without auto-renew is {DOMAIN_ALERT_DAYS.join(', ')} days from expiring, and when one expires</label>
          <label className="small" style={{ fontWeight: 400, display: 'block' }}><input type="checkbox" name="synergyAlertBalance" defaultChecked={s.synergyAlertBalance} /> Email when the balance won&apos;t cover the renewals due, and when the month goes over the budget</label>
          <label className="small" style={{ fontWeight: 400, display: 'block' }}><input type="checkbox" name="synergyAlertSsl" defaultChecked={s.synergyAlertSsl} /> Email when an SSL certificate is within {SSL_ALERT_DAYS} days of expiring</label>
          <label className="small" style={{ fontWeight: 400, display: 'block' }}><input type="checkbox" name="synergyAlertStatus" defaultChecked={s.synergyAlertStatus} /> Email when a mailbox or hosting service is suspended or nearly full, or a domain is on hold</label>
          <p className="help">Alerts go to the Monitoring alert people ({alertRecipients().join(', ') || 'every owner'}), once each. What is already wrong when you connect shows on the page but isn&apos;t emailed.</p>
        </ActionForm>
      </div>
    </>
  )
}
