'use client'

import { useActionState } from 'react'
import { codeAction } from '../../auth-actions'

export function CodeForm({ label, rememberDays }: { label: string; rememberDays: number }) {
  const [state, action, pending] = useActionState(codeAction, undefined)
  return (
    <form action={action}>
      {state?.error && <div className="notice bad" role="alert">{state.error}</div>}
      <div className="field">
        <label htmlFor="code">{label}</label>
        <input id="code" name="code" type="text" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus />
      </div>
      {rememberDays > 0 && (
        <div className="field">
          <label className="small" style={{ fontWeight: 400, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
            <input type="checkbox" name="remember" style={{ marginTop: 3 }} />
            <span>Remember this device for {rememberDays} days<br /><span className="muted">Stays signed in while you keep using it. Only tick this on your own phone or computer.</span></span>
          </label>
        </div>
      )}
      <button className="primary" style={{ width: '100%' }} disabled={pending}>{pending ? 'Checking…' : 'Sign in'}</button>
    </form>
  )
}
