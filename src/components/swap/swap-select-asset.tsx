import Image from 'next/image'
import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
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
import { useModeAssets, useOutsideAssets } from '@/hooks/use-assets'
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

type Row = { asset: Asset; ticker: string; name: string; identifier: string; chain: string; featured: boolean }

// Each asset with what a search reads from it, lower-cased. A query runs over tens of thousands of
// rows, so these strings are built once per asset and kept for the visit: the picker is mounted
// anew every time it opens, and building them on each opening (or each keystroke) made it lag.
const rows = new WeakMap<Asset, Row>()

const rowOf = (asset: Asset): Row => {
  let row = rows.get(asset)
  if (!row) {
    row = {
      asset,
      ticker: asset.ticker.toLowerCase(),
      name: (asset.name || '').toLowerCase(),
      identifier: asset.identifier.toLowerCase(),
      chain: chainLabel(asset.chain).toLowerCase(),
      featured: FEATURED_ASSETS.includes(asset.identifier)
    }
    rows.set(asset, row)
  }
  return row
}

export const SwapSelectAsset = ({ isOpen, onOpenChange, selected, onSelectAsset }: SwapSelectAssetProps) => {
  const t = useTranslations('swap')
  const isMobile = useIsMobile()
  const [selectedChain, setSelectedChain] = useState<FilterChain>(Filter.All)
  const [searchQuery, setSearchQuery] = useState('')
  const [showSecuredAssets, setShowSecuredAssets] = useState(false)

  const { assets: listedAssets } = useModeAssets()
  const { mimir, mayaMimir } = useMimir()
  const haltedPools = useHaltedPools()
  const isPrivateSwap = useIsPrivateSwap()
  const isWidget = useIsWidget()

  // The tokens outside the catalog join the list once the picker has been opened (`useOutsideAssets`).
  // Not on the PRIVATE tab, whose provider quotes its own list alone, nor in the widget, which takes
  // native coins only.
  const { assets: outsideAssets } = useOutsideAssets(isOpen && !isPrivateSwap && !isWidget)
  const assets = useMemo(
    () => (listedAssets && outsideAssets.length && !isPrivateSwap && !isWidget ? [...listedAssets, ...outsideAssets] : listedAssets),
    [listedAssets, outsideAssets, isPrivateSwap, isWidget]
  )

  // A halted chain or paused pool stops the native protocols; a private swap never touches them.
  const isHalted = (asset: Asset) => !isPrivateSwap && isAssetHalted(asset, mimir, mayaMimir, haltedPools)

  const chainMap: Map<FilterChain, Row[]> = useMemo(() => {
    if (!assets?.length) return new Map()

    const chainMap: Map<FilterChain, Row[]> = new Map()
    const allRows: Row[] = []

    for (const asset of assets) {
      if (asset.isSecuredAsset && !showSecuredAssets) continue
      // The widget has no wallet, so it lists only what a memoless deposit can pay for.
      if (isWidget && !isMemolessCoin(asset)) continue

      const row = rowOf(asset)

      allRows.push(row)

      const chainRows = chainMap.get(asset.chain)
      if (chainRows) {
        chainRows.push(row)
      } else {
        chainMap.set(asset.chain, [row])
      }
    }

    chainMap.set(Filter.All, allRows)

    return chainMap
  }, [assets, showSecuredAssets, isWidget])

  const chains = useMemo(() => {
    return Array.from(chainMap.keys()).sort((a, b) => {
      if (a === Filter.All) return -1
      if (b === Filter.All) return 1
      return chainLabel(a)?.localeCompare(chainLabel(b))
    })
  }, [chainMap])

  // Typing is not held up by the list: thousands of rows are filtered and sorted for each query.
  const query = useDeferredValue(searchQuery).toLowerCase()

  const chainAssets = useMemo(() => {
    const rows = chainMap.get(selectedChain) || []

    const matches = (row: Row) => {
      if (!query) return selectedChain !== Filter.All || row.featured
      if (row.ticker.includes(query) || row.name.includes(query) || row.identifier.includes(query)) return true
      if ((query === 'secured' || query === 'secure') && row.asset.isSecuredAsset) return true
      if (query === 'trade' && row.asset.isTradeAsset) return true
      return row.chain.includes(query)
    }

    // How well a row answers the query, worked out once per row and not once per comparison.
    const priorityOf = (row: Row) => {
      if (query) {
        if (row.ticker === query) return 1
        if (row.ticker.startsWith(query)) return 2
        if (row.ticker.includes(query)) return 3
        if (row.name.startsWith(query)) return 4
        if (row.name.includes(query)) return 5
      }
      return row.featured ? 6 : 7
    }

    return rows
      .filter(matches)
      .map(row => ({ row, priority: priorityOf(row) }))
      .sort((a, b) => {
        if (a.priority !== b.priority) return a.priority - b.priority

        // Of several that match alike (every chain's "SOL"), the featured coin first, then the
        // catalog's own token before an unlisted one, and of those a verified one before the rest.
        if (a.row.featured !== b.row.featured) return a.row.featured ? -1 : 1
        if (!a.row.asset.unlisted !== !b.row.asset.unlisted) return a.row.asset.unlisted ? 1 : -1
        if (!a.row.asset.unverified !== !b.row.asset.unverified) return a.row.asset.unverified ? 1 : -1

        if (a.row.ticker === b.row.ticker) return 0
        return a.row.ticker < b.row.ticker ? -1 : 1
      })
      .map(({ row }) => row.asset)
  }, [chainMap, selectedChain, query])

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
