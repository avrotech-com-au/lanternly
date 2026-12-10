import Link from 'next/link'
import { mailReady } from '@/lib/mail'
import { alertRecipients } from '@/lib/monitor'
import { listProjects } from '@/lib/projects'
import { getSettings } from '@/lib/settings'
import { ActionForm } from '@/components/ActionForm'
import { ActionButton, Popup, Toolbar } from '@/components/Popup'
import { fmtTime } from '@/components/ui'
import { costCurrency } from '../../aws/costs/service'
import { currencySymbol } from '../../aws/money'
import { connectRailwayAction, removeRailwayTokenAction, saveRailwayBillingAction, saveRailwayProjectsAction, testRailwayAction } from '../actions'
import { workspaceProjects, type ProjectChoice } from '../api'
import { chosenEnvironments, followedProjects, planLabel, railwayConnected } from '../config'
import { BUDGET_LEVELS } from '../report'
import { lastRailwayAttempt, lastStatusRead } from '../service'

const TOKEN_STEPS = (
  <ol className="small" style={{ paddingLeft: 18, marginTop: 0 }}>
    <li>On railway.com, open your account menu &gt; <strong>Account settings</strong> &gt; <strong>Tokens</strong>.</li>
    <li>Under <strong>Create token</strong>, type a name such as <code>avro-deployer</code> and pick your <strong>workspace</strong> (not &quot;No workspace&quot;).</li>
    <li>Copy the token Railway shows (it is shown once) and paste it here. Don&apos;t paste it in chats or emails.</li>
  </ol>
)

function TokenForm({ submit }: { submit: string }) {
  return (
    <ActionForm action={connectRailwayAction} submit={submit} busy="Asking Railway…">
      <div className="field"><label htmlFor="railwayToken">Workspace token</label>
        <input id="railwayToken" name="railwayToken" type="password" autoComplete="off" spellCheck={false} required />
        <div className="help">Kept encrypted in the deployer&apos;s database and only ever sent to Railway.</div></div>
    </ActionForm>
  )
}

