import { Chain } from '@tcswap/core'

// Swap links can carry `amount=` next to the pair (see useUrlParams), never an address. These helpers
// decide what a link may prefill and how a link's asset is named in an error. They import nothing
// from the app so they stay testable on their own.

/**
 * `amount=`: a plain positive decimal in the sell asset's own units (`5`, `0.25`) - no sign, no
 * exponent, and no more decimal places than the asset has. Anything else prefills nothing.
 */
export const parseLinkAmount = (value: string | null | undefined, decimals: number): string | undefined => {
  if (!value) return
  const match = /^(\d+)(?:\.(\d+))?$/.exec(value)
  if (!match) return
  const [, whole, fraction = ''] = match
  if (fraction.length > decimals) return
  if (!/[1-9]/.test(whole + fraction)) return
  const integer = whole.replace(/^0+(?=\d)/, '')
  return fraction ? `${integer}.${fraction}` : integer
}

// How a link writes an asset: CHAIN.TICKER (`~`, `/` or `-` for the trade, synth and secured forms) with an
// optional contract suffix.
const ASSET = /^([A-Z0-9]{2,10})([.~/-])([A-Z0-9]{1,16})(?:-([A-Z0-9]{1,64}))?$/i
const CHAINS = new Set<string>(Object.values(Chain))
const CONTRACT_MAX = 12

/**
 * The name to quote when a link names an asset the site does not list - but only when it reads as an
 * asset on a real chain, so a link cannot make the site's own message say something else (`evil.com`,
 * `CALL-18005550100`). Chain and ticker are upper-cased; a contract keeps the link's case (a Solana mint
 * is case-sensitive), and a long one is shortened. `undefined` means the message should not quote the link at all.
 */
export const linkAssetLabel = (token: string): string | undefined => {
  const match = ASSET.exec(token)
  if (!match || !CHAINS.has(match[1].toUpperCase())) return
  const [, chain, separator, ticker, contract] = match
  const asset = `${chain.toUpperCase()}${separator}${ticker.toUpperCase()}`
  if (!contract) return asset
  return contract.length > CONTRACT_MAX ? `${asset}-${contract.slice(0, 6)}…${contract.slice(-4)}` : `${asset}-${contract}`
}
