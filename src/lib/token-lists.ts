import { EXTRA_TOKEN_CHAINS, ExtraTokenChain, extraTokenKey, ExtraTokenRow, isGasAssetAddress } from '@/lib/extra-tokens'

/**
 * Server side of `src/lib/extra-tokens.ts`: LI.FI's token list, cut down to what the picker shows.
 *
 * Fetched here rather than in the browser so that it can be filtered before it ships (LI.FI lists
 * what it has seen, and flags part of it), so that one upstream request serves every visitor, and so
 * that an outage upstream leaves the last good list in place instead of an empty picker.
 */

const LIFI_TOKENS = 'https://li.quest/v1/tokens'
const COINGECKO_TOKENS = (platform: string) => `https://tokens.coingecko.com/${platform}/all.json`

// The lists change by a handful of tokens a day.
const TTL_MS = 60 * 60 * 1000
// A failed refresh is not retried on every request.
const RETRY_MS = 60 * 1000
// The answer is 8 MB and normally a second away; one that stalls is dropped and asked for once more.
const UPSTREAM_TIMEOUT_MS = 15_000
// The lists wait for the logos, so a slow logo source is given up on early.
const LOGO_TIMEOUT_MS = 8_000

// A ticker becomes part of an identifier (`ETH.<TICKER>-<address>`) and of a URL: one with a
// separator in it would not read back as the asset it names.
const TICKER = /^[A-Za-z0-9$_+.]{1,20}$/
const EVM_ADDRESS = /^0x[0-9a-fA-F]{40}$/
const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

interface LifiToken {
  address?: string
  symbol?: string
  name?: string
  decimals?: number
  logoURI?: string
  verificationStatus?: string
}

type Lists = Record<string, ExtraTokenRow[]>

// Kept on `globalThis`, not in module scope: the two routes that read it can each be bundled with
// a copy of this module, and two copies would be two caches and two refreshes.
const state = ((globalThis as { __tokenLists?: State }).__tokenLists ??= { cached: null, failedAt: 0, inflight: null })

interface State {
  cached: { at: number; lists: Lists } | null
  failedAt: number
  inflight: Promise<Lists> | null
}

const fetchJson = async (url: string, timeoutMs = UPSTREAM_TIMEOUT_MS): Promise<any> => {
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) throw new Error(`${url} answered ${res.status}`)
  return res.json()
}

// CoinGecko's logos by token, for the half of LI.FI's list that has none. Worth nothing more than
// that: a list that fails to load costs some icons.
const fetchLogos = async (chain: ExtraTokenChain): Promise<Map<string, string>> => {
  const logos = new Map<string, string>()
  try {
    const list = await fetchJson(COINGECKO_TOKENS(chain.coingecko), LOGO_TIMEOUT_MS)
    for (const token of list?.tokens ?? []) {
      if (typeof token?.address === 'string' && typeof token?.logoURI === 'string') logos.set(extraTokenKey(chain, token.address), token.logoURI)
    }
  } catch {
    // Icons only.
  }
  return logos
}

// A logo is a URL the token's creator chose, loaded by every browser that shows the row: only an
// https one, which is also the only kind the page can load.
const safeLogo = (url?: string): string | undefined => {
  const trimmed = typeof url === 'string' ? url.trim() : ''
  return trimmed.startsWith('https://') ? trimmed : undefined
}

const toRow = (chain: ExtraTokenChain, token: LifiToken, logos: Map<string, string>): ExtraTokenRow | null => {
  const { address, symbol, decimals } = token
  // "verified" is LI.FI's own screening; the rest is unreviewed or flagged as a scam.
  if (token.verificationStatus !== 'verified') return null
  if (!address || !symbol || !Number.isInteger(decimals) || decimals! < 0 || decimals! > 36) return null
  if (!TICKER.test(symbol)) return null
  if (!(chain.caseSensitive ? SOLANA_ADDRESS : EVM_ADDRESS).test(address) || isGasAssetAddress(address)) return null

  const name = typeof token.name === 'string' ? token.name.trim().slice(0, 60) : ''
  return [address, symbol, name, decimals!, safeLogo(token.logoURI) ?? safeLogo(logos.get(extraTokenKey(chain, address))) ?? null]
}

