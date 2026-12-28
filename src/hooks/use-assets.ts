import { useMemo } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Chain, getChainConfig, isGasAsset, isSecuredAssetIdentifier, ProviderName } from '@tcswap/helpers'
import { Asset } from '@/components/swap/asset'
import { getAllTokens, getOutsideTokens, getProviders, PRIVATE_PROVIDER } from '@/lib/aggregator'
import { ROBINHOOD_NATIVE_TOKEN } from '@/lib/robinhood/asset-list'
import { useIsPrivateSwap } from '@/store/private-swap-store'
import { AggregatorProvider, CatalogToken } from '@/types'

// Whose listing makes an asset selectable in the current tab: the private provider alone on PRIVATE,
// any other provider the aggregator names on SWAP/LIMIT. An asset both list appears in both.
export const isAssetInMode = (asset: Asset, isPrivateSwap: boolean): boolean => {
  const providers = asset.providers ?? []
  return isPrivateSwap ? providers.includes(PRIVATE_PROVIDER) : providers.some(p => p !== PRIVATE_PROVIDER)
}

// The public providers that quote any token on a chain: the ones that publish no list of their own
// (`count: 0` - 1inch, Uniswap, LI.FI, Jupiter). One that does publish a list quotes that list.
export const openProvidersOf = (providers: AggregatorProvider[], chainId: string): ProviderName[] =>
  providers
    .filter(p => p.privacy !== 'basic' && p.count === 0 && !p.suspended && p.supportedChainIds?.includes(chainId))
    .map(p => p.provider as ProviderName)

// What a ticker cannot hold: it becomes part of the identifier the SDK parses (`/` reads as a
// synth, `~` as a trade asset) and of the page's address (`/` splits the path, `?` and `#` end it,
// a stray `%` cannot be decoded).
const UNSAFE_TICKER_CHARS = ['/', '\\', '~', '?', '#', '%']

// A token from outside the catalog that cannot be offered: its ticker would break its identifier,
// or is the chain's own coin's (a token called SOL on Solana). The second kind shows in the picker
// as the coin itself, and the balance code would take it for the gas asset. A ticker that is only
// the chain's code is a token like any other (OP on Optimism, ROBINHOOD on Robinhood Chain); UNI on
// Unichain is still left out, because the SDK takes UNI for that chain's gas asset.
const isUnsafeOutsideToken = (chain: Chain, ticker: string) =>
  UNSAFE_TICKER_CHARS.some(char => ticker.includes(char)) || isGasAsset({ chain, symbol: ticker.toUpperCase() })

// The gas asset spelled as a contract, lower-cased. The catalog has a few such rows, for the private
// rail alone, and they are not a second token to anyone else: the aggregator reads wrapped SOL's mint
// as native SOL (a "WSOL" row would show one balance and spend another), and Polygon's 0x...1010 is
// POL itself behind a contract with no allowance, so a sale of it would wait on an approval that
// cannot be given.
const GAS_ASSET_ADDRESSES = new Set([
  '0x0000000000000000000000000000000000000000',
  '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',
  '0x0000000000000000000000000000000000001010',
  '11111111111111111111111111111111',
  'so11111111111111111111111111111111111111112'
])

// A token row as an asset, or nothing for one the app cannot handle.
const toAsset = (token: CatalogToken, unlisted?: boolean): Asset | undefined => {
  const chain = token.chain as Chain

  if (!token.providers.length) return undefined
  // A chain the SDK does not know cannot be shown, validated or paid from.
  if (!chain || !getChainConfig(chain).chain) return undefined
  if (chain === Chain.Radix || chain === Chain.Kujira) return undefined
  if (unlisted && isUnsafeOutsideToken(chain, token.ticker)) return undefined

  const isSecured = isSecuredAssetIdentifier(token.identifier)
  const isTrade = !isSecured && token.identifier.includes('~')
  const isBase58 = chain === Chain.Tron || chain === Chain.Solana

  // The SDK reads the contract, and from it the decimals, out of `CHAIN.TICKER-ADDRESS`.
  // - A token outside the catalog is named by its contract alone (`ETH.0X...`, `SOL.<mint>`), which
  //   the SDK takes for a ticker: its identifier is built here, a hex contract upper-cased as the
  //   catalog spells one.
  // - The catalog upper-cases TRON and Solana addresses as well (TRON.USDT-TR7NHQJEKQ...), but base58
  //   is case-sensitive: tronWeb rejects them as invalid, and the SDK finds no Solana token for an
  //   upper-cased mint (so falls back to 9 decimals) and the toolbox's PublicKey throws "Non-base58
  //   character" on its O and I, or decodes a mint without them to another key. Those are rebuilt
  //   from the address too.
  let identifier = token.identifier
  if (token.address && isBase58) identifier = `${chain}.${token.ticker}-${token.address}`
  else if (token.address && unlisted) identifier = `${chain}.${token.ticker.toUpperCase()}-${token.address.toUpperCase()}`

  return {
    address: token.address ?? undefined,
    chain,
    chainId: token.chainId,
    coingeckoId: token.coingeckoId ?? undefined,
    decimals: token.decimals,
    identifier,
    isSecuredAsset: isSecured || undefined,
    isTradeAsset: isTrade || undefined,
    logoURI: token.logoURI ?? undefined,
    name: token.name ?? undefined,
    providers: token.providers,
    shortCode: token.shortCode ?? undefined,
    ticker: token.ticker,
    unlisted,
    unverified: (unlisted && token.source !== 'lifi') || undefined
  }
}

