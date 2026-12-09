// `sourceChain` names the chain the user is spending from, so a fee error can say which
// network's fee is short instead of a bare "the network fee".
export const translateError = (message: string, sourceChain?: string): string => {
  if (
    message.includes('failed to simulate swap') &&
    message.includes('fail to add outbound tx') &&
    message.includes('not enough asset to pay for fees')
  ) {
    return 'Insufficient asset returned to pay for outbound fee'
  }

  if (message.includes('prepare outbound tx not successful') && message.includes('not enough asset to pay for fees'))
    return 'Insufficient withdrawal to pay for outbound fee'

  if (message.includes('failed to simulate swap: failed to simulate handler') && message.includes('insufficient funds')) return 'Invalid swap'

  if (message.includes('spendable balance') && message.includes('is smaller than') && message.includes('insufficient funds')) {
    return 'Insufficient funds'
  }

  // The wallet's UTXOs could not fund the amount plus the source-chain transaction fee. The
  // toolbox spends unconfirmed coins too, so waiting for confirmations would not change this -
  // only a smaller amount leaves room for the fee.
  if (message.includes('toolbox_utxo_insufficient_balance')) {
    // The SDK embeds what the UTXO source returned. A swap only starts with a balance on
    // display, so zero UTXOs means the source answered with nothing (rate-limited or
    // truncated), not that the wallet is empty - don't blame the user's funds for it.
    if (message.includes('"utxoCount":0')) return 'Could not load wallet UTXOs. Try again shortly'
    return sourceChain
      ? `Not enough ${sourceChain} to cover the amount plus the ${sourceChain} network fee. Lower the amount to leave room for the fee`
      : 'Not enough balance to cover the amount plus the network fee. Lower the amount to leave room for the fee'
  }

  // The UTXO data providers (Blockchair, then Esplora for BTC/LTC) could not be reached.
  if (message.includes('toolbox_utxo_api_error')) return 'Could not load wallet UTXOs. Try again shortly'

  // The EVM RPC could not answer getFeeData (hardware wallets estimate fees against the public RPCs).
  if (message.includes('toolbox_evm_gas_estimation_error') || message.includes('toolbox_evm_no_fee_data')) {
    return 'Could not fetch current network fees. Try again shortly'
  }

  // eth_estimateGas failed or reverted; the SDK wraps any deposit error mentioning "gas" in
  // core_transaction_deposit_gas_error, so a revert reason, when present, says more than generic copy.
  if (message.includes('toolbox_evm_error_estimating_gas_limit') || message.includes('core_transaction_deposit_gas_error')) {
    const reverted = message.match(/execution reverted: "([^"]+)"/)
    return reverted ? reverted[0] : 'Could not estimate the transaction fee. Try again shortly'
  }

  if (message.includes('swap Source and Target cannot be the same')) return 'Source and Target cannot be the same'

  if (message.includes('user rejected action')) return 'Transaction Cancelled'

  if (message.includes('insufficient funds') || message.includes('missing revert data')) return 'Insufficient Funds'

  if (message.includes(`Invalid \\\"to\\\" address.`)) return `Invalid \"to\" address`

  if (message.includes('account sequence mismatch')) return 'Pending Transaction. Try again shortly'

  if (message.includes('outbound amount does not meet requirements')) {
    return 'Insufficient return amount'
  }

  if (message.includes('failed to simulate swap: emit asset')) {
    return 'Slippage tolerance exceeded'
  }
  if (message.includes('amount cannot be zero')) return 'Amount cannot be zero'
  if (message.includes('Invalid Tick Size')) return 'Invalid Price'
  if (message.includes('Swap contract not found')) return 'Missing Configuration in Entry Adapter'
  if (/Insufficient ?Return expected/.test(message)) {
    return 'Insufficient on-chain liquidity for one of the underlying assets. Try increasing the slippage tolerance.'
  }

  const evmErr = message.match(/execution reverted: "([^"]+)"/)
  if (evmErr) return evmErr[0]

  return message
}

