import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { Footer } from '@/components/footer/footer'
import { GlobalDialog } from '@/components/global-dialog'
import { Header } from '@/components/header/header'
import { SendMemoBond } from '@/components/send-memo/send-memo-bond'
import { BOND_HOST, BOND_PATH_TABS } from '@/config'
import { buildPageMetadata } from '@/lib/page-metadata'

const pageMetadata = buildPageMetadata({
  title: 'Bond RUNE to a Node | THORChain',
  description: 'Bond RUNE to a THORChain node. Connect your wallet to add, top up, withdraw, and manage your bond position on-chain.'
})

type Props = { params: Promise<{ tab?: string[] }> }

// The tabs share one title, so each names its own URL
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const segment = (await params).tab?.[0]
  const tab = BOND_PATH_TABS.find(key => key === segment)
  return { ...pageMetadata, alternates: { canonical: `https://${BOND_HOST}/${tab ?? ''}` } }
}

// /bond is the Bond tab; /bond/<tab> links straight to another one (bond.thorchain.org/<tab> on the subdomain)
export default async function BondPage({ params }: Props) {
  const { tab: segments = [] } = await params
  const initialTab = BOND_PATH_TABS.find(key => key === segments[0])
  if (segments.length > 1 || (segments.length === 1 && !initialTab)) notFound()

  return (
    <main className="min-h-screen">
      <Header />
      <div className="container mx-auto max-w-xl px-4 py-12">
        <Suspense>
          <SendMemoBond initialTab={initialTab} />
        </Suspense>
      </div>
      <GlobalDialog />
      <Footer />
    </main>
  )
}
