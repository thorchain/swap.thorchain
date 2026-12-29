'use client'

import { usePathname, useSearchParams } from 'next/navigation'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Asset } from '@/components/swap/asset'
import { isAssetInMode, useAssets, useOutsideAssets } from '@/hooks/use-assets'
import { PRIVATE_PROVIDER } from '@/lib/aggregator'
import { linkAssetLabel, parseLinkAmount } from '@/lib/swap-link'
import { useLinkArrivalStore } from '@/store/link-arrival-store'
import { useIsPrivateSend, useIsPrivateSwap, useSetIsPrivateSwap } from '@/store/private-swap-store'
import { useSwapStore } from '@/store/swap-store'

const DEFAULT_SELL = 'BTC.BTC'
const DEFAULT_BUY = 'ETH.ETH'
const SELL = 'sell-'
const BUY = '-buy-'
// A link's sell amount, read with the pair and then taken out of the address bar.
const AMOUNT = 'amount'
// Links carry no address: a `destination=` is never read. It is dropped from the query with the amount, so it does not linger there.
const DESTINATION = 'destination'

const isNativeAsset = (asset: Asset) => asset.chain === asset.ticker && !asset.isSecuredAsset && !asset.isTradeAsset

// URL slug: bare ticker for gas assets, identifier without the contract-address suffix otherwise
const toSlug = (asset: Asset) => {
  const { address, identifier } = asset
  // An unlisted token is one of many with its ticker, and is found again only by its contract.
  if (asset.unlisted) return identifier
  // So is a token only the private rail lists: that list repeats tickers (two USDS on Ethereum),
  // and the ticker alone would bring back whichever comes first.
  if (asset.listedBy?.length && asset.listedBy.every(provider => provider === PRIVATE_PROVIDER)) return identifier
  if (isNativeAsset(asset)) return asset.ticker
  if (!address) return identifier
  const suffix = `-${address.toLowerCase()}`
  return identifier.toLowerCase().endsWith(suffix) ? identifier.slice(0, identifier.length - suffix.length) : identifier
}

// The swap page path for a pair, as the address bar shows it
export const swapPath = (from: Asset, to: Asset) => `/${SELL}${toSlug(from)}${BUY}${toSlug(to)}`

// Whether a pathname is the swap page (`/` or a `/sell-…-buy-…` pair)
export const isSwapPath = (pathname: string) => pathname === '/' || parsePath(pathname).sell !== null

function parsePath(pathname: string): { sell: string | null; buy: string | null } {
  if (!pathname.startsWith(`/${SELL}`)) return { sell: null, buy: null }
  const rest = pathname.slice(1 + SELL.length)
  const idx = rest.indexOf(BUY)
  if (idx === -1) return { sell: null, buy: null }
  return {
    sell: decodeURIComponent(rest.slice(0, idx)),
    buy: decodeURIComponent(rest.slice(idx + BUY.length))
  }
}

function findAsset(assets: Asset[], token: string): Asset | undefined {
  const lower = token.toLowerCase()
  return assets.find(a => a.identifier.toLowerCase() === lower) ?? assets.find(a => toSlug(a).toLowerCase() === lower)
}

function resolveAsset(assets: Asset[], token: string | null, fallback: string): Asset | undefined {
  return (token ? findAsset(assets, token) : undefined) ?? assets.find(a => a.identifier === fallback)
}

const readPair = (pathname: string, params: Pick<URLSearchParams, 'get'>) =>
  pathname.startsWith('/widget') ? { sell: params.get('from'), buy: params.get('to') } : parsePath(pathname)

// The buy asset the address bar names. It is never rewritten to a same-asset (private send) pair,
// so it still holds the last real buy asset when Send mode or the PRIVATE tab is left.
export const urlBuyAsset = (assets: Asset[]) =>
  resolveAsset(assets, readPair(window.location.pathname, new URLSearchParams(window.location.search)).buy, DEFAULT_BUY)

