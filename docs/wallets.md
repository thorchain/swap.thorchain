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
- **Exodus** — `@tcswap/wallets/exodus`, the browser extension. Exodus's unrelated Passkeys wallet is `@tcswap/wallets/passkeys`.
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
- **Oath Wallet** — not a connector of its own: a second row in the Mobile group (`key: 'oath'`) that connects through WalletConnect
  (`WalletOption.WALLETCONNECT`, `@tcswap/wallets` 4.3.40 or later), so it is listed under the same project-ID condition and its accounts are
  WalletConnect accounts for signing, restoring and disconnecting. Clicking the row closes the connect dialog and connects at once with
  `{ walletKey: 'oath' }`, which `connectWallet` turns into the SDK's `targetWallet` (`oathWalletconnectTarget`, plus the local icon
  `/wallets/oath.svg`): the SDK then skips the wallet list and any reusable session, and starts a fresh pairing in Oath's own view — a hand-off to
  the app on iOS, a QR code to scan with Oath elsewhere. Oath is an iOS app. Its chain list is narrower than WalletConnect's (Arbitrum, Avalanche,
  Base, BNB Smart Chain, Ethereum, THORChain, less any the connector lacks), so match on the row's `key` and its own `supportedChains`, never on
  `option`, which it shares with the generic WalletConnect row. Once connected, the provider alone says only WalletConnect, so the store keeps
  the row's key (`walletConnectKey`, persisted, rewritten by every WalletConnect connect) and `useWalletInfo` (`src/hooks/use-wallets.ts`)
  resolves the name and icon from it — use that, not `wallet(provider)`, wherever a connected wallet is named. One key names every WalletConnect
  account, so pairing Oath while another WalletConnect wallet is connected disconnects that wallet's remaining chains, and the generic row is not
  clickable while any WalletConnect session is up (a connect from it would reuse Oath's session and drop the name).
- **Freighter** (Stellar) — `@tcswap/wallets/freighter` (`connectFreighter`). It injects no global, so the connect dialog detects it asynchronously
  (`useFreighterInstalled`); a reload restores it with `silent: true`, which never opens the extension's popup.
