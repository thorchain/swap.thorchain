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
  shortCode?: string
  ticker: string
  // Not in the aggregator's catalog: taken from an outside token list (src/lib/extra-tokens.ts).
  unlisted?: boolean
}
