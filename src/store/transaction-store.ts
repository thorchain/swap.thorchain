import { ProviderName } from '@tcswap/helpers'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { useShallow } from 'zustand/react/shallow'
import { Asset } from '@/components/swap/asset'

// 'broadcast': a send history cannot confirm on its chain - known to be submitted, nothing more.
// 'action_required': the provider holds the funds and will not finish the swap on its own.
export type TxStatus =
  | 'not_started'
  | 'pending'
  | 'swapping'
  | 'action_required'
  | 'completed'
  | 'failed'
  | 'expired'
  | 'refunded'
  | 'unknown'
  | 'broadcast'

interface BaseTransaction {
  uid: string
  // The aggregator's handle for the swap (from commit). Absent on a send, and on a swap placed
  // before the aggregator tracked by it.
  uuid?: string
  chainId: string
  hash?: string
  timestamp: Date
  estimatedTime?: number
  assetFrom: Asset
  assetTo: Asset
  amountFrom: string
  amountTo: string
  addressFrom?: string
  addressTo: string
  // Where the provider sends a refund, when the swap named one (a deposit paid from no wallet here has no `addressFrom`).
  addressRefund?: string
  addressDeposit?: string
  status: TxStatus
  details?: any
  // Paid to a deposit address by hand, with no wallet here. Entries stored before this flag are told by their QR code.
  depositChannel?: boolean
  qrCodeData?: string
  // A memo/tag the deposit must carry (a provider's deposit tag), shown with the QR code.
  depositMemo?: string
  // When the deposit channel actually lapses (Unix seconds) - what tracking goes by.
  expiration?: number
  // The earlier "send by" time shown to the user, when it differs from `expiration` (a memoless deposit).
  depositDeadline?: number
  limitSwapMemo?: string
  limitPrice?: string
  // The provider's own id for the swap, when it tracks by one instead of by hash (Houdini order id).
  providerSwapId?: string
  // Per-unit USD rates from the provider's own quote (Houdini), captured when the order was placed.
  // A private route's assets can sit in thin or halted pools whose USD price drifts off the market,
  // so the history dialog prefers these over the pool rates for a private swap.
  usdRateFrom?: string
  usdRateTo?: string
}

export interface SwapTransaction extends BaseTransaction {
  kind?: undefined
  provider: ProviderName
}

// A plain transfer from the Send dialog, confirmed against its own chain (src/lib/transfer-status.ts).
export interface SendTransaction extends BaseTransaction {
  kind: 'send'
  provider?: undefined
}

export type Transaction = SwapTransaction | SendTransaction

interface TransactionStore {
  transactions: Transaction[]
  setTransaction: (tx: Transaction) => void
  setTransactionDetails: (uid: string, data: any) => void
  setTransactionStatus: (uid: string, status: TxStatus) => void
}

export const transactionStore = create<TransactionStore>()(
  persist(
    set => ({
      transactions: [],

      setTransaction: transaction => {
        set(state => {
          const exists = state.transactions.find(d => d.uid === transaction.uid)
          if (exists) return state

          return {
            transactions: [...state.transactions, transaction],
            showPendingAlert: true
          }
        })
      },

      setTransactionDetails: (uid, data: any) => {
        set(state => {
          return {
            transactions: state.transactions.map(item => {
              if (item.uid !== uid) {
                return item
              }

              const tx = {
                ...item,
                status: data.status,
                hash: data.hash || item.hash,
                addressFrom: data.fromAddress || item.addressFrom,
                details: data
              }

              if (data.status === 'completed') {
                tx.amountFrom = data.fromAmount
                tx.amountTo = data.toAmount
              } else if (data.status === 'refunded') {
                // A refund reports the buy amount only for what was actually delivered (a partly filled
                // streaming swap), and nothing when the whole deposit came back: the quote's is kept then.
                if (Number(data.fromAmount) > 0) tx.amountFrom = data.fromAmount
                if (Number(data.toAmount) > 0) tx.amountTo = data.toAmount
              }

              return tx
            })
          }
        })
      },

      setTransactionStatus: (uid, status) => {
        set(state => {
          return {
            transactions: state.transactions.map(item => {
              if (item.uid !== uid) {
                return item
              }

              return {
                ...item,
                status: status
              }
            })
          }
        })
      }
    }),
    {
      name: 'tc-transactions',
      version: 1
    }
  )
)

const sortedTransactions = (state: TransactionStore) =>
  state.transactions.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())

export const useSetTransaction = () => transactionStore(state => state.setTransaction)
export const useSetTransactionDetails = () => transactionStore(state => state.setTransactionDetails)
export const useSetTransactionStatus = () => transactionStore(state => state.setTransactionStatus)
export const useTransactions = () => transactionStore(sortedTransactions)
export const useHasTransactions = () => transactionStore(state => state.transactions.length > 0)
export const useTransaction = (uid?: string) => transactionStore(state => (uid ? state.transactions.find(tx => tx.uid === uid) : undefined))

// 'action_required' is not over: the provider may still resolve it, so it keeps being polled.
export const isTxPending = (status: string) =>
  status === 'not_started' || status === 'swapping' || status === 'pending' || status === 'action_required'
export const isTxTerminal = (status: string) => status === 'completed' || status === 'failed' || status === 'expired' || status === 'refunded'
// The tracker has seen the deposit into a channel: it has a hash, or the swap moved past waiting.
const DEPOSIT_SEEN_STATUSES: TxStatus[] = ['pending', 'swapping', 'action_required', 'completed', 'failed', 'refunded']
export const isDepositChannel = (tx: Transaction) => !!tx.depositChannel || !!tx.qrCodeData
export const hasDepositArrived = (tx: Transaction) => !!tx.hash || DEPOSIT_SEEN_STATUSES.includes(tx.status)

// Sends never get tracker details, so they are only polled while pending.
const isTxSyncable = (tx: Transaction) => isTxPending(tx.status) || (tx.kind !== 'send' && !tx.details && !isTxTerminal(tx.status))

export const usePendingTransactions = () => transactionStore(useShallow(state => state.transactions.filter(isTxSyncable)))
