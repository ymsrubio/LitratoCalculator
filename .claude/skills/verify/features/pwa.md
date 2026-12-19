# Install and offline

The app can be installed to a phone's home screen and opens with no network. The Workbox service worker precaches the shell (JS, CSS, HTML, icons) and caches Google Fonts at runtime.

## Sub-features

- `manifest` checks the name "Litrato Profit Calculator", `display: standalone`, `start_url: /`.
- `installable` checks that Chrome reports no installability errors.
- `sw-control` checks that the service worker installs and controls the page on first visit (clientsClaim).
- `no-sdk-precache` checks that the precache holds the app bundle but not the Neon Auth SDK chunk (found by its Better Auth contents, not its name), and that the page requests no SDK chunk. `vite.config.ts` names that chunk `neon-auth-*` and leaves it out of `globPatterns` with `globIgnores`, so it's fetched at runtime only when sign-in is configured.
- `offline-open` checks that a reload with the network off renders a working Calculator.

## How to get to it (user POV)

- Visit the deployed site, then use the browser's Install or Add to Home Screen option. Later, open it with no signal.

## Driving it with verify.mjs

Preconditions: `npm run build` succeeds. The journey builds and serves `vite preview` itself, because `vite dev` registers no service worker. It builds with `VITE_NEON_AUTH_URL=''`, so the build is production with sign-in switched off whatever `.env.local` holds, and no Neon request is made.

- **Install surface.** `Page.getAppManifest` returns the values above, and `Page.getInstallabilityErrors` returns `[]`.
- **Service worker.** `navigator.serviceWorker.controller` is set, and `caches.keys()` includes a `workbox-precache` cache.
- **Precache contents.** Read each `workbox-precache` entry back from `caches`. The service worker's own fetches never appear in the page's `performance` entries, so this is the only way to see what an install downloads.
- **Offline.** Turn on `Network.emulateNetworkConditions` with `offline: true`, then reload. Net is ₱11,500, and switching to Retail shows Break-Even 43. The journey also logs whether the Outfit font loaded, for information only. Evidence is `pwa/*-offline.png`.
- Run `--only pwa`.

## Gotchas

- Chrome reports `in-incognito` for any page in a `Target.createBrowserContext` context, so this journey uses the profile's default context.
- This does not cover a real install prompt, a real home-screen launch, or iOS Safari's own Add to Home Screen behavior.
