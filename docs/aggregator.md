# The swap aggregator (`/v3`)

The aggregator's `/v3` API is the app's only swap backend (`NEXT_PUBLIC_USWAP_API_URL`, `x-api-key` gated; source in
[thorchain/client/aggregator](https://gitlab.com/thorchain/client/aggregator/-/tree/master), contract in
[`API_V3.md`](https://gitlab.com/thorchain/client/aggregator/-/blob/master/API_V3.md)). `/v1` is gone, and the app no longer calls the public memoless
API.

## The client

`src/lib/aggregator.ts` is the `/v3` client, and the only place that knows the wire contract. A route and its `execution` block are the SDK's types,
and so are the request bodies (`QuoteResponseRoute`, `SwapExecution`, `RateRequest`, `PreviewRequest` in `@tcswap/helpers/api`); `src/types.ts` holds
only what the SDK does not model (`/providers` and `/tokens/all`).

A swap is three calls:

1. `rate`: compare routes, read-only.
2. `preview`: the one provider the user picked, with addresses: deposit details and a `previewToken`.
3. `commit`: Swap pressed: creates the order and the tracking `uuid`.

Callers use `getRate` and `getPreview` directly.

## Rules

- **No `providers` list is ever sent.** The server picks the providers (for this client's key, THORChain first). A comparison only says which rails it
  wants through `privacy`: `none` on SWAP/LIMIT, `basic` on PRIVATE. A preview names its single `provider`, which the contract requires. Do not
  reintroduce a provider list in app config.
- Slippage goes through `resolveSlippage`: 1% when a request names none, and the "No protection" setting (99%) only on a comparison or a
  THORChain/Maya preview. Every other provider enforces the number on-chain as it is, so it is previewed at 1% instead. The confirm screen's minimum
  payout is the route's own `minBuyAmount`, never a figure computed from the setting.
- How a provider is paid comes from `GET /providers`, not from a table in the app. `useAssets` fetches the list together with the token catalog, into
  the query cache `useProviders` reads, so it is in before the form has assets to quote. `useQuote` reads it from that cache to stamp each compared
  route with its provider's `executionType` (`withExecutionType`); a preview is told its provider's type by the caller (`getPreview`'s second
  argument). The same list carries each provider's support `contacts` and `supportedChainIds`.
- Provider ids are the server's, typed as the SDK's older `ProviderName`. The one exception is `THORCHAIN_MEMOLESS`, which reads as `THORCHAIN`
  downstream and is told apart by `isMemolessRoute`.
- A v3 route says how to pay in one `execution` block. It is folded into the flat fields the SDK plugins and the components read (`memo`,
  `inboundAddress`, `targetAddress`, `expiration`) by the SDK's `flattenSwapRoute`, in `toRoute` and once more at commit for a deposit order. The
  SDK's `swap()` does not fold: a limit order rewrites the flat `memo` after the preview, and folding again would undo it.
- A THORChain/Maya preview is sent without `sourceAddress`: with one the server also builds the transaction and fails when it cannot (an empty UTXO
  read), and the SDK builds the deposit from the memo anyway. The sender still reaches the server as `refundAddress`, which is what lets it screen the
  paying wallet - keep sending it for both protocols. The exception is a ZEC sell on Maya, where the server would write it into the memo.
- A commit refused as stale (`QuoteChangedError`: the token lapsed or the price moved) is answered by previewing the same swap again and showing it
  for a second confirmation - `SwapRecipient` hands its dialogs the `refresh` to do that with.
- A route with ZEC on either side carries `addressRules`; the recipient step validates Zcash addresses against them (`src/lib/zcash.ts`,
  `useValidAddress`) instead of the SDK validator alone.

## Paying a route

`src/lib/execute-route.ts` pays a committed route from a connected wallet, by `execution.method`:

- `thorchain_deposit` through the SDK's protocol plugin;
- `transfer` as a plain transfer to the order's deposit address;
- `signed_transaction` by signing the server's transaction (EVM and Solana through the SDK's `evm`/`solana` plugins, Tron by sign + broadcast, Stellar
  by the toolbox's `signAndBroadcastTransaction`).

A token sell that names an `approvalSpender` (ERC-20, or TRC-20 on Tron) is approved first, on the confirm screen: `useApproval`
reads the allowance for the previewed route and the dialog's button reads "Approve" until it is granted, then "Confirm" — so the exchange and the
terms are on screen before anything is signed. A `signed_transaction` provider builds the swap for the sender at preview, and 1inch
refuses to while the allowance is missing, so for those the confirm screen first shows the form's own quote with the addresses filled in (a `draft`
`RecipientQuote`, never committed) and asks for the preview once the allowance is granted. The approval goes through the wallet's toolbox (`approve`/`isApproved` on both; the allowance read is `approvedAmount` on EVM,
`getApprovedAmount` on Tron). With no wallet connected, `pickRoute` in `src/hooks/use-quote.ts` picks a deposit-address route when one exists,
falling back to a wallet route so the form shows a price and asks for the wallet.

## Memoless (External Wallet Mode)

The aggregator's `THORCHAIN_MEMOLESS` provider, nothing else: native coins only, at least 0.002 of the asset (0.2 for TRX and XRP), the exact amount
and deposit address come from `commit`. That amount is the one entered or less than one step above it (0.001; 0.1 for TRX and XRP), never below: its
last five digits are the reference THORChain matches the deposit by, and the server rounds up to it. Limit orders, and cancelling or modifying one,
need a connected wallet — their memo is the app's own, which the memoless rail has no room for.

THORChain keeps the registered memo for a few hours only (`meta.thorchain.memoless.registrationExpiresAt`, the order's `expiration`). The deposit
screen shows half of what is left as a "Send within" countdown (`depositDeadline`, `src/lib/deposit-deadline.ts`) and withdraws the deposit details
once it passes; tracking and the `expired` status go by the real `expiration`, so a deposit sent a little late is still followed in History.

## Assets, prices and tracking

- Assets come from `/v3/tokens/all`, in two reads (`src/hooks/use-assets.ts`). No token list is fetched from anywhere else, and this app's
  server takes no part in it.
  - The catalog, the default answer (`useAssets`, which loads the provider list alongside it): the couple of thousand tokens a provider lists, each
    naming the providers that list it. It loads with the page. The providers that publish no list (`count: 0` in `/providers`: 1inch, Uniswap,
    LI.FI, Jupiter...) quote any contract on their chains, a listed one included, so `useAssets` adds them to every token on those chains
    (`openProvidersOf`), which is what the full list says of the same token. `listedBy` keeps the catalog's own answer, which is what a halt is
    judged by (`isHaltedOnEveryProvider`). The gas asset spelled as a contract (wrapped SOL's mint, Polygon's `0x...1010`) gets none of them: the
    private rail lists those rows and they stay on its tab.
  - The full list, `?scope=all` (`useOutsideAssets`): every other token the aggregator can quote, about 36,000 on fifteen chains, taken from
    LI.FI and CoinGecko by the server. It is megabytes even compressed, so it is fetched once, the first time something needs it: the picker
    opens on SWAP or LIMIT, a link names a token the catalog does not have, or a connected wallet holds one (its Sell / Buy in the sidebar,
    found by contract). After that it stays in memory for the visit, and the picker's chain lists and its search read it there. Both reads carry
    an ETag, so a repeat visit revalidates and downloads nothing.
  - A token from outside the catalog is flagged `unlisted`. The server names it by contract alone (`ETH.0X...`, `SOL.<mint>`), which the SDK
    would read as a ticker and give the chain's default decimals: the app builds `CHAIN.TICKER-ADDRESS` from the row instead (`toAsset`). Its
    URL slug is its whole identifier, its price comes from DexScreener, and its balance is matched by contract.
  - The outside tokens are listed, not vetted. Left out: a ticker that would break the identifier or the URL (`/`, `\`, `~`, `?`, `#`, `%`), a
    token named like its chain's own coin (`SOL` on Solana), and one served only by suspended providers (the list names those all the same). A
    token LI.FI did not verify (`source: "coingecko"`, `unverified`) sorts after the verified ones in the picker. A server that predates the
    outside tokens sends no `source`, and then there are none.
  - A token is on the PRIVATE tab when Houdini's private rail lists it and on SWAP/LIMIT when any other provider serves it (`isAssetInMode`);
    most are on both. Outside tokens are SWAP/LIMIT only, and the widget lists native coins only.
- A route with no USD price for one side and no `slippageBps` has no price impact to show: the confirm screen says so and asks for it to be
  accepted (`warning.unknownPriceImpact`).
- An unlisted token goes to `/rate` and `/preview` by contract alone, `SOL.<mint>`, `OP.0X...` or `TRON.<contract>` (`wireIdentifier`), the
  server's own name for it: with a ticker in front the server refuses a Solana mint it cannot look up, and an EVM ticker with a dot in it
  (`OP.USDC.E-0X...`). Unlisted here means no public provider lists the contract in the catalog: a token only the private rail lists goes out
  by contract on SWAP too, so its decimals are read from the chain, and a PRIVATE request is never respelled. Any other catalog token keeps
  its identifier, since by contract alone it loses the providers that know it by name (THORChain). The server answers by contract too, and `requestCase` puts the asked-for identifier
  back. Being in the list does not mean a route exists.
- Robinhood Chain (`src/lib/robinhood/`): its tokens come with the full list like any other chain's. Its gas asset is listed nowhere, so
  `useAssets` adds it. That asset goes to the aggregator as the EIP-7528 sentinel address (`toAggregatorIdentifier`), the chain's balances come
  from its own RPC, and its tokens are priced by DexScreener. The chain itself (`Chain.Robinhood`) comes from the SDK: core 4.1.39, helpers
  4.5.30 and toolboxes 4.3.35 onwards.
- Tron tokens go to `/rate` and `/preview` in the catalog's upper-cased spelling (`wireAssets`): the server resolves a mixed-case base58 contract
  to no token and LI.FI then refuses it. `requestCase` puts the real case back on the returned route, which the SDK and TronWeb build from.
- The catalog upper-cases Tron and Solana addresses in `identifier`; `useAssets` rebuilds both from `address`, the real base58 case. Solana mints
  go to the server in that case (it resolves them either way): an upper-cased mint has no SDK token metadata and fails `PublicKey`, which broke
  NEAR and Houdini sells of SPL tokens from a connected wallet. A pair saved before then is re-matched to the fresh list on load (`Swap`).
- USD prices (`useRates`): a THORChain or Maya route is priced by that protocol's pools; another provider's route by the market first, through the
  asset's CoinGecko id (`getBlocksDecodedPrices`, the ids come with the catalog as `useAssets().geckoMap`), then the pools; with no route the pools
  come first and the market price fills the assets no pool has. DexScreener fills what is still missing.
- Swaps are tracked by the commit's `uuid` (`Transaction.uuid`, `useSyncTransactions`); `action_required` is a status of its own that keeps polling,
  shown in the history as "Swap stopped by provider" with a Request Refund dialog (`SwapRefundDialog`, built by `src/lib/refund-request.ts`): the swap's
  details, ready to copy or sent as an email draft, and the provider's `contacts` from `GET /providers` - the same sheet the mobile wallets
  show. A provider with no contacts on the server gets the details alone. A swap stored before `uuid` tracking has none and is followed on
  THORNode/Mayanode by its hash.
