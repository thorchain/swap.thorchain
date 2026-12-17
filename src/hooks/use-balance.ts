import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AssetValue,
  Chain,
  CosmosChain,
  CosmosChains,
  EVMChain,
  EVMChains,
  FeeOption,
  isGasAsset,
  USwapNumber,
  UTXOChain,
  UTXOChains
} from '@tcswap/core'
import { estimateTransactionFee } from '@tcswap/toolboxes/cosmos'
import { getProvider } from '@tcswap/toolboxes/evm'
import { Contract } from 'ethers'
import { useAssetFrom } from '@/hooks/use-swap'
import { useWallets } from '@/hooks/use-wallets'
import { getAssetBalance, getThorBankBalances } from '@/lib/api'
import { isRobinhoodChain } from '@/lib/robinhood/asset-list'
import { getRobinhoodBalance } from '@/lib/robinhood/balance'
import { thorBalanceKey } from '@/lib/swap-helpers'
import { getUSwap } from '@/lib/wallets'

type UseBalance = {
  balance?: {
    total: USwapNumber
    spendable: USwapNumber
  } | null
  refetch: () => void
  isLoading: boolean
  error: Error | null
}

// A token's balance read from its contract; undefined when it cannot be read, so the caller falls back to the list.
const getTrc20Balance = async (wallet: { address: string; tronWeb?: any }, contract: string): Promise<bigint | undefined> => {
  try {
    const result = await wallet.tronWeb.transactionBuilder.triggerConstantContract(
      contract,
      'balanceOf(address)',
      {},
      [{ type: 'address', value: wallet.address }],
      wallet.address
    )
    const hex: string | undefined = result?.constant_result?.[0]
    return hex ? BigInt(`0x${hex}`) : undefined
  } catch {
    return undefined
  }
}

// A Solana token's balance read by its mint, across every token account the owner has for it; undefined
// when it cannot be read. The SDK's own scan lists the classic token program's accounts only, so a
// Token-2022 mint (the tokenized stocks, among others) is missing from it however much is held.
// The answer names the mint's own decimals, and those are the ones used: an asset can carry another
// rail's (a PRIVATE-tab catalog entry counts PYTH in 8, the chain in 6).
const getSplBalance = async (owner: string, mint: string): Promise<{ amount: bigint; decimals: number } | undefined> => {
  try {
    const res = await fetch('/api/solana', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTokenAccountsByOwner', params: [owner, { mint }, { encoding: 'jsonParsed' }] })
    })
    const accounts = (await res.json())?.result?.value
    if (!res.ok || !Array.isArray(accounts)) return undefined

    const held = accounts.map((account: any) => account?.account?.data?.parsed?.info?.tokenAmount)
    const decimals = held.find((tokenAmount: any) => typeof tokenAmount?.decimals === 'number')?.decimals
    if (decimals === undefined) return undefined

    return { amount: held.reduce((sum: bigint, tokenAmount: any) => sum + BigInt(tokenAmount?.amount ?? 0), 0n), decimals }
  } catch {
    return undefined
  }
}

