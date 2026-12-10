import { maskSecrets } from '@/lib/access'

// Log lines are shown, never stored, but apps print secrets: these are hidden
// before a line leaves the server (tests/plugins/railway/mask.test.ts).

/** Hides passwords in URLs, bearer tokens, JWTs and "SECRET=…"-style values. */
export function maskLogLine(text: string, known: string[] = []): string {
  let out = maskSecrets(text, known.filter((v) => v && v.length >= 8))
  out = out.replace(/\b([a-z][a-z0-9+.\-]*:\/\/)([^\s:/@]+):([^\s@/]+)@/gi, '$1$2:••••@')
  out = out.replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=\-]{12,}/g, '$1 ••••')
  out = out.replace(/\beyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}/g, '••••')
  out = out.replace(/\b(sk|rk|pk)_(live|test)_[A-Za-z0-9]{8,}/g, '$1_$2_••••')
  out = out.replace(/\b([A-Za-z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|PASS|API_?KEY|PRIVATE_?KEY|CREDENTIALS?)[A-Za-z0-9_]*)(\s*[=:]\s*)(["']?)([^\s"',;]{3,})\3/gi, '$1$2$3••••$3')
  return out
}
