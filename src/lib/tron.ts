import { USwapNumber } from '@tcswap/core'

// What this app asks of a connected Tron wallet: every connector is built on the SDK's Tron toolbox, which
// carries its own TronWeb and a signer for the connected account.
type TronBroadcast = { result?: boolean; txid?: string; transaction?: { txID?: string }; code?: string; message?: string }
type TronTransaction = { raw_data_hex?: string }

export type TronWallet = {
  address?: string
  signTransaction: (tx: unknown) => Promise<unknown>
  tronWeb?: {
    trx: {
      getBalance: (address: string) => Promise<number>
      getAccountResources: (
        address: string
      ) => Promise<{ EnergyLimit?: number; EnergyUsed?: number; freeNetLimit?: number; freeNetUsed?: number; NetLimit?: number; NetUsed?: number }>
      getChainParameters: () => Promise<{ key: string; value?: number }[]>
      sendRawTransaction: (tx: unknown) => Promise<TronBroadcast>
    }
    transactionBuilder: {
      triggerSmartContract: (
        contract: string,
        selector: string,
        options: Record<string, unknown>,
        params: { type: string; value: string }[],
        from: string
      ) => Promise<{ transaction: TronTransaction }>
      triggerConstantContract: (
        contract: string,
        selector: string,
        options: Record<string, unknown>,
        params: { type: string; value: string }[],
        from: string
      ) => Promise<{ energy_used?: number }>
    }
  }
}

const SUN_PER_TRX = 1_000_000
// Signature and protobuf framing a broadcast adds to the raw_data a transaction's bandwidth is charged on.
const SIGNED_TX_OVERHEAD_BYTES = 134
// The most TRX an approval may burn: well above what one costs, so the cap never cuts it short.
const APPROVE_FEE_LIMIT_SUN = 100 * SUN_PER_TRX

const TRON_REJECTED = 'The Tron network rejected the transaction. Check your TRX balance for energy and bandwidth, then try again'

// A node's refusal reason arrives hex-encoded.
const tronMessage = (message?: string) => {
  if (!message) return ''
  const isHex = message.length % 2 === 0 && [...message].every(c => '0123456789abcdefABCDEF'.includes(c))
  if (!isHex) return message
  try {
    return new TextDecoder().decode(Uint8Array.from(message.match(/../g) ?? [], byte => parseInt(byte, 16)))
  } catch {
    return message
  }
}

// Signs with the connected wallet and broadcasts. The Ledger signer wraps the device's refusal as `{ error }`, which
// logs as `{"error":{}}`: the device's own error is handed on instead, whose message and statusCode say what it
// refused. A node that refuses a transaction does not fail the call either: it answers `{ code, txid, message }` with
// the id of the transaction it refused, and only `result: true` means it was accepted. The toolbox's own
// `broadcastTransaction` and `approve` hand back the id alone, so the node is asked through its TronWeb here.
export const signAndBroadcastTron = async (wallet: TronWallet, tx: unknown): Promise<string> => {
  const trx = wallet.tronWeb?.trx
  if (!trx?.sendRawTransaction) throw new Error('Wallet not connected')

  const signed = await wallet.signTransaction(tx).catch(error => {
    const device = (error as { cause?: { error?: unknown } })?.cause?.error
    throw device instanceof Error ? device : error
  })

  const answer = await trx.sendRawTransaction(signed)
  const txid = answer.txid ?? answer.transaction?.txID
  if (answer.result !== true || !txid) {
    const reason = tronMessage(answer.message) || answer.code
    throw new Error(reason ? `${TRON_REJECTED} (${reason})` : TRON_REJECTED)
  }

  return txid
}

