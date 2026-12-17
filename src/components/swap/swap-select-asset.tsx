import Image from 'next/image'
import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Chain } from '@tcswap/core'
import { Search } from 'lucide-react'
import { Credenza, CredenzaContent, CredenzaHeader, CredenzaTitle } from '@/components/ui/credenza'
import { Input } from '@/components/ui/input'
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area'
import { AssetIcon } from '@/components/asset-icon'
import { chainLabel } from '@/components/connect-wallet/config'
import { Asset } from '@/components/swap/asset'
import { useModeAssets } from '@/hooks/use-assets'
import { useDebouncedValue } from '@/hooks/use-debounced-value'
import { useChainExtraAssets, useExtraAssetSearch } from '@/hooks/use-extra-assets'
import { useHaltedPools } from '@/hooks/use-halted-pools'
import { useIsWidget } from '@/hooks/use-is-widget'
import { useMimir } from '@/hooks/use-mimir'
import { useIsMobile } from '@/hooks/use-mobile'
import { isAssetHalted, isMemolessCoin } from '@/lib/swap-helpers'
import { cn } from '@/lib/utils'
import { useIsPrivateSwap } from '@/store/private-swap-store'

const FEATURED_ASSETS = [
  'AVAX.AVAX',
  'BASE.ETH',
  'BCH.BCH',
  'BSC.BNB',
  'BTC.BTC',
  'DOGE.DOGE',
  'ETH.ETH',
  'GAIA.ATOM',
  'LTC.LTC',
  'TRON.TRX',
  'XRP.XRP',
  'THOR.RUNE',
  'OP.ETH',
  'ARB.ETH',
  'BERA.BERA',
  'SOL.SOL',
  'POL.POL',
  'GNO.xDAI',
  'ZEC.ZEC',
  'NEAR.NEAR'
]

interface SwapSelectAssetProps {
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
  selected?: Asset
  onSelectAsset: (asset: Asset) => void
}

enum Filter {
  All = 'All'
}

type FilterChain = Chain | Filter

