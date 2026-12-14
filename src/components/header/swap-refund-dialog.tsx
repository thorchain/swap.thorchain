'use client'

import { ReactNode } from 'react'
import { ChevronRight, MessageSquareText } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslations } from 'next-intl'
import { Credenza, CredenzaContent, CredenzaDescription, CredenzaHeader, CredenzaTitle } from '@/components/ui/credenza'
import { ScrollArea } from '@/components/ui/scroll-area'
import { CopyButton } from '@/components/button-copy'
import { Icon } from '@/components/icons'
import { ThemeButton } from '@/components/theme-button'
import { useProviders } from '@/hooks/use-providers'
import { buildRefundRequest, ContactLink, contactLinks } from '@/lib/refund-request'
import { providerLabel } from '@/lib/swap-helpers'
import { truncate } from '@/lib/utils'
import { SwapTransaction } from '@/store/transaction-store'

interface SwapRefundDialogProps {
  transaction: SwapTransaction
  isOpen: boolean
  onOpenChange: (isOpen: boolean) => void
}

// A swap its provider holds (`action_required`): the details the provider's support asks for and the
// ways to reach it. The user settles it with the provider; the history follows once they have.
export const SwapRefundDialog = ({ transaction, isOpen, onOpenChange }: SwapRefundDialogProps) => {
  const t = useTranslations('tx')
  const { providers, getProvider } = useProviders()

  const provider = providerLabel(transaction.provider)
  const request = buildRefundRequest(transaction)
  const links = contactLinks(getProvider(transaction.provider)?.contacts, request)

  // The clipboard can be refused (no permission, an insecure page): say so rather than leave the
  // user at the provider's chat with nothing to paste.
  const copyDetails = async (message: string) => {
    try {
      await navigator.clipboard.writeText(request.body)
      toast.success(message)
    } catch {
      toast.error(t('refund.copyFailed'))
    }
  }

  return (
    <Credenza open={isOpen} onOpenChange={onOpenChange}>
      <CredenzaContent className="flex h-auto max-h-5/6 flex-col md:max-w-xl">
        <CredenzaHeader>
          <CredenzaTitle>{t('requestRefund')}</CredenzaTitle>
          <CredenzaDescription>{t('refund.description')}</CredenzaDescription>
        </CredenzaHeader>

        <ScrollArea className="flex min-h-0 flex-1 px-4 md:px-8" classNameViewport="flex-1 h-auto">
          <div className="flex flex-col gap-3 pb-4">
            <div className="space-y-4 rounded-xl border p-4 text-sm">
              <Detail label={t('refund.provider')}>{provider}</Detail>
              <Detail label={t('refund.swapId')} copy={request.swapId}>
                {truncate(request.swapId)}
              </Detail>
              <Detail label={t('refund.amount')}>{request.amount}</Detail>
              {request.refundAddress && (
                <Detail label={t('refund.refundAddress')} copy={request.refundAddress}>
                  {truncate(request.refundAddress)}
                </Detail>
              )}
            </div>

            {links.length > 0 ? (
              <div className="divide-y rounded-xl border">
                {links.map(link => (
                  <Contact
                    key={link.key}
                    link={link}
                    label={contactLabel(link, t)}
                    // Copied for an email too: its draft carries the request, but webmail opens no draft.
                    onOpen={() => copyDetails(t('refund.pasteDetails'))}
                  />
                ))}
              </div>
            ) : (
              // Only once the provider list is in: while it loads, or if it failed, "none published" would be a guess.
              providers.length > 0 && <div className="text-txt-label-small rounded-xl border p-4 text-sm">{t('refund.noContacts', { provider })}</div>
            )}
          </div>
        </ScrollArea>

        <div className="px-4 pt-3 pb-4 md:px-8 md:pb-8">
          <ThemeButton className="w-full" onClick={() => copyDetails(t('refund.detailsCopied'))}>
            {t('refund.copyDetails')}
          </ThemeButton>
        </div>
      </CredenzaContent>
    </Credenza>
  )
}

const contactLabel = (link: ContactLink, t: ReturnType<typeof useTranslations>) => {
  if (link.kind === 'telegram') return 'Telegram'
  if (link.kind === 'twitter') return 'X'
  if (link.kind === 'email') return t('refund.email')
  if (link.kind === 'website') return t('refund.website')
  return link.key.charAt(0).toUpperCase() + link.key.slice(1)
}

function Detail({ label, copy, children }: { label: string; copy?: string; children: ReactNode }) {
  return (
    <div className="text-txt-label-small flex items-center justify-between gap-4">
      <span>{label}</span>
      <div className="flex min-w-0 items-center gap-2">
        <span className="text-txt-high-contrast truncate font-semibold">{children}</span>
        {copy && <CopyButton text={copy} />}
      </div>
    </div>
  )
}

function Contact({ link, label, onOpen }: { link: ContactLink; label: string; onOpen: () => void }) {
  const icon =
    link.kind === 'telegram' ? (
      <Icon name="telegram" className="size-6" />
    ) : link.kind === 'twitter' ? (
      <Icon name="x" className="size-5" />
    ) : link.kind === 'email' ? (
      <Icon name="email" className="size-6" />
    ) : link.kind === 'website' ? (
      <Icon name="globe" className="size-6" />
    ) : (
      <MessageSquareText className="size-6" />
    )

  const content = (
    <>
      <span className="text-green-contrast flex size-6 shrink-0 items-center justify-center">{icon}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-txt-high-contrast text-sm font-semibold">{label}</span>
        <span className="text-txt-label-small truncate text-xs">{link.value}</span>
      </span>
    </>
  )

  // A value this app will not link to (not an address, a handle or an https link) is only shown.
  if (!link.href) {
    return (
      <div className="flex items-center gap-3 p-4">
        {content}
        <CopyButton text={link.value} />
      </div>
    )
  }

  return (
    <a
      href={link.href}
      // A mail draft opens in the mail client: a new tab would only be left empty.
      target={link.kind === 'email' ? undefined : '_blank'}
      rel="noopener noreferrer"
      onClick={onOpen}
      className="hover:bg-sub-container-modal/50 flex items-center gap-3 p-4 transition-colors first:rounded-t-xl last:rounded-b-xl"
    >
      {content}
      <ChevronRight className="text-txt-label-small size-5 shrink-0" />
    </a>
  )
}
