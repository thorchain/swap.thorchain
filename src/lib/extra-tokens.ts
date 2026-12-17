/**
 * Tokens the aggregator quotes but does not list.
 *
 * Its catalog (`/tokens/all`) carries a couple of thousand tokens, while the DEX aggregators behind
 * it (1inch, Uniswap, LI.FI, Jupiter) keep no list at all and quote any token on the chains they
 * serve. The rest of what they can swap is read from LI.FI's own token list by this app's server
 * (`src/lib/token-lists.ts`) and handed to the browser a chain at a time, or a search at a time: the
 * whole of it is far too large to load with the page.
 *
 * This file is the part both sides share, so it imports nothing from the SDK.
 */

export interface ExtraTokenChain {
  // The app's chain code, as in an identifier (`ETH.USDC-0X...`).
  chain: string
  // The chain id the aggregator's catalog and provider list use.
  chainId: string
  // LI.FI's own chain id, which keys its answer.
  lifiId: number
  // CoinGecko's asset platform, for the logos LI.FI lacks.
  coingecko: string
  // Base58 addresses keep their case; hex ones are compared and spelled without it.
  caseSensitive?: boolean
}

export const EXTRA_TOKEN_CHAINS: ExtraTokenChain[] = [
  { chain: 'ETH', chainId: '1', lifiId: 1, coingecko: 'ethereum' },
  { chain: 'BSC', chainId: '56', lifiId: 56, coingecko: 'binance-smart-chain' },
  { chain: 'BASE', chainId: '8453', lifiId: 8453, coingecko: 'base' },
  { chain: 'ARB', chainId: '42161', lifiId: 42161, coingecko: 'arbitrum-one' },
  { chain: 'POL', chainId: '137', lifiId: 137, coingecko: 'polygon-pos' },
  { chain: 'OP', chainId: '10', lifiId: 10, coingecko: 'optimistic-ethereum' },
  { chain: 'AVAX', chainId: '43114', lifiId: 43114, coingecko: 'avalanche' },
  { chain: 'SOL', chainId: 'solana', lifiId: 1151111081099710, coingecko: 'solana', caseSensitive: true }
]

export const extraTokenChain = (chain?: string): ExtraTokenChain | undefined => EXTRA_TOKEN_CHAINS.find(c => c.chain === chain)

// One token on the wire: address, ticker, name, decimals, logo. A list is thousands of these, so
// nothing a reader can work out for itself (the chain, the identifier) is repeated in each.
export type ExtraTokenRow = [address: string, ticker: string, name: string, decimals: number, logo: string | null]

export interface ExtraTokenList {
  chain: string
  tokens: ExtraTokenRow[]
}

// The key one token is known by across lists: hex addresses differ only in checksum case.
export const extraTokenKey = (chain: ExtraTokenChain, address: string) => `${chain.chain}:${chain.caseSensitive ? address : address.toLowerCase()}`

// The catalog upper-cases a hex contract in the identifier; a base58 mint keeps its case, which the
// SDK and the chain both need.
export const extraTokenIdentifier = (chain: ExtraTokenChain, ticker: string, address: string) =>
  chain.caseSensitive ? `${chain.chain}.${ticker}-${address}` : `${chain.chain}.${ticker.toUpperCase()}-${address.toUpperCase()}`

// The gas asset spelled as a contract, lower-cased. Every one of these chains has it in the catalog
// already, and such an entry is not a second token: the aggregator reads wrapped SOL's mint as native
// SOL (a "wSOL" row would show one balance and spend another), and Polygon's 0x...1010 is POL itself
// behind a contract with no allowance, so a sale of it would wait on an approval that cannot be given.
const GAS_ASSET_ADDRESSES = new Set([
  '0x0000000000000000000000000000000000000000',
  '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
  '0x0000000000000000000000000000000000001010',
  '11111111111111111111111111111111',
  'so11111111111111111111111111111111111111112'
])

export const isGasAssetAddress = (address: string) => GAS_ASSET_ADDRESSES.has(address.toLowerCase())

// A search has to say something before it is worth a request.
export const EXTRA_TOKEN_SEARCH_MIN = 2