// The catalog: what the page loads with. `geckoMap`: an asset's identifier (lower-cased) to its
// CoinGecko id, for pricing (useRates).
export const useAssets = (): { assets?: Asset[]; geckoMap?: Record<string, string>; isLoading: boolean } => {
  const queryClient = useQueryClient()

  const { data, isLoading } = useQuery({
    queryKey: ['assets'],
    queryFn: async () => {
      // One list for every tab: each token names the providers that list it. The provider list is
      // fetched with it, into the cache `useProviders` reads, so no quote can be asked for before it
      // is in: the form has no assets to quote until this resolves.
      const [catalogTokens, providerList] = await Promise.all([
        getAllTokens(),
        queryClient.fetchQuery({ queryKey: ['providers'], queryFn: getProviders, staleTime: Infinity })
      ])

      // Robinhood Chain's gas asset is quoted but listed nowhere (src/lib/robinhood/asset-list.ts).
      const tokens: CatalogToken[] = [...catalogTokens, { ...ROBINHOOD_NATIVE_TOKEN, providers: [] }]

      const assets = new Map<string, Asset>()
      // A plain object: query data keeps its reference across refetches only for plain objects and arrays.
      const geckoMap: Record<string, string> = {}

      for (const token of tokens) {
        // The providers without a list take any token on their chains, a listed one included. The
        // full list names them on every row (`useOutsideAssets`); the catalog leaves them out, so
        // they are added here, and a token has the same providers whichever list it is read from.
        // Not to the gas asset spelled as a contract: that row stays with whoever lists it.
        const isGasContract = !!token.address && GAS_ASSET_ADDRESSES.has(token.address.toLowerCase())
        const open = isGasContract ? [] : openProvidersOf(providerList, token.chainId).filter(provider => !token.providers.includes(provider))
        const asset = toAsset({ ...token, providers: [...token.providers, ...open] })
        if (!asset) continue
        if (open.length) asset.listedBy = token.providers

        assets.set(`${token.chain}-${token.identifier}`.toLowerCase(), asset)
        if (token.coingeckoId) geckoMap[asset.identifier.toLowerCase()] = token.coingeckoId
      }

      return { assets: Array.from(assets.values()), geckoMap }
    },
    refetchOnMount: false,
    refetchOnWindowFocus: false
  })

  return {
    assets: data?.assets,
    geckoMap: data?.geckoMap,
    isLoading
  }
}

// What one token is known by whatever it is called: hex addresses differ only in checksum case.
export const contractKey = (chain: string, address: string) => `${chain}:${address.startsWith('0x') ? address.toLowerCase() : address}`

const NO_ASSETS: Asset[] = []
const NO_CONTRACTS = new Map<string, Asset>()

// The tokens outside the catalog: everything else the aggregator can quote, tens of thousands of
// them, flagged `unlisted`. Far too many to load with the page, so they are fetched the first time
// something asks (`enabled`): the picker opening, a link that names one, a wallet that holds one.
// From then on they stay in memory for the visit, and every reader searches the same list.
// `byContract` finds one by `contractKey`.
export const useOutsideAssets = (enabled: boolean): { assets: Asset[]; byContract: Map<string, Asset>; isLoading: boolean } => {
  const queryClient = useQueryClient()

  const { data, isLoading } = useQuery({
    queryKey: ['outside-assets'],
    queryFn: async ({ signal }) => {
      const [tokens, providerList] = await Promise.all([
        getOutsideTokens(signal),
        queryClient.fetchQuery({ queryKey: ['providers'], queryFn: getProviders, staleTime: Infinity })
      ])

      // The list names a suspended provider all the same. A token only such providers serve is left out.
      const suspended = new Set(providerList.filter(provider => provider.suspended).map(provider => provider.provider))

      const assets: Asset[] = []
      const byContract = new Map<string, Asset>()

      for (const token of tokens) {
        const asset = toAsset({ ...token, providers: token.providers.filter(provider => !suspended.has(provider)) }, true)
        if (!asset?.address) continue
        assets.push(asset)
        byContract.set(contractKey(asset.chain, asset.address), asset)
      }

      return { assets, byContract }
    },
    enabled,
    staleTime: Infinity,
    gcTime: Infinity,
    refetchOnWindowFocus: false,
    retry: 1
  })

  return { assets: data?.assets ?? NO_ASSETS, byContract: data?.byContract ?? NO_CONTRACTS, isLoading }
}

// The assets selectable in the current tab (see isAssetInMode).
export const useModeAssets = (): { assets?: Asset[]; isLoading: boolean } => {
  const { assets, isLoading } = useAssets()
  const isPrivateSwap = useIsPrivateSwap()

  const modeAssets = useMemo(() => assets?.filter(asset => isAssetInMode(asset, isPrivateSwap)), [assets, isPrivateSwap])

  return { assets: modeAssets, isLoading }
}
