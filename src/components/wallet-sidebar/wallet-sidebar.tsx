'use client'

import { useState } from 'react'
import { X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { WalletOption } from '@tcswap/core'
import { Icon } from '@/components/icons'
import { ConnectWallet } from '@/components/connect-wallet/connect-wallet'
import { useDialog } from '@/components/global-dialog'
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from '@/components/ui/drawer'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Switch } from '@/components/ui/switch'
import { useIsMemolessHalted } from '@/hooks/use-mimir'
import { useOutsideAssets } from '@/hooks/use-assets'
import { useWalletBalances } from '@/hooks/use-wallet-balances'
import { WalletProviderGroup, WalletSortBy } from '@/components/wallet-sidebar/wallet-provider-group'
import { useAccounts, useConnectedWallets, useDisconnect, useExternalWalletMode, useSetExternalWalletMode } from '@/hooks/use-wallets'
import { cn } from '@/lib/utils'
import { WalletAccount } from '@/store/wallets-store'
import { GenericButton } from '@/components/generic-button'

const SORT_OPTIONS: { value: WalletSortBy; labelKey: 'sortByName' | 'sortByBalance' }[] = [
  { value: 'name', labelKey: 'sortByName' },
  { value: 'balance', labelKey: 'sortByBalance' }
]

interface WalletSidebarProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
}

export function WalletSidebar({ isOpen, onOpenChange }: WalletSidebarProps) {
  const t = useTranslations('wallet')
  const externalWalletMode = useExternalWalletMode()
  const setExternalWalletMode = useSetExternalWalletMode()
  const isMemolessHalted = useIsMemolessHalted()
  const connectedWallets = useConnectedWallets()
  const accounts = useAccounts()
  const disconnect = useDisconnect()
  const { openDialog } = useDialog()
  const { walletData, isLoading } = useWalletBalances()
  // The tokens outside the catalog are loaded as the sidebar opens on a connected wallet, so a row
  // for one has its Sell and Buy by the time it is shown (`WalletToken`).
  useOutsideAssets(isOpen && walletData.length > 0)

  const [expandedChains, setExpandedChains] = useState<Set<string>>(new Set())
  const [sortBy, setSortBy] = useState<WalletSortBy>('name')

  const toggleChain = (key: string) => {
    setExpandedChains(prev => {
      const next = new Set(prev)
      next.has(key) ? next.delete(key) : next.add(key)
      return next
    })
  }

  const accountsByProvider = connectedWallets.reduce<Map<WalletOption, WalletAccount[]>>((map, provider) => {
    const providerAccounts = accounts.filter(a => a.provider === provider)
    if (providerAccounts.length > 0) map.set(provider, providerAccounts)
    return map
  }, new Map())

  const handleConnectWallet = () => {
    if (externalWalletMode) return
    openDialog(ConnectWallet, {})
  }

  return (
    <Drawer direction="right" open={isOpen} onOpenChange={onOpenChange}>
      <DrawerContent className="flex flex-col p-8" style={{ width: 400, maxWidth: '100vw' }}>
        <DrawerHeader className="flex flex-row items-center justify-between p-0">
          <DrawerTitle className="text-2xl font-bold">{t('sidebar.title')}</DrawerTitle>
          <div className="flex items-center gap-4">
            {accountsByProvider.size > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger
                  className="text-txt-label-small hover:text-txt-high-contrast cursor-pointer transition-colors focus:outline-none"
                  aria-label={t('sortWallets')}
                >
                  <Icon name="filter" className="size-5" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="min-w-56 p-2">
                  <div className="text-txt-label-small px-3 pt-2 pb-1 text-xs">{t('sortBy')}</div>
                  {SORT_OPTIONS.map(option => {
                    const selected = sortBy === option.value
                    return (
                      <DropdownMenuItem
                        key={option.value}
                        onSelect={() => setSortBy(option.value)}
                        className="cursor-pointer rounded-xl px-3 py-2.5 text-sm"
                      >
                        <span className="flex w-5 shrink-0 items-center justify-center">
                          {selected && <Icon name="check" className="text-green-contrast size-4.5" />}
                        </span>
                        <span className={cn('text-btn-style-1-text font-medium')}>{t(option.labelKey)}</span>
                      </DropdownMenuItem>
                    )
                  })}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
            <button
              onClick={() => onOpenChange(false)}
              className="text-txt-label-small hover:text-txt-high-contrast cursor-pointer transition-colors"
              aria-label={t('close')}
            >
              <X className="size-5" />
            </button>
          </div>
        </DrawerHeader>

        <div className="mt-7 flex flex-1 flex-col gap-7 overflow-y-auto">
          <div className="rounded-2xl border p-4">
            <div className="flex items-center justify-between gap-3">
              <div className="flex-1">
                <div className="text-txt-high-contrast text-sm font-semibold">{t('externalWalletMode')}</div>
                {isMemolessHalted ? (
                  <>
                    <div className="text-lucian mt-0.5 text-xs leading-relaxed">{t('externalWalletModeUnavailable')}</div>
                    <div className="text-txt-label-small mt-0.5 text-xs leading-relaxed">{t('externalWalletModeHalted')}</div>
                  </>
                ) : (
                  <div className="text-txt-label-small mt-0.5 text-xs leading-relaxed">{t('externalWalletModeDescription')}</div>
                )}
              </div>
              <Switch
                checked={externalWalletMode}
                onCheckedChange={setExternalWalletMode}
                disabled={isMemolessHalted}
                size="md"
                className="data-[state=checked]:bg-green-default"
              />
            </div>
          </div>

          <GenericButton colorType="3" size="large" onClick={handleConnectWallet} disabled={externalWalletMode} className="w-full">
            {t('connectWallet')}
          </GenericButton>

          {accountsByProvider.size > 0 && (
            <div className={cn('flex flex-col', externalWalletMode && 'pointer-events-none')}>
              {Array.from(accountsByProvider.entries()).map(([provider, providerAccounts]) => {
                const chainDataList = providerAccounts.map(account => {
                  const found = walletData.find(d => d.account.provider === account.provider && d.account.network === account.network)
                  return found || { account, tokens: [], totalUsd: undefined, isLoading }
                })

                return (
                  <WalletProviderGroup
                    key={provider}
                    provider={provider}
                    chainDataList={chainDataList}
                    expandedChains={expandedChains}
                    onToggleChain={toggleChain}
                    onDisconnect={disconnect}
                    disabled={externalWalletMode}
                    sortBy={sortBy}
                  />
                )
              })}
            </div>
          )}
        </div>
      </DrawerContent>
    </Drawer>
  )
}
