import type { NextConfig } from 'next'
import createNextIntlPlugin from 'next-intl/plugin'
import { SUBDOMAIN_ROUTES } from '@/config'

const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')
const discoveryLinks = [
  '</.well-known/ard.json>; rel="ard"; type="application/json"',
  '</.well-known/mcp/server-card.json>; rel="mcp-server-card"; type="application/json"',
  '</.well-known/api-catalog>; rel="api-catalog"; type="application/linkset+json"',
  '</openapi.json>; rel="service-desc"; type="application/vnd.oai.openapi+json"',
  '</auth.md>; rel="service-doc"; type="text/markdown"',
  '</llms.txt>; rel="alternate"; type="text/markdown"',
  '</.well-known/agent-skills/index.json>; rel="describedby"; type="application/json"'
].join(', ')

const nextConfig: NextConfig = {
  output: 'standalone',
  async headers() {
    return [
      {
        source: '/',
        headers: [
          {
            key: 'Link',
            value: discoveryLinks
          }
        ]
      },
      {
        source: '/:path*',
        headers: [
          {
            key: 'Content-Signal',
            value: 'search=yes, ai-input=yes, ai-train=yes'
          }
        ]
      }
    ]
  },
  // Predictable aliases for the developer resources, so a name-based guess
  // ("/docs", "/api-docs") lands on the documentation instead of a 404.
  async redirects() {
    return [
      { source: '/docs', destination: '/developers', permanent: false },
      { source: '/api-docs', destination: '/developers/api', permanent: false },
      { source: '/documentation', destination: '/developers', permanent: false },
      { source: '/developer', destination: '/developers', permanent: false },
      { source: '/sdk', destination: '/developers/sdks', permanent: false },
      { source: '/sdks', destination: '/developers/sdks', permanent: false },
      { source: '/quickstart', destination: '/developers/quickstart', permanent: false }
    ]
  },
  async rewrites() {
    return {
      beforeFiles: SUBDOMAIN_ROUTES.flatMap(({ host, path, tabs }) => {
        const has = [{ type: 'host' as const, value: host }]
        const root = { source: '/', has, destination: path }
        // bond.thorchain.org/unbond -> /bond/unbond
        return tabs ? [root, { source: `/:tab(${tabs.join('|')})`, has, destination: `${path}/:tab` }] : [root]
      }),
      afterFiles: [],
      fallback: []
    }
  }
}

export default withNextIntl(nextConfig)
