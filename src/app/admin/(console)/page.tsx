import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { requireAdmin } from '@/lib/auth'
import { isPhoneAgent, startPage } from '@/lib/access'

// /admin itself opens the home page: Home on phones, Projects on computers (for everyone who can see it).
export default async function AdminHome() {
  const admin = await requireAdmin()
  const h = await headers()
  redirect(startPage(admin, isPhoneAgent(h.get('user-agent'), h.get('sec-ch-ua-mobile'))))
}
