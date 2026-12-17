import { NextRequest, NextResponse } from 'next/server'
import { apiError, methodNotAllowed } from '@/lib/api-error'
import { extraTokenChain, ExtraTokenList } from '@/lib/extra-tokens'
import { rateLimit } from '@/lib/rate-limit'
import { getTokenLists } from '@/lib/token-lists'

// One chain's tokens beyond the aggregator's catalog (src/lib/extra-tokens.ts), for the coin picker.
// The list is the same for every caller and changes slowly, so the browser and the edge keep it.
const MAX_AGE_S = 30 * 60
// A browser keeps each list for half an hour, so a person opens a few of these in the limiter's ten
// minutes; a list is hundreds of KB, and a loop asking for it again and again is what this stops.
const LIMIT_PER_10_MIN = 120

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest, { params }: { params: Promise<{ chain: string }> }) {
  const chain = extraTokenChain((await params).chain.toUpperCase())
  if (!chain) {
    return apiError(404, 'unknown_chain', 'No token list for this chain', 'Extra token lists exist for ETH, BSC, BASE, ARB, POL, OP, AVAX and SOL.')
  }

  const retryAfter = rateLimit(req, 'token-list', LIMIT_PER_10_MIN)
  if (retryAfter !== null) {
    return apiError(429, 'rate_limited', 'Too many requests', `Retry after ${retryAfter} seconds.`, { 'Retry-After': String(retryAfter) })
  }

  const tokens = (await getTokenLists())[chain.chain] ?? []
  const body: ExtraTokenList = { chain: chain.chain, tokens }

  // An empty list is an upstream outage being ridden out: not something to keep for half an hour.
  return NextResponse.json(body, { headers: { 'cache-control': tokens.length ? `public, max-age=${MAX_AGE_S}` : 'no-store' } })
}

const notAllowed = methodNotAllowed(['GET'])
export { notAllowed as POST, notAllowed as PUT, notAllowed as PATCH, notAllowed as DELETE }
