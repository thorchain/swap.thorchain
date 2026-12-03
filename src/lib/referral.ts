// KOL referral links: `https://swap.thorchain.org/?ref=<code>`. The code is kept
// client-side for an attribution window and sent with the swap's commit, so the
// server can credit the swap to the link that brought the user in. Tracking only:
// it never changes fees, routes or the answer.

const STORAGE_KEY = 'tc:referral'
const ATTRIBUTION_WINDOW_MS = 365 * 24 * 60 * 60 * 1000
const QUERY_PARAM = 'ref'

// One capture per page load: React runs mount effects twice in development, and the server counts
// visits and rate-limits by IP, so the ping must not be repeated.
let captured = false
// This page load's `?ref=` code, for when storage is unavailable and `write` could not keep it.
let pageCode: string | null = null

// Kept in sync with normalizeReferralCode() in tcswap-server.
const CODE_PATTERN = /^[a-z0-9][a-z0-9_-]{1,31}$/

interface StoredReferral {
  code: string
  ts: number
}

function normalizeCode(raw: string | null | undefined): string | null {
  if (!raw) return null
  const code = raw.trim().toLowerCase()
  return CODE_PATTERN.test(code) ? code : null
}

function read(): StoredReferral | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredReferral>
    const code = normalizeCode(parsed.code)
    if (!code || typeof parsed.ts !== 'number') return null
    return { code, ts: parsed.ts }
  } catch {
    // Private mode, disabled storage, or a corrupt value — attribution is optional.
    return null
  }
}

function write(code: string): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ code, ts: Date.now() } satisfies StoredReferral))
  } catch {
    // Ignore — the code still applies to this page view via the in-memory value.
  }
}

function clear(): void {
  try {
    window.localStorage.removeItem(STORAGE_KEY)
  } catch {
    // Ignore.
  }
}

/**
 * The active referral code, or null once the attribution window has passed.
 * Safe to call during render and on the server.
 */
export function getReferralCode(): string | null {
  if (typeof window === 'undefined') return null
  // This page's own link is the latest touch, even when storage could not take it over an older one.
  if (pageCode) return pageCode
  const stored = read()
  if (!stored) return null
  if (Date.now() - stored.ts > ATTRIBUTION_WINDOW_MS) {
    clear()
    return null
  }
  return stored.code
}

/** Header for the swap's commit (`X-Referral-Code`); empty when there is nothing to attribute. */
export function referralHeaders(): Record<string, string> {
  const code = getReferralCode()
  return code ? { 'x-referral-code': code } : {}
}

/**
 * Reads `?ref=` off the current URL and stores it; returns the code when the page was opened by a
 * referral link (once per page load), for the caller to report the visit. A later link overwrites an
 * earlier one — last touch wins, and re-arriving on the same link restarts the 365-day window.
 */
export function captureReferral(): string | null {
  if (typeof window === 'undefined' || captured) return null
  captured = true

  const code = normalizeCode(new URLSearchParams(window.location.search).get(QUERY_PARAM))
  if (!code) return null

  pageCode = code
  write(code)
  return code
}
