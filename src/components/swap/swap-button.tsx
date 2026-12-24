import { useEffect } from 'react'
import { Chain } from '@tcswap/core'
import { QuoteResponseRoute } from '@tcswap/helpers/api'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { AnimatedButton } from '@/components/animated-button'
import { chainLabel } from '@/components/connect-wallet/config'
import { ConnectWallet } from '@/components/connect-wallet/connect-wallet'
import { useDialog } from '@/components/global-dialog'
import { InstantSwapDialog } from '@/components/swap/instant-swap-dialog'
import { SwapDialog } from '@/components/swap/swap-dialog'
import { useBalance } from '@/hooks/use-balance'
import { useIsLimitSwapPaused, useIsMemolessHalted, useMimir } from '@/hooks/use-mimir'
import { useQuote } from '@/hooks/use-quote'
import { useAssetFrom, useAssetTo, useSwap } from '@/hooks/use-swap'
import { useExternalWalletMode, useHasHydrated, useSelectedAccount, useSetExternalWalletMode } from '@/hooks/use-wallets'
import { isDepositOnlyPrivateSell, isMayaProvider, isPrivateSend, isTaprootAddress } from '@/lib/swap-helpers'
import { useIsLimitSwap, useLimitSwapBuyAmount } from '@/store/limit-swap-store'
import { useLinkArrivalStore } from '@/store/link-arrival-store'
import { useIsPrivateSwap, usePrivateSwapAcknowledged } from '@/store/private-swap-store'

interface SwapButtonProps {
  instantSwapSupported: boolean
  instantSwapAvailable: boolean
}

interface ButtonState {
  text: string
  spinner: boolean
  accent: boolean
  onClick?: () => void
}

