# Wallets

Wallet connectors come from the TCSwap SDK (`@tcswap/wallets/*`, source in [TCSwap](https://github.com/thorchain/TCSwap)) and are registered in
`src/lib/wallets.ts`, which also holds the SDK config (env vars in `.env.example`). Fix connector bugs in the SDK, not with app-side copies.

## Connecting and disconnecting

- Disconnect a wallet with core's `disconnectWallet` (`@tcswap/core` 4.1.36 or later), not `disconnectChain` per chain. A chain holds only the last
  wallet connected on it, so `disconnectChain` may hit another wallet; `disconnectWallet` ends only this wallet's sessions and hands each chain back
  to another connected wallet.
- For the same reason, anything the user signs must go through the wallet that owns it (`uSwap.getWallet(provider, chain)`), not whichever wallet last
  connected the chain.

## Connectors with quirks

- **TronLink** — `src/lib/tronlink.ts`, the one connector the SDK does not ship; registered in `wallets.ts` like any `@tcswap/wallets/*` one.
- **Brave** — `@tcswap/wallets/brave` (`connectBrave`): reaches both of Brave's accounts, EVM and Solana, through Brave's own providers, where
  `connectEVMWallet` with `WalletOption.BRAVE` gets the EVM account only, from whichever extension owns `window.ethereum`.
- **Rabby** — `WalletOption.RABBY` on the SDK's `connectEVMWallet`, which uses the provider Rabby announces over EIP-6963 (rdns `io.rabby`) rather
  than `window.ethereum`. Rabby takes `window.ethereum` from MetaMask only when set as the default wallet, and flags it `isMetaMask` too.
- **Binance Wallet** — `@tcswap/wallets/binance` (`connectBinance`). The Binance Web3 Wallet extension injects everything under `window.binancew3w`:
  an EIP-1193 EVM provider (`ethereum`, also announced over EIP-6963 as `com.binance.wallet`, the connector's last-resort lookup), a Phantom-shaped
  Solana one (`solana`), a Unisat-compatible Bitcoin one (`bitcoin`, mirrored as `window.unisat` flagged `isBinance` on builds without the namespaced
  copy), and its own Tron provider (`tron`), which answers `getAccount()`/`signTransaction()` rather than TronLink's `tronWeb` surface. The Bitcoin
  provider exists only in the Binance App's in-app dApp browser — the Chrome extension serves EVM, Solana and TRON only, so the app filters BTC out of
  the wallet's chain list (`supportedChains` in `src/lib/wallets.ts`).
- **WalletConnect** — `@tcswap/wallets/walletconnect` (`connectWalletconnect`), listed only when `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` is set. One QR
  scan connects every selected chain the wallet supports; the app warns about the rest. A reload restores the stored sessions without a QR code
  (`restoreOnly`), and a session ended from the phone removes its chains (`onWalletconnectDisconnect`, then
  `disconnectWallet(WALLETCONNECT, chains)`). The connect dialog calls `preloadWalletconnect` when it opens, so the QR modal opens at once, and
  `isWalletconnectDismissed` tells a closed QR modal from a real error.
- **Oath Wallet, Unstoppable Wallet, THORWallet** — not connectors of their own: extra rows in the Mobile group (`key: 'oath'`,
  `key: 'unstoppable'`, `key: 'thorwallet'`) that
  connect through WalletConnect (`WalletOption.WALLETCONNECT`), so they are listed under the same project-ID condition and their accounts are
  WalletConnect accounts for signing, restoring and disconnecting. `WALLETCONNECT_TARGETS` in `src/lib/wallets.ts` is the registry, keyed by the
  row's key: each entry is one of the SDK's presets (`oathWalletconnectTarget`, `@tcswap/wallets` 4.3.40 or later;
  `unstoppableWalletconnectTarget`, 4.3.41 or later; `thorwalletWalletconnectTarget`, 4.3.42 or later) plus the local icon. To add another, add its preset to the SDK and an entry there, a
  `walletConnectTarget(...)` row in `src/components/connect-wallet/config.tsx` and `public/wallets/<key>.svg`. Clicking such a row closes the
  connect dialog and connects at once with `{ walletKey: <key> }`, which `connectWallet` looks up in the registry and passes as the SDK's
  `targetWallet`: the SDK then skips the wallet list and any reusable session, and starts a fresh pairing in the wallet's own view — a hand-off
  to the app on iOS, a QR code to scan with the wallet elsewhere. A target that names its Android app (`app.android`, as Unstoppable's and THORWallet's do) is
  handed the pairing on an Android phone too. Oath is an iOS app; Unstoppable and THORWallet are on iOS and Android. Their chain lists are narrower than
  WalletConnect's — Oath: Arbitrum, Avalanche, Base, BNB Smart Chain, Ethereum, THORChain; Unstoppable: Arbitrum, Avalanche,
  Base, BNB Smart Chain, Ethereum (it also signs Solana and Stellar over WalletConnect, which the SDK's connector does not offer); THORWallet:
  Arbitrum, BNB Smart Chain, Ethereum, Maya, Polygon, THORChain (its entry in WalletConnect's wallet registry, which is also where its
  `thorwallet://` link and store pages come from) — less any the connector lacks, so match on the row's `key` (`isWalletConnectTarget`) and its own
  `supportedChains`, never on `option`, which it shares with the generic WalletConnect row. Once connected, the provider alone says only
  WalletConnect, so the store keeps the row's key (`walletConnectKey`, persisted, rewritten by every WalletConnect connect) and `useWalletInfo`
  (`src/hooks/use-wallets.ts`) resolves the name and icon from it — use that, not `wallet(provider)`, wherever a connected wallet is named. One
  key names every WalletConnect account, so pairing one of these while another WalletConnect wallet is connected disconnects that wallet's
  remaining chains, and the generic row is not clickable while any WalletConnect session is up (a connect from it would reuse the named session
  and drop the name).
- **Varial** (Stellar; named Freighter before its rebrand) — still `@tcswap/wallets/freighter` (`connectFreighter`), `WalletOption.FREIGHTER`, row
  key `freighter` and `public/wallets/freighter.svg`: only the label, link and artwork changed, since the extension and its API did not. It
  injects no global, so the connect dialog detects it asynchronously (`useFreighterInstalled`); a reload restores it with `silent: true`, which
  never opens the extension's popup.
