import { Chain, EVMChains, type EVMChain } from '@tcswap/core'

// Swap links can carry `amount=` and `destination=` next to the pair (see useUrlParams). These
// helpers decide what a link may prefill and when the destination it brought needs a warning.
// They import nothing from the app so they stay testable on their own.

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

const isEVM = (chain: Chain) => EVMChains.includes(chain as EVMChain)

// Bech32 (bc1…, thor1…) and CashAddr (bitcoincash:…) addresses are written all in one case, either one.
const BECH32 = /^[a-z0-9_]+1[02-9ac-hj-np-z]{6,}$/
const CASHADDR = /^(bitcoincash|bchtest):[02-9ac-hj-np-z]+$/

const addressKey = (address: string, chain: Chain) => {
  const value = address.trim()
  const lower = value.toLowerCase()
  const singleCase = value === lower || value === value.toUpperCase()
  return isEVM(chain) || (singleCase && (BECH32.test(lower) || CASHADDR.test(lower))) ? lower : value
}

/**
 * Whether two strings are the same address on `chain`. EVM hex differs only by checksum casing and
 * Bech32 / CashAddr may be typed in capitals, so those ignore case; base58 and everything else is
 * case-sensitive, so a near-match is a different address.
 */
export const isSameAddress = (a: string, b: string, chain: Chain) => addressKey(a, chain) === addressKey(b, chain)

export interface ConnectedAccount {
  address: string
  network: Chain
}

/**
 * The connected accounts that can receive on `chain`. One EVM key holds the same address on every
 * EVM chain, so any connected EVM account counts for an EVM destination.
 */
const accountsForChain = <T extends ConnectedAccount>(accounts: T[], chain: Chain): T[] =>
  accounts.filter(account => account.network === chain || (isEVM(chain) && isEVM(account.network)))

export type DestinationNotice = 'fromLink' | 'notConnected'

export interface DestinationNoticeInput {
  address: string
  chain: Chain
  /** Validated as an address for `chain`. */
  isValid: boolean
  /** Still being validated, resolved from a name, or checked for code. */
  isBusy: boolean
  /** A red notice about the destination is already shown. */
  hasBlockingNotice: boolean
  /** The value is the link's `destination=` and the user has not changed it. */
  fromLink: boolean
  accounts: ConnectedAccount[]
}

/**
 * Which warning, if any, a destination needs because it is not one of the user's own wallets:
 * `fromLink` when a link supplied it (with or without a wallet connected), `notConnected` when a
 * wallet for the chain is connected and the address is not one of its accounts. Sending to someone
 * else is legitimate, so this only warns; it never blocks.
 */
export const destinationNotice = ({
  address,
  chain,
  isValid,
  isBusy,
  hasBlockingNotice,
  fromLink,
  accounts
}: DestinationNoticeInput): DestinationNotice | undefined => {
  if (!address.trim() || !isValid || isBusy || hasBlockingNotice) return

  const candidates = accountsForChain(accounts, chain)
  if (candidates.some(account => isSameAddress(account.address, address, chain))) return

  if (fromLink) return 'fromLink'
  if (candidates.length) return 'notConnected'
}
