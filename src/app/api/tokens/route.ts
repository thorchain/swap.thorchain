import { NextRequest, NextResponse } from 'next/server'
import { apiError, methodNotAllowed } from '@/lib/api-error'
import { EXTRA_TOKEN_SEARCH_MIN } from '@/lib/extra-tokens'
import { rateLimit } from '@/lib/rate-limit'
import { searchTokenLists } from '@/lib/token-lists'

// Search across every chain's extra tokens (src/lib/extra-tokens.ts) by ticker, name or contract:
// what the coin picker asks on "All Chains", and how a link naming one of these tokens is resolved.
// Answered from the lists already in memory, so the limit only has to stop a loop, not a person typing.
const LIMIT_PER_10_MIN = 600
const MAX_QUERY = 64
const MAX_AGE_S = 5 * 60

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const query = (req.nextUrl.searchParams.get('q') ?? '').trim()
  if (query.length < EXTRA_TOKEN_SEARCH_MIN || query.length > MAX_QUERY) {
    return apiError(400, 'invalid_query', 'Invalid search query', `Pass ?q= with ${EXTRA_TOKEN_SEARCH_MIN} to ${MAX_QUERY} characters.`)
  }

  const retryAfter = rateLimit(req, 'tokens', LIMIT_PER_10_MIN)
  if (retryAfter !== null) {
    return apiError(429, 'rate_limited', 'Too many requests', `Retry after ${retryAfter} seconds.`, { 'Retry-After': String(retryAfter) })
  }

  const results = await searchTokenLists(query)
  return NextResponse.json({ results }, { headers: { 'cache-control': results.length ? `public, max-age=${MAX_AGE_S}` : 'no-store' } })
}

const notAllowed = methodNotAllowed(['GET'])
export { notAllowed as POST, notAllowed as PUT, notAllowed as PATCH, notAllowed as DELETE }