const load = async (): Promise<Lists> => {
  const chainIds = EXTRA_TOKEN_CHAINS.map(c => c.lifiId).join(',')
  const lifiUrl = `${LIFI_TOKENS}?chains=${chainIds}&chainTypes=EVM,SVM`
  const [lifi, ...logos] = await Promise.all([fetchJson(lifiUrl).catch(() => fetchJson(lifiUrl)), ...EXTRA_TOKEN_CHAINS.map(fetchLogos)])

  const lists: Lists = {}
  EXTRA_TOKEN_CHAINS.forEach((chain, index) => {
    const seen = new Set<string>()
    const rows: ExtraTokenRow[] = []
    for (const token of (lifi?.tokens?.[chain.lifiId] ?? []) as LifiToken[]) {
      const row = toRow(chain, token, logos[index])
      if (!row) continue
      const key = extraTokenKey(chain, row[0])
      if (seen.has(key)) continue
      seen.add(key)
      rows.push(row)
    }
    lists[chain.chain] = rows
  })

  // An answer with nothing in it is an upstream fault, not the news that every token is gone.
  if (!Object.values(lists).some(rows => rows.length)) throw new Error('LI.FI returned no tokens')
  return lists
}

/**
 * Every chain's list, from memory when it is fresh. The standalone build runs as a single instance,
 * so one copy in the process is one copy for the site.
 *
 * A refresh that fails keeps serving the list it could not replace; with none yet, the callers get
 * empty lists and the picker falls back to the catalog alone.
 */
export const getTokenLists = async (): Promise<Lists> => {
  const now = Date.now()
  if (state.cached && now - state.cached.at < TTL_MS) return state.cached.lists
  if (now - state.failedAt < RETRY_MS) return state.cached?.lists ?? {}

  state.inflight ??= load()
    .then(lists => {
      state.cached = { at: Date.now(), lists }
      return lists
    })
    .catch(error => {
      console.warn('Token lists unavailable:', error instanceof Error ? error.message : error)
      state.failedAt = Date.now()
      return state.cached?.lists ?? {}
    })
    .finally(() => {
      state.inflight = null
    })

  // Readers are not kept waiting on a refresh once there is a list to show them.
  return state.cached?.lists ?? state.inflight
}

export interface TokenSearchHit {
  chain: string
  token: ExtraTokenRow
}

// Wider than the picker needs: the catalog's own tokens are among the matches, and the reader drops those.
const SEARCH_LIMIT = 120

// How well a token answers a query; lower is better, undefined is no match. A whole address is the
// one unambiguous way to name a token, so it is matched exactly and never as a fragment.
const rank = (chain: ExtraTokenChain, [address, ticker, name]: ExtraTokenRow, query: string, lower: string): number | undefined => {
  if (chain.caseSensitive ? address === query : address.toLowerCase() === lower) return 0

  const symbol = ticker.toLowerCase()
  if (symbol === lower) return 1
  if (symbol.startsWith(lower)) return 2
  if (symbol.includes(lower)) return 3

  const title = name.toLowerCase()
  if (title.startsWith(lower)) return 4
  if (title.includes(lower)) return 5
}

export const searchTokenLists = async (query: string): Promise<TokenSearchHit[]> => {
  const lists = await getTokenLists()
  const lower = query.toLowerCase()
  const hits: { rank: number; hit: TokenSearchHit }[] = []

  for (const chain of EXTRA_TOKEN_CHAINS) {
    for (const token of lists[chain.chain] ?? []) {
      const score = rank(chain, token, query, lower)
      if (score !== undefined) hits.push({ rank: score, hit: { chain: chain.chain, token } })
    }
  }

  return hits
    .sort((a, b) => a.rank - b.rank || a.hit.token[1].localeCompare(b.hit.token[1]))
    .slice(0, SEARCH_LIMIT)
    .map(({ hit }) => hit)
}
