import { ChainId, ChainIdToChain } from '@tcswap/core'
import { Transaction } from '@/store/transaction-store'

// What a user hands a provider's support when it holds their funds (`action_required`): the swap's
// details and the ways to reach it. Mirrors the mobile wallets' "Request Refund" sheet, which reads
// the same `contacts` from GET /providers.

export type ContactKind = 'telegram' | 'twitter' | 'email' | 'website' | 'other'

export type ContactLink = {
  kind: ContactKind
  // The aggregator's own key for the channel: what an unknown kind is labelled with.
  key: string
  value: string
  // Absent when the value is nothing this app can safely link to: it is then shown as text.
  href?: string
}

export type RefundRequest = {
  swapId: string
  amount: string
  refundAddress?: string
  subject: string
  body: string
}

const TELEGRAM_USERNAME = /^[A-Za-z0-9_]{5,32}$/
const TWITTER_HANDLE = /^[A-Za-z0-9_]{1,15}$/

// Contacts are data another service wrote: only https links, optionally to the hosts a channel lives on.
const httpsUrl = (value: string, hosts?: string[]): string | undefined => {
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:') return undefined
    const host = url.hostname.toLowerCase()
    const bare = host.startsWith('www.') ? host.slice(4) : host
    if (hosts && !hosts.some(allowed => bare === allowed || bare.endsWith(`.${allowed}`))) return undefined
    return url.toString()
  } catch {
    return undefined
  }
}

const isEmail = (value: string) => {
  const parts = value.split('@')
  return parts.length === 2 && !!parts[0] && parts[1].includes('.') && ![' ', ':', '/', '?', '#', '&', '%'].some(c => value.includes(c))
}

// A handle (`@name`, `name`) or a link (`t.me/name`, `https://t.me/name`).
const telegramUrl = (value: string): string | undefined => {
  const lower = value.toLowerCase()
  if (lower.startsWith('https://')) return httpsUrl(value, ['t.me', 'telegram.me'])
  if (lower.startsWith('t.me/') || lower.startsWith('telegram.me/')) return httpsUrl(`https://${value}`, ['t.me', 'telegram.me'])
  const username = value.startsWith('@') ? value.slice(1) : value
  return TELEGRAM_USERNAME.test(username) ? `https://t.me/${username}` : undefined
}

const twitterUrl = (value: string): string | undefined => {
  const lower = value.toLowerCase()
  if (lower.startsWith('https://')) return httpsUrl(value, ['x.com', 'twitter.com'])
  if (lower.startsWith('x.com/') || lower.startsWith('twitter.com/')) return httpsUrl(`https://${value}`, ['x.com', 'twitter.com'])
  const handle = value.startsWith('@') ? value.slice(1) : value
  return TWITTER_HANDLE.test(handle) ? `https://x.com/${handle}` : undefined
}

const ORDER: ContactKind[] = ['telegram', 'twitter', 'email', 'website', 'other']

// The provider's contacts as rows to show, in a fixed order. `email` opens a draft carrying the
// request; the server stores a bare string as `email`, so a link found there is a website.
export const contactLinks = (
  contacts: Record<string, string> | null | undefined,
  request: Pick<RefundRequest, 'subject' | 'body'>
): ContactLink[] => {
  const links: ContactLink[] = []

  for (const [key, raw] of Object.entries(contacts ?? {})) {
    const value = typeof raw === 'string' ? raw.trim() : ''
    if (!value) continue

    const name = key.toLowerCase()

    if (name === 'telegram') {
      links.push({ kind: 'telegram', key, value, href: telegramUrl(value) })
    } else if (name === 'twitter' || name === 'x') {
      links.push({ kind: 'twitter', key, value, href: twitterUrl(value) })
    } else if (isEmail(value)) {
      const query = `subject=${encodeURIComponent(request.subject)}&body=${encodeURIComponent(request.body)}`
      links.push({ kind: 'email', key, value, href: `mailto:${value}?${query}` })
    } else {
      const href = httpsUrl(value)
      links.push({ kind: href && (name === 'email' || name === 'website') ? 'website' : 'other', key, value, href })
    }
  }

  return links.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
}

// The deposit's hash: the wallet's broadcast, or for a deposit paid from elsewhere the one the tracker saw.
const depositHash = (tx: Transaction): string | undefined => {
  if (typeof tx.hash === 'string' && tx.hash) return tx.hash
  const legs: any[] = tx.details?.legs ?? []
  const hash = legs.find(leg => leg?.hash && ChainIdToChain[leg.chainId as ChainId] === tx.assetFrom.chain)?.hash
  return typeof hash === 'string' ? hash : undefined
}

const assetName = (asset: { ticker: string; chain: string }) => (asset.ticker === asset.chain ? asset.ticker : `${asset.ticker} (${asset.chain})`)

// The request is written in English whatever the app's locale: it is read by the provider's support.
export const buildRefundRequest = (tx: Transaction): RefundRequest => {
  const hash = depositHash(tx)
  // The id the provider knows the swap by: its own order id, else the deposit it received.
  const swapId = tx.providerSwapId || hash || tx.addressDeposit || tx.uuid || tx.uid
  // What the provider received, once the tracker has seen the deposit: a deposit paid by hand can
  // differ from the amount the order was placed for.
  const received = tx.details?.fromAmount
  const amount = `${typeof received === 'string' && received ? received : tx.amountFrom} ${tx.assetFrom.ticker}`
  const refundAddress = tx.addressRefund || tx.addressFrom || tx.details?.fromAddress || undefined

  const lines = [
    `Swap ID: ${swapId}`,
    `From: ${assetName(tx.assetFrom)}`,
    `To: ${assetName(tx.assetTo)}`,
    `Amount: ${amount}`,
    hash && `Deposit transaction: ${hash}`,
    tx.addressDeposit && `Deposit address: ${tx.addressDeposit}`,
    refundAddress && `Refund address: ${refundAddress}`
  ].filter(Boolean)

  const body = [
    'Hello,',
    'My swap was stopped after the deposit was received. I would like to request a refund.',
    '',
    ...lines,
    '',
    'Please let me know if any additional information is required.',
    'Thank you.'
  ].join('\n')

  return { swapId, amount, refundAddress, subject: `Refund Request - ${swapId}`, body }
}
