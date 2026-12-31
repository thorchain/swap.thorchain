'use client'

import { Fragment, useEffect, useMemo, useState } from 'react'
import { assetFromString, Chain, ChainId, ChainIdToChain, getExplorerTxUrl, USwapNumber } from '@tcswap/core'
import { ProviderName } from '@tcswap/helpers'
import { format, formatDuration, intervalToDuration, isSameDay, isToday, isYesterday } from 'date-fns'
import { CircleAlert, CircleCheck, ClockFading, SendHorizontal, Undo2, X } from 'lucide-react'
import { toast } from 'sonner'
import { useTranslations } from 'next-intl'
import { Credenza, CredenzaContent, CredenzaHeader, CredenzaTitle } from '@/components/ui/credenza'
import { ScrollArea } from '@/components/ui/scroll-area'
import { AssetIcon } from '@/components/asset-icon'
import { CopyButton } from '@/components/button-copy'
import { chainLabel } from '@/components/connect-wallet/config'
import { DecimalText } from '@/components/decimal/decimal-text'
import { useDialog } from '@/components/global-dialog'
import { SwapRefundDialog } from '@/components/header/swap-refund-dialog'
import { Icon } from '@/components/icons'
import { InstantSwapChannelDialog } from '@/components/swap/instant-swap-channel-dialog'
import { DepositChannel } from '@/components/swap/instant-swap-dialog'
import { SwapLimitCancel } from '@/components/swap/swap-limit-cancel'
import { GenericButton } from '@/components/generic-button'
import { ThemeButton } from '@/components/theme-button'
import { preferRate, useRates } from '@/hooks/use-rates'
import { useSyncTransactions } from '@/hooks/use-sync-transactions'
import { useAccounts, useSelectAccount } from '@/hooks/use-wallets'
import { formatExpiration, isHoudiniProvider } from '@/lib/swap-helpers'
import { cn, toCurrencyFixed, truncate } from '@/lib/utils'
import { hasDepositArrived, isDepositChannel, isTxPending, Transaction, useTransactions } from '@/store/transaction-store'

interface HistoryDialogProps {
  isOpen: boolean
  onOpenChange: (open: boolean) => void
}

