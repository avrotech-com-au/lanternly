import Link from 'next/link'
import { type Access, isOwner } from '@/lib/access'
import { synergyConnected } from '../config'
import { synergySummary } from '../service'

/** Monitoring, top (owners only): Synergy renewals and services that need a look. */
export function SynergyMonitorNotices({ access }: { access: Access }) {
  if (!isOwner(access) || !synergyConnected()) return null
  const sum = synergySummary()
  if (!sum || !sum.attention.length) return null
  const bad = sum.attention.some((a) => a.level === 'bad')
  const first = sum.attention.slice(0, 3).map((a) => a.text).join(' ')
  return <div className={`notice ${bad ? 'bad' : 'warn'}`}>Synergy Wholesale: {first}{sum.attention.length > 3 ? ` And ${sum.attention.length - 3} more.` : ''} <Link href="/admin/synergy">See the page</Link></div>
}
