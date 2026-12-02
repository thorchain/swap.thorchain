import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { getThorPools } from '@/lib/thorchain-api'

// A pool can be paused on its own, with no chain-wide Mimir flag, so pool state is polled every
// five minutes, like Mimir, for the swap screen to follow the network while open.
const POOLS_REFRESH_MS = 5 * 60 * 1000

// THORChain pools that currently refuse swaps, by pool asset (upper case). THORNode flags them with
// `trading_halted`; a pool that is not Available carries the flag too but was never halted, so it is
// left out. Mayanode has no such flag - a Maya halt is only known from its Mimir.
export const useHaltedPools = (): Set<string> => {
  const { data } = useQuery({
    queryKey: ['thor-pools'],
    queryFn: getThorPools,
    refetchOnWindowFocus: false,
    staleTime: POOLS_REFRESH_MS,
    refetchInterval: POOLS_REFRESH_MS
  })

  return useMemo(() => {
    // A gateway can answer 200 with an error body; no pool data means no pool halts.
    const pools = Array.isArray(data) ? data : []
    return new Set(pools.filter(p => p?.trading_halted && p.status === 'Available').map(p => String(p.asset).toUpperCase()))
  }, [data])
}
