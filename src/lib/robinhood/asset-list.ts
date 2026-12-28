import { Chain, getChainConfig } from '@tcswap/core'

/**
 * Robinhood Chain support.
 *
 * The aggregator routes this chain (1inch, Uniswap and LI.FI report `4663` in their
 * `supportedChainIds`) and names its tokens in the full token list like any other chain's
 * (`useOutsideAssets`). The gas asset is the one thing it does not list, so that one is defined here.
 */

export const ROBINHOOD_CHAIN_ID = getChainConfig(Chain.Robinhood).chainId

/** Robinhood Chain settles in ETH, like the L2s it resembles. */
export const ROBINHOOD_NATIVE_TICKER = 'ETH'

/** The gas asset, spelled the way every other EVM chain spells its own. */
export const ROBINHOOD_NATIVE_IDENTIFIER = `${Chain.Robinhood}.${ROBINHOOD_NATIVE_TICKER}`

/**
 * The EIP-7528 native-asset sentinel, which is the ONLY spelling of native ETH the aggregator
 * accepts on this chain.
 *
 * It has no token registry for 4663 — it identifies Robinhood assets purely by contract address and
 * echoes quotes back as `ROBINHOOD.UNKNOWN-0X…` whatever ticker you send. Bare `ROBINHOOD.ETH` is
 * rejected ("ETH is not a valid EVM address"), and 1inch additionally refuses `0x000…0` ("for
 * native token use 0xeeee…"), which is what LI.FI's own token list publishes for the native coin.
 *
 * So the app keeps `ROBINHOOD.ETH` internally — that spelling is what makes `AssetValue` resolve it
 * as the gas asset, which balances, fee estimation and the approval check all key off — and
 * `toAggregatorIdentifier` swaps the sentinel in on the way to `/rate` and `/preview`.
 */
export const ROBINHOOD_NATIVE_ADDRESS = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE'

/** True for the sentinel above, in any casing — the aggregator echoes it back uppercased. */
export const isNativeSentinel = (address?: string): boolean => !!address && address.toLowerCase() === ROBINHOOD_NATIVE_ADDRESS.toLowerCase()

export const isRobinhoodChain = (chain?: string): boolean => chain === Chain.Robinhood

/** Rewrites the gas asset to the address form the aggregator demands. Everything else passes through. */
export const toAggregatorIdentifier = (identifier: string): string =>
  identifier.toUpperCase() === ROBINHOOD_NATIVE_IDENTIFIER ? `${ROBINHOOD_NATIVE_IDENTIFIER}-${ROBINHOOD_NATIVE_ADDRESS}` : identifier

/** The gas asset, in the shape the aggregator's catalog would give it. `use-assets` adds it to the list. */
export const ROBINHOOD_NATIVE_TOKEN = {
  identifier: ROBINHOOD_NATIVE_IDENTIFIER,
  address: null,
  chain: Chain.Robinhood,
  chainId: ROBINHOOD_CHAIN_ID,
  // The only Robinhood asset with a CoinGecko coin of its own: it is ETH. Everything else is
  // priced from DexScreener, which indexes the chain under the slug `robinhood`.
  coingeckoId: 'ethereum',
  decimals: getChainConfig(Chain.Robinhood).baseDecimal,
  logoURI: 'https://assets.coingecko.com/coins/images/279/large/ethereum.png',
  name: 'Ethereum',
  shortCode: null,
  ticker: ROBINHOOD_NATIVE_TICKER
}
