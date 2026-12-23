import { isSameDay } from 'date-fns'

// THORChain keeps a registered memoless memo only for a few hours. The user is shown half of
// what is left, so they send promptly and a deposit that slips past the shown deadline still
// lands well inside the real one.
const MEMOLESS_DEADLINE_SAFETY_FACTOR = 2

// The "send by" time shown for a memoless registration (Unix seconds), from its real `expiration`,
// which tracking goes on using.
export const memolessDepositDeadline = (expiration?: number): number | undefined => {
  if (!expiration) return undefined

  const now = Date.now() / 1000
  if (expiration <= now) return undefined

  return Math.floor(now + (expiration - now) / MEMOLESS_DEADLINE_SAFETY_FACTOR)
}

// H:MM:SS, which reads the same in every locale. Rounds up, so a live countdown never shows
// 0:00:00 while there is still time left.
export const formatCountdown = (ms: number): string => {
  const total = Math.max(0, Math.ceil(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60

  return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
}

// The deadline as a clock time in the viewer's own time zone (formatted in the browser, not through
// next-intl, whose time zone is the server's), with the date when it is not today.
export const formatDeadline = (ms: number, locale: string): string => {
  const date = new Date(ms)

  return new Intl.DateTimeFormat(locale, {
    ...(!isSameDay(date, new Date()) && { month: 'short', day: 'numeric' }),
    hour: 'numeric',
    minute: '2-digit'
  }).format(date)
}
