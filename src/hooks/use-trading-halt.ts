import { useMemo } from 'react'
import { Chain } from '@tcswap/core'
import { chainLabel } from '@/components/connect-wallet/config'
import { useHaltedPools } from '@/hooks/use-halted-pools'
import { useMimir } from '@/hooks/use-mimir'
import { useQuote } from '@/hooks/use-quote'
import { useAssetFrom, useAssetTo } from '@/hooks/use-swap'
import { isTradingHaltedError } from '@/lib/errors'
import { assetSourceChain, isAssetChainHalted, isAssetHalted } from '@/lib/swap-helpers'

type TradingHalt = {
  isHalted: boolean
  chains: string[]
}

const chainName = (chain: string) => (Object.values(Chain).includes(chain as Chain) ? chainLabel(chain as Chain) : chain)

// A halt is reported by the network in three places: Mimir raises the flag for the chain, the pool
// reports itself paused, and a quote asked for mid-halt comes back refused. Mimir and the pools hold
// before an amount is entered, and Mimir is the only one that names the chain - a pool paused on its
// own gets the banner without one. The quote error only widens the check - a halt on the provider
// the quote actually routed through, but not on every provider listing the asset.
export const useTradingHalt = (): TradingHalt => {
  const assetFrom = useAssetFrom()
  const assetTo = useAssetTo()
  const { mimir, mayaMimir } = useMimir()
  const haltedPools = useHaltedPools()
  const { error } = useQuote()

  return useMemo(() => {
    const halted = [assetFrom, assetTo].filter(asset => asset !== undefined).filter(asset => isAssetHalted(asset, mimir, mayaMimir, haltedPools))
    // Chains are named only when they explain the whole halt; with a paused pool in the pair the
    // banner keeps to the general wording.
    const isChainHalt = halted.every(asset => isAssetChainHalted(asset, mimir, mayaMimir))
    const chains = isChainHalt ? halted.map(asset => chainName(assetSourceChain(asset))) : []

    return {
      isHalted: halted.length > 0 || !!(error && isTradingHaltedError(error.message)),
      chains: [...new Set(chains)]
    }
  }, [assetFrom, assetTo, mimir, mayaMimir, haltedPools, error])
}
