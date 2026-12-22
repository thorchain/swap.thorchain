import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AssetValue, Chain, EVMChain, EVMChains } from '@tcswap/core'
import { QuoteResponseRoute } from '@tcswap/helpers/api'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { useSelectedAccount } from '@/hooks/use-wallets'
import { readableError } from '@/lib/errors'
import { isNativeSentinel } from '@/lib/robinhood/asset-list'
import { waitForAllowance } from '@/lib/swap-helpers'
import { approveTrc20, TronFeeShortfallError, TronWallet } from '@/lib/tron'
import { getUSwap } from '@/lib/wallets'
import { WalletAccount } from '@/store/wallets-store'

const evmWallet = (provider: Parameters<ReturnType<typeof getUSwap>['getWallet']>[0], chain: EVMChain) =>
  getUSwap().getWallet<EVMChain>(provider, chain)

type ApprovalWallet = NonNullable<ReturnType<typeof evmWallet>> & {
  getApprovedAmount?: (params: { assetAddress: string; spenderAddress: string; from: string }) => Promise<bigint>
}

const approvalWallet = (account: WalletAccount) => evmWallet(account.provider, account.network as EVMChain) as ApprovalWallet | undefined

// Only an EVM chain or Tron has tokens that are spent through an allowance.
const sellsToken = (route: QuoteResponseRoute) => {
  const chain = route.sellAsset.split('.')[0] as Chain
  return EVMChains.includes(chain as EVMChain) || chain === Chain.Tron
}

// The allowance `route` still lacks on the paying wallet (ERC-20, or TRC-20 on Tron); null when it needs none.
export const readApproval = async (route: QuoteResponseRoute, account: WalletAccount) => {
  if (!sellsToken(route)) return null

  const assetValue = await AssetValue.from({ asset: route.sellAsset, value: route.sellAmount, asyncTokenLookup: true })

  // Robinhood Chain's native coin can come back as the EIP-7528 sentinel address, which parses as
  // a token: approving it would call `allowance` on an address that holds no contract.
  const isNative = assetValue.isGasAsset || isNativeSentinel(assetValue.address)
  if (isNative || !assetValue.address || !route.meta?.approvalAddress) return null

  const amount = assetValue.getValue('bigint')
  // An allowance that cannot be read is taken as missing: an extra approval costs a fee, a swap without one reverts.
  const approved = await approvalWallet(account)
    ?.isApproved({ assetAddress: assetValue.address, spenderAddress: route.meta.approvalAddress, from: account.address, amount })
    .catch(() => false)

  return approved ? null : { spender: route.meta.approvalAddress, contract: assetValue.address, amount }
}

// The allowance a token sell still needs before `route` can be paid, and the approval that grants it.
// It is asked for on the confirm screen (for the preview, or the draft standing in for one - see
// RecipientQuote): by then the user has seen the exchange and the terms the spender belongs to.
export const useApproval = (route?: QuoteResponseRoute) => {
  const t = useTranslations('swap')
  const account = useSelectedAccount()
  const queryClient = useQueryClient()

  const { data: approveData, isFetching } = useQuery({
    queryKey: ['approval', account?.provider, account?.address, route?.sellAsset, route?.sellAmount, route?.meta?.approvalAddress],
    queryFn: () => (route && account ? readApproval(route, account) : null),
    // Not asked at all for a sell that can need none: Confirm is then there at once.
    enabled: !!(route && account && sellsToken(route)),
    retry: false,
    // Never answered from cache: an exact allowance is spent by the swap it was granted for.
    gcTime: 0,
    refetchOnWindowFocus: false
  })

  // Kept in the mutation cache, not in this component: an approval outlives a dialog closed while it is
  // being mined, and the dialog opened again must show it as pending instead of asking for a second one.
  const mutationKey = ['approve', account?.network, account?.address, approveData?.contract, approveData?.spender]
  const isApproving = useIsMutating({ mutationKey }) > 0

  // Resolves true once the allowance is on-chain.
  const run = async (): Promise<boolean> => {
    const wallet = account && approvalWallet(account)
    if (!approveData || !account || !wallet) return false

    // EVM wallets and the Tron toolbox take the same approve/isApproved calls; only the allowance read is named apart.
    const { contract, spender, amount } = approveData
    const from = account.address
    const target = { assetAddress: contract, spenderAddress: spender }
    const isTron = account.network === Chain.Tron
    const approvedAmount = (params: typeof target & { from: string }) =>
      isTron && wallet.getApprovedAmount ? wallet.getApprovedAmount(params) : wallet.approvedAmount(params)
    // On Tron the approval is priced against the wallet's TRX and checked for the node's acceptance (approveTrc20).
    const send = (value: bigint | string) =>
      isTron ? approveTrc20(wallet as unknown as TronWallet, { ...target, amount: value }) : wallet.approve({ ...target, amount: value })

    const toastId = toast.loading(t('toast.approvalTransaction'))

    try {
      // USDT and other non-standard ERC-20s revert on approve() while a leftover non-zero allowance
      // is still set, so it has to be cleared - and mined - before the new allowance can be signed.
      const allowance = await approvedAmount({ ...target, from }).catch(() => 0n)

      if (allowance > 0n) {
        toast.loading(t('toast.resettingApproval'), { id: toastId })
        // '0' as a string on purpose: the SDK falls back to an unlimited approval for a falsy amount.
        await send('0')
        const cleared = await waitForAllowance(async () => (await approvedAmount({ ...target, from })) === 0n)
        if (!cleared) throw new Error(t('toast.approvalNotConfirmed'))
        toast.loading(t('toast.approvalTransaction'), { id: toastId })
      }

      await send(amount)
      const approved = await waitForAllowance(() => wallet.isApproved({ ...target, from, amount }))
      if (!approved) throw new Error(t('toast.approvalNotConfirmed'))

      toast.success(t('toast.success'), { id: toastId })
      // Every dialog showing this allowance reads it again, not only the one that asked.
      await queryClient.invalidateQueries({ queryKey: ['approval'] })
      return true
    } catch (err) {
      const message =
        err instanceof TronFeeShortfallError
          ? t('confirm.insufficientGas', { amount: err.missing.toSignificant(6), ticker: 'TRX' })
          : readableError(err, t('toast.errorSubmitting'))
      toast.error(message, { id: toastId })
      return false
    } finally {
      // An approval pays a fee of its own, and so does a reset whose approval then failed: what is left
      // for the swap's fee is read again (useTronGasShortfall).
      queryClient.invalidateQueries({ queryKey: ['tron-gas'] })
    }
  }

  const { mutateAsync: approve } = useMutation({ mutationKey, mutationFn: run })

  return { approveData, isChecking: isFetching, isApproving, approve }
}