/** Settings › Plugins › Railway: the token, the projects to follow, plan, budget and alerts. */
export async function RailwaySettings() {
  const s = getSettings()
  const connected = railwayConnected()
  const followed = followedProjects()
  const followedIds = new Map(followed.map((p) => [p.id, p]))
  const deployerProjects = listProjects()
  const attempt = lastRailwayAttempt()
  const status = lastStatusRead()
  let projects: ProjectChoice[] = []
  let plan = ''
  let listError = ''
  if (connected) {
    try { const ws = await workspaceProjects(s.railwayToken, s.railwayWorkspaceId); projects = ws.projects; plan = ws.plan } catch (err) { listError = (err as Error).message }
  }
  // Followed projects Railway no longer lists stay visible, so unticking them is possible.
  const gone = followed.filter((f) => !projects.some((p) => p.id === f.id))
  const sym = currencySymbol(costCurrency())
  const seen = (plan || s.railwayPlanSeen).toLowerCase()

  return (
    <>
      <div className="card">
        <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h2 style={{ marginBottom: 4 }}>Railway account</h2>
            <p className="muted small" style={{ marginTop: 0 }}>Railway has no read-only tokens, so the deployer keeps itself to reading: it only sends questions (GraphQL queries) and refuses anything that would change Railway. There are no buttons here that act on Railway.</p>
          </div>
          {connected && <Toolbar>
            <ActionButton action={testRailwayAction} label="Test the token" short="Test" busy="Asking Railway…" icon="refresh" />
            <Popup label="Replace token" short="Replace" icon="key" subtitle="Paste a new workspace token. The projects you follow are kept.">{TOKEN_STEPS}<TokenForm submit="Save and connect" /></Popup>
            <Popup label="Remove token" short="Remove" icon="close" danger subtitle="The deployer stops reading Railway. Railway projects leave Monitoring; the costs read so far stay. Delete the token on railway.com too.">
              <ActionForm action={removeRailwayTokenAction} submit="Remove token" danger><p className="small" style={{ marginTop: 0 }}>Nothing changes on Railway.</p></ActionForm>
            </Popup>
          </Toolbar>}
        </div>
        {s.railwayTokenBroken && <div className="notice bad">Railway refused the token. It may have been deleted or the workspace removed from it. Make a new one and press <strong>Replace token</strong>.</div>}
        {connected ? (
          <dl className="summary">
            <dt>Workspace</dt><dd>{s.railwayWorkspaceName || s.railwayWorkspaceId}</dd>
            <dt>Token</dt><dd>Saved, encrypted</dd>
            <dt>Plan</dt><dd>{seen ? `${planLabel(seen)} (from Railway)` : 'Railway didn\'t say: pick it below'}</dd>
            <dt>Deploys read</dt><dd>{status ? `${fmtTime(status.at)}${status.error ? `, failed: ${status.error}` : ''}` : 'Not yet'} · every 5 minutes</dd>
            <dt>Costs read</dt><dd>{attempt ? `${fmtTime(attempt.fetchedAt)}${attempt.ok ? '' : `, failed: ${attempt.error}`}` : 'Not yet'} · every hour · <Link href="/admin/costs">Costs</Link></dd>
          </dl>
        ) : (
          <>
            <p className="small">Connect a <strong>workspace token</strong>: it reaches one workspace only, which is all the deployer needs.</p>
            {TOKEN_STEPS}
            <TokenForm submit="Connect" />
          </>
        )}
      </div>

      {connected && (
        <div className="card">
          <h2>Projects and environments to follow</h2>
          <p className="muted small" style={{ marginTop: 0 }}>Tick the Railway projects to watch, and in each the environments to read (production is ticked when you pick nothing). Each project gets its own group on <Link href="/admin/monitor">Monitoring</Link> (a row per service; services with a web address are checked like any site) and a line on <Link href="/admin/costs">Costs</Link>. Projects you don&apos;t tick are still in the workspace total, as &quot;Other projects&quot;.</p>
          {listError ? <div className="notice bad">Railway didn&apos;t list the projects: {listError}</div> : (
            <ActionForm action={saveRailwayProjectsAction} submit="Save and read" busy="Asking Railway…">
              {projects.length === 0 && gone.length === 0 && <p className="muted small">This workspace has no projects yet.</p>}
              <div className="table-wrap"><table className="pc pc-quiet">
                <thead><tr><th>Follow</th><th>Railway project</th><th>Environments</th><th>Show it to people who can see</th></tr></thead>
                <tbody>
                  {[...projects, ...gone.map((g) => ({ id: g.id, name: g.name, services: [] as string[], environments: [] as ProjectChoice['environments'] }))].map((p) => {
                    const f = followedIds.get(p.id)
                    const missing = gone.some((g) => g.id === p.id)
                    const lasting = p.environments.filter((e) => !e.isEphemeral)
                    const previewCount = p.environments.length - lasting.length
                    const on = new Set(chosenEnvironments(p.environments, f ?? { envs: [], known: [], newEnvs: false, previews: false }).map((e) => e.id))
                    return (
                      <tr key={p.id}>
                        <td><input type="checkbox" name="project" value={p.id} defaultChecked={!!f} aria-label={`Follow ${p.name}`} /></td>
                        <td className="pc-title"><strong>{p.name}</strong>{missing && <span className="badge warn" style={{ marginLeft: 6 }}>Not in the workspace any more</span>}
                          <div className="muted small">{p.services.length ? p.services.join(', ') : 'no services'}</div></td>
                        <td data-label="Environments">
                          {lasting.length ? lasting.map((e) => (
                            <label key={e.id} className="small" style={{ fontWeight: 400, display: 'inline-flex', gap: 4, margin: '0 12px 4px 0' }}>
                              <input type="checkbox" name={`env-${p.id}`} value={e.id} defaultChecked={on.has(e.id)} /> {e.name}
                            </label>
                          )) : <span className="muted small">–</span>}
                          {lasting.length > 0 && <div>
                            <label className="small" style={{ fontWeight: 400, display: 'block' }}><input type="checkbox" name={`newEnvs-${p.id}`} defaultChecked={!!f?.newEnvs} /> Follow new environments automatically</label>
                            <label className="small" style={{ fontWeight: 400, display: 'block' }}><input type="checkbox" name={`previews-${p.id}`} defaultChecked={!!f?.previews} /> Include PR previews{previewCount ? ` (${previewCount} now)` : ''}</label>
                          </div>}
                        </td>
                        <td data-label="Visible to">
                          <select name={`link-${p.id}`} defaultValue={f?.link ?? 0} aria-label={`Who can see ${p.name}`}>
                            <option value={0}>Owners only</option>
                            {deployerProjects.map((d) => <option key={d.id} value={d.id}>People on {d.displayName || d.name}</option>)}
                          </select>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table></div>
              <p className="help">Each environment followed is on the Railway page, Monitoring and deploy alerts; reading them all is one question to Railway per project. PR previews come and go, so they are off unless you tick them. Operators and viewers see a Railway project on Monitoring when you pick a deployer project they can see. Costs stay owners only.</p>
            </ActionForm>
          )}
        </div>
      )}

      <div className="card">
        <h2>Plan, budget and alerts</h2>
        {!mailReady() && <div className="notice warn">Outgoing email isn&apos;t set up yet (<Link href="/admin/settings">Settings</Link>), so alerts can&apos;t be sent.</div>}
        <ActionForm action={saveRailwayBillingAction} submit="Save" busy="Saving…">
          <div className="grid cols-2">
            <div className="field"><label htmlFor="railwayPlan">Railway plan</label>
              <select id="railwayPlan" name="railwayPlan" defaultValue={s.railwayPlan}>
                <option value="">{seen ? `As Railway says (${planLabel(seen)})` : 'As Railway says'}</option>
                <option value="pro">Pro: US$20 a month, includes US$20 of usage</option>
                <option value="hobby">Hobby: US$5 a month, includes US$5 of usage</option>
                <option value="free">Free</option>
              </select>
              <div className="help">You pay the plan&apos;s price or your usage, whichever is more.</div></div>
            <div className="field"><label htmlFor="railwayBudget">Monthly budget for Railway ({sym})</label>
              <input id="railwayBudget" name="railwayBudget" type="text" inputMode="decimal" defaultValue={s.railwayBudget || ''} placeholder="none" style={{ maxWidth: 160 }} />
              <div className="help">Empty = no budget. In the currency Costs shows (set under Costs).</div></div>
          </div>
          <label className="small" style={{ fontWeight: 400, display: 'block' }}><input type="checkbox" name="railwayAlertDeploys" defaultChecked={s.railwayAlertDeploys} /> Email when a followed service&apos;s deploy fails or crashes, and when it is fixed</label>
          <label className="small" style={{ fontWeight: 400, display: 'block' }}><input type="checkbox" name="railwayAlertBudget" defaultChecked={s.railwayAlertBudget} /> Email at {BUDGET_LEVELS.join('%, ')}% of the budget, when the projection goes over it, and when one day costs more than twice the week before</label>
          <p className="help">Alerts go to the Monitoring alert people ({alertRecipients().join(', ') || 'every owner'}). Web addresses that go down alert like any site on Monitoring.</p>
        </ActionForm>
      </div>
    </>
  )
}
