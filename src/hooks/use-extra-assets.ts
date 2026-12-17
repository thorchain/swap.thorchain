import { useCallback, useMemo } from 'react'
import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query'
import { Chain } from '@tcswap/helpers'
import { Asset } from '@/components/swap/asset'
import { isAssetInMode, openProvidersOf, useAssets } from '@/hooks/use-assets'
import { useProviders } from '@/hooks/use-providers'
import {
  EXTRA_TOKEN_SEARCH_MIN,
  extraTokenChain,
  ExtraTokenChain,
  extraTokenIdentifier,
  extraTokenKey,
  ExtraTokenList,
  ExtraTokenRow
} from '@/lib/extra-tokens'

// The tokens the aggregator quotes without listing (src/lib/extra-tokens.ts), as assets the form can
// hold. They are served by this app's own origin, a chain or a search at a time, and never join the
// list `useAssets` loads with the page.

const LIST_STALE_MS = 30 * 60_000
const SEARCH_STALE_MS = 5 * 60_000

interface SearchHit {
  chain: string
  token: ExtraTokenRow
}

const getJson = async <T>(url: string, signal?: AbortSignal): Promise<T> => {
  const res = await fetch(url, { signal })
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  return res.json()
}

const fetchSearch = (query: string, signal?: AbortSignal) =>
  getJson<{ results: SearchHit[] }>(`/api/tokens?q=${encodeURIComponent(query)}`, signal).then(data => data.results)

// Turns list rows into assets: undefined until the catalog and the provider list are both in, since
// a row is only an asset once it is known to be missing from the first and quoted by the second.
const useExtraAssetBuilder = () => {
  const { assets } = useAssets()
  const { providers, isLoading } = useProviders()

  // What the SWAP tab already lists on these chains: its own entry wins, with its providers and price id.
  // A token the catalog carries for the private rail alone is not one of them. Its entry stays on the
  // PRIVATE tab, with the decimals that rail counts in (not always the chain's), and the list's row is
  // what SWAP offers: the chain's own decimals, quoted by contract like any other unlisted token.
  const listed = useMemo(() => {
    if (!assets) return undefined
    const keys = new Set<string>()
    for (const asset of assets) {
      const chain = extraTokenChain(asset.chain)
      if (chain && asset.address && isAssetInMode(asset, false)) keys.add(extraTokenKey(chain, asset.address))
    }
    return keys
  }, [assets])

  const providersOf = useCallback((chain: ExtraTokenChain) => openProvidersOf(providers, chain.chainId), [providers])

  return useMemo(() => {
    if (!listed || isLoading) return undefined

    return (chainCode: string, rows: ExtraTokenRow[]): Asset[] => {
      const chain = extraTokenChain(chainCode)
      const quotedBy = chain ? providersOf(chain) : []
      if (!chain || !quotedBy.length) return []

      const assets: Asset[] = []
      for (const [address, ticker, name, decimals, logo] of rows) {
        if (listed.has(extraTokenKey(chain, address))) continue
        assets.push({
          address,
          chain: chain.chain as Chain,
          chainId: chain.chainId,
          decimals,
          identifier: extraTokenIdentifier(chain, ticker, address),
          logoURI: logo ?? undefined,
          name: name || undefined,
          providers: quotedBy,
          ticker,
          unlisted: true
        })
      }
      return assets
    }
  }, [listed, isLoading, providersOf])
}

// One chain's unlisted tokens, fetched when the picker opens that chain. No chain, or one with no
// extra list, asks for nothing.
export const useChainExtraAssets = (chain?: string): { assets: Asset[]; isLoading: boolean } => {
  const build = useExtraAssetBuilder()
  const code = extraTokenChain(chain)?.chain

  const { data, isLoading } = useQuery({
    queryKey: ['extra-tokens', code],
    queryFn: ({ signal }) => getJson<ExtraTokenList>(`/api/tokens/${code}`, signal),
    enabled: !!code,
    // An empty list is the server riding out an upstream outage, not a chain without tokens: it is
    // asked for again the next time the picker opens the chain, rather than kept for half an hour.
    staleTime: query => (query.state.data?.tokens.length ? LIST_STALE_MS : 0),
    refetchOnWindowFocus: false,
    retry: 1
  })

  const assets = useMemo(() => (code && data && build ? build(code, data.tokens) : []), [code, data, build])

  return { assets, isLoading: !!code && (isLoading || !build) }
}

// Unlisted tokens on any chain matching a ticker, a name or a whole contract address. The caller
// debounces: every distinct query is a request.
export const useExtraAssetSearch = (query: string, enabled = true): { assets: Asset[]; isLoading: boolean } => {
  const build = useExtraAssetBuilder()
  const term = query.trim()
  const active = enabled && term.length >= EXTRA_TOKEN_SEARCH_MIN

  const { data, isLoading } = useQuery({
    queryKey: ['extra-token-search', term],
    queryFn: ({ signal }) => fetchSearch(term, signal),
    enabled: active,
    // The last answer stays up while the next letter is asked about, instead of the list emptying.
    placeholderData: keepPreviousData,
    // No match may be an outage as well (see the list above), so only an answer with matches is kept.
    staleTime: query => (query.state.data?.length ? SEARCH_STALE_MS : 0),
    refetchOnWindowFocus: false,
    retry: false
  })

  const assets = useMemo(() => (active && data && build ? data.flatMap(hit => build(hit.chain, [hit.token])) : []), [active, data, build])

  return { assets, isLoading: active && (isLoading || !build) }
}

// The unlisted tokens a set of identifiers names (`ETH.PEPE-0X...`), looked up by contract: how a
// link to one of them is resolved without loading its chain's whole list. `isLoading` holds until
// every lookup has answered, found or not.
export const useExtraAssetsByIdentifier = (identifiers: string[]): { assets: Asset[]; isLoading: boolean } => {
  const build = useExtraAssetBuilder()

  const lookups = useMemo(() => {
    const seen = new Map<string, string>()
    for (const identifier of identifiers) {
      const dot = identifier.indexOf('.')
      const dash = identifier.lastIndexOf('-')
      if (dot < 1 || dash < dot || !extraTokenChain(identifier.slice(0, dot).toUpperCase())) continue
      seen.set(identifier.toLowerCase(), identifier.slice(dash + 1))
    }
    return Array.from(seen, ([identifier, address]) => ({ identifier, address }))
  }, [identifiers])

  const results = useQueries({
    queries: lookups.map(({ address }) => ({
      // An address is matched whole and in either case, so the search answers with that token alone.
      queryKey: ['extra-token-search', address],
      queryFn: ({ signal }: { signal?: AbortSignal }) => fetchSearch(address, signal),
      staleTime: SEARCH_STALE_MS,
      refetchOnWindowFocus: false,
      // The link's pair waits on this answer, and a miss reads as "no such token": worth a second try.
      retry: 2
    }))
  })

  const pending = results.some(result => result.isLoading)
  // `results` is a new array each render; this changes only when an answer does.
  const answered = results.map(result => result.dataUpdatedAt).join(',')

  const assets = useMemo(() => {
    if (!build || pending) return []
    const wanted = new Set(lookups.map(lookup => lookup.identifier))
    return results
      .flatMap(result => (result.data ?? []).flatMap(hit => build(hit.chain, [hit.token])))
      .filter(asset => wanted.has(asset.identifier.toLowerCase()))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [build, pending, lookups, answered])

  return { assets, isLoading: lookups.length > 0 && (pending || !build) }
}
