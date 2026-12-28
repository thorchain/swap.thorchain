import { Chain } from '@tcswap/core'
import { ProviderName } from '@tcswap/helpers'

export interface Asset {
  address?: string
  chain: Chain
  chainId: string
  coingeckoId?: string
  decimals: number
  identifier: string
  isSecuredAsset?: boolean
  isTradeAsset?: boolean
  logoURI?: string
  name?: string
  providers: ProviderName[]
  // The providers whose own list has the asset, where that is not all of `providers`: a catalog
  // token also names the providers that take any token on its chain.
  listedBy?: ProviderName[]
  shortCode?: string
  ticker: string
  // Not in the aggregator's catalog: one of the outside tokens of its full list (`useOutsideAssets`).
  unlisted?: boolean
  // An unlisted token no one screened (the full list's `source: "coingecko"`).
  unverified?: boolean
}
