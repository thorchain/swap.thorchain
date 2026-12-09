import { useQuery } from '@tanstack/react-query'
import { Chain, USwapNumber } from '@tcswap/core'
import { QuoteResponseRoute } from '@tcswap/helpers/api'
import { useSelectedAccount } from '@/hooks/use-wallets'
import { executionTypeOf } from '@/lib/aggregator'
import { tronShortfall, TronWallet } from '@/lib/tron'
import { getUSwap } from '@/lib/wallets'

// The TRX still missing to pay a Tron swap's network fee (the quote's `inbound` fee, see `tronShortfall`), or
// undefined. Sent short, a contract call reverts and still burns what it could pay.
export const useTronGasShortfall = (quote?: QuoteResponseRoute): USwapNumber | undefined => {
  const account = useSelectedAccount()
  const fee = quote?.fees.find(f => f.type === 'inbound' && f.asset.toUpperCase() === 'TRON.TRX')
  const sellsTrx = quote?.sellAsset.toUpperCase() === 'TRON.TRX'
  // Only a transaction that runs a contract burns energy: a token sell, or a route paid by the provider's own
  // transaction. A plain TRX transfer pays bandwidth alone, and the sell balance check already covers it.
  const callsContract = !!quote && quote.sellAsset.toUpperCase().startsWith(`${Chain.Tron}.`) && (!sellsTrx || executionTypeOf(quote) === 'signed_transaction')

  const { data } = useQuery({
    queryKey: ['tron-gas', account?.address, fee?.amount, quote?.sellAsset, quote?.sellAmount],
    queryFn: async () => {
      const wallet = getUSwap().getWallet(account!.provider, Chain.Tron) as unknown as TronWallet | undefined
      if (!wallet) return null

      // Selling TRX itself, the amount sold leaves the same balance.
      const burnTrx = new USwapNumber(fee!.amount).add(new USwapNumber(sellsTrx ? quote!.sellAmount : '0'))
      const missing = await tronShortfall(wallet, { burnTrx })
      return missing ? missing.toSignificant(6) : null
    },
    enabled: !!(callsContract && fee && account?.network === Chain.Tron),
    // A failed read must not block the swap: the check only stops what is certain to fail.
    retry: false,
    staleTime: 15_000
  })

  return data ? new USwapNumber(data) : undefined
}
