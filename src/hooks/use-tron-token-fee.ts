import { useQuery } from '@tanstack/react-query'
import { Chain, USwapNumber } from '@tcswap/core'
import { useQuote } from '@/hooks/use-quote'
import { useAssetFrom, useSwap } from '@/hooks/use-swap'
import { useSelectedAccount } from '@/hooks/use-wallets'
import { getUSwap } from '@/lib/wallets'

// A TRC20 transfer burns TRX for energy, bandwidth and its memo; short of it, the call fails on chain and still burns
// the TRX. The SDK assumes 13,000 energy where USDT takes ~64,000, so simulate this exact transfer and price it live.
const SAFETY_MARGIN = 1.1
// A TRC20 transfer's size in bytes, without its memo.
const TRC20_TRANSFER_BYTES = 345

interface TronTokenFee {
  required: USwapNumber
  available: USwapNumber
}

export const useTronTokenFee = () => {
  const assetFrom = useAssetFrom()
  const selected = useSelectedAccount()
  const { valueFrom } = useSwap()
  const { quote } = useQuote()

  const contract = assetFrom?.chain === Chain.Tron ? assetFrom.address : undefined
  const owner = selected?.network === Chain.Tron ? selected.address : undefined
  const recipient = quote?.inboundAddress
  const amount = assetFrom && valueFrom.gt(0) ? valueFrom.getBaseValue('bigint', assetFrom.decimals) : undefined

  const memoLength = quote?.memo?.length ?? 0
  const enabled = !!(contract && owner && recipient && amount)

  const { data, isPending, isError, refetch } = useQuery({
    queryKey: ['tron-token-fee', owner, contract, recipient, amount?.toString(), memoLength],
    enabled,
    staleTime: 30_000,
    retry: 2,
    queryFn: async (): Promise<TronTokenFee | null> => {
      const wallet = getUSwap().getWallet(selected!.provider, Chain.Tron) as { tronWeb?: any } | undefined
      const tronWeb = wallet?.tronWeb
      if (!tronWeb) return null

      const [simulation, parameters, resources, balance] = await Promise.all([
        tronWeb.transactionBuilder.triggerConstantContract(
          contract,
          'transfer(address,uint256)',
          {},
          [
            { type: 'address', value: recipient },
            { type: 'uint256', value: amount!.toString() }
          ],
          owner
        ),
        tronWeb.trx.getChainParameters(),
        tronWeb.trx.getAccountResources(owner),
        tronWeb.trx.getBalance(owner)
      ])

      const param = (key: string) => Number(parameters.find((p: { key: string; value?: number }) => p.key === key)?.value ?? 0)
      const energyPrice = param('getEnergyFee')
      const bytePrice = param('getTransactionFee')
      // A transaction carrying data (the swap's memo) also burns a flat memo fee, whatever its resources.
      const memoFee = memoLength > 0 ? param('getMemoFee') : 0

      const energyNeeded = Number(simulation?.energy_used ?? 0)
      const energyAvailable = Math.max(0, (resources.EnergyLimit ?? 0) - (resources.EnergyUsed ?? 0))
      const energyFee = Math.max(0, energyNeeded - energyAvailable) * energyPrice

      // Bandwidth comes from staked or free allowance, not both; short of either, the whole transaction is paid for.
      const bytes = TRC20_TRANSFER_BYTES + memoLength
      const bandwidthAvailable = Math.max((resources.NetLimit ?? 0) - (resources.NetUsed ?? 0), (resources.freeNetLimit ?? 0) - (resources.freeNetUsed ?? 0))
      const bandwidthFee = bytes > bandwidthAvailable ? bytes * bytePrice : 0

      const requiredSun = Math.ceil((energyFee + bandwidthFee + memoFee) * SAFETY_MARGIN)
      return {
        required: USwapNumber.fromBigInt(BigInt(requiredSun), 6),
        available: USwapNumber.fromBigInt(BigInt(balance ?? 0), 6)
      }
    }
  })

  // While the check applies but has no answer, the swap waits for it.
  return { fee: data ?? undefined, isPending: enabled && isPending, isError: enabled && isError, retry: () => void refetch() }
}