export const SwapButton = ({ instantSwapSupported, instantSwapAvailable }: SwapButtonProps) => {
  const t = useTranslations('swap')
  const tWallet = useTranslations('wallet')
  const assetFrom = useAssetFrom()
  const assetTo = useAssetTo()
  const selectedAccount = useSelectedAccount()
  const isLimitSwap = useIsLimitSwap()
  const limitSwapBuyAmount = useLimitSwapBuyAmount()
  const isPrivateSwap = useIsPrivateSwap()
  const privateSwapAcknowledged = usePrivateSwapAcknowledged()
  const externalWalletMode = useExternalWalletMode()
  const isMemolessHalted = useIsMemolessHalted()
  const setExternalWalletMode = useSetExternalWalletMode()
  const { valueFrom } = useSwap()
  const { quote, isLoading: isQuoting, error: quoteError } = useQuote()
  const { balance, isLoading: isBalanceLoading } = useBalance()
  const { mimir } = useMimir()
  const isLimitSwapPaused = useIsLimitSwapPaused()
  const isMayaChain = isMayaProvider(quote?.providers[0])
  const isLimitSwapDisabled = mimir['ENABLEADVSWAPQUEUE'] === 2 || isLimitSwapPaused || isMayaChain
  const actionLabel = isLimitSwap
    ? t('button.enterLimitOrder')
    : isPrivateSend(isPrivateSwap, assetFrom, assetTo)
      ? t('button.send')
      : t('button.swap')

  const { openDialog } = useDialog()

  // Opened from a swap link with a pair and an amount (an agent, a partner, a shared quote), and the swap needs
  // a wallet that is not connected: once the first quote is in, show the wallet dialog for the chain being sold,
  // exactly as the button below would on a click. It is the site's own dialog - no wallet is asked for anything
  // until the user picks one - and it happens once per visit, never on a plain visit to the site.
  const walletsHydrated = useHasHydrated()
  const sellChain = assetFrom?.chain
  // External wallet mode means the user chose to pay from outside; only a click on the button turns it off.
  const needsWallet =
    !selectedAccount &&
    !externalWalletMode &&
    !instantSwapSupported &&
    !isDepositOnlyPrivateSell(isPrivateSwap, sellChain) &&
    !(isLimitSwap && isLimitSwapDisabled)
  const hasQuote = !!quote
  const arrivedFromLink = useLinkArrivalStore(state => state.arrived)
  const takeLinkArrival = useLinkArrivalStore(state => state.take)
  useEffect(() => {
    if (!arrivedFromLink || !walletsHydrated || !sellChain) return
    // The link's own quote failed: drop the arrival, so a quote the user asks for later never opens a dialog.
    if (quoteError) return takeLinkArrival()
    if (!hasQuote) return
    // Taken whether or not a dialog follows, so a wallet disconnected later in the visit does not open one.
    takeLinkArrival()
    // Never on top of another dialog the user already has open.
    if (needsWallet && !useDialog.getState().dialogs.length) openDialog(ConnectWallet, { chain: sellChain })
  }, [arrivedFromLink, hasQuote, quoteError, walletsHydrated, sellChain, needsWallet, openDialog, takeLinkArrival])

  const onSwap = (quote: QuoteResponseRoute) => {
    openDialog(SwapDialog, { provider: quote.providers[0] })
  }

  const onInstantSwap = (quote: QuoteResponseRoute) => {
    openDialog(InstantSwapDialog, { provider: quote.providers[0] })
  }

  const getState = (): ButtonState => {
    if (isLimitSwap && isLimitSwapDisabled) {
      return { text: isMayaChain ? t('button.limitNotSupported') : t('button.temporarilyUnavailable'), spinner: false, accent: false }
    }

    if (!assetFrom || !assetTo) return { text: '', spinner: true, accent: false }

    if (valueFrom.eqValue(0)) return { text: t('button.enterAmount'), spinner: false, accent: false }

    if (isQuoting) return { text: t('button.quoting'), spinner: true, accent: false }

    // A halt is called out by the banner under the button, so every no-quote case reads the same here.
    if (!quote) return { text: t('button.noValidQuotes'), spinner: false, accent: false }

    if (isLimitSwap && limitSwapBuyAmount === '0') {
      return { text: t('button.enterLimitPrice'), spinner: false, accent: false }
    }

    if (isDepositOnlyPrivateSell(isPrivateSwap, assetFrom.chain)) {
      return { text: actionLabel, spinner: false, accent: true, onClick: () => onInstantSwap(quote) }
    }

    if (!selectedAccount) {
      if (instantSwapSupported) {
        const label = actionLabel
        if (!instantSwapAvailable) {
          return { text: label, spinner: false, accent: false }
        }

        return { text: label, spinner: false, accent: true, onClick: () => onInstantSwap(quote) }
      } else {
        return {
          text: t('button.connectWallet', { chain: chainLabel(assetFrom.chain) }),
          spinner: false,
          accent: true,
          onClick: () => {
            if (externalWalletMode) {
              if (!isMemolessHalted) toast.warning(tWallet('externalWalletAssetUnsupported'))
              setExternalWalletMode(false)
            }
            openDialog(ConnectWallet, { chain: assetFrom.chain })
          }
        }
      }
    }

    if (isMayaChain && selectedAccount.network === Chain.Bitcoin && isTaprootAddress(selectedAccount.address)) {
      return { text: t('button.taprootNotSupported'), spinner: false, accent: false }
    }

    if (isBalanceLoading || !balance || balance.spendable.lt(valueFrom)) {
      return {
        text: t('button.insufficientBalance'),
        spinner: false,
        accent: false
      }
    }

    // A token allowance, when the route needs one, is asked for on the confirm screen (useApproval).
    return {
      text: actionLabel,
      spinner: false,
      accent: true,
      onClick: () => onSwap(quote)
    }
  }

  const state = getState()

  // A private swap leaves the native protocols, so it cannot start until the disclaimer is accepted.
  if (isPrivateSwap && !privateSwapAcknowledged && state.accent) {
    state.accent = false
    state.onClick = undefined
  }

  return (
    <AnimatedButton
      aria-label={state.text || t('button.enterAmount')}
      colorType={state.accent ? 'accent' : 'default'}
      className="w-full"
      onClick={state.onClick}
      disabled={!state.onClick}
      loading={state.spinner}
    >
      {state.text}
    </AnimatedButton>
  )
}
