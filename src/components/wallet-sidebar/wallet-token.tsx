import { usePathname, useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { useDialog } from '@/components/global-dialog'
import { Send } from '@/components/send/send'
import { DecimalText } from '@/components/decimal/decimal-text'
import { assetIdentifierStr } from '@/components/send/send-helpers'
import { Asset } from '@/components/swap/asset'
import { contractKey, isAssetInMode, useAssets, useOutsideAssets } from '@/hooks/use-assets'
import { isSwapPath, swapPath } from '@/hooks/use-url-params'
import { TokenBalance } from '@/hooks/use-wallet-balances'
import { cn, toCurrencyFixed } from '@/lib/utils'
import { WalletAccount } from '@/store/wallets-store'
import { GenericButton } from '@/components/generic-button'
import { useLimitSwapStore } from '@/store/limit-swap-store'
import { useSwapStore } from '@/store/swap-store'

interface TokenRowProps {
  token: TokenBalance
  bordered: boolean
  account: WalletAccount
}

// The sidebar's button look (Copy Address too): the themed button, bordered, green on hover, one height
export const sidebarButtonClass = 'hover:bg-green-default hover:text-txt-green-default hover:border-green-default h-8 border py-0'

const DEFAULT_SELL = 'BTC.BTC'
const DEFAULT_BUY = 'ETH.ETH'

// One width for every action, so Sell / Buy / Send line up
const actionClass = cn(sidebarButtonClass, 'w-14 px-0')

// Loads a token into the swap form as the asset to sell or to buy. Off the swap page it navigates
// there on the pair's own path, which the page reads on load.
function swapToken(asset: Asset, side: 'sell' | 'buy', assets: Asset[], pathname: string, router: ReturnType<typeof useRouter>) {
  // Sell and Buy mean a swap: leave the private Send mode, and the PRIVATE tab when its rail does not list the token
  const { isPrivateSwap, setIsPrivateSwap, setIsPrivateSend } = useLimitSwapStore.getState()
  setIsPrivateSend(false)
  const isPrivate = isPrivateSwap && isAssetInMode(asset, true)
  if (isPrivateSwap && !isPrivate) setIsPrivateSwap(false)

  const { setAssetFrom, setAssetTo } = useSwapStore.getState()
  if (side === 'sell') setAssetFrom(asset)
  else setAssetTo(asset)

  if (isSwapPath(pathname)) return

  // A first visit has no pair yet: the other side is the swap page's default (or BTC, when the token is that default)
  const fallback = assets.find(a => a.identifier === (asset.identifier === DEFAULT_BUY ? DEFAULT_SELL : DEFAULT_BUY))
  // The other side carries over only when the tab it lands on lists it: a pair saved on the other tab
  // would reach the page as a link it cannot swap.
  const keep = (other?: Asset) => (other && other.identifier !== asset.identifier && isAssetInMode(other, isPrivate) ? other : undefined)
  const { assetFrom, assetTo } = useSwapStore.getState()
  const sell = (side === 'sell' ? asset : keep(assetFrom)) ?? fallback
  const buy = (side === 'buy' ? asset : keep(assetTo)) ?? fallback
  router.push(sell && buy ? `${swapPath(sell, buy)}${isPrivate ? '?private=true' : ''}` : '/')
}

// A token row: hovered (or tapped / focused, on touch and keyboard) it trades the
// balance for its actions — sell it or buy it on the swap form, or send it.
export function WalletToken({ token, bordered, account }: TokenRowProps) {
  const t = useTranslations('wallet')
  const { openDialog, closeDialog } = useDialog()
  const router = useRouter()
  const pathname = usePathname()
  const { assets } = useAssets()
  const { balance, usdValue, logoURI } = token
  const iconUrl = logoURI

  // Undefined for a token the aggregator cannot swap: it gets no Sell / Buy. A token outside the
  // catalog is looked up by its contract among the outside tokens, which a wallet holding one loads.
  const tokenId = assetIdentifierStr(balance).toLowerCase()
  const listed = assets?.find(a => a.identifier.toLowerCase() === tokenId)
  const isOutside = !!assets && !listed && !!balance.address
  const { byContract } = useOutsideAssets(isOutside)
  const asset = listed ?? (isOutside ? byContract.get(contractKey(balance.chain, balance.address!)) : undefined)

  return (
    <div tabIndex={0} className={cn('group flex items-center gap-3 px-4 py-2 outline-none', { 'border-b': bordered })}>
      <div className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-800">
        {iconUrl && <img src={iconUrl} alt={balance.ticker} width={32} height={32} className="rounded-full" />}
      </div>
      <div className="min-w-0 flex-1">
        <div className="text-txt-high-contrast truncate text-sm font-medium">{balance.ticker}</div>
      </div>
      <div className="shrink-0 text-right group-focus-within:hidden group-hover:hidden">
        {usdValue !== undefined ? (
          <>
            <div className="text-txt-high-contrast text-sm font-medium">
              {toCurrencyFixed(usdValue.toCurrency('$', { trimTrailingZeros: false }))}
            </div>
            <div className="text-txt-label-small text-xs">
              <DecimalText amount={balance.toSignificant()} symbol={balance.ticker} />
            </div>
          </>
        ) : (
          <div className="text-txt-high-contrast text-sm font-medium">
            <DecimalText amount={balance.toSignificant()} symbol={balance.ticker} />
          </div>
        )}
      </div>
      <div className="hidden h-9 shrink-0 items-center gap-1.5 group-focus-within:flex group-hover:flex">
        {asset && (
          <>
            <GenericButton
              size="small"
              className={actionClass}
              onClick={() => {
                closeDialog()
                swapToken(asset, 'sell', assets ?? [], pathname, router)
              }}
              aria-label={t('sellToken', { ticker: balance.ticker })}
            >
              {t('sell')}
            </GenericButton>
            <GenericButton
              size="small"
              className={actionClass}
              onClick={() => {
                closeDialog()
                swapToken(asset, 'buy', assets ?? [], pathname, router)
              }}
              aria-label={t('buyToken', { ticker: balance.ticker })}
            >
              {t('buy')}
            </GenericButton>
          </>
        )}
        <GenericButton
          size="small"
          className={actionClass}
          onClick={() => openDialog(Send, { initialToken: token, account })}
          aria-label={t('sendToken', { ticker: balance.ticker })}
        >
          {t('send')}
        </GenericButton>
      </div>
    </div>
  )
}
