import Link from 'next/link'
import { Icon } from '@/components/Icon'

// Shown inside the console (sidebar and all) when a page's record is gone,
// most often a service that has just been removed, or a link to one.
export default function ConsoleNotFound() {
  return (
    <div className="card" style={{ maxWidth: 560 }}>
      <h1><Icon name="project" size={22} /> Not here any more</h1>
      <p className="muted">
        This page doesn&apos;t exist, or you don&apos;t have access to it. If it was a service, it may have been removed;
        the Activity page shows what happened to it.
      </p>
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <Link className="btn primary" href="/admin">Go to Projects</Link>
        <Link className="btn" href="/admin/activity">Activity</Link>
      </div>
    </div>
  )
}