// The TRX a Tron contract call can burn is capped by the account's TRX balance, whatever its fee_limit: a call sent
// short of its fee runs OUT_OF_ENERGY, reverts, and still burns the fee it got to. Energy and bandwidth the account
// holds (staked, rented or the daily free allowance) are spent before any TRX is. Returns the TRX still missing to
// pay `burnTrx` (the fee at full TRX price) - crediting at most `energy` of the account's energy and, when it covers
// them whole, `bytes` of its bandwidth (unknown: all of its energy, none of its bandwidth) - or undefined.
export const tronShortfall = async (
  wallet: TronWallet,
  { burnTrx, energy, bytes }: { burnTrx: USwapNumber; energy?: number; bytes?: number }
): Promise<USwapNumber | undefined> => {
  const trx = wallet.tronWeb?.trx
  const address = wallet.address
  if (!trx || !address) return undefined

  // TRX alone is read first: most wallets that can pay are settled by it.
  const balance = new USwapNumber((await trx.getBalance(address)) / SUN_PER_TRX)
  if (balance.gte(burnTrx)) return undefined

  const [resources, parameters] = await Promise.all([trx.getAccountResources(address), trx.getChainParameters()])
  const param = (key: string) => parameters.find(p => p.key === key)?.value ?? 0
  const freeEnergy = Math.max(0, (resources.EnergyLimit ?? 0) - (resources.EnergyUsed ?? 0))
  const freeBytes =
    Math.max(0, (resources.freeNetLimit ?? 0) - (resources.freeNetUsed ?? 0)) + Math.max(0, (resources.NetLimit ?? 0) - (resources.NetUsed ?? 0))

  const energyCreditSun = Math.min(freeEnergy, energy ?? freeEnergy) * param('getEnergyFee')
  const bandwidthCreditSun = bytes !== undefined && freeBytes >= bytes ? bytes * param('getTransactionFee') : 0

  const missing = burnTrx.sub(new USwapNumber((energyCreditSun + bandwidthCreditSun) / SUN_PER_TRX)).sub(balance)
  return missing.gt(0) ? missing : undefined
}

export class TronFeeShortfallError extends Error {
  constructor(readonly missing: USwapNumber) {
    super(`Need ${missing.toSignificant(6)} more TRX for the network fee`)
  }
}

// A TRC-20 approval, built, priced and broadcast here rather than through the toolbox's `approve`: that one checks
// no balance and reports a refused broadcast as sent, so a wallet short of TRX burns what it has on an approval that
// never lands. Throws TronFeeShortfallError before anything is signed when the wallet cannot pay for it.
export const approveTrc20 = async (
  wallet: TronWallet,
  { assetAddress, spenderAddress, amount }: { assetAddress: string; spenderAddress: string; amount: bigint | string }
): Promise<string> => {
  const tronWeb = wallet.tronWeb
  const from = wallet.address
  if (!tronWeb || !from) throw new Error('Wallet not connected')

  const selector = 'approve(address,uint256)'
  const params = [
    { type: 'address', value: spenderAddress },
    { type: 'uint256', value: BigInt(amount).toString() }
  ]

  const [{ transaction }, estimate, parameters] = await Promise.all([
    tronWeb.transactionBuilder.triggerSmartContract(assetAddress, selector, { feeLimit: APPROVE_FEE_LIMIT_SUN, callValue: 0 }, params, from),
    // An estimate that cannot be had leaves the check to the energy the account holds alone.
    tronWeb.transactionBuilder.triggerConstantContract(assetAddress, selector, {}, params, from).catch(() => undefined),
    tronWeb.trx.getChainParameters()
  ])
  const param = (key: string) => parameters.find(p => p.key === key)?.value ?? 0

  const energy = estimate?.energy_used ?? 0
  const bytes = (transaction.raw_data_hex?.length ?? 0) / 2 + SIGNED_TX_OVERHEAD_BYTES
  const burnTrx = new USwapNumber((energy * param('getEnergyFee') + bytes * param('getTransactionFee')) / SUN_PER_TRX)

  const missing = await tronShortfall(wallet, { burnTrx, energy, bytes })
  if (missing) throw new TronFeeShortfallError(missing)

  return signAndBroadcastTron(wallet, transaction)
}
