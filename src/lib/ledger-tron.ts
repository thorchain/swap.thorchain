import Trx from '@ledgerhq/hw-app-trx'

// The app refuses, before any prompt, a transaction carrying data (a swap's memo) while its "Transactions data"
// setting is off, and a call to any contract but a token transfer (a DEX or bridge swap, e.g. LI.FI's) while
// "Custom contracts" is off.
const MISSING_SETTING_DATA_ALLOWED = 0x6a8b
const MISSING_SETTING_CUSTOM_CONTRACT = 0x6a8d
// And a transaction it cannot parse at all (a contract call it does not decode): INCORRECT_DATA.
const INCORRECT_DATA = 0x6a80
const HASH_SIGNABLE = [MISSING_SETTING_DATA_ALLOWED, MISSING_SETTING_CUSTOM_CONTRACT, INCORRECT_DATA]
// hw-app-trx streams the transaction one protobuf field per 250-byte APDU and gives up, before anything reaches
// the device, on a field that does not fit one: a contract call with long calldata (LI.FI's) is such a field.
// The app cannot show that transaction at all, so only its hash can be signed.
const TOO_LARGE = 'Too many bytes to encode.'
const TOO_LARGE_NO_BLIND_SIGNING =
  'This swap is too large for the Ledger TRON app to display. Enable "Blind signing" in its settings, then try again'

const hashSignable = (error: unknown) =>
  HASH_SIGNABLE.includes((error as { statusCode?: number })?.statusCode ?? 0) || (error as Error)?.message === TOO_LARGE

// Until @tcswap/wallet-hardware ships the fix (issue #239): its Ledger TRON signer hands the device
// `JSON.stringify(transaction)` where the TRON app wants the protobuf `raw_data` as hex. JSON is not hex,
// so `Buffer.from(json, 'hex')` decodes to nothing, the device receives only the derivation path and
// answers 0x6a80 (INCORRECT_DATA) without showing a prompt. The signer builds its `Trx` on each signature
// from this same module, so correcting the argument here reaches it.
// When the app refuses any of these but "Blind signing" is on, sign the txID instead: the app doesn't parse a hash,
// and TRON signs the txID anyway, so the signature is the same.
let installed = false

export function installLedgerTronSigningFix() {
  if (installed) return
  installed = true

  const signTransaction = Trx.prototype.signTransaction
  Trx.prototype.signTransaction = async function (path: string, rawTx: string, tokenSignatures: string[]) {
    const hex = rawTxHex(rawTx)
    try {
      return await signTransaction.call(this, path, hex, tokenSignatures)
    } catch (error) {
      if (!hashSignable(error)) throw error
      // `this.X()` would hit the transport's per-call lock ("Ledger Device is busy"); the prototype's are unlocked.
      const { signByHash } = await Trx.prototype.getAppConfiguration.call(this)
      if (!signByHash) throw (error as Error)?.message === TOO_LARGE ? new Error(TOO_LARGE_NO_BLIND_SIGNING) : error
      return Trx.prototype.signTransactionHash.call(this, path, await sha256Hex(hex))
    }
  }
}

function rawTxHex(rawTx: string) {
  if (!rawTx.startsWith('{')) return rawTx
  const hex = JSON.parse(rawTx)?.raw_data_hex
  if (typeof hex !== 'string' || !hex) throw new Error('TRON transaction has no raw_data_hex to sign')
  return hex
}

// The txID: sha256 of the raw_data bytes.
async function sha256Hex(hex: string) {
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('')
}
