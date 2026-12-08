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
- **Freighter** (Stellar) — `@tcswap/wallets/freighter` (`connectFreighter`). It injects no global, so the connect dialog detects it asynchronously
  (`useFreighterInstalled`); a reload restores it with `silent: true`, which never opens the extension's popup.
