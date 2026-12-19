# Install and offline

The app can be installed to a phone's home screen and opens with no network. The Workbox service worker precaches the shell (JS, CSS, HTML, icons) and caches Google Fonts at runtime.

## Sub-features

- `manifest` checks the name "Litrato Profit Calculator", `display: standalone`, `start_url: /`.
- `installable` checks that Chrome reports no installability errors.
- `sw-control` checks that the service worker installs and controls the page on first visit (clientsClaim).
- `offline-open` checks that a reload with the network off renders a working Calculator.

## How to get to it (user POV)

- Visit the deployed site, then use the browser's Install or Add to Home Screen option. Later, open it with no signal.

## Driving it with verify.mjs

Preconditions: `npm run build` succeeds. The journey builds and serves `vite preview` itself, because `vite dev` registers no service worker.

- **Install surface.** `Page.getAppManifest` returns the values above, and `Page.getInstallabilityErrors` returns `[]`.
- **Service worker.** `navigator.serviceWorker.controller` is set, and `caches.keys()` includes a `workbox-precache` cache.
- **Offline.** Turn on `Network.emulateNetworkConditions` with `offline: true`, then reload. Net is ₱11,500, and switching to Retail shows Break-Even 43. The journey also logs whether the Outfit font loaded, for information only. Evidence is `pwa/*-offline.png`.
- Run `--only pwa`.

## Gotchas

- Chrome reports `in-incognito` for any page in a `Target.createBrowserContext` context, so this journey uses the profile's default context.
- This does not cover a real install prompt, a real home-screen launch, or iOS Safari's own Add to Home Screen behavior.