export const SwapSelectAsset = ({ isOpen, onOpenChange, selected, onSelectAsset }: SwapSelectAssetProps) => {
  const t = useTranslations('swap')
  const isMobile = useIsMobile()
  const isWidget = useIsWidget()
  const [selectedChain, setSelectedChain] = useState<FilterChain>(Filter.All)
  const [searchQuery, setSearchQuery] = useState('')
  const [showSecuredAssets, setShowSecuredAssets] = useState(false)

  const { assets } = useModeAssets()
  const { mimir, mayaMimir } = useMimir()
  const haltedPools = useHaltedPools()
  const isPrivateSwap = useIsPrivateSwap()

  // A halted chain or paused pool stops the native protocols; a private swap never touches them.
  const isHalted = (asset: Asset) => !isPrivateSwap && isAssetHalted(asset, mimir, mayaMimir, haltedPools)

  const chainMap: Map<FilterChain, Asset[]> = useMemo(() => {
    if (!assets?.length) return new Map()

    const chainMap: Map<FilterChain, Asset[]> = new Map()
    const allAssets: Asset[] = []

    for (const asset of assets) {
      if (asset.isSecuredAsset && !showSecuredAssets) continue
      // The widget has no wallet, so it lists only what a memoless deposit can pay for.
      if (isWidget && !isMemolessCoin(asset)) continue

      allAssets.push(asset)

      const chainAssets = chainMap.get(asset.chain)
      if (chainAssets) {
        chainAssets.push(asset)
      } else {
        chainMap.set(asset.chain, [asset])
      }
    }

    chainMap.set(Filter.All, allAssets)

    return chainMap
  }, [assets, showSecuredAssets, isWidget])

  const chains = useMemo(() => {
    return Array.from(chainMap.keys()).sort((a, b) => {
      if (a === Filter.All) return -1
      if (b === Filter.All) return 1
      return chainLabel(a)?.localeCompare(chainLabel(b))
    })
  }, [chainMap])

  // Tokens the aggregator quotes without listing (src/lib/extra-tokens.ts): a chain's own when that
  // chain is opened, and across chains whatever a search on "All Chains" names. Not on the PRIVATE
  // tab, whose provider quotes its own list alone, nor in the widget, which takes native coins only.
  const offersUnlisted = !isPrivateSwap && !isWidget
  const { assets: chainExtraAssets } = useChainExtraAssets(offersUnlisted && selectedChain !== Filter.All ? selectedChain : undefined)
  const debouncedQuery = useDebouncedValue(searchQuery, 300)
  const { assets: foundExtraAssets } = useExtraAssetSearch(debouncedQuery, offersUnlisted && selectedChain === Filter.All && !!searchQuery)

  const chainAssets = useMemo(() => {
    const listed = chainMap.get(selectedChain) || []
    // The search answer is for the debounced query; the filter below holds it to what is typed now.
    const extra = selectedChain === Filter.All ? (searchQuery ? foundExtraAssets : []) : chainExtraAssets
    const assets = extra.length ? [...listed, ...extra] : listed
    const query = searchQuery.toLowerCase()

    const filteredAssets = () => {
      if (!searchQuery) {
        if (selectedChain === Filter.All) {
          return assets.filter(asset => FEATURED_ASSETS.includes(asset.identifier))
        } else {
          return assets
        }
      }

      return assets.filter(asset => {
        const ticker = asset.ticker.toLowerCase()
        if (ticker.includes(query)) {
          return true
        }

        const name = (asset.name || '').toLowerCase()
        if (name.includes(query)) {
          return true
        }

        const identifier = asset.identifier.toLowerCase()
        if (identifier.includes(query)) {
          return true
        }

        if ((query === 'secured' || query === 'secure') && asset.isSecuredAsset) return true
        if (query === 'trade' && asset.isTradeAsset) return true

        const chain = chainLabel(asset.chain).toLowerCase()
        return chain.includes(query)
      })
    }

    return filteredAssets().sort((a, b) => {
      const aTickerLower = a.ticker.toLowerCase()
      const bTickerLower = b.ticker.toLowerCase()

      const getPriority = (asset: Asset) => {
        if (query) {
          const ticker = asset.ticker.toLowerCase()

          if (ticker === query) return 1
          if (ticker.startsWith(query)) return 2
          if (ticker.includes(query)) return 3

          const name = (asset.name || '').toLowerCase()

          if (name.startsWith(query)) return 4
          if (name.includes(query)) return 5
        }

        const isFeatured = FEATURED_ASSETS.includes(asset.identifier)

        if (isFeatured) return 6

        return 7
      }

      const aPriority = getPriority(a)
      const bPriority = getPriority(b)

      if (aPriority !== bPriority) {
        return aPriority - bPriority
      }

      // Of several that match alike (every chain's "SOL"), the featured coin first, then the
      // catalog's own token before an unlisted one.
      const aFeatured = FEATURED_ASSETS.includes(a.identifier)
      if (aFeatured !== FEATURED_ASSETS.includes(b.identifier)) return aFeatured ? -1 : 1
      if (!a.unlisted !== !b.unlisted) return a.unlisted ? 1 : -1

      return aTickerLower.localeCompare(bTickerLower)
    })
  }, [chainMap, selectedChain, searchQuery, chainExtraAssets, foundExtraAssets])

  const handleChainSelect = (chain: FilterChain) => {
    setSelectedChain(chain)
  }

  const handleAssetSelect = (asset: Asset) => {
    if (isHalted(asset)) return
    onSelectAsset(asset)
    onOpenChange(false)
  }

  const parentRef = useRef<HTMLDivElement>(null)

  const virtualizer = useVirtualizer({
    count: chainAssets.length,
    getScrollElement: () => {
      return parentRef.current?.querySelector('[data-radix-scroll-area-viewport]') as HTMLElement
    },
    estimateSize: () => 70,
    overscan: 5
  })

  useEffect(() => {
    const ref = parentRef.current?.querySelector('[data-radix-scroll-area-viewport]') as HTMLElement
    if (ref) {
      ref.scrollTop = 0
    }
  }, [chainAssets])

  useEffect(() => {
    if (isOpen) {
      const timer = setTimeout(() => {
        virtualizer.measure()
      }, 0)
      return () => clearTimeout(timer)
    }
  }, [isOpen, virtualizer])

  return (
    <Credenza open={isOpen} onOpenChange={onOpenChange}>
      <CredenzaContent className="flex max-h-5/6 flex-col">
        <CredenzaHeader>
          <CredenzaTitle>{t('selectAsset.title')}</CredenzaTitle>
        </CredenzaHeader>

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <ScrollArea className="border-b md:mr-8 md:w-2/5 md:border-r md:border-b-0 md:pl-8">
            <div className="mx-4 mb-4 flex w-max gap-2 md:mx-0 md:mb-8 md:block md:w-full">
              {chains.map((chain, index) => (
                <Fragment key={index}>
                  <div
                    onClick={() => handleChainSelect(chain)}
                    className={cn(
                      'hover:bg-sub-container-modal/50 m-0 flex cursor-pointer items-center gap-3 rounded-lg border border-transparent px-4 py-2 md:mr-10 md:mb-2 md:py-3',
                      {
                        'border-border-btn-modal-hover': selectedChain === chain
                      }
                    )}
                  >
                    <div className="flex h-6 w-6 items-center justify-center rounded-full">
                      <Image
                        src={chain === Filter.All ? '/icons/windows.svg' : `/networks/${chain.toLowerCase()}.svg`}
                        alt=""
                        width="24"
                        height="24"
                      />
                    </div>
                    <span className="text-txt-high-contrast text-sm">{chain === Filter.All ? t('selectAsset.allChains') : chainLabel(chain)}</span>
                  </div>

                  {chain === Filter.All && (
                    <div
                      onClick={() => setShowSecuredAssets(prev => !prev)}
                      className={cn(
                        'hover:bg-sub-container-modal/50 m-0 flex cursor-pointer items-center justify-center rounded-lg border border-transparent px-4 py-2 md:mr-10 md:mb-2 md:py-3',
                        {
                          'border-border-btn-modal-hover': showSecuredAssets
                        }
                      )}
                    >
                      <span className="text-txt-high-contrast text-sm font-medium">{t('selectAsset.showSecuredAssets')}</span>
                    </div>
                  )}
                </Fragment>
              ))}
            </div>
            {isMobile && <ScrollBar orientation="horizontal" />}
          </ScrollArea>

          <div className="mt-2 flex min-h-0 flex-1 flex-col md:mt-0">
            <div className="relative mx-4 md:mr-8 md:ml-0">
              <Search className="text-txt-label-small absolute top-1/2 left-4 -translate-y-1/2 transform" size={24} />
              <Input
                placeholder={t('selectAsset.search')}
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                className="bg-input-modal-bg rounded-3xl border-0 py-3 pl-12"
                tabIndex={isMobile ? -1 : 0}
              />
            </div>

            <div className="mt-4 flex min-h-0 flex-1">
              <ScrollArea className="flex-1" ref={parentRef}>
                <div
                  style={{
                    height: `${virtualizer.getTotalSize() + 20}px`,
                    width: '100%',
                    position: 'relative'
                  }}
                >
                  {virtualizer.getVirtualItems().map(virtualItem => {
                    const asset = chainAssets[virtualItem.index]

                    return (
                      <div
                        key={virtualItem.key}
                        style={{
                          position: 'absolute',
                          top: 0,
                          left: 0,
                          width: '100%',
                          height: `${virtualItem.size}px`,
                          transform: `translateY(${virtualItem.start}px)`
                        }}
                      >
                        <div
                          onClick={() => handleAssetSelect(asset)}
                          className={cn(
                            'mx-4 flex items-center justify-between gap-3 rounded-lg border border-transparent px-4 py-3 md:mr-8 md:ml-0',
                            isHalted(asset) ? 'cursor-not-allowed' : 'hover:bg-sub-container-modal/50 cursor-pointer'
                          )}
                        >
                          <div className={cn('flex items-center gap-3', isHalted(asset) && 'opacity-50')}>
                            <AssetIcon key={asset.identifier} asset={asset} />
                            <div className="text-left">
                              <div className="text-txt-high-contrast flex max-w-40 items-center gap-1.5 truncate font-semibold">
                                <span>{asset.ticker}</span>
                                {asset.isSecuredAsset && (
                                  <span className="border-gray text-txt-label-small rounded-full border px-1.5 text-[10px] font-medium">
                                    {t('selectAsset.secured')}
                                  </span>
                                )}

                                {asset.isTradeAsset && (
                                  <span className="border-gray text-txt-label-small rounded-full border px-1.5 text-[10px] font-medium">
                                    {t('selectAsset.trade')}
                                  </span>
                                )}
                              </div>
                              <div className="text-txt-label-small flex items-center gap-1.5 text-sm">
                                <span>{chainLabel(asset.chain)}</span>
                              </div>
                            </div>
                          </div>
                          {isHalted(asset) ? (
                            <div className="border-jacob text-jacob rounded-full border px-1.5 text-[10px] font-semibold">
                              {t('selectAsset.currentlyUnavailable')}
                            </div>
                          ) : (
                            asset.identifier === selected?.identifier && (
                              <div className={cn('border-gray text-txt-label-small rounded-full border px-1.5 py-0.5 text-xs font-medium')}>
                                {t('selectAsset.selected')}
                              </div>
                            )
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </ScrollArea>
            </div>
          </div>
        </div>
      </CredenzaContent>
    </Credenza>
  )
}