export const useBalance = (): UseBalance => {
  const uSwap = getUSwap()
  const assetFrom = useAssetFrom()
  const { selected } = useWallets()
  const queryClient = useQueryClient()

  const {
    data: balance,
    refetch,
    isLoading,
    error
  } = useQuery({
    // The address is part of the key: one provider holds an account per chain, and a hardware wallet reconnected
    // on another derivation path is a different account under the same provider.
    queryKey: ['balance', assetFrom?.identifier, selected?.provider, selected?.address],
    queryFn: async () => {
      if (!selected || !assetFrom) {
        return null
      }

      const wallet = uSwap.getWallet(selected.provider, assetFrom.chain)

      if (!wallet) {
        return null
      }

      let value = AssetValue.from({ chain: assetFrom.chain, value: 0 })

      // THORChain coins go by several names for one denom ("THOR.x/ruji" from the node and bank,
      // "THOR.RUJI" in the token list), so compare them by the same key the wallet sidebar uses.
      const thorKey = assetFrom.chain === Chain.THORChain
        ? thorBalanceKey({ chain: Chain.THORChain, symbol: assetFrom.identifier.toUpperCase().startsWith('THOR.') ? assetFrom.identifier.slice(5) : assetFrom.identifier })
        : undefined

      const finder = (b: AssetValue) => {
        if (thorKey) return thorBalanceKey(b) === thorKey

        // A token outside the catalog is the same token by its contract, whatever ticker the wallet's
        // own lookup gave it (an unknown Solana mint has none).
        if (assetFrom.unlisted && assetFrom.address && b.address) {
          return b.chain === assetFrom.chain && b.address.toLowerCase() === assetFrom.address.toLowerCase()
        }

        const symbolPart = b.isSynthetic || b.isTradeAsset ? b.ticker : b.symbol
        // Secured Assets are addressed as bare "<CHAIN>-<SYMBOL>" without a chain prefix.
        const id = b.isSecuredAsset ? b.symbol : `${b.chain}.${symbolPart}`
        return id.toLowerCase() === assetFrom.identifier.toLowerCase()
      }

      // The SDK's TRON balance list is not to be trusted for a token: a failed TronGrid read comes back as an
      // empty list, and a failed symbol() or decimals() call as an "UNKNOWN" token or one with 18 decimals.
      const trc20 = assetFrom.chain === Chain.Tron && assetFrom.address ? await getTrc20Balance(wallet, assetFrom.address) : undefined

      if (trc20 !== undefined) {
        value = AssetValue.from({ asset: assetFrom.identifier, fromBaseDecimal: assetFrom.decimals, value: trc20.toString() })
      } else if (isRobinhoodChain(assetFrom.chain)) {
        value = await getRobinhoodBalance(selected.address, assetFrom)
      } else if (assetFrom.chain === Chain.Near) {
        const balances = await getAssetBalance(assetFrom.chain, wallet.address, assetFrom.identifier)
        const balance = balances.find(finder)

        if (balance) value = balance
      } else if (assetFrom.chain === Chain.Stellar && 'getSpendableBalance' in wallet) {
        // Stellar locks part of a balance (the account reserve, open offers): what can be sent is the spendable part.
        const balances: AssetValue[] = await (wallet as any).getSpendableBalance(wallet.address)
        const balance = balances.find(finder)

        if (balance) value = balance
      } else if ('getBalance' in wallet) {
        const balances = await queryClient.fetchQuery({
          queryKey: ['account-balance', assetFrom.chain, wallet.address],
          queryFn: () => wallet.getBalance(wallet.address, false),
          staleTime: 30_000
        })
        const balance = balances.find(finder)

        if (balance) value = balance

        // Secured Assets and factory tokens (RUJI, sTCY, …) live in the THORChain bank module. If the
        // wallet wrapper didn't surface them (some connectors strip non-RUNE denoms), fall back to a
        // direct bank query — the same source the wallet sidebar reads.
        if (!balance && assetFrom.chain === Chain.THORChain) {
          const bankBalances = await getThorBankBalances(wallet.address)
          const bankBalance = bankBalances.find(finder)
          if (bankBalance) value = bankBalance
        }
      }

      // Aggregator /balance omits some ERC-20s (e.g. ETH.THOR); read them directly on-chain.
      if (!value.gt(0) && EVMChains.includes(assetFrom.chain as EVMChain) && assetFrom.address) {
        try {
          const provider = await getProvider(assetFrom.chain as EVMChain)
          const erc20 = new Contract(assetFrom.address, ['function balanceOf(address owner) view returns (uint256)'], provider)
          const raw: bigint = await erc20.balanceOf(wallet.address)
          if (raw > 0n) {
            value = AssetValue.from({ asset: assetFrom.identifier, fromBaseDecimal: assetFrom.decimals, value: raw.toString() })
          }
        } catch {
          // Leave value as-is if the on-chain read fails; the aggregator result still stands.
        }
      }

      // The wallet's list has no entry for a mint outside the classic token program: ask for it by mint.
      if (!value.gt(0) && assetFrom.chain === Chain.Solana && assetFrom.address) {
        const held = await getSplBalance(wallet.address, assetFrom.address)
        if (held?.amount) value = AssetValue.from({ asset: assetFrom.identifier, fromBaseDecimal: held.decimals, value: held.amount.toString() })
      }

      const estimateFee = async () => {
        try {
          if (EVMChains.includes(assetFrom.chain as EVMChain)) {
            const gasLimit = 300_000n

            // Use the chain's configured RPC for gas, not the wallet's injected provider (which a
            // multi-chain wallet keeps on one network — e.g. Polygon's gwei would zero out ETH).
            const provider = await getProvider(assetFrom.chain as EVMChain)
            const { gasPrice, maxFeePerGas, maxPriorityFeePerGas } = await provider.getFeeData()

            if (gasPrice) {
              return USwapNumber.fromBigInt(gasPrice * gasLimit, assetFrom.decimals)
            }

            if (maxFeePerGas && maxPriorityFeePerGas) {
              const fee = (maxFeePerGas + maxPriorityFeePerGas) * gasLimit
              return USwapNumber.fromBigInt(fee, assetFrom.decimals)
            }

            return new USwapNumber(0)
          } else if (UTXOChains.includes(assetFrom.chain as UTXOChain)) {
            const utxoWallet = uSwap.getWallet<UTXOChain>(selected.provider, assetFrom.chain as UTXOChain)
            return await utxoWallet.estimateTransactionFee({
              recipient: selected.address,
              sender: selected.address,
              assetValue: value,
              memo: '00000000000000000000000000000000000000000000000000000000000000000000000000000000', // 80 chars
              feeOptionKey: FeeOption.Fast
            })
          } else if (CosmosChains.includes(assetFrom.chain as CosmosChain)) {
            return estimateTransactionFee({ assetValue: value })
          } else if (assetFrom.chain === Chain.Tron) {
            return new USwapNumber(1)
          }
        } catch (e) {
          console.log({ e })
        }

        return new USwapNumber(0)
      }

      const fee = isGasAsset({ chain: assetFrom.chain, symbol: assetFrom.ticker }) && value.gt(0) ? await estimateFee() : new USwapNumber(0)

      return {
        total: value,
        spendable: value.gt(fee) ? value.sub(fee) : new USwapNumber(0)
      }
    },
    enabled: !!(selected && assetFrom),
    retry: false,
    refetchOnMount: false
  })

  return {
    balance,
    refetch,
    isLoading,
    error
  }
}
