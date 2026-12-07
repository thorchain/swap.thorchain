import { QueryClient, useQueries, useQueryClient } from '@tanstack/react-query'
import { getChainConfig } from '@tcswap/core'
import { ProviderName } from '@tcswap/helpers'
import { AxiosError } from 'axios'
import { getLegacySwapStatus, getTrack } from '@/lib/api'
import { isHoudiniProvider, isMayaProvider } from '@/lib/swap-helpers'
import { getTransferStatus, transferDropWindow } from '@/lib/transfer-status'
import {
  isDepositChannel,
  SendTransaction,
  Transaction,
  TxStatus,
  usePendingTransactions,
  useSetTransactionDetails,
  useSetTransactionStatus
} from '@/store/transaction-store'

// A send still unseen past its drop window becomes 'unknown' - but only after this many inconclusive
// lookups, at most one per poll interval, so a single erroring or lagging node can't freeze a
// confirmed send. Refocus and remount refetches don't count extra.
const SEND_POLL_MS = 15_000
const LAPSED_MISSES_BEFORE_UNKNOWN = 8
const lapsedMisses = new Map<string, { count: number; at: number }>()

const syncSend = async (tx: SendTransaction, setStatus: (uid: string, status: TxStatus) => void) => {
  if (typeof tx.hash !== 'string' || !tx.hash) {
    setStatus(tx.uid, 'broadcast')
    return null
  }

  const lookup = await getTransferStatus(tx.assetFrom.chain, tx.hash).then(
    status => ({ status, error: undefined }),
    (error: unknown) => ({ status: 'pending' as const, error })
  )
  const isLapsed = Date.now() - new Date(tx.timestamp).getTime() > transferDropWindow(tx.assetFrom.chain)

  if (lookup.status === 'completed' || lookup.status === 'failed') {
    lapsedMisses.delete(tx.uid)
    setStatus(tx.uid, lookup.status)
  } else if (lookup.status === 'unsupported') {
    setStatus(tx.uid, 'broadcast')
  } else if (isLapsed) {
    const now = Date.now()
    const last = lapsedMisses.get(tx.uid)
    // A little slack, so a poll that lands just early still counts.
    const misses = !last ? 1 : now - last.at >= SEND_POLL_MS - 1_000 ? last.count + 1 : last.count
    if (misses !== last?.count) lapsedMisses.set(tx.uid, { count: misses, at: now })
    if (misses >= LAPSED_MISSES_BEFORE_UNKNOWN) {
      lapsedMisses.delete(tx.uid)
      setStatus(tx.uid, 'unknown')
    }
  }

  if (lookup.error) throw lookup.error
  return lookup.status
}

// Placed before the aggregator tracked by uuid. Only a THORChain or Maya swap that was broadcast can
// still be followed, on the protocol itself, by its inbound hash; v3 knows the others (Houdini, NEAR,
// a memoless deposit with no hash) only by a uuid they never got, and Houdini's own order lookup
// needs the server's partner key.
// How long such a swap keeps the last status this app saw before it reads as 'unknown': long enough for
// one still running to finish (the history links a Houdini order's page meanwhile), short enough that a
// settled one does not show as in progress for good.
const LEGACY_STATUS_KEPT_MS = 24 * 60 * 60 * 1000
const UNTRACKABLE_CHECK_MS = 60_000

const isUntrackableLegacySwap = (tx: Transaction) => {
  if (tx.kind === 'send' || tx.uuid) return false
  const isNative = tx.provider === ProviderName.THORCHAIN || tx.provider === ProviderName.THORCHAIN_STREAMING || isMayaProvider(tx.provider)
  return typeof tx.hash !== 'string' || !tx.hash || !isNative
}

// A swap or send that settles has moved funds, on both sides for a swap: refetch every balance rather than
// leave the sidebar and the swap form on what they read before it.
const refreshBalances = (queryClient: QueryClient) => {
  for (const queryKey of [['account-balance'], ['wallet-all-balances'], ['balance']]) queryClient.invalidateQueries({ queryKey })
}

export const useSyncTransactions = () => {
  const queryClient = useQueryClient()
  const pendingTransactions = usePendingTransactions()
  const setTransactionDetails = useSetTransactionDetails()
  const setTransactionStatus = useSetTransactionStatus()

  const queries = pendingTransactions.map(tx => {
    const untrackable = isUntrackableLegacySwap(tx)
    return {
      queryKey: ['transaction', tx.uid],
      // Sends hit public nodes and keyless explorers, so they poll slower. A swap nothing can track makes
      // no request at all: it is only re-checked against the clock (a lapsed deposit window, its status's age).
      refetchInterval: untrackable ? UNTRACKABLE_CHECK_MS : tx.kind === 'send' ? SEND_POLL_MS : 5_000,
      // syncSend counts failed lookups itself.
      ...(tx.kind === 'send' && { retry: false }),
      refetchIntervalInBackground: false,
      queryFn: () => {
        if (tx.kind === 'send') {
          return syncSend(tx, setTransactionStatus).then(status => {
            if (status === 'completed' || status === 'failed') refreshBalances(queryClient)
            return status
          })
        }

        // A deposit channel the provider has not seen a deposit into: once its window closes there
        // is nothing to track. Not for a Houdini order - Houdini watches the deposit itself and
        // reports EXPIRED (or a late deposit's CONFIRMING) as the order's own status, so the local
        // clock must not stop the polling that would deliver it.
        const isUnpaidChannel = isDepositChannel(tx) && !tx.hash && tx.status === 'not_started'
        const isLapsed = !tx.expiration || tx.expiration < new Date().getTime() / 1000
        const providerTracksExpiry = isHoudiniProvider(tx.provider)

        if (isUnpaidChannel && isLapsed && !providerTracksExpiry) {
          setTransactionStatus(tx.uid, 'expired')
          return null
        }

        if (!tx.uuid) {
          if (untrackable || typeof tx.hash !== 'string' || !tx.hash) {
            // The last status this app saw is kept for a while, as the swap may still be running; past that it
            // is 'unknown' rather than in progress for good.
            if (isUnpaidChannel && isLapsed) setTransactionStatus(tx.uid, 'expired')
            else if (Date.now() - new Date(tx.timestamp).getTime() > LEGACY_STATUS_KEPT_MS) setTransactionStatus(tx.uid, 'unknown')
            return null
          }

          return getLegacySwapStatus(isMayaProvider(tx.provider), tx.hash).then(status => {
            setTransactionStatus(tx.uid, status)
            return status
          })
        }

        return getTrack(tx.uuid, tx.hash)
          .then(data => {
            // Until something is observable the answer is the bare record, with no legs or amounts.
            if (data.fromAsset) setTransactionDetails(tx.uid, data)
            else setTransactionStatus(tx.uid, data.status)
            if (data.status === 'completed' || data.status === 'failed' || data.status === 'refunded') refreshBalances(queryClient)
            return data
          })
          .catch(error => {
            // The provider no longer knows the swap (Houdini forgets an order after 48h) and it
            // never saw a deposit before the window closed: a lapsed order, not one to keep polling
            // forever. A 404 is the aggregator's "not found" only - its other failures are 5xx.
            if (error instanceof AxiosError && error.response?.status === 404 && isUnpaidChannel && isLapsed) {
              setTransactionStatus(tx.uid, 'expired')
              return null
            }

            throw error
          })
      }
    }
  })

  useQueries({ queries })
}