// Wallet errors reach us as a wall of serialised RPC payload - ethers inlines the whole request in
// the message - so only a message short enough to read is shown, and the rest falls back to generic
// copy. translateError runs first because it turns the known ones (a rejected signature, insufficient
// funds) into exactly that kind of short message. The cap sits above the longest sentence
// translateError produces and far below a serialised payload, so it separates the two cleanly.
const MAX_READABLE_LENGTH = 160

export const readableError = (error: unknown, fallback: string, sourceChain?: string): string => {
  const ledgerSetting = ledgerTronSettingError(error)
  if (ledgerSetting) return ledgerSetting
  const message = translateError((error as { message?: string })?.message || '', sourceChain)

  return message.length > 0 && message.length <= MAX_READABLE_LENGTH ? message : fallback
}

// The Ledger TRON app refuses, before any prompt, what a setting of its own has switched off (a swap's memo is
// transaction data). The SDK's message is the bare error key; the device status is on `cause.error`.
const LEDGER_TRON_SETTINGS: Record<number, string> = {
  0x6a8b: 'Enable "Transactions data" or "Blind signing" in the Ledger TRON app settings, then try again',
  0x6a8d: 'Enable "Custom contracts" or "Blind signing" in the Ledger TRON app settings, then try again'
}

const ledgerTronSettingError = (error: unknown) => {
  const wrapped = error as { statusCode?: number; cause?: { error?: { statusCode?: number } } }
  const statusCode = wrapped?.statusCode ?? wrapped?.cause?.error?.statusCode
  return statusCode ? LEDGER_TRON_SETTINGS[statusCode] : undefined
}

// A halted chain reports it in prose, e.g. "failed to simulate swap: trading is halted, can't
// process swap", so the wording is all the aggregator gives us to go on.
export const isTradingHaltedError = (message: string): boolean => message.includes('trading is halted')

// THORChain reaches the aggregator wrapped in a JSON envelope, e.g.
// {"code":2,"message":"amount less than dust threshold","details":[]}, so unwrap it before the
// message is matched on or shown - the envelope is noise to both.
export const unwrapProviderError = (message: string): string => {
  if (!message.startsWith('{')) return message

  try {
    const parsed = JSON.parse(message)
    return typeof parsed?.message === 'string' ? parsed.message : message
  } catch {
    return message
  }
}

// A provider that does not list one of the assets answers "Token with identifier BASE.ETH not found".
const isAssetMissingError = (message: string): boolean => message.includes('not found')

// The aggregator answers a failed quote with one error per provider, and only one of them explains
// why the swap the user asked for cannot be routed:
//   - a provider that never listed the asset says "not found" and explains nothing, so it goes last;
//   - a halt explains the failure only when every other provider is in that "not found" group. A
//     provider that did list the asset and failed for another reason (dust, slippage, liquidity)
//     wins over it, otherwise Maya being halted surfaces as "trading is halted" on a swap that
//     THORChain declined for an entirely different - and fixable - reason.
const errorRank = (message: string): number => (isAssetMissingError(message) ? 2 : isTradingHaltedError(message) ? 1 : 0)

// Picks the one message, out of a failed quote's error per provider, that explains the failure.
export const bestProviderError = (providerErrors: { message?: string; error?: string }[]): string => {
  const messages = providerErrors.map(e => unwrapProviderError(e.message || e.error || ''))
  return messages.reduce((best, message) => (errorRank(message) < errorRank(best) ? message : best))
}

export const resolveQuoteError = (error: unknown): Error => {
  const cause = (error as any)?.cause
  const providerErrors: { message?: string; error?: string }[] | undefined = cause?.errorData?.providerErrors

  if (providerErrors?.length) return new Error(bestProviderError(providerErrors))

  if (cause?.errorData?.error) return new Error(cause.errorData.error)

  return error as Error
}
