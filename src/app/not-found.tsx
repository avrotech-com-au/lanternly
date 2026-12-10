import Link from 'next/link'

// Any address the app doesn't know (outside the console's own pages).
export const metadata = { title: 'Not found' }

export default function NotFound() {
  return (
    <main style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16 }}>
      <div className="card" style={{ maxWidth: 480, width: '100%' }}>
        <h1>Page not found</h1>
        <p className="muted">There&apos;s nothing at this address. If it was a service, it may have been removed.</p>
        <p style={{ marginTop: 12 }}><Link className="btn primary" href="/admin">Go to the admin</Link></p>
      </div>
    </main>
  )
}
