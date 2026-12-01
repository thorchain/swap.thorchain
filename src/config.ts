import { ProviderName } from '@tcswap/helpers'

export const AppConfig = {
  id: 'thorchain',
  appName: 'THORChain Swap',
  title: 'THORChain | Decentralized Cross Chain Crypto Exchange',
  description:
    'Swap BTC, ETH, XMR, ZEC & other cryptocurrencies without opening an account. Use any self custody wallet. No KYC. No centralized exchanges. No bridges.',
  baseUrl: 'https://swap.thorchain.org',
  providers: [ProviderName.THORCHAIN, ProviderName.MAYACHAIN],
  // The PRIVATE tab quotes this provider alone; its assets are listed only there.
  privateProvider: ProviderName.HOUDINI,
  favicon: '/favicon.ico',
  logo: '/logo.svg',
  logoLink: 'https://www.thorchain.org',
  gtag: 'G-VZ0FQ1WC7G',
  pixelId: 'qki4a',
  pixelEvent: 'tw-qki4a-qop3i',
  affiliateLink: 'https://affiliate.thorchain.org',
  telegramLink: 'https://t.me/thorchain_org',
  privacyPolicyLink: 'https://www.thorchain.org/privacy-policy',
  tosLink: 'https://www.thorchain.org/terms-of-use',
  supportEmail: 'contact@thorchain.org'
}

export const PRIMARY_HOST = 'swap.thorchain.org'

// Bond is the page itself; every other tab has its own URL: bond.thorchain.org/unbond, or /bond/unbond off the subdomain
export const BOND_PATH_TABS = ['unbond', 'rebond', 'yield', 'track'] as const
export const BOND_TABS = ['bond', ...BOND_PATH_TABS] as const
export type BondTab = (typeof BOND_TABS)[number]

export const BOND_HOST = 'bond.thorchain.org'

interface SubdomainRoute {
  path: string
  host: string
  // First path segments the subdomain serves itself, as tabs of its page
  tabs?: readonly string[]
}

export const SUBDOMAIN_ROUTES: readonly SubdomainRoute[] = [
  { path: '/tcy', host: 'tcy.thorchain.org' },
  { path: '/bond', host: BOND_HOST, tabs: BOND_PATH_TABS },
  { path: '/memo', host: 'memo.thorchain.org' },
  { path: '/pool', host: 'pool.thorchain.org' },
  { path: '/thorname', host: 'thorname.thorchain.org' },
  { path: '/affiliate', host: 'affiliate.thorchain.org' }
]
