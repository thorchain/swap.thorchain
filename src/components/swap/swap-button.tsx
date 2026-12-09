import { useState } from 'react'
import { Chain, EVMChain } from '@tcswap/core'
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
import { useSimulation } from '@/hooks/use-simulation'
import { useAssetFrom, useAssetTo, useSwap } from '@/hooks/use-swap'
import { useExternalWalletMode, useSelectedAccount, useSetExternalWalletMode } from '@/hooks/use-wallets'
import { readableError } from '@/lib/errors'
import { isDepositOnlyPrivateSell, isMayaProvider, isPrivateSend, isTaprootAddress, waitForAllowance } from '@/lib/swap-helpers'
import { approveTrc20, TronFeeShortfallError, TronWallet } from '@/lib/tron'
import { getUSwap } from '@/lib/wallets'
import { useIsLimitSwap, useLimitSwapBuyAmount } from '@/store/limit-swap-store'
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
  const uSwap = getUSwap()
  const selectedAccount = useSelectedAccount()
  const isLimitSwap = useIsLimitSwap()
  const limitSwapBuyAmount = useLimitSwapBuyAmount()
  const isPrivateSwap = useIsPrivateSwap()
  const privateSwapAcknowledged = usePrivateSwapAcknowledged()
  const externalWalletMode = useExternalWalletMode()
  const isMemolessHalted = useIsMemolessHalted()
  const setExternalWalletMode = useSetExternalWalletMode()
  const { valueFrom } = useSwap()
  const { quote, isLoading: isQuoting, refetch: refetchQuote } = useQuote()
  const { isLoading: isSimulating, approveData } = useSimulation()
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

  const [isApproving, setIsApproving] = useState(false)

  const { openDialog } = useDialog()

  const onSwap = (quote: QuoteResponseRoute) => {
    openDialog(SwapDialog, { provider: quote.providers[0] })
  }

  const onInstantSwap = (quote: QuoteResponseRoute) => {
    openDialog(InstantSwapDialog, { provider: quote.providers[0] })
  }

  const onApprove = async () => {
    if (!approveData || !selectedAccount) return

    // EVM wallets and the Tron toolbox take the same approve/isApproved calls; only the allowance read is named apart.
    const wallet = uSwap.getWallet<EVMChain>(selectedAccount.provider, selectedAccount.network as EVMChain) as
      | (ReturnType<typeof uSwap.getWallet<EVMChain>> & { getApprovedAmount?: (params: { assetAddress: string; spenderAddress: string; from: string }) => Promise<bigint> })
      | undefined
    if (!wallet) return

    const { contract, spender, amount } = approveData
    const from = selectedAccount.address
    const target = { assetAddress: contract, spenderAddress: spender }
    const isTron = selectedAccount.network === Chain.Tron
    const approvedAmount = (params: typeof target & { from: string }) =>
      isTron && wallet.getApprovedAmount ? wallet.getApprovedAmount(params) : wallet.approvedAmount(params)
    // On Tron the approval is priced against the wallet's TRX and checked for the node's acceptance (approveTrc20).
    const approve = (value: bigint | string) =>
      isTron ? approveTrc20(wallet as unknown as TronWallet, { ...target, amount: value }) : wallet.approve({ ...target, amount: value })

    setIsApproving(true)

    const toastId = toast.loading(t('toast.approvalTransaction'))

    try {
      // USDT and other non-standard ERC-20s revert on approve() while a leftover non-zero allowance
      // is still set, so it has to be cleared - and mined - before the new allowance can be signed.
      const allowance = await approvedAmount({ ...target, from }).catch(() => 0n)

      if (allowance > 0n) {
        toast.loading(t('toast.resettingApproval'), { id: toastId })
        // '0' as a string on purpose: the SDK falls back to an unlimited approval for a falsy amount.
        await approve('0')
        const cleared = await waitForAllowance(async () => (await approvedAmount({ ...target, from })) === 0n)
        if (!cleared) throw new Error(t('toast.approvalNotConfirmed'))
        toast.loading(t('toast.approvalTransaction'), { id: toastId })
      }

      await approve(amount)
      const approved = await waitForAllowance(() => wallet.isApproved({ ...target, from, amount }))
      if (!approved) throw new Error(t('toast.approvalNotConfirmed'))

      toast.success(t('toast.success'), { id: toastId })
    } catch (err) {
      const message =
        err instanceof TronFeeShortfallError
          ? t('confirm.insufficientGas', { amount: err.missing.toSignificant(6), ticker: 'TRX' })
          : readableError(err, t('toast.errorSubmitting'))
      toast.error(message, { id: toastId })
    } finally {
      setIsApproving(false)
      refetchQuote()
    }
  }

  const getState = (): ButtonState => {
    if (isLimitSwap && isLimitSwapDisabled) {
      return { text: isMayaChain ? t('button.limitNotSupported') : t('button.temporarilyUnavailable'), spinner: false, accent: false }
    }

    if (!assetFrom || !assetTo) return { text: '', spinner: true, accent: false }

    if (valueFrom.eqValue(0)) return { text: t('button.enterAmount'), spinner: false, accent: false }

    if (isQuoting || isSimulating) return { text: t('button.quoting'), spinner: true, accent: false }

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

    if (approveData) {
      return {
        text: t('button.approve', { ticker: assetFrom.ticker }),
        spinner: isApproving,
        accent: true,
        onClick: isApproving ? undefined : onApprove
      }
    }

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