export const TransactionHistoryDialog = ({ isOpen, onOpenChange }: HistoryDialogProps) => {
  const transactions = useTransactions()
  const accounts = useAccounts()
  const selectAccount = useSelectAccount()
  const [expandTx, setExpandTx] = useState<string | null>(null)
  const { openDialog } = useDialog()
  const t = useTranslations('tx')

  const identifiers = useMemo(() => transactions.flatMap(t => [t.assetFrom.identifier, t.assetTo.identifier]), [transactions])

  const { rates } = useRates(identifiers)

  useSyncTransactions()

  let lastDate: Date | null = null

  const now = new Date()
  const formatDate = (date: Date): string => {
    if (isToday(date)) {
      return t('today')
    }
    if (isYesterday(date)) {
      return t('yesterday')
    }
    return format(date, 'd MMMM')
  }

  // Only the wallet that placed an order can take it off the book, so the actions follow that
  // account - not the globally selected one, which `useResolveSource` keeps pinned to whatever the
  // swap form is currently selling and clears whenever that chain is not connected.
  const orderAccount = (tx: Transaction) =>
    accounts.find(a => a.network === tx.assetFrom.chain && (!tx.addressFrom || a.address.toLowerCase() === tx.addressFrom.toLowerCase()))

  const onLimitModify = (mode: 'cancel' | 'modify', tx: Transaction) => {
    const account = orderAccount(tx)

    if (!account) {
      return toast.error(t('onlyCreatorModify'))
    }

    // The cancel dialog signs with the selected account.
    selectAccount(account)

    openDialog(SwapLimitCancel, {
      mode,
      transaction: {
        assetFrom: tx.assetFrom,
        assetTo: tx.assetTo,
        amountFrom: tx.amountFrom,
        amountTo: tx.amountTo,
        addressFrom: tx.addressFrom,
        addressTo: tx.addressTo,
        hash: tx.hash,
        provider: tx.provider,
        limitPrice: tx.limitPrice,
        limitSwapMemo: tx.limitSwapMemo
      }
    })
  }

  return (
    <Credenza open={isOpen} onOpenChange={onOpenChange}>
      <CredenzaContent className="flex h-auto max-h-5/6 flex-col md:max-w-xl">
        <CredenzaHeader>
          <CredenzaTitle className="text-txt-high-contrast text-base font-semibold md:text-2xl">{t('title')}</CredenzaTitle>
        </CredenzaHeader>

        <ScrollArea className="flex min-h-0 flex-1 px-4 md:px-8" classNameViewport="flex-1 h-auto">
          <div className="pb-4">
            {transactions.map((tx, i) => {
              const txDate = new Date(tx.timestamp)
              const shouldRenderHeader = !lastDate || !isSameDay(txDate, lastDate)
              lastDate = txDate

              const details = tx.details
              const status = tx.status

              const amountFrom = new USwapNumber(tx.amountFrom)

              // A private route is priced by the rates its order was placed at: its assets can sit
              // in thin or halted pools whose USD price drifts off the market.
              const isPrivate = isHoudiniProvider(tx.provider)
              const storedRate = (rate?: string) => (rate ? new USwapNumber(rate) : undefined)
              const rateFrom = preferRate(isPrivate, rates[tx.assetFrom.identifier], storedRate(tx.usdRateFrom))
              const fiatFrom = rateFrom && rateFrom.mul(amountFrom)

              const rateTo = preferRate(isPrivate, rates[tx.assetTo.identifier], storedRate(tx.usdRateTo))

              const isExpanded = expandTx === tx.uid
              // The provider holds the funds and will not finish the swap on its own.
              const isHeld = status === 'action_required'

              const isLimitSwapPending = !!tx.limitSwapMemo && isTxPending(status)
              const isLimitSwapOpen = isLimitSwapPending && status !== 'not_started'

              // A refund beside a delivery: the swap filled in part (a streaming swap cut short) and the
              // rest of the deposit came back. The tracker reports a buy amount on a refund only then.
              const isRefunded = status === 'refunded'
              // Only with the tracker's refund leg: details stored from the older tracker carry the quote's
              // buy amount on a full refund too, and no such leg.
              const refundLeg = details?.legs?.find((leg: any) => leg.meta?.refund)
              // The newer tracker calls a partial fill 'completed' and names the cause on the refund leg. A
              // completed swap can carry a refund leg for a surplus deposit too, so only that cause counts.
              const isPartialFill =
                !!refundLeg && (status === 'completed' ? refundLeg.meta.refundReason === 'partial_fill' : isRefunded && Number(details?.toAmount) > 0)
              // The whole deposit came back, so the output on the row is the quote's and never arrived.
              const neverDelivered = isRefunded && !!details && !isPartialFill
              // What came back, from the tracker's refund leg. Not always the sell asset, and a swap that
              // completed can carry one too (a deposit above what the swap needed).
              // Shown once the swap is over: until then the refund is only planned.
              const refund = !isTxPending(status) && Number(refundLeg?.toAmount) > 0 ? refundLeg : undefined

              // `tx.amountTo` is the quote's expected output at the market rate when the order was
              // placed. An order still waiting to fill will pay out its limit target instead, so an
              // open limit order shows what it is actually holding out for.
              const limitTarget = tx.limitPrice && isLimitSwapPending ? new USwapNumber(tx.limitPrice).mul(amountFrom) : null
              // A partial fill stored before the history kept a refund's amounts still holds the quote's.
              const amountTo = limitTarget ?? new USwapNumber(isPartialFill ? details.toAmount : tx.amountTo)
              const fiatTo = rateTo && rateTo.mul(amountTo)

              const isSend = tx.kind === 'send'
              const fromAddress: string | undefined = details?.fromAddress ?? tx.addressFrom
              const toAddress: string = details?.toAddress ?? tx.addressTo
              const statusKey = isLimitSwapOpen ? 'open' : isSend && status === 'completed' ? 'sent' : isPartialFill ? 'partially_filled' : status
              const statusTitle = t.has(`status.${statusKey}`) ? t(`status.${statusKey}`) : status.replace('_', ' ')

              const showRemainingTime = status === 'pending' && tx.estimatedTime && !isLimitSwapOpen
              const limitPricePerUnit = tx.limitPrice ? new USwapNumber(tx.limitPrice) : null
              const limitFiatPerUnit = limitPricePerUnit && rateTo ? rateTo.mul(limitPricePerUnit) : null
              const showQrCode = () => {
                if (!isDepositChannel(tx) || !tx.addressDeposit) return

                const channel: DepositChannel = {
                  qrCodeData: tx.qrCodeData,
                  address: tx.addressDeposit,
                  value: tx.amountFrom,
                  expiration: tx.expiration,
                  depositDeadline: tx.depositDeadline,
                  memo: tx.depositMemo,
                  provider: tx.provider,
                  txUid: tx.uid
                }

                openDialog(InstantSwapChannelDialog, { assetFrom: tx.assetFrom, assetTo: tx.assetTo, channel: channel })
              }

              // Once the deposit is in, the deposit details (and their countdown) have served their purpose.
              // Nor past the window's deadline, before the provider has reported on it: the screen would only say it closed.
              const windowLapsed = !!tx.expiration && tx.expiration * 1000 <= now.getTime()
              // A memoless deposit has a send-by time earlier than its real expiry: past it the swap is still
              // tracked (a late deposit may be on its way) and the row says the window closed, but the
              // deposit details are no longer offered.
              const depositDeadline = tx.depositDeadline ?? tx.expiration
              const deadlinePassed = !!depositDeadline && depositDeadline * 1000 <= now.getTime()
              const showRQ = isDepositChannel(tx) && !hasDepositArrived(tx) && status !== 'expired' && !windowLapsed
              const showLimitSwapActions = !!tx.limitSwapMemo && isTxPending(status) && (!!orderAccount(tx) || isDepositChannel(tx))

              const explorerLinks = getExplorerLinks(tx)

              return (
                <Fragment key={i}>
                  {shouldRenderHeader && (
                    <div className={cn('text-txt-med-contrast px-4 pb-3 text-sm font-semibold', { 'pt-3': i !== 0 })}>{formatDate(txDate)}</div>
                  )}
                  <div className="bg-sub-container-modal mb-3 rounded-xl border px-4 py-3">
                    <div className="flex cursor-pointer" onClick={() => setExpandTx(isExpanded ? null : tx.uid)}>
                      <div className="flex flex-1 items-center gap-3">
                        {tx.assetFrom && <AssetIcon asset={tx.assetFrom} />}
                        <div className="flex flex-col gap-1">
                          <span className="text-txt-high-contrast text-sm font-semibold">
                            <DecimalText className="break-all" amount={amountFrom.toSignificant()} symbol={tx.assetFrom?.ticker} />
                          </span>
                          <span className="text-txt-label-small text-xs font-medium">
                            {fiatFrom && toCurrencyFixed(fiatFrom.toCurrency('$', { trimTrailingZeros: false }))}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-col items-center justify-center px-1">
                        <span>
                          {isLimitSwapPending ? (
                            <span className="relative flex items-center justify-center">
                              <Icon name="loading" className="text-txt-label-small size-6 animate-spin" />
                              <Icon name="arrow-m-right" className="text-txt-label-small absolute size-3" />
                            </span>
                          ) : status === 'not_started' ? (
                            <ClockFading className="text-txt-label-small" size={24} />
                          ) : status === 'pending' || status === 'swapping' ? (
                            <span className="relative flex items-center justify-center">
                              <Icon name="loading" className="text-txt-label-small size-6 animate-spin" />
                              <Icon name="arrow-m-right" className="text-txt-label-small absolute size-3" />
                            </span>
                          ) : status === 'action_required' ? (
                            <CircleAlert className="text-jacob" size={24} />
                          ) : isPartialFill ? (
                            <Undo2 className="text-jacob" size={24} />
                          ) : status === 'completed' ? (
                            <Icon name="check" className="text-green-contrast size-6" />
                          ) : status === 'failed' ? (
                            <X className="text-lucian" size={24} />
                          ) : status === 'expired' ? (
                            <ClockFading className="text-lucian" size={24} />
                          ) : status === 'refunded' ? (
                            <Undo2 className="text-txt-label-small" size={24} />
                          ) : status === 'broadcast' ? (
                            <SendHorizontal className="text-txt-label-small" size={24} />
                          ) : (
                            <CircleAlert className="text-txt-label-small" size={24} />
                          )}
                        </span>
                        <span
                          className={cn('text-txt-label-small text-[10px] font-semibold', {
                            'text-lucian': status === 'expired',
                            'text-jacob': isPartialFill,
                            capitalize: !showRemainingTime
                          })}
                        >
                          {showRemainingTime ? (
                            <RemainingTime startTime={txDate.getTime()} estimatedTime={tx.estimatedTime!} fallback={statusTitle} />
                          ) : (
                            statusTitle
                          )}
                        </span>
                      </div>
                      <div className="flex flex-1 items-center justify-end gap-3">
                        <div className={cn('flex flex-col gap-1 text-right', { 'line-through opacity-50': neverDelivered })}>
                          <span className="text-txt-high-contrast text-sm font-semibold">
                            <DecimalText className="break-all" amount={amountTo.toSignificant()} symbol={tx.assetTo?.ticker} />
                          </span>
                          <span className="text-txt-label-small text-xs font-medium">
                            {isSend
                              ? t('sentTo', { address: truncate(tx.addressTo) })
                              : fiatTo && toCurrencyFixed(fiatTo.toCurrency('$', { trimTrailingZeros: false }))}
                          </span>
                        </div>
                        {tx.assetTo && <AssetIcon asset={tx.assetTo} />}
                      </div>
                    </div>

                    {(limitPricePerUnit || showLimitSwapActions || showRQ || refund) && (
                      <div className="mt-3 border-t">
                        {refund && (
                          <div className="flex items-center justify-between px-1 pt-3 pb-1 text-xs font-semibold">
                            <span className="text-txt-label-small">{t('refundedAmount')}</span>
                            <span className="text-txt-high-contrast">
                              <DecimalText
                                amount={new USwapNumber(refund.toAmount).toSignificant()}
                                symbol={refund.toAsset ? assetFromString(refund.toAsset).ticker : undefined}
                              />
                            </span>
                          </div>
                        )}
                        {limitPricePerUnit && (
                          <div className="flex items-center justify-between px-1 pt-3 pb-1 text-xs font-semibold">
                            <span className="text-txt-label-small">{t('limitPrice')}</span>
                            <span className="text-txt-high-contrast">
                              1 {tx.assetFrom.ticker} = <DecimalText amount={limitPricePerUnit.toSignificant()} /> {tx.assetTo.ticker}
                              {limitFiatPerUnit && (
                                <span className="text-txt-label-small ml-1">
                                  ({toCurrencyFixed(limitFiatPerUnit.toCurrency('$', { trimTrailingZeros: false }))})
                                </span>
                              )}
                            </span>
                          </div>
                        )}
                        {(showLimitSwapActions || showRQ) && (
                          <div className="flex items-center justify-end py-1">
                            {showRQ && depositDeadline && (
                              <div className="text-txt-label-small flex-1 pl-1 text-xs font-semibold">
                                {!deadlinePassed ? (
                                  <span>
                                    {t('expiresIn')} &nbsp;
                                    {formatDuration(
                                      intervalToDuration({
                                        start: now.getTime(),
                                        end: depositDeadline * 1000
                                      }),
                                      { format: ['hours', 'minutes'], zero: false }
                                    )}
                                  </span>
                                ) : (
                                  <span>{t('depositWindowClosed')}</span>
                                )}
                              </div>
                            )}
                            {showRQ && !deadlinePassed && (
                              <GenericButton size="small" className="text-green-contrast h-8 bg-transparent" onClick={showQrCode}>
                                {t('showQr')}
                              </GenericButton>
                            )}
                            {showLimitSwapActions && (
                              <GenericButton
                                size="small"
                                className="text-green-contrast h-8 rounded-none bg-transparent"
                                onClick={() => onLimitModify('modify', tx)}
                              >
                                {t('modify')}
                              </GenericButton>
                            )}
                            {showLimitSwapActions && (
                              <GenericButton
                                size="small"
                                className="text-green-contrast h-8 rounded-none bg-transparent"
                                onClick={() => onLimitModify('cancel', tx)}
                              >
                                {t('cancelOrder')}
                              </GenericButton>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {isExpanded && (details || isSend || isHeld) && (
                      <div className="mt-3 space-y-4 border-t py-4 text-xs font-semibold">
                        {fromAddress && (
                          <div className="text-txt-label-small flex items-center justify-between">
                            <span>{t('sourceAddress')}</span>
                            <div className="flex items-center gap-2">
                              <span className="text-txt-high-contrast">{truncate(fromAddress)}</span>
                              <CopyButton text={fromAddress} />
                            </div>
                          </div>
                        )}

                        <div className="text-txt-label-small flex items-center justify-between">
                          <span>{t('destinationAddress')}</span>
                          <div className="flex items-center gap-2">
                            <span className="text-txt-high-contrast">{truncate(toAddress)}</span>
                            <CopyButton text={toAddress} />
                          </div>
                        </div>
                      </div>
                    )}

                    {isExpanded && details?.legs?.length > 0 && (
                      <div className="space-y-4 border-t py-4 text-xs font-semibold">
                        {details.legs.map((legTx: any, i: number) => {
                          return <div key={i}>{renderLeg(tx, legTx, i, t)}</div>
                        })}
                      </div>
                    )}
                    {isExpanded && explorerLinks.length > 0 && (
                      <div className="flex flex-wrap justify-end gap-2 border-t pt-3">
                        {explorerLinks.map(link => (
                          <a key={link.url} href={link.url} rel="noopener noreferrer" target="_blank">
                            <GenericButton size="small" icon={<Icon name="globe" className="size-5" />}>
                              {link.label}
                            </GenericButton>
                          </a>
                        ))}
                      </div>
                    )}

                    {/* Last of the expanded details: under the legs and the explorer links. */}
                    {isExpanded && isHeld && tx.provider && (
                      <ActionRequired onRequestRefund={() => openDialog(SwapRefundDialog, { transaction: tx })} t={t} />
                    )}
                  </div>
                </Fragment>
              )
            })}
          </div>
        </ScrollArea>
      </CredenzaContent>
    </Credenza>
  )
}

function RemainingTime({ startTime, estimatedTime, fallback }: { startTime: number; estimatedTime: number; fallback: string }) {
  const t = useTranslations('tx')
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    const interval = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(interval)
  }, [])

  const elapsedSeconds = Math.floor((now - startTime) / 1000)
  const remainingSeconds = estimatedTime - elapsedSeconds

  if (remainingSeconds <= 0) return <span className="capitalize">{fallback}</span>

  return <>{t('remaining', { time: formatExpiration(remainingSeconds) })}</>
}

interface ExplorerLink {
  url: string
  label: string
}

// Short, human-friendly explorer name derived from its host, e.g. "etherscan.io".
function explorerHost(url: string): string {
  try {
    const host = new URL(url).hostname
    return host.startsWith('www.') ? host.slice(4) : host
  } catch {
    return 'explorer'
  }
}

function legExplorerUrl(leg: any, chain: Chain): string | null {
  if (leg?.meta?.explorerUrl) return leg.meta.explorerUrl
  if (leg?.hash) return getExplorerTxUrl({ chain, txHash: leg.hash }) || null
  return null
}

// Explorer hosts the SDK or the aggregator name that we link elsewhere. THORChain's configured
// explorer resolves to runescan.io, but we surface the swap on thorchain.net. The SDK's Robinhood
// Chain explorer, robinscan.io, is not a registered domain; the chain's explorer is Blockscout.
const EXPLORER_HOSTS: Record<string, string> = {
  'runescan.io': 'thorchain.net',
  'robinscan.io': 'robinhoodchain.blockscout.com'
}

function normalizeExplorer(url: string): ExplorerLink {
  const host = explorerHost(url)
  const replacement = EXPLORER_HOSTS[host]
  return replacement ? { url: url.replace(host, replacement), label: replacement } : { url, label: host }
}

// Explorer links shown on an expanded transaction: the swapped assets' own
// chain explorers (source deposit + destination payout) alongside THORChain's.
function getExplorerLinks(tx: Transaction): ExplorerLink[] {
  const legs: any[] = tx.details?.legs ?? []
  const fromChain = tx.assetFrom.chain
  const toChain = tx.assetTo.chain

  const sourceLeg = legs.find(leg => ChainIdToChain[leg.chainId as ChainId] === fromChain)
  // Not the refund leg: it comes last and, on a same-chain swap, sits on the destination's chain too.
  const destLeg = [...legs].reverse().find(leg => !leg.meta?.refund && ChainIdToChain[leg.chainId as ChainId] === toChain)

  const sourceUrl = legExplorerUrl(sourceLeg, fromChain) ?? (tx.hash ? getExplorerTxUrl({ chain: fromChain, txHash: tx.hash }) || null : null)
  const destUrl = legExplorerUrl(destLeg, toChain)

  const links: ExplorerLink[] = []
  const add = (url: string | null) => {
    if (!url) return
    const link = normalizeExplorer(url)
    // Dedupe identical links and collapse multiple THORChain buttons into one.
    const isDup = links.some(l => l.url === link.url || (l.label === 'thorchain.net' && link.label === 'thorchain.net'))
    if (!isDup) links.push(link)
  }

  add(sourceUrl)
  if (tx.provider === ProviderName.THORCHAIN && tx.hash) add(`https://thorchain.net/tx/${tx.hash}`)
  // A Houdini order's only explorer is its public order page - it also carries the support chat.
  if (isHoudiniProvider(tx.provider) && tx.providerSwapId) add(`https://app.houdiniswap.com/order-details?houdiniId=${tx.providerSwapId}`)
  add(destUrl)

  return links
}

// The provider holds the funds and will not finish the swap on its own. The request it opens carries
// the swap's details and the provider's contacts - the user settles this with the provider directly,
// and the status follows once they have.
function ActionRequired({ onRequestRefund, t }: { onRequestRefund: () => void; t: ReturnType<typeof useTranslations> }) {
  return (
    <div className="border-jacob/40 mt-3 space-y-2 rounded-xl border p-3 text-xs font-semibold">
      <div className="text-jacob">{t('swapStopped')}</div>
      <div className="text-txt-label-small">{t('swapStoppedDescription')}</div>
      <div className="flex justify-end">
        <ThemeButton variant="primarySmall" onClick={onRequestRefund}>
          {t('requestRefund')}
        </ThemeButton>
      </div>
    </div>
  )
}

function renderLeg(tx: any, legTx: any, index: number, t: ReturnType<typeof useTranslations>) {
  const from = assetFromString(legTx.fromAsset)
  const to = assetFromString(legTx.toAsset)
  // A private send has the same asset on every leg, so the asset test below would call all three
  // "Deposit"; its legs are told apart by type and position instead.
  const isSameAssetSwap = tx.assetFrom.identifier.toLowerCase() === tx.assetTo?.identifier?.toLowerCase()

  const text = legTx.meta?.refund
    ? t('leg.refund', { ticker: (legTx.toAsset && to.ticker) || '' })
    : isSameAssetSwap
      ? legTx.type === 'swap'
        ? t('leg.privateRoute', { ticker: from.ticker ?? '' })
        : index === 0
          ? t('leg.deposit', { ticker: from.ticker ?? '' })
          : t('leg.send', { ticker: to.ticker ?? '' })
      : legTx.fromAsset === legTx.toAsset
        ? legTx.fromAsset.toLowerCase() === tx.assetFrom.identifier.toLowerCase()
          ? t('leg.deposit', { ticker: from.ticker ?? '' })
          : t('leg.send', { ticker: to.ticker ?? '' })
        : t('leg.swap', { from: from.ticker ?? '', to: to.ticker ?? '' })

  // The refund leg of a refunded swap is what happened. A swap leg the tracker also calls 'refunded'
  // (NEAR) did its part only if it delivered something - a partial fill.
  const legDone = legTx.meta?.refund
    ? legTx.status === 'refunded' || tx.status === 'refunded'
    : legTx.status === 'refunded' && Number(legTx.toAmount) > 0

  const chain = ChainIdToChain[legTx.chainId as ChainId]
  const legUrl = legTx.hash && getExplorerTxUrl({ chain: chain, txHash: legTx.hash })
  const explorerUrl = legUrl && normalizeExplorer(legUrl).url

  return (
    <div className="text-txt-label-small flex justify-between">
      <div className="flex items-center gap-2">
        {legTx.status === 'completed' || legDone ? (
          <CircleCheck className="text-green-contrast" size={16} />
        ) : legTx.status === 'failed' || legTx.status === 'refunded' ? (
          <X className="text-lucian" size={16} />
        ) : legTx.status === 'action_required' || legTx.meta?.pauseReason ? (
          <CircleAlert className="text-jacob" size={16} />
        ) : legTx.status === 'not_started' ? (
          <ClockFading size={16} />
        ) : (
          <span className="relative flex items-center justify-center">
            <Icon name="loading" className="text-txt-label-small size-4 animate-spin" />
            <Icon name="arrow-m-right" className="text-txt-label-small absolute size-2" />
          </span>
        )}
        <span>{text}</span>
      </div>
      <div className="flex items-center gap-2">
        <span>{chainLabel(chain)}</span>

        {explorerUrl && <Icon name="globe" className="size-5 cursor-pointer" onClick={() => window.open(explorerUrl, '_blank')} />}
      </div>
    </div>
  )
}