export const useUrlParams = () => {
  const t = useTranslations('swap')
  const initialized = useRef(false)
  const skipNextSync = useRef(true)
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const isWidget = pathname.startsWith('/widget')
  // Every listed asset, not just this tab's: a link may name one that only the other tab offers.
  const { assets: listedAssets } = useAssets()
  // A link can also name a token outside the list, by its whole identifier (see `toSlug`). The
  // outside tokens are loaded for it, and the pair waits for them, so a reload or a shared link
  // keeps the token it names. Only for a name that carries a contract: nothing else can be one.
  const namesOutsideToken = useMemo(() => {
    if (!listedAssets?.length) return false
    const { sell, buy } = readPair(pathname, searchParams)
    return [sell, buy].some(
      token => !!token && token.indexOf('.') > 0 && token.lastIndexOf('-') > token.indexOf('.') && !findAsset(listedAssets, token)
    )
  }, [listedAssets, pathname, searchParams])
  const { assets: outsideAssets, isLoading: outsideLoading } = useOutsideAssets(namesOutsideToken)
  // The picker loads the same list for itself. Only a link that names one of its tokens waits for it.
  const linkedLoading = namesOutsideToken && outsideLoading
  const assets = useMemo(
    () => (listedAssets && namesOutsideToken && outsideAssets.length ? [...listedAssets, ...outsideAssets] : listedAssets),
    [listedAssets, namesOutsideToken, outsideAssets]
  )
  const { assetFrom, assetTo, hasHydrated, setAssetFrom, setAssetTo, setAmountFrom } = useSwapStore()
  const isPrivateSwap = useIsPrivateSwap()
  const isPrivateSend = useIsPrivateSend()
  const setIsPrivateSwap = useSetIsPrivateSwap()
  const isPrivateUrl = searchParams.get('private') === 'true'
  // The store starts on SWAP (every visit is a full load), so only `?private=true` has a tab to apply
  const [urlTabApplied, setUrlTabApplied] = useState(!isPrivateUrl)
  // A link's `amount=`, held here from the first sight until the pair can be applied.
  const linkAmount = useRef<string | null | undefined>(undefined)

  // Init store from URL (once)
  useEffect(() => {
    // Taken out of the address bar as soon as they appear - applied or not, even if the asset list never loads -
    // so a refresh or a copied URL does not apply the amount again, perhaps to another pair. Every other parameter
    // stays. Only the amount the page opened with is applied. `null` state lets the router see the new URL, so it
    // does not put the old one back on its next update.
    if (searchParams.has(AMOUNT) || searchParams.has(DESTINATION)) {
      if (!initialized.current && linkAmount.current === undefined) linkAmount.current = searchParams.get(AMOUNT)
      const params = new URLSearchParams(window.location.search)
      params.delete(AMOUNT)
      params.delete(DESTINATION)
      const search = params.toString()
      window.history.replaceState(null, '', `${window.location.pathname}${search ? `?${search}` : ''}${window.location.hash}`)
    }
    if (initialized.current) return
    // `?private=true` opens the PRIVATE tab without waiting for the asset list; the pair is resolved on a later run, against that tab's list
    if (!urlTabApplied) {
      setUrlTabApplied(true)
      return setIsPrivateSwap(true)
    }
    if (!assets?.length || !hasHydrated || linkedLoading) return

    const modeAssets = assets.filter(a => isAssetInMode(a, isPrivateSwap))
    const { sell, buy } = readPair(pathname, searchParams)
    // This tab's list first, so every link that resolves today resolves to the same asset.
    const lookup = (token: string | null) => (token ? (findAsset(modeAssets, token) ?? findAsset(assets, token)) : undefined)
    const sellLinked = lookup(sell)
    const buyLinked = lookup(buy)

    // A pair only the other tab offers opens that tab; the pair is applied on the next run, against its list.
    // A link that asked for `?private=true` never leaves the PRIVATE tab: it keeps the tab and reports the pair below.
    const named = [sellLinked, buyLinked].filter((a): a is Asset => !!a)
    if (!(isPrivateUrl && isPrivateSwap) && named.some(a => !isAssetInMode(a, isPrivateSwap)) && named.every(a => isAssetInMode(a, !isPrivateSwap))) {
      return setIsPrivateSwap(!isPrivateSwap)
    }

    // This tab's list is empty (its provider is down): apply and report nothing rather than a default that does not exist.
    // The list is not fetched again in this visit, so the link waits until the user picks a tab that has one.
    if (!modeAssets.length) return

    // A side that falls back takes the other default when its own is the asset the other side keeps, so the
    // pair never collapses to one asset: `/sell-THOR.RUNE-buy-BTC?private=true` keeps BTC as the buy asset.
    const keptBuy = buyLinked ? findAsset(modeAssets, buyLinked.identifier) : undefined
    const sellAsset = resolveAsset(modeAssets, sellLinked?.identifier ?? null, keptBuy?.identifier === DEFAULT_SELL ? DEFAULT_BUY : DEFAULT_SELL)
    const buyAsset = resolveAsset(modeAssets, buyLinked?.identifier ?? null, sellAsset?.identifier === DEFAULT_BUY ? DEFAULT_SELL : DEFAULT_BUY)

    // Any side the link names but this tab cannot use keeps its default, and the user is told rather than left
    // to notice: a name the site does not list (quoted only if it reads as an asset), a pair split across tabs,
    // or the same asset on both sides outside the PRIVATE tab's Send mode.
    const errors = new Set<string>()
    for (const token of [sell && !sellLinked ? sell : null, buy && !buyLinked ? buy : null]) {
      if (!token) continue
      const label = linkAssetLabel(token)
      errors.add(label ? t('error.linkAssetUnknown', { asset: label }) : t('error.linkAssetUnknownGeneric'))
    }
    if (
      (sellLinked && sellAsset?.identifier !== sellLinked.identifier) ||
      (buyLinked && buyAsset?.identifier !== buyLinked.identifier) ||
      (!isPrivateSend && sellLinked && sellLinked.identifier === buyLinked?.identifier)
    ) {
      errors.add(t('error.linkPairUnavailable'))
    }
    errors.forEach(error => toast.error(error))

    if (sellAsset) setAssetFrom(sellAsset)
    if (buyAsset && buyAsset.identifier !== sellAsset?.identifier) setAssetTo(buyAsset)

    // An amount only rides on a pair the link names in full and this tab offers, never on a default, and never
    // in Send mode (picked before the list loaded): it holds one asset, so the amount would count in the wrong one.
    if (
      !isPrivateSend &&
      sellLinked &&
      buyLinked &&
      sellLinked.identifier !== buyLinked.identifier &&
      sellAsset?.identifier === sellLinked.identifier &&
      buyAsset?.identifier === buyLinked.identifier
    ) {
      const amount = parseLinkAmount(linkAmount.current, sellLinked.decimals)
      if (amount) {
        setAmountFrom(amount)
        // The widget is embedded in someone else's page: it never opens a dialog by itself.
        if (!isWidget) useLinkArrivalStore.getState().mark()
      }
    }

    initialized.current = true
  }, [
    assets,
    linkedLoading,
    hasHydrated,
    pathname,
    searchParams,
    isWidget,
    urlTabApplied,
    isPrivateUrl,
    isPrivateSwap,
    isPrivateSend,
    setAssetFrom,
    setAssetTo,
    setAmountFrom,
    setIsPrivateSwap,
    t
  ])

  // Sync URL on user-driven asset and tab changes (skip the first sync after init so `/` stays clean,
  // unless the tab was changed before init and the URL's flag is now stale)
  useEffect(() => {
    if (isWidget) return
    if (!initialized.current || !assetFrom || !assetTo) return
    const skip = skipNextSync.current
    skipNextSync.current = false
    if (skip && isPrivateSwap === isPrivateUrl) return
    // A same-asset pair exists only in the PRIVATE tab's Send mode, which the URL does not carry: opened
    // as a link it would land on Swap mode as an invalid pair, so the address keeps the last real pair.
    if (assetFrom.identifier === assetTo.identifier) return
    const newPath = swapPath(assetFrom, assetTo)
    const params = new URLSearchParams(window.location.search)
    if (isPrivateSwap) params.set('private', 'true')
    else params.delete('private')
    const search = params.toString()
    const newUrl = search ? `${newPath}?${search}` : newPath
    if (window.location.pathname + window.location.search !== newUrl) {
      window.history.replaceState(window.history.state, '', newUrl)
    }
  }, [assetFrom, assetTo, isPrivateSwap, isPrivateUrl, isWidget])

  // The tab to render: the URL's until it is in the store, so the server and the first client
  // render already show it instead of switching after load
  return urlTabApplied ? isPrivateSwap : isPrivateUrl
}
