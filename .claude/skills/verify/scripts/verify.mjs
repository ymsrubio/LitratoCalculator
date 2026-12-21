#!/usr/bin/env node
// Drives the LitratoCalculator in real headless Chrome the way its user does,
// one journey per feature in ../features/. Usage is in ../SKILL.md.
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launchChrome, openPage, sleep } from './cdp.mjs';
import { startFakeNeon, FAKE_JWT } from './fake-neon.mjs';

const SKILL_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(SKILL_DIR, '../../..');

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const APP_DIR = resolve(opt('app-dir', REPO));
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const RUN_DIR = resolve(opt('out', join(REPO, '.claude/verify-runs', stamp)));
mkdirSync(RUN_DIR, { recursive: true });

// ── Page vocabulary: stable handles from src/components/*.tsx ─────────────
const H = `
  const visible = (e) => !!e && e.getClientRects().length > 0 && !e.closest('[hidden]');
  const byText = (sel, text) => [...document.querySelectorAll(sel)].find((e) => visible(e) && e.textContent.trim().includes(text));
  const row = (title) => [...document.querySelectorAll('.factor-row, .factor-row-dual, .misc-fees-container')]
    .find((e) => visible(e) && e.querySelector('.factor-title, .dual-title')?.textContent.includes(title));
  const dual = (rowTitle, label) => [...row(rowTitle).querySelectorAll('.dual-control-item')]
    .find((e) => e.querySelector('.dual-control-label').textContent.includes(label));
  const card = (name) => [...document.querySelectorAll('.custom-misc-card')]
    .find((e) => visible(e) && e.querySelector('.custom-misc-name').textContent.trim() === name);
  const money = (t) => Number(String(t).replace(/[^0-9.-]/g, ''));
`;
const el = (body) => `(() => { ${H} return ${body}; })()`;

const readouts = (page) => page.eval(el(`({
  net: money(document.querySelector('.profit-main-value').textContent),
  revenue: money(byText('.subbar-item', 'REVENUE').querySelector('.subbar-val').textContent),
  expenses: money(byText('.subbar-item', 'EXPENSES').querySelector('.subbar-val').textContent),
  margin: money(byText('.subbar-item', 'MARGIN').querySelector('.subbar-val').textContent),
  breakEven: document.querySelector('.breakeven-tag') ? money(document.querySelector('.breakeven-tag').textContent.match(/([\\d,]+)\\s*copies/)[1]) : null,
  mode: document.querySelector('.tab-btn.active')?.textContent.trim(),
})`));

const MODE_TAB = { package: 'Package Rental', retail: 'Retail Booth', percent: 'Percentage Cut' };
const switchMode = async (page, mode) => {
  await page.click(el(`byText('.tab-btn', ${JSON.stringify(MODE_TAB[mode])})`), `Mode tab ${mode}`);
  await page.waitUntil(el(`document.querySelector('.tab-btn.active')?.textContent.includes(${JSON.stringify(MODE_TAB[mode])})`));
};
// The app hides a toast on the previous toast's 2.5s timer, so a second
// toast can vanish before a poll sees it. Record every message as it is shown
// instead, from a MutationObserver installed before the app's own scripts.
const TOAST_RECORDER = `document.addEventListener('DOMContentLoaded', () => {
  window.__toasts = [];
  new MutationObserver(() => {
    const t = document.querySelector('.toast-msg.show')?.textContent.trim();
    if (t && window.__toasts.at(-1) !== t) window.__toasts.push(t);
  }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
});`;
const waitToast = async (page, text) => {
  await page.waitUntil(`(window.__toasts ?? []).some((t) => t.includes(${JSON.stringify(text)}))`, { label: `toast "${text}"` });
  await page.eval(`window.__toasts = window.__toasts.filter((t) => !t.includes(${JSON.stringify(text)}))`);
};

// Opens the Misc Fee or Revenue add form, fills it, and saves.
async function addRow(page, kind, { name, flat, units, price }) {
  const trigger = kind === 'misc' ? 'Add Misc Fee Item' : 'Add Product / Revenue Item';
  await page.click(el(`byText('.add-misc-trigger-btn', ${JSON.stringify(trigger)})`), trigger);
  await page.fill(el(`document.querySelector('.add-misc-form-box .form-text-input')`), name, 'row name');
  const typeBtn = flat !== undefined ? (kind === 'misc' ? 'Flat Amount' : 'Flat Revenue') : 'Units × Price';
  await page.click(el(`byText('.add-misc-form-box .type-btn', ${JSON.stringify(typeBtn)})`), typeBtn);
  const field = (label) => el(`[...document.querySelectorAll('.add-misc-form-box .form-field-group')]
    .find((g) => g.querySelector('.form-field-label')?.textContent.includes(${JSON.stringify(label)})).querySelector('input')`);
  if (flat !== undefined) {
    await page.fill(field(kind === 'misc' ? 'Expense Amount' : 'Amount'), flat, 'flat amount');
  } else {
    await page.fill(field(kind === 'misc' ? 'Number of Units' : 'Units'), units, 'units');
    await page.fill(field(kind === 'misc' ? 'Price per Unit' : 'Price'), price, 'unit price');
  }
  await page.click(el(`document.querySelector('.add-misc-form-box .form-btn-save')`), 'Save row');
  await waitToast(page, `Added ${kind === 'misc' ? 'misc fee' : 'product'}: ${name}`);
}

// ── Journey runtime ───────────────────────────────────────────────────────
class Journey {
  constructor(id, page) {
    Object.assign(this, { id, page, steps: [], shots: [] });
    this.dir = join(RUN_DIR, id);
    mkdirSync(this.dir, { recursive: true });
  }
  check(ok, claim, observed) {
    this.soft(ok, claim, observed);
    if (!ok) throw new Error(`assertion failed: ${claim}`);
  }
  // Records a failure without stopping, for sweeps that should report every
  // offending screen. The runner fails the journey afterwards.
  soft(ok, claim, observed) {
    this.steps.push({ ok: !!ok, claim, observed });
    console.log(`  ${ok ? 'PASS' : 'FAIL'} ${claim}${observed !== undefined ? `  (observed: ${JSON.stringify(observed)})` : ''}`);
  }
  eq(actual, expected, claim) {
    this.check(JSON.stringify(actual) === JSON.stringify(expected), `${claim} = ${JSON.stringify(expected)}`, actual);
  }
  async shot(name) {
    this.shots.push(await this.page.screenshot(join(this.dir, `${String(this.shots.length + 1).padStart(2, '0')}-${name}.png`)));
  }
}

const freePort = () => new Promise((res) => {
  const s = createServer();
  s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => res(port)); });
});

const started = [];
// A dev server variant gets its own process with extra env. Vite gives
// process env priority over .env.local, so a variant ignores Yuan's real
// config without reading or touching it.
const DEV_VARIANTS = {
  'dev-auth-unconfigured': { VITE_NEON_AUTH_URL: '', VITE_NEON_DATA_API_URL: '' },
  'dev-auth-unreachable': async () => ({ VITE_NEON_AUTH_URL: `http://127.0.0.1:${await freePort()}/neondb/auth`, VITE_NEON_DATA_API_URL: '' }),
  // The quotes journey runs the real SDK and app against fake-neon.mjs.
  'dev-quotes-signed-out': async () => ({ VITE_NEON_AUTH_URL: `${(await fakeNeon()).base}/signed-out/auth`, VITE_NEON_DATA_API_URL: `${(await fakeNeon()).base}/db` }),
  'dev-quotes-signed-in': async () => ({ VITE_NEON_AUTH_URL: `${(await fakeNeon()).base}/signed-in/auth`, VITE_NEON_DATA_API_URL: `${(await fakeNeon()).base}/db` }),
  // A session that changes, for the sign-in round trip (issue #20).
  'dev-session': async () => ({ VITE_NEON_AUTH_URL: `${(await fakeNeon()).base}/session/auth`, VITE_NEON_DATA_API_URL: `${(await fakeNeon()).base}/db` }),
  'dev-quotes-no-data-api': async () => ({ VITE_NEON_AUTH_URL: `${(await fakeNeon()).base}/signed-in/auth`, VITE_NEON_DATA_API_URL: '' }),
};
let fakeNeonServer;
const fakeNeon = () => (fakeNeonServer ??= startFakeNeon());

async function startServer(kind) {
  const port = await freePort();
  const variant = DEV_VARIANTS[kind];
  const extraEnv = typeof variant === 'function' ? await variant() : (variant ?? {});
  if (kind === 'preview') {
    console.log('building for preview (npm run build)...');
    // Build production as it ships with sign-in switched off, whatever
    // .env.local says. The pwa journey checks the SDK stays out of that build.
    execFileSync('npm', ['run', 'build'], { cwd: APP_DIR, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, VITE_NEON_AUTH_URL: '', VITE_NEON_DATA_API_URL: '' } });
  }
  const viteArgs = kind === 'preview' ? ['vite', 'preview'] : ['vite'];
  if (variant) viteArgs.push('--force');
  const logPath = join(RUN_DIR, `server-${kind}.log`);
  const proc = spawn('npx', [...viteArgs, '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: APP_DIR, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...extraEnv },
  });
  let log = '';
  proc.stdout.on('data', (d) => { log += d; writeFileSync(logPath, log); });
  proc.stderr.on('data', (d) => { log += d; writeFileSync(logPath, log); });
  started.push(proc);
  const url = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 150; i++) {
    try {
      const html = await (await fetch(url)).text();
      if (html.includes('<div id="root">')) {
        console.log(`${kind} server ready at ${url} (pgid ${proc.pid})`);
        return url;
      }
    } catch { /* not up yet */ }
    await sleep(200);
  }
  throw new Error(`${kind} server never served the app; see ${logPath}`);
}

const servers = {};
const serverUrl = async (kind) => (servers[kind] ??= startServer(kind));

// Opens the app and waits until the Calculator is usable, not just served.
async function openApp(page, url) {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: TOAST_RECORDER });
  await page.viewport(390, 844);
  await page.goto(url);
  await page.waitUntil(el(`visible(document.querySelector('.profit-main-value')) && visible(document.querySelector('.actions-bar'))`), { label: 'Calculator rendered' });
}

// ── Journeys (one per features/*.md) ──────────────────────────────────────
const DEFAULTS = {
  package: { net: 11500, revenue: 15000, expenses: 3500 },
  retail: { net: 14900, revenue: 22500, expenses: 7600, breakEven: 43 },
  percent: { net: 13900, revenue: 22500, expenses: 8600 },
};

const JOURNEYS = {
  async modes(j, url) {
    const { page } = j;
    await openApp(page, url);
    for (const mode of ['package', 'retail', 'percent']) {
      await switchMode(page, mode);
      const r = await readouts(page);
      j.eq(r.net, DEFAULTS[mode].net, `${mode} default Net Profit`);
      j.eq(r.revenue, DEFAULTS[mode].revenue, `${mode} default Revenue`);
      j.eq(r.expenses, DEFAULTS[mode].expenses, `${mode} default Total Expenses`);
      if (mode === 'retail') j.eq(r.breakEven, 43, 'retail default Break-Even copies');
      else j.eq(r.breakEven, null, `${mode} shows no Break-Even tag`);
      await j.shot(`mode-${mode}`);
    }
  },

  async steppers(j, url) {
    const { page } = j;
    await openApp(page, url);
    await page.click(el(`byText('.stepper-btn', '+ 1k')`), '+ 1k');
    j.eq((await readouts(page)).net, 12500, 'Package "+ 1k" raises Net Profit');
    await page.fill(el(`row('Package Price').querySelector('input')`), 20000, 'Package Price input');
    let r = await readouts(page);
    j.eq([r.revenue, r.net], [20000, 16500], 'typed Package Price 20000 -> [Revenue, Net]');
    await page.click(el(`dual('Photo Prints', 'Volume').querySelector('.stepper-plus')`), 'prints volume +');
    await page.click(el(`dual('Staff Helpers', 'Headcount').querySelector('.stepper-plus')`), 'staff count +');
    await page.fill(el(`row('Gas & Travel').querySelector('input')`), 1500, 'Gas & Travel input');
    r = await readouts(page);
    j.eq([r.expenses, r.net, r.margin], [4740, 15260, 76], '120 prints, 3 staff, 1500 travel -> [Expenses, Net, Margin%]');
    await page.click(el(`dual('Photo Prints', 'Cost').querySelector('.stepper-minus')`), 'print cost -');
    j.eq((await readouts(page)).expenses, 4620, 'print cost 12 -> 11 lowers Expenses by 120');
    await j.shot('package-edited');

    await switchMode(page, 'percent');
    await page.click(el(`byText('.stepper-btn', '+ 5%')`), '+ 5%');
    r = await readouts(page);
    j.eq(r.expenses, 8600 + 1125 + 500 + 500 - 150, 'percent: 25% cut plus shared staff/travel/print edits -> Expenses');
    await j.shot('percent-edited');
  },

  async 'line-items'(j, url) {
    const { page } = j;
    await openApp(page, url);
    const base = await readouts(page);
    await addRow(page, 'misc', { name: 'Parking', flat: 250 });
    j.eq((await readouts(page)).expenses, base.expenses + 250, 'flat Misc Fee "Parking" 250 adds to Total Expenses');
    await addRow(page, 'misc', { name: 'Props', units: 3, price: 100 });
    j.eq((await readouts(page)).expenses, base.expenses + 550, 'unit Misc Fee "Props" 3 x 100 adds 300 more');
    j.check(await page.eval(el(`row('Misc Fees').querySelector('.dual-badge').textContent.includes('850')`)), 'Misc Fees badge totals 850 (Food 300 + Parking 250 + Props 300)');
    await j.shot('misc-added');
    await page.click(el(`card('Parking').querySelector('.trash-btn')`), 'delete Parking');
    await waitToast(page, 'Removed: Parking');
    j.check(await page.eval(el(`!card('Parking')`)), 'Parking row is gone after delete');
    await page.click(el(`card('Food / Crew Meals').querySelector('.trash-btn')`), 'delete Food');
    j.eq((await readouts(page)).expenses, base.expenses, 'after deleting Parking and Food, Expenses back to baseline (Props 300 = Food 300)');

    await switchMode(page, 'retail');
    const r0 = await readouts(page);
    await addRow(page, 'revenue', { name: 'Keychain', units: 4, price: 75 });
    let r = await readouts(page);
    j.eq([r.revenue - r0.revenue, r.expenses - r0.expenses], [300, 0], 'Revenue row "Keychain" 4 x 75 -> [Revenue delta, Expenses delta]');
    j.eq(r.breakEven, 40, 'Break-Even drops to ceil((5800-300)/138)');
    j.eq(await page.eval(el(`card('Magnet Add-ons').querySelector('.dual-stepper-box input').value`)), '0', 'Magnet Add-ons stepper field shows its zero count');
    await page.click(el(`card('Magnet Add-ons').querySelector('.stepper-plus')`), 'Magnet Add-ons +');
    j.eq((await readouts(page)).revenue, r.revenue + 50, 'Magnet Add-ons stepper adds 50 revenue');
    await addRow(page, 'revenue', { name: 'Sponsorship', flat: 500 });
    j.eq((await readouts(page)).revenue, r.revenue + 550, 'flat Revenue row "Sponsorship" adds 500');
    await j.shot('revenue-added');
    await page.click(el(`card('Keychain').querySelector('.trash-btn')`), 'delete Keychain');
    await waitToast(page, 'Removed: Keychain');
    j.eq((await readouts(page)).revenue, r.revenue + 250, 'deleting Keychain removes its 300');
  },

  async actions(j, url) {
    const { page, browser } = j;
    const origin = new URL(url).origin;
    await browser.send('Browser.grantPermissions', {
      origin, browserContextId: page.browserContextId,
      permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
    });
    await openApp(page, url);

    await page.click(el(`byText('.action-btn', 'Copy Text')`), 'Copy Text');
    await waitToast(page, 'Summary copied');
    const text = await page.eval('navigator.clipboard.readText()');
    writeFileSync(join(j.dir, 'copied-report.txt'), text);
    j.check(text.includes('LITRATO PACKAGE') && text.includes('₱11,500'), 'clipboard holds the Package report with Net ₱11,500', text.split('\n')[0]);

    // Save Image has two user paths. Phones (and desktop Chrome) take the Web
    // Share sheet; browsers without file sharing get a PNG download. The OS
    // share sheet is the production boundary, so it is the one thing stubbed:
    // the stub records the File the app hands over, exactly as a phone would.
    const viewportCssH = await page.eval('innerHeight');
    const checkPng = (buf, label) => {
      const [w, h] = [buf.readUInt32BE(16), buf.readUInt32BE(20)];
      j.check(buf.subarray(1, 4).toString() === 'PNG' && h > viewportCssH * 2, `${label}: PNG is full-length (taller than 2x the viewport)`, { w, h, viewportCssH });
    };
    j.check(await page.eval(`!!navigator.canShare?.({ files: [new File(['x'], 'a.png', { type: 'image/png' })] })`), 'this Chrome supports sharing files (phone path)');
    await page.eval(`Object.defineProperty(navigator, 'share', { configurable: true, value: async (data) => {
      const f = data.files[0];
      const bytes = new Uint8Array(await f.arrayBuffer());
      let bin = ''; for (const b of bytes) bin += String.fromCharCode(b);
      window.__shared = { name: f.name, type: f.type, title: data.title, b64: btoa(bin) };
    } })`);
    await page.click(el(`byText('.action-btn', 'Save Image')`), 'Save Image (share path)');
    await waitToast(page, 'Shared full report image!');
    const shared = await page.eval('window.__shared');
    j.check(shared.name.startsWith('Litrato_Profit_Report_package_') && shared.type === 'image/png', 'share sheet received Litrato_Profit_Report_package_*.png', shared.name);
    const sharedPng = Buffer.from(shared.b64, 'base64');
    writeFileSync(join(j.dir, 'shared-report.png'), sharedPng);
    checkPng(sharedPng, 'shared image');
    j.check(await page.eval(`!document.body.classList.contains('is-exporting-active')`), 'export mode is cleaned up after sharing');
    await page.waitUntil(`!document.querySelector('.toast-msg.show')`, { timeoutMs: 5000 });

    const downloads = join(j.dir, 'downloads');
    mkdirSync(downloads, { recursive: true });
    await browser.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads, eventsEnabled: true, browserContextId: page.browserContextId });
    await page.eval(`Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined })`);
    const done = browser.waitFor('Browser.downloadProgress', (p) => p.state === 'completed' || p.state === 'canceled', 30000);
    await page.click(el(`byText('.action-btn', 'Save Image')`), 'Save Image (download path)');
    j.eq(await done.then((p) => p.state), 'completed', 'without Web Share, Save Image downloads a file');
    await waitToast(page, 'Full image saved to downloads!');
    await sleep(300);
    const file = readdirSync(downloads).find((f) => f.endsWith('.png'));
    j.check(file?.startsWith('Litrato_Profit_Report_package_'), 'download is named Litrato_Profit_Report_package_*.png', file);
    checkPng(readFileSync(join(downloads, file)), 'downloaded image');
    j.check(await page.eval(`!document.body.classList.contains('is-exporting-active')`), 'export mode is cleaned up after saving');

    await page.fill(el(`row('Package Price').querySelector('input')`), 9000, 'Package Price');
    await addRow(page, 'misc', { name: 'Parking', flat: 250 });
    await switchMode(page, 'retail');
    await page.fill(el(`row('Space Rental Fee').querySelector('input')`), 4000, 'Space Rental Fee');
    await switchMode(page, 'package');
    await page.click(el(`byText('.action-btn', 'Reset')`), 'Reset');
    await waitToast(page, 'Reset Package Rental defaults');
    j.eq((await readouts(page)).net, 11500, 'Reset restores Package defaults');
    j.check(await page.eval(el(`!card('Parking')`)), 'Reset restores the default Misc Fee rows');
    await switchMode(page, 'retail');
    j.eq(await page.eval(el(`row('Space Rental Fee').querySelector('input').value`)), '4000', 'Reset is per-Mode: Retail Space Rental keeps 4000');
    await j.shot('after-reset');
  },

  async navigation(j, url) {
    const { page } = j;
    await openApp(page, url);
    const navBtn = (label) => el(`byText('nav.bottom-nav .bottom-nav-item', ${JSON.stringify(label)})`);
    const current = () => page.eval(`document.querySelector('nav.bottom-nav [aria-current="page"]')?.textContent.trim()`);
    j.eq(await current(), 'Calculator', 'bottom bar marks Calculator current on load');
    await page.fill(el(`row('Package Price').querySelector('input')`), 17000, 'Package Price');

    for (const [label, hash, heading] of [['Ledger', '#/ledger', 'Ledger'], ['Account', '#/account', 'Account']]) {
      await page.click(navBtn(label), `nav ${label}`);
      await page.waitUntil(`location.hash === ${JSON.stringify(hash)}`);
      j.eq(await page.eval(`document.querySelector('.placeholder-title')?.textContent`), heading, `${label} tab shows its screen`);
      j.eq(await current(), label, `${label} is aria-current`);
      j.check(await page.eval(`!!document.querySelector('.profit-main-value').closest('[hidden]')`), `Calculator is hidden on ${label}`);
      await j.shot(`route-${label.toLowerCase()}`);
    }
    await page.eval('history.back()');
    await page.waitUntil(`location.hash === '#/ledger'`, { label: 'browser Back returns to Ledger' });
    j.eq(await current(), 'Ledger', 'browser Back lands on Ledger');
    await page.click(navBtn('Calculator'), 'nav Calculator');
    await page.waitUntil(`location.hash === '#/calculator'`);
    j.eq((await readouts(page)).revenue, 17000, 'Calculator kept the typed Package Price across navigation');

    await page.goto(`${url}#/account`);
    await page.reload();
    await page.waitUntil(`!!document.querySelector('.placeholder-title')`);
    j.eq(await current(), 'Account', 'deep link #/account opens Account');
    await page.goto(`${url}#/nonsense`);
    await page.reload();
    await page.waitUntil(el(`visible(document.querySelector('.profit-main-value'))`), { label: 'unknown hash falls back to Calculator' });
    j.eq(await current(), 'Calculator', 'unknown hash falls back to Calculator');
  },

  async account(j) {
    const { page } = j;
    const accountText = () => page.eval(`document.querySelector('.placeholder-screen')?.innerText ?? ''`);
    const signInButton = el(`byText('.placeholder-screen button', 'Sign in with Google')`);
    const sdkLoaded = () => page.eval(`performance.getEntriesByType('resource').some((r) => /neon[_/]auth/.test(r.name))`);

    const plain = await serverUrl('dev-auth-unconfigured');
    await openApp(page, plain);
    j.check(await page.eval(`!/sign in/i.test(document.querySelector('.route-view:not([hidden])').innerText)`), 'Calculator never asks the user to sign in');
    await page.click(el(`byText('nav.bottom-nav .bottom-nav-item', 'Account')`), 'nav Account');
    await page.waitUntil(`/Sign-in isn't available yet/.test(document.querySelector('.placeholder-screen')?.innerText ?? '')`, { label: 'unconfigured Account screen' });
    const unconfigured = await accountText();
    j.check(/keep a calculation as a Quote/.test(unconfigured), 'unconfigured Account still explains what signing in unlocks', unconfigured);
    const screen = await page.eval('document.body.innerText');
    j.check(!/VITE_|provisioning/i.test(screen), 'unconfigured Account shows no setup jargon (no VITE_ or provisioning anywhere on screen)', screen.match(/.*(VITE_|provisioning).*/i)?.[0]);
    j.check(await page.eval(`!document.querySelector('.placeholder-screen button')`), 'unconfigured Account offers no sign-in button');
    j.check(!(await sdkLoaded()), 'unconfigured page never requests the Neon Auth SDK (the service worker side is checked in pwa)');
    await j.shot('account-unconfigured');
    await page.click(el(`byText('nav.bottom-nav .bottom-nav-item', 'Calculator')`), 'nav Calculator');
    j.eq((await readouts(page)).net, DEFAULTS.package.net, 'Calculator still works after visiting Account');

    const unreachable = await serverUrl('dev-auth-unreachable');
    await openApp(page, unreachable);
    await page.click(el(`byText('nav.bottom-nav .bottom-nav-item', 'Account')`), 'nav Account');
    await page.waitUntil(`/Couldn't reach the sign-in service/.test(document.querySelector('.placeholder-screen')?.innerText ?? '')`, { label: 'unreachable Account screen' });
    j.check(await sdkLoaded(), 'configured app loads the Neon Auth SDK');
    j.check(/keep a calculation as a Quote/.test(await accountText()), 'signed-out Account explains what signing in unlocks');
    j.check(await page.eval(`!!${signInButton}`), 'signed-out Account offers Sign in with Google');
    await j.shot('account-signed-out-unreachable');
    await page.click(signInButton, 'Sign in with Google');
    await page.waitUntil(`/didn't finish/.test(document.querySelector('.placeholder-screen')?.innerText ?? '')`, { label: 'failed sign-in message' });
    j.check(await page.eval(`!!${signInButton}`), 'a failed sign-in leaves the button to try again');
    j.eq(await page.eval('location.hash'), '#/account', 'a failed sign-in stays on Account');
    await j.shot('account-sign-in-failed');

    await page.viewport(320, 700);
    const width = await page.eval('document.documentElement.scrollWidth');
    j.check(width <= 320, '320px: signed-out Account has no horizontal overflow', width);
    await j.shot('account-320');
  },

  async autosave(j, url) {
    if (!existsSync(join(APP_DIR, 'src/lib/persistence.ts'))) {
      return { skipped: `no src/lib/persistence.ts in ${APP_DIR}; autosave ships with branch refactor/extract-calculations (d846c3e)` };
    }
    const KEY = 'litrato-calculator:calculator-state:v1';
    const { page } = j;
    await openApp(page, url);
    await switchMode(page, 'retail');
    await page.fill(el(`row('Space Rental Fee').querySelector('input')`), 4200, 'Space Rental Fee');
    await addRow(page, 'misc', { name: 'Parking', flat: 250 });
    await page.waitUntil(`(localStorage.getItem(${JSON.stringify(KEY)}) ?? '').includes('Parking')`, { label: 'debounced save wrote the row' });
    const before = await readouts(page);
    await page.reload();
    await page.waitUntil(el(`visible(document.querySelector('.profit-main-value'))`));
    const after = await readouts(page);
    j.eq(after, before, 'after reload every readout and the active Mode match');
    j.check(await page.eval(el(`!!card('Parking')`)), 'custom Misc Fee row survived reload');
    await j.shot('after-reload');

    await page.fill(el(`row('Space Rental Fee').querySelector('input')`), 4300, 'Space Rental Fee');
    await page.reload();
    await page.waitUntil(el(`visible(document.querySelector('.profit-main-value'))`));
    j.eq(await page.eval(el(`row('Space Rental Fee').querySelector('input').value`)), '4300', 'an edit made <400ms before reload still persists (pagehide flush)');

    await page.click(el(`byText('.action-btn', 'Reset')`), 'Reset');
    await waitToast(page, 'Reset Retail Booth defaults');
    await sleep(600); // past the 400ms autosave debounce
    await page.reload();
    await page.waitUntil(el(`visible(document.querySelector('.profit-main-value'))`));
    j.eq((await readouts(page)).net, DEFAULTS.retail.net, 'Reset survives reload (Retail defaults restored)');

    // Plant the corrupt value before the app's scripts run: writing it from the
    // live page loses the race, because the app's pagehide flush overwrites it.
    const { identifier } = await page.send('Page.addScriptToEvaluateOnNewDocument', {
      source: `if (!sessionStorage.getItem('verify-corrupted')) { sessionStorage.setItem('verify-corrupted', '1'); localStorage.setItem(${JSON.stringify(KEY)}, '{not json'); }`,
    });
    await page.reload();
    await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await page.waitUntil(el(`visible(document.querySelector('.profit-main-value'))`), { label: 'app renders with corrupt storage' });
    j.eq((await readouts(page)).net, DEFAULTS.package.net, 'corrupt stored value degrades to shipped defaults');
  },

  async pwa(j) {
    const url = await serverUrl('preview');
    const { page, browser } = j;
    await openApp(page, url);
    await page.waitUntil('!!navigator.serviceWorker.controller', { timeoutMs: 20000, label: 'service worker controls the page' });
    j.check(true, 'service worker installed and controlling the page (clientsClaim)');
    const manifest = await page.send('Page.getAppManifest');
    const parsed = JSON.parse(manifest.data || '{}');
    j.eq([parsed.name, parsed.display, parsed.start_url], ['Litrato Profit Calculator', 'standalone', '/'], 'manifest [name, display, start_url]');
    const { installabilityErrors } = await page.send('Page.getInstallabilityErrors');
    j.eq(installabilityErrors, [], 'Chrome reports no installability errors');
    const caches = await page.eval('caches.keys()');
    j.check(caches.some((c) => c.includes('precache')), 'Workbox precache exists', caches);
    // The service worker's own downloads never show in the page's performance
    // entries, so read what it precached. The Neon Auth SDK is recognised by
    // its contents (Better Auth), not its file name, so a renamed chunk can't
    // slip past. It must stay out: a build with sign-in off never runs it.
    const precached = await page.eval(`(async () => {
      const out = [];
      for (const key of (await caches.keys()).filter((k) => k.includes('precache'))) {
        const cache = await caches.open(key);
        for (const req of await cache.keys()) {
          const body = /\\.js(\\?|$)/.test(req.url) ? await (await cache.match(req)).text() : '';
          out.push({ url: new URL(req.url).pathname, sdk: body.includes('better-auth') });
        }
      }
      return out;
    })()`);
    j.check(precached.some((e) => /\/assets\/index-.*\.js$/.test(e.url)), 'precache holds the app bundle', precached.map((e) => e.url));
    j.check(!precached.some((e) => e.sdk), 'service worker does not precache the Neon Auth SDK', precached.filter((e) => e.sdk).map((e) => e.url));
    const pageSdk = await page.eval(`performance.getEntriesByType('resource').filter((r) => /neon-auth|neon[_/]auth/.test(r.name)).map((r) => r.name)`);
    j.eq(pageSdk, [], 'production page requests no Neon Auth SDK chunk');

    await page.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await page.reload();
    await page.waitUntil(el(`visible(document.querySelector('.profit-main-value'))`), { timeoutMs: 15000, label: 'app opens offline' });
    j.eq((await readouts(page)).net, DEFAULTS.package.net, 'offline reload renders a working Calculator');
    await switchMode(page, 'retail');
    j.eq((await readouts(page)).breakEven, 43, 'offline: Mode switch and arithmetic still work');
    const font = await page.eval(`document.fonts.ready.then(() => document.fonts.check('16px Outfit'))`);
    j.check(true, `offline Outfit font available: ${font} (informational: only cached after an online visit)`);
    await j.shot('offline');
    await page.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  },

  async 'mobile-320'(j, url) {
    const { page } = j;
    await openApp(page, url);
    const overflow = () => page.eval(el(`(() => {
      const vw = document.documentElement.clientWidth;
      const offenders = [...document.querySelectorAll('button, input, .factor-row, .factor-row-dual, .custom-misc-card, .dashboard-card')]
        .filter((e) => visible(e)).map((e) => ({ e, r: e.getBoundingClientRect() }))
        .filter(({ r }) => r.right > vw + 0.5 || r.left < -0.5)
        .map(({ e, r }) => (e.className || e.tagName) + ' ' + e.textContent.trim().slice(0, 24) + ' [' + Math.round(r.left) + ',' + Math.round(r.right) + ']');
      return { scrollWidth: document.documentElement.scrollWidth, vw, offenders: offenders.slice(0, 8) };
    })()`));
    for (const width of [375, 320]) {
      await page.viewport(width, 640);
      await page.reload();
      await page.waitUntil(el(`visible(document.querySelector('.profit-main-value'))`), { label: `Calculator at ${width}px` });
      for (const mode of ['package', 'retail', 'percent']) {
        await switchMode(page, mode);
        const o = await overflow();
        j.soft(o.scrollWidth <= width && o.offenders.length === 0, `${width}px ${mode}: no horizontal overflow`, o);
        await j.shot(`${width}-${mode}`);
      }
      const nav = await page.eval(`(() => { const r = document.querySelector('nav.bottom-nav').getBoundingClientRect(); return { bottom: Math.round(r.bottom), innerHeight, width: Math.round(r.width) }; })()`);
      j.soft(nav.bottom <= nav.innerHeight && nav.width <= width, `${width}px: bottom bar fully on screen`, nav);
    }
    await switchMode(page, 'retail');
    const formTitles = () => page.eval(el(`[...document.querySelectorAll('.add-misc-form-box')].filter(visible).map((f) => f.querySelector('.form-box-title').textContent.trim())`));
    await page.click(el(`byText('.add-misc-trigger-btn', 'Add Product / Revenue Item')`), 'open revenue form');
    j.eq(await formTitles(), ['🎁 Add New Product / Revenue Item'], '320px: tapping Add Product opens the revenue form');
    await page.click(el(`byText('.add-misc-trigger-btn', 'Add Misc Fee Item')`), 'open misc form');
    j.eq((await formTitles()).length, 2, '320px: tapping Add Misc Fee opens the misc form too');
    const miscForm = `[...document.querySelectorAll('.add-misc-form-box')].find((f) => f.textContent.includes('Add New Misc Fee Item'))`;
    await page.click(el(`[...${miscForm}.querySelectorAll('.type-btn')].find((b) => b.textContent.includes('Units × Price'))`), 'misc units mode');
    j.check(await page.eval(el(`${miscForm}.querySelector('.type-btn.active').textContent.includes('Units × Price') && !!${miscForm}.textContent.includes('Number of Units')`)), '320px: Units × Price is active and shows the units fields');
    const boxes = await page.eval(el(`Object.fromEntries([...${miscForm}.querySelectorAll('.form-field-group')].filter((g) => g.querySelector('input[type=number]')).map((g) => {
      const input = g.querySelector('input');
      const s = getComputedStyle(input.closest('.factor-input-wrapper') ?? input);
      return [g.querySelector('.form-field-label').textContent.trim(), s.borderTopStyle + ' ' + s.borderTopWidth];
    }))`));
    j.soft(Object.keys(boxes).length === 2 && Object.values(boxes).every((b) => !b.startsWith('none') && parseFloat(b.split(' ')[1]) > 0), '320px: Number of Units and Price per Unit both have a visible box', boxes);
    const o = await overflow();
    j.soft(o.scrollWidth <= 320 && o.offenders.length === 0, '320px: open add-row forms do not overflow', o);
    await j.shot('320-forms-open');
    for (const label of ['Ledger', 'Account']) {
      await page.click(el(`byText('nav.bottom-nav .bottom-nav-item', ${JSON.stringify(label)})`), label);
      j.eq(await page.eval(`document.querySelector('.placeholder-title')?.textContent`), label, `320px: tapping ${label} opens its screen`);
      const r = await overflow();
      j.soft(r.scrollWidth <= 320, `320px ${label}: no horizontal overflow`, r);
      await j.shot(`320-${label.toLowerCase()}`);
    }
  },

  async quotes(j) {
    const { page } = j;
    const nav = (label) => page.click(el(`byText('nav.bottom-nav .bottom-nav-item', ${JSON.stringify(label)})`), `nav ${label}`);
    const saveButton = el(`document.querySelector('.save-quote-btn')`);
    const sheetText = () => page.eval(`document.querySelector('dialog.quote-sheet[open]')?.innerText ?? ''`);
    const actionLabels = () => page.eval(el(`[...document.querySelectorAll('.actions-bar > button')].filter(visible).map((b) => b.textContent.trim())`));
    const ledgerText = () => page.eval(`document.querySelector('.placeholder-screen')?.innerText ?? ''`);
    // A date input takes keystrokes per segment, not inserted text.
    const typeDate = async (mmddyyyy) => {
      await page.eval(`document.querySelector('dialog.quote-sheet input[type=date]').focus()`);
      for (const ch of mmddyyyy) {
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
      }
    };

    // 1. Sign-in unset: no Quote UI anywhere, the app exactly as before.
    await openApp(page, await serverUrl('dev-auth-unconfigured'));
    j.check(await page.eval(`!document.querySelector('.save-quote-btn, dialog.quote-sheet')`), 'unconfigured: the Calculator has no Save as Quote button or sheet');
    j.eq(await actionLabels(), ['Copy Text', 'Save Image', 'Reset'], 'unconfigured: the action bar is the original three buttons');
    await nav('Ledger');
    j.check(await page.eval(`!document.querySelector('.upcoming')`), 'unconfigured: the Ledger has no Upcoming section');
    j.check(/Sign-in isn't available yet/.test(await ledgerText()), 'unconfigured: the Ledger keeps its original note');
    await j.shot('unconfigured-ledger');

    // 2. Signed in but no Data API: Quotes can't work, so they don't show.
    await openApp(page, await serverUrl('dev-quotes-no-data-api'));
    await nav('Account');
    await page.waitUntil(`/You're signed in/.test(document.querySelector('.placeholder-screen')?.innerText ?? '')`, { label: 'stub signed in' });
    await nav('Calculator');
    j.check(await page.eval(`!document.querySelector('.save-quote-btn')`), 'no Data API: no Save as Quote button even when signed in');

    // 3. Signed out: Save offers sign-in, and nothing reaches the Data API.
    const fake = await fakeNeon();
    await openApp(page, await serverUrl('dev-quotes-signed-out'));
    await page.waitUntil(`!document.querySelector('.save-quote-btn')?.disabled`, { label: 'Save enabled once sign-in is known' });
    await page.click(saveButton, 'Save as Quote (signed out)');
    await page.waitUntil(`!!document.querySelector('dialog.quote-sheet[open]')`, { label: 'sheet open' });
    const signedOut = await sheetText();
    j.check(/Sign in to save Quotes/.test(signedOut) && /Sign in with Google/.test(signedOut), 'signed out: Save offers sign-in, not an error', signedOut);
    j.check(!/not saved|wrong/i.test(signedOut), 'signed out: no error message is shown', signedOut);
    await j.shot('signed-out-sheet');
    await page.click(el(`byText('dialog.quote-sheet button', 'Not now')`), 'Not now');
    await page.waitUntil(`!document.querySelector('dialog.quote-sheet[open]')`, { label: 'sheet closed' });
    await nav('Ledger');
    j.check(await page.eval(`!document.querySelector('.upcoming')`), 'signed out: the Ledger shows no Upcoming list');
    j.check(!fake.state.requests.some((r) => r.path.startsWith('/db/')), 'signed out: no request reaches the Data API');

    // 4. Signed in: save, fail, list.
    await openApp(page, await serverUrl('dev-quotes-signed-in'));
    await page.waitUntil(`!document.querySelector('.save-quote-btn')?.disabled`, { label: 'Save enabled once signed in' });
    j.eq(await actionLabels(), ['Save as Quote', 'Copy Text', 'Save Image', 'Reset'], 'signed in: Save as Quote sits above the three actions');
    await j.shot('signed-in-calculator');
    await page.click(saveButton, 'Save as Quote');
    await page.waitUntil(`!!document.querySelector('dialog.quote-sheet[open] form')`, { label: 'save form open' });
    j.check(/Package Rental/.test(await sheetText()) && /₱11,500/.test(await sheetText()), 'the sheet shows the Mode and the expected profit on screen', await sheetText());
    await page.click(el(`byText('dialog.quote-sheet button', 'Save Quote')`), 'Save Quote (empty)');
    await page.waitUntil(`/Give the Quote a name/.test(document.querySelector('dialog.quote-sheet')?.innerText ?? '')`, { label: 'name required message' });
    j.check(true, 'an empty name is refused with a plain message');
    await page.fill(el(`document.querySelector('dialog.quote-sheet input[name=record-name]')`), 'Cruz wedding', 'Quote name');
    await typeDate('03142027');
    j.eq(await page.eval(`document.querySelector('dialog.quote-sheet input[type=date]').value`), '2027-03-14', 'event date entered');
    await j.shot('signed-in-form');

    fake.state.failNextPost = true;
    await page.click(el(`byText('dialog.quote-sheet button', 'Save Quote')`), 'Save Quote (server fails)');
    await page.waitUntil(`/not saved/.test(document.querySelector('dialog.quote-sheet [role=alert]')?.textContent ?? '')`, { label: 'failure message' });
    j.check(await page.eval(`!!document.querySelector('dialog.quote-sheet[open]')`), 'a failed save keeps the sheet open with the typed values');
    j.eq(fake.state.quotes.length, 0, 'a failed save stored nothing');
    await j.shot('save-failed');

    await page.click(el(`byText('dialog.quote-sheet button', 'Save Quote')`), 'Save Quote');
    await waitToast(page, 'Saved Quote: Cruz wedding');
    j.check(await page.eval(`!document.querySelector('dialog.quote-sheet[open]')`), 'a successful save closes the sheet and shows a toast');
    const posts = fake.state.requests.filter((r) => r.method === 'POST' && r.path === '/db/rest/v1/quotes');
    const sent = JSON.parse(posts.at(-1).body);
    j.eq(posts.at(-1).headers.authorization, `Bearer ${FAKE_JWT}`, 'the save carries the Neon Auth JWT');
    j.check(!('user_id' in sent), 'the save never sends a user id', Object.keys(sent));
    j.eq([sent.name, sent.event_date, sent.mode, sent.inputs.mode], ['Cruz wedding', '2027-03-14', 'package', 'package'], 'the save records name, date and Mode');
    j.eq([sent.gross_revenue, sent.total_expenses, sent.net_profit], [15000, 3500, 11500], 'the save records the figures on screen');
    j.check(Array.isArray(sent.inputs.miscFees) && sent.inputs.miscFees.length > 0 && Array.isArray(sent.inputs.revenueItems), 'the save records the custom rows', sent.inputs.miscFees?.map((r) => r.name));

    await nav('Ledger');
    await page.waitUntil(`!!document.querySelector('.upcoming-item')`, { label: 'Upcoming list loaded' });
    const item = await page.eval(`document.querySelector('.upcoming-item').innerText`);
    j.check(/Cruz wedding/.test(item) && /Sun, Mar 14, 2027/.test(item) && /Package Rental/.test(item) && /₱11,500/.test(item), 'Upcoming shows name, date, Mode and predicted net profit', item);
    await j.shot('ledger-upcoming');

    await page.viewport(320, 700);
    const width = await page.eval('document.documentElement.scrollWidth');
    j.check(width <= 320, '320px: the Ledger with Upcoming has no horizontal overflow', width);
    await nav('Calculator');
    await page.click(saveButton, 'Save as Quote at 320px');
    await page.waitUntil(`!!document.querySelector('dialog.quote-sheet[open]')`, { label: 'sheet open at 320px' });
    const sheet = await page.eval(`(() => { const r = document.querySelector('dialog.quote-sheet[open]').getBoundingClientRect(); return { left: r.left, right: r.right, width: document.documentElement.scrollWidth }; })()`);
    j.check(sheet.left >= 0 && sheet.right <= 320 && sheet.width <= 320, '320px: the Save sheet fits the screen', sheet);
    await j.shot('sheet-320');
  },

  async jobs(j) {
    const { page } = j;
    const nav = (label) => page.click(el(`byText('nav.bottom-nav .bottom-nav-item', ${JSON.stringify(label)})`), `nav ${label}`);
    const sheetText = () => page.eval(`document.querySelector('dialog.quote-sheet[open]')?.innerText ?? ''`);
    const actionLabels = () => page.eval(el(`[...document.querySelectorAll('.actions-bar > button')].filter(visible).map((b) => b.textContent.trim())`));
    const onCalculator = () => page.eval(el(`visible(document.querySelector('.profit-main-value'))`));
    const logJob = async () => {
      await nav('Ledger');
      await page.click(el(`byText('.log-job-btn', 'Log a Job')`), 'Log a Job');
      await page.waitUntil(el(`visible(document.querySelector('.job-entry-banner'))`), { label: 'Job-entry banner' });
    };
    const typeDate = async (mmddyyyy) => {
      await page.eval(`document.querySelector('dialog.quote-sheet input[type=date]').focus()`);
      for (const ch of mmddyyyy) {
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
      }
    };

    // 1. Sign-in unset: no way to log a Job anywhere.
    await openApp(page, await serverUrl('dev-auth-unconfigured'));
    j.check(await page.eval(`!document.querySelector('.job-entry-banner, .save-job-btn')`), 'unconfigured: the Calculator has no Job-entry banner or Save Job');
    await nav('Ledger');
    j.check(await page.eval(`!document.querySelector('.log-job, .log-job-btn')`), 'unconfigured: the Ledger has no Log a Job');

    // 2. Signed out: Log a Job opens Job entry, and Save Job offers sign-in.
    const fake = await fakeNeon();
    const dbBefore = fake.state.requests.filter((r) => r.path.startsWith('/db/')).length;
    await openApp(page, await serverUrl('dev-quotes-signed-out'));
    await logJob();
    await page.waitUntil(`!document.querySelector('.save-job-btn')?.disabled`, { label: 'Save Job enabled once sign-in is known' });
    await page.click(el(`document.querySelector('.save-job-btn')`), 'Save Job (signed out)');
    await page.waitUntil(`!!document.querySelector('dialog.quote-sheet[open]')`, { label: 'sheet open' });
    const signedOut = await sheetText();
    j.check(/Sign in to log Jobs/.test(signedOut) && /Sign in with Google/.test(signedOut), 'signed out: Save Job offers sign-in, not an error', signedOut);
    await page.click(el(`byText('dialog.quote-sheet button', 'Not now')`), 'Not now');
    j.eq(fake.state.requests.filter((r) => r.path.startsWith('/db/')).length, dbBefore, 'signed out: no request reaches the Data API');

    // 3. Signed in: Log a Job → Job entry, clearly not a Quote.
    await openApp(page, await serverUrl('dev-quotes-signed-in'));
    await page.waitUntil(`!document.querySelector('.save-quote-btn')?.disabled`, { label: 'signed in' });
    await logJob();
    j.check(await onCalculator(), 'Log a Job opens the Calculator');
    const banner = await page.eval(`document.querySelector('.job-entry-banner').innerText`);
    j.check(/Logging a Job/.test(banner) && /not saved as a Quote/.test(banner), 'Job entry is labelled as logging a Job, not a Quote', banner);
    j.eq(await actionLabels(), ['Save Job', 'Copy Text', 'Save Image', 'Reset'], 'Job entry: Save Job takes the place of Save as Quote');
    const label = () => page.eval(`document.querySelector('.profit-main-label').textContent`);
    j.check(!/ESTIMATED/.test(await label()), 'Job entry: the profit readout is not called estimated', await label());
    await j.shot('job-entry');

    // Cancel leaves Job entry and brings Save as Quote back.
    await page.click(el(`byText('.job-entry-banner button', 'Cancel')`), 'Cancel Job entry');
    await page.waitUntil(`!document.querySelector('.job-entry-banner')`, { label: 'banner gone' });
    j.eq(await actionLabels(), ['Save as Quote', 'Copy Text', 'Save Image', 'Reset'], 'Cancel returns the Calculator to saving Quotes');
    j.check(/ESTIMATED NET PROFIT/.test(await label()), 'outside Job entry the readout is estimated again', await label());

    // Job entry never costs the calculation in progress (ADR-0003): Cancel
    // and a saved Job both put it back, on screen and in autosave.
    const price = () => page.eval(el(`Number(row('Package Price').querySelector('input').value)`));
    const stored = () => page.eval(`JSON.parse(localStorage.getItem('litrato-calculator:calculator-state:v1') ?? 'null')`);
    await page.fill(el(`row('Package Price').querySelector('input')`), 20000, 'Package Price (in progress)');
    await logJob();
    await page.fill(el(`row('Package Price').querySelector('input')`), 9000, 'Package Price (the Job)');
    await sleep(600);
    j.eq((await stored()).rentalPrice, 9000, 'autosave follows the Job entry edits while in Job entry');
    await page.click(el(`byText('.job-entry-banner button', 'Cancel')`), 'Cancel Job entry');
    await page.waitUntil(`!document.querySelector('.job-entry-banner')`, { label: 'banner gone' });
    j.eq(await price(), 20000, 'Cancel puts back the price from before Job entry');
    await sleep(600);
    j.eq((await stored()).rentalPrice, 20000, 'Cancel puts the earlier price back in autosave too');

    // Signing in mid Job entry reloads the page; Job entry and the earlier
    // numbers both survive it.
    await logJob();
    await page.fill(el(`row('Package Price').querySelector('input')`), 7000, 'Package Price (the Job)');
    await sleep(600);
    await page.reload();
    await page.waitUntil(el(`visible(document.querySelector('.job-entry-banner'))`), { label: 'Job entry after reload' });
    j.eq(await price(), 7000, 'after a reload, Job entry resumes with the Job numbers');
    await page.click(el(`byText('.job-entry-banner button', 'Cancel')`), 'Cancel after reload');
    await page.waitUntil(`!document.querySelector('.job-entry-banner')`, { label: 'banner gone' });
    j.eq(await price(), 20000, 'Cancel after a reload still puts back the earlier price');

    // Log the Job's real figures: Retail Booth with an extra custom row.
    await logJob();
    await switchMode(page, 'retail');
    j.check(await page.eval(`!document.querySelector('.breakeven-tag')`), 'Job entry shows no break-even prediction in Retail Booth');
    await addRow(page, 'misc', { name: 'Parking', flat: 250 });
    const shown = await readouts(page);
    await page.click(el(`document.querySelector('.save-job-btn')`), 'Save Job');
    await page.waitUntil(`!!document.querySelector('dialog.quote-sheet[open] form')`, { label: 'Job form open' });
    const form = await sheetText();
    j.check(/Log this Job/.test(form) && /Retail Booth/.test(form) && !/Quote/.test(form), 'the Job sheet names the Mode and never says Quote', form);
    const today = await page.eval(`(() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })()`);
    j.eq(await page.eval(`document.querySelector('dialog.quote-sheet input[type=date]').value`), today, "the Job date starts at today's date");
    await page.click(el(`byText('dialog.quote-sheet button', 'Save Job')`), 'Save Job (no name)');
    await page.waitUntil(`/Give the Job a name/.test(document.querySelector('dialog.quote-sheet')?.innerText ?? '')`, { label: 'name required message' });
    await page.fill(el(`document.querySelector('dialog.quote-sheet input[name=record-name]')`), 'Reyes debut', 'Job name');
    await typeDate('12192026');
    j.eq(await page.eval(`document.querySelector('dialog.quote-sheet input[type=date]').value`), '2026-12-19', 'Job date entered');
    await j.shot('job-form');

    fake.state.failNextPost = true;
    await page.click(el(`byText('dialog.quote-sheet button', 'Save Job')`), 'Save Job (server fails)');
    await page.waitUntil(`/Job was not saved/.test(document.querySelector('dialog.quote-sheet [role=alert]')?.textContent ?? '')`, { label: 'failure message' });
    j.check(await page.eval(`!!document.querySelector('dialog.quote-sheet[open]') && !!document.querySelector('.job-entry-banner')`), 'a failed save keeps the sheet open and stays in Job entry');
    j.eq(fake.state.jobs.length, 0, 'a failed save stored nothing');

    const quotesBefore = fake.state.quotes.length;
    await page.click(el(`byText('dialog.quote-sheet button', 'Save Job')`), 'Save Job');
    await waitToast(page, 'Logged Job: Reyes debut');
    j.check(await page.eval(`!document.querySelector('dialog.quote-sheet[open]') && !document.querySelector('.job-entry-banner')`), 'a good save closes the sheet, shows a toast and leaves Job entry');
    j.eq(fake.state.quotes.length, quotesBefore, 'logging a Job saves no Quote');
    const post = fake.state.requests.filter((r) => r.method === 'POST' && r.path === '/db/rest/v1/jobs').at(-1);
    const sent = JSON.parse(post.body);
    j.eq(post.headers.authorization, `Bearer ${FAKE_JWT}`, 'the save carries the Neon Auth JWT');
    j.check(!('user_id' in sent) && !('quote_id' in sent), 'the save sends no user id and no Quote', Object.keys(sent));
    j.eq([sent.name, sent.job_date, sent.mode, sent.inputs.mode], ['Reyes debut', '2026-12-19', 'retail', 'retail'], 'the Job records name, date and Mode');
    j.eq([sent.gross_revenue, sent.total_expenses, sent.net_profit], [shown.revenue, shown.expenses, shown.net], 'the Job records the figures on screen');
    j.check(sent.inputs.miscFees.some((r) => r.name === 'Parking' && r.amount === 250) && Array.isArray(sent.inputs.revenueItems), 'the Job records every input, custom rows included', sent.inputs.miscFees.map((r) => r.name));
    j.eq(await actionLabels(), ['Save as Quote', 'Copy Text', 'Save Image', 'Reset'], 'after logging, Save as Quote is back');
    const modeAfter = (await readouts(page)).mode;
    j.check(/Package Rental/.test(modeAfter), 'after a saved Job, the Calculator is back on its earlier Mode', modeAfter);
    j.eq(await price(), 20000, 'after a saved Job, the earlier price is back');
    j.check(await page.eval(el(`!card('Parking')`)), "after a saved Job, the Job's custom row is gone from the Calculator");
    await sleep(600);
    const after = await stored();
    j.check(after.mode === 'package' && after.rentalPrice === 20000 && !after.miscFees.some((r) => r.name === 'Parking'), 'after a saved Job, autosave holds the earlier calculation', after);

    // 320px: the banner and the Ledger's Log a Job fit.
    await page.viewport(320, 700);
    await logJob();
    const width = await page.eval('document.documentElement.scrollWidth');
    j.check(width <= 320, '320px: Job entry has no horizontal overflow', width);
    await j.shot('job-entry-320');
    await nav('Ledger');
    j.check((await page.eval('document.documentElement.scrollWidth')) <= 320, '320px: the Ledger with Log a Job has no horizontal overflow');
    await j.shot('ledger-320');
  },

  async 'edit-quotes'(j) {
    const { page } = j;
    const nav = (label) => page.click(el(`byText('nav.bottom-nav .bottom-nav-item', ${JSON.stringify(label)})`), `nav ${label}`);
    const sheetText = () => page.eval(`document.querySelector('dialog.quote-sheet[open]')?.innerText ?? ''`);
    const sheetOpen = (cls = 'quote-sheet') => page.waitUntil(`!!document.querySelector('dialog.${cls}[open]')`, { label: `${cls} open` });
    const sheetClosed = () => page.waitUntil(`!document.querySelector('dialog[open]')`, { label: 'every sheet closed' });
    const sheetButton = (text) => el(`byText('dialog[open] button', ${JSON.stringify(text)})`);
    const actionLabels = () => page.eval(el(`[...document.querySelectorAll('.actions-bar > button')].filter(visible).map((b) => b.textContent.trim())`));
    const bannerShown = () => page.eval(el(`visible(document.querySelector('.quote-edit-banner'))`));
    const rowNames = () => page.eval(`[...document.querySelectorAll('.upcoming-item-name')].map((e) => e.textContent.trim())`);
    const openRow = async (name) => {
      await page.click(el(`[...document.querySelectorAll('.upcoming-item-open')].find((b) => b.querySelector('.upcoming-item-name').textContent.trim() === ${JSON.stringify(name)})`), `open ${name}`);
    };
    const binFor = (name) => el(`[...document.querySelectorAll('.upcoming-item')].find((li) => li.querySelector('.upcoming-item-name').textContent.trim() === ${JSON.stringify(name)})?.querySelector('.upcoming-item-delete')`);
    const toLedgerList = async (count) => {
      await nav('Ledger');
      await page.waitUntil(`document.querySelectorAll('.upcoming-item').length === ${count}`, { label: `${count} Upcoming rows` });
    };
    const writes = (fake, method) => fake.state.requests.filter((r) => r.method === method && r.path === '/db/rest/v1/quotes');

    // 1. Sign-in unset: nothing to open, change or delete.
    await openApp(page, await serverUrl('dev-auth-unconfigured'));
    j.check(await page.eval(`!document.querySelector('.quote-edit-banner, .save-quote-changes-btn, .upcoming-item-open, .upcoming-item-delete')`), 'unconfigured: no Quote editing, opening or deleting anywhere');

    // 2. Signed in, with two saved Quotes and an unsaved calculation on screen.
    const fake = await fakeNeon();
    const seedInputs = {
      mode: 'retail', rentalPrice: 15000, sellingPricePerPrint: 180, printsSoldQty: 200, spaceRentalCost: 4000,
      commissionRate: 20, printCost: 12, printQty: 100, employeeCost: 500, employeeCount: 2, transportCost: 1000,
      miscFees: [
        { id: 'm1', name: 'Food / Crew Meals', type: 'unit', amount: 0, unitCount: 2, unitPrice: 150 },
        { id: 'm2', name: 'Lights rental', type: 'flat', amount: 800, unitCount: 0, unitPrice: 0 },
      ],
      revenueItems: [{ id: 'r1', name: 'Magnet Add-ons', type: 'unit', amount: 0, unitCount: 10, unitPrice: 50 }],
    };
    const seed = (id, name, date, inputs, net) => ({
      id, user_id: 'verify-user', name, event_date: date, mode: inputs.mode, inputs,
      gross_revenue: 1, total_expenses: 1, net_profit: net, profit_margin: 1, break_even_copies: null, breakdown: {},
      created_at: '2026-12-01T00:00:00.000Z',
    });
    fake.state.quotes = [
      seed('q-a', 'Cruz wedding', '2027-03-14', seedInputs, 27000),
      seed('q-b', 'Reyes debut', '2027-05-02', { ...seedInputs, mode: 'package', rentalPrice: 20000 }, 16500),
    ];
    const requestsBefore = fake.state.requests.length;
    await openApp(page, await serverUrl('dev-quotes-signed-in'));
    await page.click(el(`byText('.stepper-btn', '+ 1k')`), '+ 1k');
    await page.click(el(`byText('.stepper-btn', '+ 1k')`), '+ 1k');
    const before = await readouts(page);
    j.eq([before.mode, before.net], ['💼 Package Rental', 13500], 'an unsaved calculation is on screen');

    // 3. Open a Quote: its Mode and every input, custom rows included, come back.
    await toLedgerList(2);
    j.check((await page.eval(`document.querySelector('.upcoming-hint')?.textContent ?? ''`)).includes('Tap a Quote'), 'Upcoming says a Quote can be tapped to change it');
    await openRow('Cruz wedding');
    await page.waitUntil(el(`visible(document.querySelector('.quote-edit-banner'))`), { label: 'editing banner' });
    const opened = await readouts(page);
    j.eq([opened.mode, opened.revenue, opened.expenses, opened.net], ['🏪 Retail Booth', 36500, 9500, 27000], 'the Quote opens in its Mode with every input restored');
    j.check(await page.eval(el(`!!card('Lights rental')`)), 'the Quote’s custom Misc Fee row is restored');
    j.check(/Cruz wedding/.test(await page.eval(`document.querySelector('.quote-edit-banner').innerText`)), 'the banner names the Quote being changed');
    j.eq((await actionLabels())[0], 'Save changes', 'Save changes takes the place of Save as Quote');
    await j.shot('quote-opened');

    // 4. Change it and save it back over the same Quote.
    await page.click(el(`byText('.stepper-btn', '+ 500')`), '+ 500 space rental');
    j.eq((await readouts(page)).net, 26500, 'the change shows in the profit');
    await page.click(el(`document.querySelector('.save-quote-changes-btn')`), 'Save changes');
    await sheetOpen();
    j.eq(await page.eval(`[document.querySelector('dialog[open] input[name=record-name]').value, document.querySelector('dialog[open] input[type=date]').value]`), ['Cruz wedding', '2027-03-14'], 'the sheet starts with the Quote’s name and date');
    await page.fill(el(`document.querySelector('dialog[open] input[name=record-name]')`), 'Cruz–Santos wedding', 'rename');
    fake.state.failNextWrite = true;
    await page.click(sheetButton('Save changes'), 'Save changes (server fails)');
    await page.waitUntil(`/not saved/.test(document.querySelector('dialog[open] [role=alert]')?.textContent ?? '')`, { label: 'update failure message' });
    j.check(await bannerShown(), 'a failed update keeps editing, with the sheet open');
    await page.click(sheetButton('Save changes'), 'Save changes');
    await waitToast(page, 'Updated Quote: Cruz–Santos wedding');
    const patches = writes(fake, 'PATCH');
    j.eq(patches.at(-1)?.search, '?id=eq.q-a', 'the save updates that Quote by id');
    j.eq(patches.at(-1)?.headers.authorization, `Bearer ${FAKE_JWT}`, 'the update carries the Neon Auth JWT');
    const sent = JSON.parse(patches.at(-1).body);
    j.check(!('user_id' in sent) && !('id' in sent), 'the update sends no user id and no id in the body', Object.keys(sent));
    j.eq(fake.state.requests.slice(requestsBefore).filter((r) => r.method === 'POST' && r.path === '/db/rest/v1/quotes').length, 0, 'no new Quote was created');
    j.eq(fake.state.quotes.length, 2, 'there are still two Quotes');
    const stored = fake.state.quotes.find((q) => q.id === 'q-a');
    j.eq([stored.name, stored.net_profit, stored.inputs.spaceRentalCost, stored.inputs.miscFees.length], ['Cruz–Santos wedding', 26500, 4500, 2], 'the Quote holds the new name, figures and inputs');

    // 5. Saving puts back the calculation that was on screen, in autosave too.
    await sheetClosed();
    j.check(!(await bannerShown()), 'saving ends editing');
    const after = await readouts(page);
    j.eq([after.mode, after.net], [before.mode, before.net], 'the earlier unsaved calculation is back on screen');
    j.eq(await page.eval(`JSON.parse(localStorage.getItem('litrato-calculator:calculator-state:v1')).rentalPrice`), 17000, 'and back in autosave');
    j.eq((await actionLabels())[0], 'Save as Quote', 'Save as Quote is back');

    // 6. Upcoming reflects the change at once.
    await toLedgerList(2);
    const changed = await page.eval(`[...document.querySelectorAll('.upcoming-item')].map((li) => li.innerText).find((t) => t.includes('Cruz–Santos')) ?? ''`);
    j.check(/Cruz–Santos wedding/.test(changed) && /₱26,500/.test(changed), 'Upcoming shows the new name and profit', changed);
    await j.shot('upcoming-after-edit');

    // 7. Cancel puts the earlier numbers back and saves nothing.
    const patchCount = writes(fake, 'PATCH').length;
    await openRow('Reyes debut');
    await page.waitUntil(el(`visible(document.querySelector('.quote-edit-banner'))`), { label: 'editing banner' });
    j.eq((await readouts(page)).revenue, 20000, 'the second Quote opens with its own numbers');
    await page.click(el(`byText('.stepper-btn', '+ 1k')`), '+ 1k');
    await page.click(el(`document.querySelector('.quote-edit-cancel')`), 'Cancel editing');
    await page.waitUntil(el(`!visible(document.querySelector('.quote-edit-banner'))`), { label: 'banner gone' });
    j.eq((await readouts(page)).net, before.net, 'Cancel puts the earlier calculation back');
    j.eq(writes(fake, 'PATCH').length, patchCount, 'Cancel saves nothing');

    // 8. A reload while editing keeps editing that Quote, and the earlier numbers.
    await toLedgerList(2);
    await openRow('Reyes debut');
    await page.waitUntil(el(`visible(document.querySelector('.quote-edit-banner'))`), { label: 'editing banner' });
    await page.click(el(`byText('.stepper-btn', '+ 1k')`), '+ 1k');
    await sleep(600);
    await page.reload();
    await page.waitUntil(el(`visible(document.querySelector('.profit-main-value'))`), { label: 'Calculator after reload' });
    await page.waitUntil(el(`visible(document.querySelector('.quote-edit-banner'))`), { label: 'editing banner after reload' });
    j.check(/Reyes debut/.test(await page.eval(`document.querySelector('.quote-edit-banner').innerText`)), 'after a reload, the same Quote is still being changed');
    j.eq((await readouts(page)).revenue, 21000, 'after a reload, the change is still on screen');
    await j.shot('editing-after-reload');

    // 9. While a Quote is open, another can't replace it, and neither can Job entry.
    await page.waitUntil(`!document.querySelector('.save-quote-changes-btn')?.disabled`, { label: 'signed in again' });
    await toLedgerList(2);
    await openRow('Cruz–Santos wedding');
    await sheetOpen('busy-sheet');
    j.check(/Reyes debut/.test(await sheetText()) && /first/.test(await sheetText()), 'opening another Quote explains what is in the way', await sheetText());
    await j.shot('busy');
    await page.click(sheetButton('Not now'), 'Not now');
    await sheetClosed();
    await page.click(el(`byText('.log-job-btn', 'Log a Job')`), 'Log a Job while editing');
    await sheetOpen('busy-sheet');
    j.check(/Reyes debut/.test(await sheetText()), 'Log a Job while editing explains instead of starting');
    await page.click(sheetButton('Go to Calculator'), 'Go to Calculator');
    await page.waitUntil(el(`visible(document.querySelector('.quote-edit-banner'))`), { label: 'back on the Quote being changed' });
    j.check(await page.eval(el(`!visible(document.querySelector('.job-entry-banner'))`)), 'Job entry did not start');
    await page.click(el(`document.querySelector('.quote-edit-cancel')`), 'Cancel editing');
    await page.waitUntil(el(`!visible(document.querySelector('.quote-edit-banner'))`), { label: 'banner gone' });
    j.eq((await readouts(page)).net, before.net, 'Cancel after a reload still puts the earlier calculation back');

    // 10. Delete asks first, in plain words; Keep it keeps it; a failure deletes nothing.
    await toLedgerList(2);
    await page.click(binFor('Reyes debut'), 'bin for Reyes debut');
    await sheetOpen('delete-quote-sheet');
    const question = await sheetText();
    j.check(/Delete this Quote\?/.test(question) && /Reyes debut/.test(question) && /can't be undone/.test(question), 'deleting asks first, by name, and says it can’t be undone', question);
    await j.shot('delete-question');
    await page.click(sheetButton('Keep it'), 'Keep it');
    await sheetClosed();
    j.eq(writes(fake, 'DELETE').length, 0, 'Keep it sends nothing');
    j.eq((await rowNames()).length, 2, 'Keep it keeps the Quote');
    await page.click(binFor('Reyes debut'), 'bin for Reyes debut');
    await sheetOpen('delete-quote-sheet');
    fake.state.failNextWrite = true;
    await page.click(sheetButton('Delete Quote'), 'Delete Quote (server fails)');
    await page.waitUntil(`/not deleted/.test(document.querySelector('dialog[open] [role=alert]')?.textContent ?? '')`, { label: 'delete failure message' });
    j.eq(fake.state.quotes.length, 2, 'a failed delete deleted nothing');
    await page.click(sheetButton('Delete Quote'), 'Delete Quote');
    await page.waitUntil(`document.querySelectorAll('.upcoming-item').length === 1`, { label: 'row leaves Upcoming' });
    j.eq(await rowNames(), ['Cruz–Santos wedding'], 'Upcoming drops the deleted Quote at once');
    j.check(/Deleted Quote: Reyes debut/.test(await page.eval(`document.querySelector('.upcoming-notice')?.textContent ?? ''`)), 'the Ledger confirms the delete');
    j.eq(writes(fake, 'DELETE').at(-1)?.search, '?id=eq.q-b&select=id', 'the delete names that Quote by id');
    j.eq(fake.state.quotes.map((q) => q.id), ['q-a'], 'only that Quote was deleted');
    await j.shot('after-delete');

    // 11. 320px: rows, bins and the delete question fit.
    await page.viewport(320, 700);
    const fit = await page.eval(`(() => { const b = document.querySelector('.upcoming-item-delete').getBoundingClientRect(); return { width: document.documentElement.scrollWidth, bin: [Math.round(b.width), Math.round(b.height)] }; })()`);
    j.check(fit.width <= 320 && fit.bin[0] >= 44 && fit.bin[1] >= 44, '320px: Upcoming fits and the bin is at least 44px', fit);
    await page.click(binFor('Cruz–Santos wedding'), 'bin at 320px');
    await sheetOpen('delete-quote-sheet');
    const sheet = await page.eval(`(() => { const r = document.querySelector('dialog[open]').getBoundingClientRect(); return { left: r.left, right: r.right }; })()`);
    j.check(sheet.left >= 0 && sheet.right <= 320, '320px: the delete question fits the screen', sheet);
    await page.click(sheetButton('Keep it'), 'Keep it');
    await j.shot('320-upcoming');
  },

  async 'signin-carry'(j) {
    const { page } = j;
    const nav = (label) => page.click(el(`byText('nav.bottom-nav .bottom-nav-item', ${JSON.stringify(label)})`), `nav ${label}`);
    const sheetText = () => page.eval(`document.querySelector('dialog.quote-sheet[open]')?.innerText ?? ''`);
    const sheetButton = (text) => el(`byText('dialog.quote-sheet[open] button', ${JSON.stringify(text)})`);
    const draft = () => page.eval(`localStorage.getItem('litrato-calculator:calculator-state:v1')`);
    const resumeMark = () => page.eval(`sessionStorage.getItem('litrato-calculator:save-resume:v1')`);
    const accountText = () => page.eval(`document.querySelector('.placeholder-screen')?.innerText ?? ''`);
    const hasCard = (name) => page.eval(el(`!!card(${JSON.stringify(name)})`));
    const activeNav = () => page.eval(`document.querySelector('nav.bottom-nav [aria-current=page]')?.textContent.trim() ?? ''`);
    const typeDate = async (mmddyyyy) => {
      await page.eval(`document.querySelector('dialog.quote-sheet input[type=date]').focus()`);
      for (const ch of mmddyyyy) {
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
      }
    };

    // 1. Sign-in unset: nothing to sign in to from the Calculator.
    await openApp(page, await serverUrl('dev-auth-unconfigured'));
    j.check(await page.eval(`!document.querySelector('.save-record-btn, dialog.quote-sheet')`), 'unconfigured: no Save button or sign-in sheet in the Calculator');

    // 2. Signed out, a Retail calculation with a custom row, and Save tapped
    //    straight away, before the autosave debounce has fired.
    const fake = await fakeNeon();
    fake.state.session = false;
    fake.state.quotes = [];
    const url = await serverUrl('dev-session');
    await openApp(page, url);
    await page.waitUntil(`!document.querySelector('.save-quote-btn')?.disabled`, { label: 'Save enabled once signed out is known' });
    await switchMode(page, 'retail');
    await addRow(page, 'misc', { name: 'Lights rental', flat: 800 });
    const before = await readouts(page);
    await page.click(el(`document.querySelector('.save-quote-btn')`), 'Save as Quote (signed out)');
    await page.waitUntil(`!!document.querySelector('dialog.quote-sheet[open]')`, { label: 'sign-in sheet open' });
    const offer = await sheetText();
    j.check(/Sign in to save Quotes/.test(offer) && /come straight back here/.test(offer), 'signed out: Save offers sign-in and says the user comes back to save', offer);
    await j.shot('signed-out-offer');

    // 3. Sign in: Google (the stand-in) signs in and sends the browser back.
    await page.click(sheetButton('Sign in with Google'), 'Sign in with Google');
    await page.waitUntil(`!!document.querySelector('dialog.quote-sheet[open] form')`, { timeoutMs: 20000, label: 'back signed in with the save form open' });
    const social = fake.state.requests.filter((r) => r.path === '/session/auth/sign-in/social').at(-1);
    j.eq(JSON.parse(social.body).callbackURL, `${url}#/calculator`, 'Google is told to send the user back to the Calculator');
    j.eq(await page.eval('location.hash'), '#/calculator', 'back on the Calculator, not a default screen');
    j.eq(await activeNav(), 'Calculator', 'the bottom bar shows the Calculator');
    await page.waitUntil(`!location.search.includes('neon_auth_session_verifier')`, { label: "Neon's verifier is cleared from the address" });
    const after = await readouts(page);
    j.eq(after, before, 'the numbers and Mode are exactly as before signing in');
    j.check(await hasCard('Lights rental'), 'the custom row survived the round trip');
    const sheet = await sheetText();
    j.check(/Retail Booth/.test(sheet) && sheet.includes(`₱${before.net.toLocaleString('en-US')}`), 'the reopened sheet saves this same calculation (Mode and profit)', sheet);
    j.eq(await resumeMark(), null, 'the reopen request is used up');
    await j.shot('back-signed-in-sheet');

    // 4. Carry on saving it as a Quote.
    await page.fill(el(`document.querySelector('dialog.quote-sheet input[name=record-name]')`), 'Santos reunion', 'Quote name');
    await typeDate('06202027');
    await page.click(sheetButton('Save Quote'), 'Save Quote');
    await waitToast(page, 'Saved Quote: Santos reunion');
    j.eq(fake.state.quotes.length, 1, 'one Quote saved');
    const saved = fake.state.quotes[0];
    j.eq([saved.mode, saved.net_profit, saved.inputs.miscFees.some((r) => r.name === 'Lights rental')], ['retail', before.net, true], 'the Quote holds the carried calculation, custom row included');
    const draftSignedIn = await draft();

    // 5. Sign out: the page doesn't reload and the numbers stay.
    await page.eval('window.__samePage = true');
    await nav('Account');
    await page.click(el(`byText('.account-button', 'Sign out')`), 'Sign out');
    await page.waitUntil(`/Sign in to keep your work/.test(document.querySelector('.placeholder-screen')?.innerText ?? '')`, { label: 'signed out' });
    await nav('Calculator');
    j.check(await page.eval('window.__samePage === true'), 'signing out does not reload the page');
    j.eq(await readouts(page), before, 'signing out keeps the calculation on screen');
    j.check(await hasCard('Lights rental'), 'signing out keeps the custom row');
    j.eq(await draft(), draftSignedIn, 'signing out leaves the on-device draft alone');
    await page.reload();
    await page.waitUntil(el(`visible(document.querySelector('.profit-main-value'))`), { label: 'reloaded' });
    j.eq(await readouts(page), before, 'after a reload signed out, the draft still holds the numbers');

    // 6. A cancelled sign-in from Save: no sheet pops up, and a later sign-in
    //    from the Account screen doesn't open one either.
    await page.waitUntil(`!document.querySelector('.save-quote-btn')?.disabled`, { label: 'Save enabled (signed out)' });
    fake.state.cancelNextSignIn = true;
    await page.click(el(`document.querySelector('.save-quote-btn')`), 'Save as Quote (signed out again)');
    await page.waitUntil(`!!document.querySelector('dialog.quote-sheet[open]')`, { label: 'sign-in sheet open' });
    await page.click(sheetButton('Sign in with Google'), 'Sign in with Google (cancelled)');
    await page.waitUntil(`document.readyState === 'complete' && !location.search.includes('error') && !document.querySelector('.save-quote-btn')?.disabled && !!document.querySelector('.save-quote-btn')`, { timeoutMs: 20000, label: 'back after the cancelled sign-in' });
    j.check(await page.eval(`!document.querySelector('dialog[open]')`), 'a cancelled sign-in does not reopen the sheet');
    j.eq(await resumeMark(), null, 'a cancelled sign-in forgets the reopen request');
    j.eq(await readouts(page), before, 'a cancelled sign-in keeps the numbers');
    await nav('Account');
    j.check(/didn't finish|couldn't|not signed in|try again/i.test(await accountText()), 'the Account screen says the sign-in did not finish', await accountText());
    await page.click(el(`byText('.account-button', 'Sign in with Google')`), 'Sign in from Account');
    await page.waitUntil(`/You're signed in/.test(document.querySelector('.placeholder-screen')?.innerText ?? '')`, { timeoutMs: 20000, label: 'signed in from Account' });
    j.eq(await page.eval('location.hash'), '#/account', 'a sign-in from Account returns to Account');
    j.check(await page.eval(`!document.querySelector('dialog[open]')`), 'a sign-in from Account opens no Save sheet');
    await nav('Calculator');
    j.eq(await readouts(page), before, 'signing in again does not replace the draft on screen');
    await j.shot('signed-in-again');
  },

  async ledger(j) {
    const { page } = j;
    const nav = (label) => page.click(el(`byText('nav.bottom-nav .bottom-nav-item', ${JSON.stringify(label)})`), `nav ${label}`);
    const jobsText = () => page.eval(`document.querySelector('.ledger-jobs')?.innerText ?? ''`);
    const months = () => page.eval(`[...document.querySelectorAll('.ledger-month')].map((m) => ({
      name: m.querySelector('.ledger-month-name').textContent.trim(),
      total: m.querySelector('.ledger-month-total').textContent.replace(/\s+/g, ' ').trim(),
      totalClass: m.querySelector('.ledger-month-total .is-loss, .ledger-month-total .is-profit').className,
      jobs: [...m.querySelectorAll('.ledger-job-name')].map((e) => e.textContent.trim()),
    }))`);
    const toJobs = async () => {
      await nav('Ledger');
      await page.waitUntil(`!document.querySelector('.ledger-jobs')?.getAttribute('aria-busy') || document.querySelector('.ledger-jobs').getAttribute('aria-busy') === 'false'`, { label: 'Jobs loaded' });
    };

    // 1. Sign-in unset: the Ledger is exactly as before, with no Jobs section.
    await openApp(page, await serverUrl('dev-auth-unconfigured'));
    await nav('Ledger');
    j.check(await page.eval(`!document.querySelector('.ledger-jobs, .ledger-month, .job-details-sheet')`), 'unconfigured: no Jobs section or breakdown sheet');
    j.check(/Your Jobs and Business Costs will live here/.test(await page.eval(`document.querySelector('.placeholder-screen').innerText`)), 'unconfigured: the original Ledger explanation stays');

    // 2. Signed out: no Jobs list, and nothing is asked of the Data API.
    const fake = await fakeNeon();
    await openApp(page, await serverUrl('dev-quotes-signed-out'));
    const dbBefore = fake.state.requests.filter((r) => r.path === '/db/rest/v1/jobs').length;
    await nav('Ledger');
    j.check(await page.eval(`!document.querySelector('.ledger-jobs')`), 'signed out: no Jobs list');
    j.eq(fake.state.requests.filter((r) => r.path === '/db/rest/v1/jobs').length, dbBefore, 'signed out: no request for Jobs');

    // 3. Signed in with no Jobs: a friendly explanation, not a blank screen.
    fake.state.jobs = [];
    fake.state.business_costs = [];
    await openApp(page, await serverUrl('dev-quotes-signed-in'));
    await toJobs();
    await page.waitUntil(`!!document.querySelector('.ledger-empty')`, { label: 'empty state' });
    const empty = await jobsText();
    j.check(/No Jobs or Business Costs yet/.test(empty) && /Log a Job/.test(empty) && /Add a Business Cost/.test(empty) && !/couldn't|wrong|connection/i.test(empty), 'nothing yet: explains how to log a Job and add a Business Cost', empty);
    await j.shot('ledger-empty');

    // 4. Jobs in two months, mixed Modes, one a loss.
    const base = {
      rentalPrice: 15000, sellingPricePerPrint: 150, printsSoldQty: 60, spaceRentalCost: 3500, commissionRate: 20,
      printCost: 12, printQty: 100, employeeCost: 500, employeeCount: 2, transportCost: 1000,
      miscFees: [{ id: 'm1', name: 'Parking', type: 'flat', amount: 250, unitCount: 0, unitPrice: 0 }],
      revenueItems: [{ id: 'r1', name: 'Magnet Add-ons', type: 'unit', amount: 0, unitCount: 0, unitPrice: 50 }],
    };
    const breakdown = (o) => ({ photoSales: 0, printsCost: 0, staffCost: 0, organizerCut: 0, spaceRentalCost: 0, transportCost: 0, totalMiscCost: 0, totalCustomRevenue: 0, ...o });
    const seed = (id, name, date, mode, [gross, expenses, net], parts, created = '2026-12-20T00:00:00.000Z') => ({
      id, user_id: 'verify-user', name, job_date: date, mode, inputs: { ...base, mode },
      gross_revenue: gross, total_expenses: expenses, net_profit: net, profit_margin: gross > 0 ? (net / gross) * 100 : 0,
      break_even_copies: null, breakdown: breakdown(parts), created_at: created,
    });
    fake.state.jobs = [
      seed('j-nov', 'Reyes debut', '2026-11-30', 'percent', [22500, 8600, 13900], { photoSales: 22500, organizerCut: 4500, printsCost: 1800, staffCost: 1000, transportCost: 1000, totalMiscCost: 300 }),
      // The loss: 60 copies sold, ₱9,000 in, ₱10,250 out.
      seed('j-mall', 'Mall weekend', '2026-12-06', 'retail', [9000, 10250, -1250], { photoSales: 9000, spaceRentalCost: 3500, printsCost: 720, staffCost: 1000, transportCost: 1000, totalMiscCost: 250 }),
      seed('j-wed', 'Santos wedding', '2026-12-19', 'package', [15000, 3750, 11250], { printsCost: 1200, staffCost: 1000, transportCost: 1000, totalMiscCost: 250 }),
    ];
    await nav('Calculator');
    await toJobs();
    await page.waitUntil(`document.querySelectorAll('.ledger-job').length === 3`, { label: '3 Jobs listed' });
    const listed = await months();
    j.eq(listed.map((m) => m.name), ['December 2026', 'November 2026'], 'months are newest first');
    j.eq(listed.map((m) => m.jobs), [['Santos wedding', 'Mall weekend'], ['Reyes debut']], 'Jobs are newest first within each month, split by their own date');
    j.eq(listed.map((m) => m.total), ['Profit ₱10,000', 'Profit ₱13,900'], "each month totals its Jobs' net profit across Modes, the loss included");
    const row = (name) => page.eval(`(() => { const li = [...document.querySelectorAll('.ledger-job')].find((e) => e.querySelector('.ledger-job-name').textContent.trim() === ${JSON.stringify(name)}); return { text: li.innerText, loss: li.classList.contains('is-loss-row'), profitClass: li.querySelector('.ledger-job-profit').className, color: getComputedStyle(li.querySelector('.ledger-job-profit')).color }; })()`);
    const loss = await row('Mall weekend');
    const win = await row('Santos wedding');
    j.check(/Sun, Dec 6/.test(loss.text) && /Retail Booth/.test(loss.text) && /−₱1,250/.test(loss.text), 'a row shows name, date, Mode and net profit', loss.text);
    j.check(loss.loss && /is-loss/.test(loss.profitClass) && /Loss/.test(loss.text), 'a loss row is marked as a loss, in words and style', loss);
    j.check(!win.loss && /is-profit/.test(win.profitClass) && loss.color !== win.color, 'a loss looks different from a profit (--loss vs --profit)', [loss.color, win.color]);
    await j.shot('ledger-months');

    // 5. Tap a Job: its full breakdown, inputs included.
    await page.click(el(`[...document.querySelectorAll('.ledger-job-open')].find((b) => b.textContent.includes('Mall weekend'))`), 'open Mall weekend');
    await page.waitUntil(`!!document.querySelector('dialog.job-details-sheet[open]')`, { label: 'breakdown open' });
    const details = await page.eval(`document.querySelector('dialog.job-details-sheet[open]').innerText`);
    for (const [label, re] of [
      ['name and Mode', /Mall weekend[\s\S]*Retail Booth/],
      ['net profit', /Net profit\s*−₱1,250/],
      ['photo sales with copies and price', /Photo sales\s*60 copies × ₱150\s*₱9,000/],
      ['space rental', /Space rental\s*₱3,500/],
      ['staff with headcount and pay', /Staff\s*2 people × ₱500\s*₱1,000/],
      ['the custom Misc Fee row', /Parking\s*₱250/],
    ]) j.check(re.test(details), `the breakdown shows ${label}`, details.replace(/\s+/g, ' ').slice(0, 300));
    j.check(!/Magnet Add-ons/.test(details), 'a custom row that came to nothing is left out');
    await j.shot('job-breakdown');
    await page.viewport(320, 700);
    const sheet = await page.eval(`(() => { const r = document.querySelector('dialog.job-details-sheet[open]').getBoundingClientRect(); return { left: r.left, right: r.right, width: document.documentElement.scrollWidth }; })()`);
    j.check(sheet.left >= 0 && sheet.right <= 320 && sheet.width <= 320, '320px: the breakdown fits the screen', sheet);
    await j.shot('job-breakdown-320');
    await page.click(el(`byText('dialog.job-details-sheet button', 'Close')`), 'Close');
    await page.waitUntil(`!document.querySelector('dialog[open]')`, { label: 'breakdown closed' });
    j.check((await page.eval('document.documentElement.scrollWidth')) <= 320, '320px: the Ledger with Jobs has no horizontal overflow');
    await j.shot('ledger-320');
    await page.viewport(390, 844);

    // 6. Offline: the Ledger says it needs a connection instead of looking empty.
    await nav('Calculator');
    await page.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    try {
      await nav('Ledger');
      await page.waitUntil(`/needs an internet connection/.test(document.querySelector('.ledger-jobs [role=alert]')?.textContent ?? '')`, { label: 'offline message' });
      const offline = await jobsText();
      j.check(!/No Jobs or Business Costs yet/.test(offline) && !/Santos wedding/.test(offline), 'offline: says it needs a connection, with no empty-looking list', offline);
      await j.shot('ledger-offline');
    } finally {
      await page.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    }
    await page.click(el(`byText('.ledger-jobs button', 'Try again')`), 'Try again');
    await page.waitUntil(`document.querySelectorAll('.ledger-job').length === 3`, { label: 'Jobs back after reconnecting' });
    j.check(true, 'back online, Try again loads the Jobs');
  },

  async 'business-costs'(j) {
    const { page } = j;
    const nav = (label) => page.click(el(`byText('nav.bottom-nav .bottom-nav-item', ${JSON.stringify(label)})`), `nav ${label}`);
    const costRequests = (method) => fake.state.requests.filter((r) => r.path === '/db/rest/v1/business_costs' && (!method || r.method === method));
    const months = () => page.eval(`[...document.querySelectorAll('.ledger-month')].map((m) => ({
      name: m.querySelector('.ledger-month-name').textContent.trim(),
      total: m.querySelector('.ledger-month-total').textContent.replace(/\s+/g, ' ').trim(),
      loss: !!m.querySelector('.ledger-month-total .is-loss'),
      split: m.querySelector('.ledger-month-split')?.textContent.trim() ?? null,
      entries: [...m.querySelectorAll('.ledger-job-list > li')].map((li) => (li.classList.contains('ledger-cost') ? 'cost: ' : 'job: ') + li.querySelector('.ledger-job-name, .ledger-cost-name').textContent.trim()),
    }))`);
    const toLedger = async () => {
      await nav('Ledger');
      await page.waitUntil(`!!document.querySelector('.ledger-jobs') && document.querySelector('.ledger-jobs').getAttribute('aria-busy') === 'false'`, { label: 'Ledger loaded' });
    };
    const sheetOpen = (open = true) => page.waitUntil(`${open ? '!!' : '!'}document.querySelector('dialog.business-cost-sheet[open]')`, { label: open ? 'Business Cost sheet open' : 'Business Cost sheet closed' });
    const sheetButton = (text) => el(`byText('dialog.business-cost-sheet[open] button', ${JSON.stringify(text)})`);
    const field = (name) => `document.querySelector('dialog.business-cost-sheet[open] input[name=business-cost-${name}]')`;
    const typeDate = async (mmddyyyy) => {
      await page.eval(`${field('date')}.focus()`);
      for (const ch of mmddyyyy) {
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
      }
    };
    const notice = () => page.eval(`document.querySelector('.ledger-jobs .upcoming-notice')?.textContent ?? ''`);
    const openCost = (name) => page.click(el(`[...document.querySelectorAll('.ledger-cost')].find((li) => li.querySelector('.ledger-cost-name').textContent.trim() === ${JSON.stringify(name)})?.querySelector('button')`), `open ${name}`);
    let fake;

    // 1. Sign-in unset: no Business Costs anywhere, and the old words stay.
    await openApp(page, await serverUrl('dev-auth-unconfigured'));
    await nav('Ledger');
    j.check(await page.eval(`!document.querySelector('.business-cost-add-btn, .ledger-cost, .business-cost-sheet')`), 'unconfigured: no way to add a Business Cost and none listed');

    // 2. Signed out: nothing to add, and nothing asked of the Data API.
    fake = await fakeNeon();
    await openApp(page, await serverUrl('dev-quotes-signed-out'));
    const costReadsBefore = costRequests().length;
    await nav('Ledger');
    j.check(await page.eval(`!document.querySelector('.business-cost-add-btn, .ledger-cost')`), 'signed out: no Business Costs section');
    j.eq(costRequests().length, costReadsBefore, 'signed out: no request for Business Costs');

    // 3. Signed in, with Jobs in December (₱10,000 together) and November.
    const job = (id, name, date, net) => ({
      id, user_id: 'verify-user', name, job_date: date, mode: 'package', inputs: { mode: 'package', rentalPrice: 15000 },
      gross_revenue: 15000, total_expenses: 15000 - net, net_profit: net, profit_margin: (net / 15000) * 100, break_even_copies: null,
      breakdown: {}, created_at: '2026-12-20T00:00:00.000Z',
    });
    fake.state.jobs = [job('j-wed', 'Santos wedding', '2026-12-19', 11250), job('j-mall', 'Mall weekend', '2026-12-06', -1250), job('j-nov', 'Reyes debut', '2026-11-30', 13900)];
    fake.state.business_costs = [];
    await openApp(page, await serverUrl('dev-quotes-signed-in'));
    await toLedger();
    j.eq((await months()).map((m) => m.total), ['Profit ₱10,000', 'Profit ₱13,900'], 'before any Business Cost, months total their Jobs');
    j.check(await page.eval(el(`visible(document.querySelector('.business-cost-add-btn'))`)), 'signed in: Add a Business Cost is offered');

    // 4. Add one: a bad amount is refused before anything is sent.
    await page.click(el(`document.querySelector('.business-cost-add-btn')`), 'Add a Business Cost');
    await sheetOpen();
    const sheetText = await page.eval(`document.querySelector('dialog.business-cost-sheet[open]').innerText`);
    j.check(/Add a Business Cost/.test(sheetText) && /Amount paid/i.test(sheetText) && /Date paid/i.test(sheetText) && !/Mode|Package|Retail/i.test(sheetText), 'the sheet asks for a name, one amount and the date paid, with no Mode', sheetText);
    const postsBefore = costRequests('POST').length;
    await page.fill(el(field('name')), 'Printer repair', 'name');
    await page.fill(el(field('amount')), '0', 'amount');
    await page.click(sheetButton('Save Business Cost'), 'Save (amount 0)');
    await page.waitUntil(`/more than ₱0/.test(document.querySelector('dialog.business-cost-sheet [role=alert]')?.textContent ?? '')`, { label: 'amount problem' });
    j.eq(costRequests('POST').length, postsBefore, 'an amount of 0 is refused, and nothing is sent');
    await page.fill(el(field('amount')), '2,500.50', 'amount');
    await typeDate('12032026');
    fake.state.failNextPost = true;
    await page.click(sheetButton('Save Business Cost'), 'Save (server down)');
    await page.waitUntil(`/not saved/.test(document.querySelector('dialog.business-cost-sheet [role=alert]')?.textContent ?? '')`, { label: 'not saved message' });
    j.check(true, 'a server failure keeps the sheet open and says it was not saved');
    await page.click(sheetButton('Save Business Cost'), 'Save Business Cost');
    await sheetOpen(false);
    j.eq(await notice(), 'Added Business Cost: Printer repair', 'a good save is confirmed on the Ledger');
    const posted = costRequests('POST').at(-1);
    const sent = JSON.parse(posted.body);
    j.eq(sent, { name: 'Printer repair', amount: 2500.5, paid_on: '2026-12-03' }, 'the POST carries the name, amount and date paid, and no user id');
    j.eq(posted.headers.authorization, `Bearer ${FAKE_JWT}`, 'the POST carries the JWT');

    // 5. December's profit is its Jobs' net profit minus the Business Cost.
    let listed = await months();
    j.eq(listed[0].total, 'Profit ₱7,499.50', "December's profit is ₱10,000 of Jobs minus ₱2,500.50");
    j.eq(listed[0].split, 'Jobs ₱10,000 − Business Costs ₱2,500.50', 'the month says how its profit came about');
    j.eq(listed[0].entries, ['job: Santos wedding', 'job: Mall weekend', 'cost: Printer repair'], 'Jobs and Business Costs are listed together by date, newest first');
    j.eq(listed[1].total, 'Profit ₱13,900', 'November is untouched');
    j.eq(await page.eval(`document.querySelectorAll('.ledger-job').length`), 3, 'a Business Cost is not counted as a Job');
    const row = await page.eval(el(`(() => {
      const cost = document.querySelector('.ledger-cost');
      const job = document.querySelector('.ledger-job');
      const cs = getComputedStyle(cost), js = getComputedStyle(job);
      return { text: cost.innerText, icon: !!cost.querySelector('svg'), border: cs.borderTopStyle, bg: cs.backgroundColor, jobBorder: js.borderTopStyle, jobBg: js.backgroundColor };
    })()`));
    j.check(/Business Cost/i.test(row.text) && /Thu, Dec 3/.test(row.text) && /−₱2,500.5/.test(row.text) && !/Package|Retail|Percentage/.test(row.text), 'a Business Cost row shows its name, date paid, amount as money out, and the words Business Cost', row.text);
    j.check(row.icon && row.border === 'dashed' && row.jobBorder !== 'dashed' && row.bg !== row.jobBg, 'a Business Cost row looks unlike a Job (icon, dashed edge, flat background)', row);
    await j.shot('ledger-with-business-cost');

    // 6. A month with only a Business Cost shows a loss.
    await page.click(el(`document.querySelector('.business-cost-add-btn')`), 'Add a Business Cost');
    await sheetOpen();
    await page.fill(el(field('name')), 'Backdrop stand', 'name');
    await page.fill(el(field('amount')), '899', 'amount');
    await typeDate('10142026');
    await page.click(sheetButton('Save Business Cost'), 'Save Business Cost');
    await sheetOpen(false);
    listed = await months();
    j.eq(listed.map((m) => m.name), ['December 2026', 'November 2026', 'October 2026'], 'a month with only a Business Cost appears');
    j.check(listed[2].total === 'Profit −₱899' && listed[2].loss, 'October, with no Jobs, shows a loss of ₱899', listed[2]);

    // 7. Change one: the sheet starts from it, and the total follows.
    await openCost('Printer repair');
    await sheetOpen();
    j.eq(await page.eval(`['name', 'amount', 'date'].map((f) => document.querySelector('dialog.business-cost-sheet[open] input[name=business-cost-' + f + ']').value)`), ['Printer repair', '2500.50', '2026-12-03'], 'changing a Business Cost starts from what was saved');
    await page.fill(el(field('amount')), '3000', 'amount');
    await page.click(sheetButton('Save changes'), 'Save changes');
    await sheetOpen(false);
    const patch = costRequests('PATCH').at(-1);
    const printerId = fake.state.business_costs.find((c) => c.name === 'Printer repair').id;
    j.eq(patch.search, `?id=eq.${printerId}`, 'the change is a PATCH of that one row, by id');
    j.eq(JSON.parse(patch.body).amount, 3000, 'the PATCH carries the new amount');
    j.eq(fake.state.business_costs.length, 2, 'changing creates no new Business Cost');
    j.eq(await notice(), 'Updated Business Cost: Printer repair', 'the change is confirmed');
    j.eq((await months())[0].total, 'Profit ₱7,000', "December's profit follows the change");

    // 8. Delete one, after a question. Keep it sends nothing.
    const deletesBefore = costRequests('DELETE').length;
    await openCost('Backdrop stand');
    await sheetOpen();
    await page.click(sheetButton('Delete'), 'Delete');
    await page.waitUntil(`!!document.querySelector('dialog.business-cost-delete-sheet[open]')`, { label: 'delete question' });
    const question = await page.eval(`document.querySelector('dialog.business-cost-delete-sheet[open]').innerText`);
    j.check(/Delete this Business Cost\?/.test(question) && /Backdrop stand/.test(question) && /can.t be undone/.test(question), 'deleting asks first, by name, and says it cannot be undone', question);
    await j.shot('delete-question');
    await page.click(el(`byText('dialog.business-cost-delete-sheet button', 'Keep it')`), 'Keep it');
    await page.waitUntil(`!document.querySelector('dialog[open]')`, { label: 'question closed' });
    j.eq(costRequests('DELETE').length, deletesBefore, 'Keep it sends nothing');
    await openCost('Backdrop stand');
    await sheetOpen();
    await page.click(sheetButton('Delete'), 'Delete');
    await page.waitUntil(`!!document.querySelector('dialog.business-cost-delete-sheet[open]')`, { label: 'delete question' });
    await page.click(el(`byText('dialog.business-cost-delete-sheet button', 'Delete')`), 'Delete (confirm)');
    await page.waitUntil(`!document.querySelector('dialog[open]')`, { label: 'deleted' });
    j.eq(costRequests('DELETE').length, deletesBefore + 1, 'confirming sends one DELETE');
    j.eq(fake.state.business_costs.map((c) => c.name), ['Printer repair'], 'the Business Cost is gone from the database');
    j.eq((await months()).map((m) => m.name), ['December 2026', 'November 2026'], 'its month goes with it');
    j.eq(await notice(), 'Deleted Business Cost: Backdrop stand', 'the delete is confirmed');

    // 9. Never called an expense or overhead, and still there after a reload.
    await page.reload();
    await toLedger();
    j.eq((await months())[0].total, 'Profit ₱7,000', 'after a reload, December still subtracts the Business Cost');
    await openCost('Printer repair');
    await sheetOpen();
    const words = await page.eval(`[...document.querySelectorAll('.ledger-cost, .ledger-month-split, .business-cost-add, dialog.business-cost-sheet')].map((e) => e.innerText).join(' ')`);
    j.check(!/expense|overhead/i.test(words), 'no Business Cost text says "expense" or "overhead"', words.replace(/\s+/g, ' ').slice(0, 300));

    // 10. 320px: the sheet and the Ledger fit.
    await page.viewport(320, 700);
    const sheet = await page.eval(`(() => { const r = document.querySelector('dialog.business-cost-sheet[open]').getBoundingClientRect(); return { left: r.left, right: r.right }; })()`);
    j.check(sheet.left >= 0 && sheet.right <= 320, '320px: the Business Cost sheet fits', sheet);
    await j.shot('sheet-320');
    await page.click(sheetButton('Cancel'), 'Cancel');
    await sheetOpen(false);
    j.check((await page.eval('document.documentElement.scrollWidth')) <= 320, '320px: the Ledger with a Business Cost has no horizontal overflow');
    await j.shot('ledger-320');
  },

  async 'job-from-quote'(j) {
    const { page } = j;
    const nav = (label) => page.click(el(`byText('nav.bottom-nav .bottom-nav-item', ${JSON.stringify(label)})`), `nav ${label}`);
    const sheetText = () => page.eval(`document.querySelector('dialog.quote-sheet[open]')?.innerText ?? ''`);
    const actionLabels = () => page.eval(el(`[...document.querySelectorAll('.actions-bar > button')].filter(visible).map((b) => b.textContent.trim())`));
    const upcomingNames = () => page.eval(`[...document.querySelectorAll('.upcoming-item-name')].map((e) => e.textContent.trim())`);
    const toUpcoming = async (count) => {
      await nav('Ledger');
      await page.waitUntil(`document.querySelectorAll('.upcoming-item').length === ${count}`, { label: `${count} Upcoming rows` });
    };
    const logFrom = (name) => page.click(el(`[...document.querySelectorAll('.upcoming-item')].find((li) => li.querySelector('.upcoming-item-name').textContent.trim() === ${JSON.stringify(name)})?.querySelector('.upcoming-item-log')`), `Log as Job: ${name}`);
    const banner = () => page.eval(`document.querySelector('.job-entry-banner')?.innerText ?? ''`);

    // 1. Sign-in unset: no Log as Job anywhere.
    await openApp(page, await serverUrl('dev-auth-unconfigured'));
    await nav('Ledger');
    j.check(await page.eval(`!document.querySelector('.upcoming-item-log, .job-entry-banner')`), 'unconfigured: no Log as Job and no Job entry');

    // 2. Signed in, two Quotes, and an unsaved calculation on screen.
    const fake = await fakeNeon();
    const seedInputs = {
      mode: 'retail', rentalPrice: 15000, sellingPricePerPrint: 180, printsSoldQty: 200, spaceRentalCost: 4000,
      commissionRate: 20, printCost: 12, printQty: 100, employeeCost: 500, employeeCount: 2, transportCost: 1000,
      miscFees: [
        { id: 'm1', name: 'Food / Crew Meals', type: 'unit', amount: 0, unitCount: 2, unitPrice: 150 },
        { id: 'm2', name: 'Lights rental', type: 'flat', amount: 800, unitCount: 0, unitPrice: 0 },
      ],
      revenueItems: [{ id: 'r1', name: 'Magnet Add-ons', type: 'unit', amount: 0, unitCount: 10, unitPrice: 50 }],
    };
    const seed = (id, name, date, inputs, net) => ({
      id, user_id: 'verify-user', name, event_date: date, mode: inputs.mode, inputs,
      gross_revenue: 36500, total_expenses: 9500, net_profit: net, profit_margin: 74, break_even_copies: null, breakdown: {},
      created_at: '2026-12-01T00:00:00.000Z',
    });
    fake.state.quotes = [
      seed('q-a', 'Cruz wedding', '2026-12-14', seedInputs, 27000),
      seed('q-b', 'Reyes debut', '2026-12-05', { ...seedInputs, mode: 'package', rentalPrice: 20000 }, 16500),
    ];
    fake.state.jobs = [];
    await openApp(page, await serverUrl('dev-quotes-signed-in'));
    await page.click(el(`byText('.stepper-btn', '+ 1k')`), '+ 1k');
    await page.click(el(`byText('.stepper-btn', '+ 1k')`), '+ 1k');
    j.eq((await readouts(page)).net, 13500, 'an unsaved calculation is on screen');

    // 3. Log as Job opens Job entry prefilled from the Quote.
    await toUpcoming(2);
    j.eq(await page.eval(`document.querySelectorAll('.upcoming-item-log').length`), 2, 'every Upcoming Quote offers Log as Job');
    await j.shot('upcoming-log-as-job');
    await logFrom('Cruz wedding');
    await page.waitUntil(el(`visible(document.querySelector('.job-entry-banner'))`), { label: 'Job entry banner' });
    j.check(/Logging a Job from a Quote/.test(await banner()) && /Cruz wedding/.test(await banner()), 'the banner says a Job is being logged from that Quote', await banner());
    const opened = await readouts(page);
    j.eq([opened.mode, opened.revenue, opened.expenses, opened.net], ['🏪 Retail Booth', 36500, 9500, 27000], "Job entry starts from the Quote's Mode and every input");
    j.check(await page.eval(el(`!!card('Lights rental')`)), "the Quote's custom row is there too");
    j.eq((await actionLabels())[0], 'Save Job', 'Save Job is the save action');
    await j.shot('job-from-quote-entry');

    // 4. Correct what turned out differently, then save.
    await page.click(el(`byText('.stepper-btn', '+ 500')`), '+ 500 space rental');
    j.eq((await readouts(page)).net, 26500, 'the correction shows in the profit');
    await page.click(el(`document.querySelector('.save-job-btn')`), 'Save Job');
    await page.waitUntil(`!!document.querySelector('dialog.quote-sheet[open] form')`, { label: 'Job form open' });
    j.eq(await page.eval(`[document.querySelector('dialog[open] input[name=record-name]').value, document.querySelector('dialog[open] input[type=date]').value]`), ['Cruz wedding', '2026-12-14'], "the Job starts with the Quote's name and date");
    await page.click(el(`byText('dialog.quote-sheet button', 'Save Job')`), 'Save Job');
    await waitToast(page, 'Logged Job: Cruz wedding');
    const post = fake.state.requests.filter((r) => r.method === 'POST' && r.path === '/db/rest/v1/jobs').at(-1);
    const sent = JSON.parse(post.body);
    j.eq([sent.quote_id, sent.mode, sent.net_profit, sent.job_date], ['q-a', 'retail', 26500, '2026-12-14'], 'the Job is saved linked to its Quote, with the corrected figures');
    j.eq(fake.state.quotes.find((q) => q.id === 'q-a').net_profit, 27000, "the Quote's own figures are unchanged");
    j.check(await page.eval(`!document.querySelector('.job-entry-banner')`), 'saving leaves Job entry');
    const back = await readouts(page);
    j.eq([back.mode, back.net], ['💼 Package Rental', 13500], 'the calculation from before comes back');

    // 5. The Quote is frozen: it leaves Upcoming, and the Job is in the Ledger.
    await toUpcoming(1);
    j.eq(await upcomingNames(), ['Reyes debut'], 'a Quote that became a Job leaves Upcoming');
    await page.waitUntil(`document.querySelectorAll('.ledger-job').length === 1`, { label: 'Job listed' });
    j.check(/Cruz wedding[\s\S]*₱26,500/.test(await page.eval(`document.querySelector('.ledger-job').innerText`)), 'the Job is listed in the Ledger with what really happened');
    await j.shot('ledger-after-log');
    const patch = await fetch(`${fake.base}/db/rest/v1/quotes?id=eq.q-a`, {
      method: 'PATCH', headers: { Authorization: `Bearer ${FAKE_JWT}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Changed' }),
    }).then((r) => r.json());
    j.eq(patch, [], 'a frozen Quote cannot be changed (the fake mirrors 0003)');

    // 6. Another phone logs the same Quote first; a reload keeps the link.
    await logFrom('Reyes debut');
    await page.waitUntil(el(`visible(document.querySelector('.job-entry-banner'))`), { label: 'Job entry banner' });
    await page.reload();
    await page.waitUntil(el(`visible(document.querySelector('.job-entry-banner'))`), { label: 'Job entry after reload' });
    j.check(/Reyes debut/.test(await banner()), 'after a reload, Job entry still names its Quote', await banner());
    fake.state.jobs.push({ ...fake.state.jobs[0], id: 'j-other', name: 'Reyes debut', quote_id: 'q-b' });
    await page.click(el(`document.querySelector('.save-job-btn')`), 'Save Job');
    await page.waitUntil(`!!document.querySelector('dialog.quote-sheet[open] form')`, { label: 'Job form open' });
    await page.click(el(`byText('dialog.quote-sheet button', 'Save Job')`), 'Save Job (already logged)');
    await page.waitUntil(`/already been logged as a Job/.test(document.querySelector('dialog.quote-sheet [role=alert]')?.textContent ?? '')`, { label: 'already logged message' });
    j.check(true, 'a Quote already logged on another phone is refused with a plain message');
    const lastPost = JSON.parse(fake.state.requests.filter((r) => r.method === 'POST' && r.path === '/db/rest/v1/jobs').at(-1).body);
    j.eq(lastPost.quote_id, 'q-b', 'the save after the reload still named its Quote');
    await page.click(el(`byText('dialog.quote-sheet button', 'Cancel')`), 'close sheet');
    await page.click(el(`byText('.job-entry-banner button', 'Cancel')`), 'Cancel Job entry');
    await page.waitUntil(`!document.querySelector('.job-entry-banner')`, { label: 'banner gone' });
    j.eq((await readouts(page)).net, 13500, 'Cancel puts back the calculation from before');

    // 7. 320px: Upcoming with Log as Job fits.
    fake.state.jobs = fake.state.jobs.filter((x) => x.id !== 'j-other');
    await page.viewport(320, 700);
    await toUpcoming(1);
    const width = await page.eval('document.documentElement.scrollWidth');
    j.check(width <= 320, '320px: Upcoming with Log as Job has no horizontal overflow', width);
    await j.shot('upcoming-320');

    // 8. Signed out mid-way (issue #20's resume): Save Job offers sign-in,
    //    and after the Google round trip the same Job, still linked, is saved.
    await page.viewport(390, 844);
    fake.state.jobs = [];
    fake.state.session = true;
    await openApp(page, await serverUrl('dev-session'));
    await toUpcoming(2);
    await logFrom('Reyes debut');
    await page.waitUntil(el(`visible(document.querySelector('.job-entry-banner'))`), { label: 'Job entry banner' });
    await page.click(el(`byText('.stepper-btn', '+ 1k')`), '+ 1k rental price');
    const corrected = await readouts(page);
    await nav('Account');
    await page.click(el(`byText('.account-button', 'Sign out')`), 'Sign out');
    await page.waitUntil(`/Sign in to keep your work/.test(document.querySelector('.placeholder-screen')?.innerText ?? '')`, { label: 'signed out' });
    await nav('Calculator');
    await page.waitUntil(`!document.querySelector('.save-job-btn')?.disabled`, { label: 'Save Job enabled (signed out)' });
    await page.click(el(`document.querySelector('.save-job-btn')`), 'Save Job (signed out)');
    await page.waitUntil(`!!document.querySelector('dialog.quote-sheet[open]')`, { label: 'sign-in sheet open' });
    await page.click(el(`byText('dialog.quote-sheet[open] button', 'Sign in with Google')`), 'Sign in with Google');
    await page.waitUntil(`!!document.querySelector('dialog.quote-sheet[open] form')`, { timeoutMs: 20000, label: 'back signed in with the Job form open' });
    j.check(/Reyes debut/.test(await banner()), 'back from sign-in, Job entry still names its Quote', await banner());
    j.eq(await readouts(page), corrected, 'the corrected figures came through the sign-in');
    j.eq(await page.eval(`[document.querySelector('dialog[open] input[name=record-name]').value, document.querySelector('dialog[open] input[type=date]').value]`), ['Reyes debut', '2026-12-05'], "the reopened sheet still starts with the Quote's name and date");
    await page.click(el(`byText('dialog.quote-sheet button', 'Save Job')`), 'Save Job');
    await waitToast(page, 'Logged Job: Reyes debut');
    const resumed = JSON.parse(fake.state.requests.filter((r) => r.method === 'POST' && r.path === '/db/rest/v1/jobs').at(-1).body);
    j.eq([resumed.quote_id, resumed.net_profit], ['q-b', corrected.net], 'the Job saved after sign-in is linked to its Quote with the corrected profit');
    await toUpcoming(1);
    j.eq(await upcomingNames(), ['Cruz wedding'], 'that Quote leaves Upcoming');
  },

  async 'edit-jobs'(j) {
    const { page } = j;
    const nav = (label) => page.click(el(`byText('nav.bottom-nav .bottom-nav-item', ${JSON.stringify(label)})`), `nav ${label}`);
    const sheetText = () => page.eval(`document.querySelector('dialog[open]')?.innerText ?? ''`);
    const sheetOpen = (cls = 'quote-sheet') => page.waitUntil(`!!document.querySelector('dialog.${cls}[open]')`, { label: `${cls} open` });
    const sheetClosed = () => page.waitUntil(`!document.querySelector('dialog[open]')`, { label: 'every sheet closed' });
    const sheetButton = (text) => el(`byText('dialog[open] button', ${JSON.stringify(text)})`);
    const bannerShown = () => page.eval(el(`visible(document.querySelector('.quote-edit-banner'))`));
    const bannerText = () => page.eval(`document.querySelector('.quote-edit-banner')?.innerText ?? ''`);
    const actionLabels = () => page.eval(el(`[...document.querySelectorAll('.actions-bar > button')].filter(visible).map((b) => b.textContent.trim())`));
    const months = () => page.eval(`[...document.querySelectorAll('.ledger-month')].map((m) => ({
      name: m.querySelector('.ledger-month-name').textContent.trim(),
      total: m.querySelector('.ledger-month-total').textContent.replace(/\\s+/g, ' ').trim(),
      jobs: [...m.querySelectorAll('.ledger-job-name')].map((e) => e.textContent.trim()),
    }))`);
    const toLedger = async () => {
      await nav('Ledger');
      await page.waitUntil(`document.querySelector('.ledger-jobs')?.getAttribute('aria-busy') === 'false'`, { label: 'Ledger loaded' });
    };
    const openJob = async (name) => {
      await page.click(el(`[...document.querySelectorAll('.ledger-job-open')].find((b) => b.querySelector('.ledger-job-name').textContent.trim() === ${JSON.stringify(name)})`), `open ${name}`);
      await sheetOpen('job-details-sheet');
    };
    const upcomingNames = () => page.eval(`[...document.querySelectorAll('.upcoming-item-name')].map((e) => e.textContent.trim())`);
    const typeDate = async (mmddyyyy) => {
      await page.eval(`document.querySelector('dialog.quote-sheet input[type=date]').focus()`);
      for (const ch of mmddyyyy) {
        await page.send('Input.dispatchKeyEvent', { type: 'keyDown', key: ch, text: ch, unmodifiedText: ch });
        await page.send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
      }
    };

    // 1. Sign-in unset: no way to change or delete a Job anywhere.
    await openApp(page, await serverUrl('dev-auth-unconfigured'));
    await nav('Ledger');
    j.check(await page.eval(`!document.querySelector('.job-details-change, .job-details-delete, .job-delete-sheet, .save-job-changes-btn, .job-edit-cancel')`), 'unconfigured: no Job changing or deleting anywhere');

    // 2. Signed in: a Job from a Quote and two on their own, and an unsaved calculation on screen.
    const fake = await fakeNeon();
    const inputs = {
      mode: 'retail', rentalPrice: 15000, sellingPricePerPrint: 180, printsSoldQty: 200, spaceRentalCost: 4000,
      commissionRate: 20, printCost: 12, printQty: 100, employeeCost: 500, employeeCount: 2, transportCost: 1000,
      miscFees: [
        { id: 'm1', name: 'Food / Crew Meals', type: 'unit', amount: 0, unitCount: 2, unitPrice: 150 },
        { id: 'm2', name: 'Lights rental', type: 'flat', amount: 800, unitCount: 0, unitPrice: 0 },
      ],
      revenueItems: [{ id: 'r1', name: 'Magnet Add-ons', type: 'unit', amount: 0, unitCount: 10, unitPrice: 50 }],
    };
    const pkg = { ...inputs, mode: 'package', rentalPrice: 20000 };
    const record = (dateColumn) => (id, name, date, recordInputs, net, extra = {}) => ({
      id, user_id: 'verify-user', name, [dateColumn]: date, mode: recordInputs.mode, inputs: recordInputs,
      gross_revenue: net + 1000, total_expenses: 1000, net_profit: net, profit_margin: 50, break_even_copies: null, breakdown: {},
      created_at: '2026-12-01T00:00:00.000Z', ...extra,
    });
    fake.state.quotes = [record('event_date')('q-cruz', 'Cruz wedding', '2026-12-12', inputs, 21600)];
    fake.state.jobs = [
      record('job_date')('j-cruz', 'Cruz wedding', '2026-12-12', inputs, 27000, { quote_id: 'q-cruz' }),
      record('job_date')('j-mall', 'Mall weekend', '2026-12-08', pkg, 11800, { quote_id: null }),
      record('job_date')('j-nov', 'Santos reunion', '2026-11-20', pkg, 5000, { quote_id: null }),
    ];
    fake.state.business_costs = [];
    const quoteBefore = JSON.stringify(fake.state.quotes[0]);
    const requestsBefore = fake.state.requests.length;
    const jobWrites = (method) => fake.state.requests.slice(requestsBefore).filter((r) => r.method === method && r.path === '/db/rest/v1/jobs');
    await openApp(page, await serverUrl('dev-quotes-signed-in'));
    await page.click(el(`byText('.stepper-btn', '+ 1k')`), '+ 1k');
    await page.click(el(`byText('.stepper-btn', '+ 1k')`), '+ 1k');
    const before = await readouts(page);
    await toLedger();
    let listed = await months();
    j.eq(listed.map((m) => [m.name, m.total]), [['December 2026', 'Profit ₱38,800'], ['November 2026', 'Profit ₱5,000']], 'the Ledger starts with two months');
    j.eq(await upcomingNames(), [], 'the Quote behind a Job is not in Upcoming');
    const varianceOf = (name) => page.eval(`[...document.querySelectorAll('.ledger-job')].find((r) => r.querySelector('.ledger-job-name').textContent.trim() === ${JSON.stringify(name)})?.querySelector('.ledger-job-variance')?.textContent.trim() ?? null`);
    j.eq(await varianceOf('Cruz wedding'), '₱5,400 better than quoted', 'the Job from a Quote shows its variance before the edit');

    // 3. The breakdown offers Change and Delete; Change opens the Job in its own Mode, every input back.
    await openJob('Cruz wedding');
    const details = await page.eval(el(`(() => { const d = document.querySelector('dialog[open]'); return { change: visible(d.querySelector('.job-details-change')), del: visible(d.querySelector('.job-details-delete')), text: d.innerText }; })()`));
    j.check(details.change && details.del && /Change this Job/.test(details.text) && /Delete Job/.test(details.text), 'the breakdown offers Change this Job and Delete Job', details);
    await j.shot('breakdown-with-actions');
    await page.click(sheetButton('Change this Job'), 'Change this Job');
    await page.waitUntil(el(`visible(document.querySelector('.quote-edit-banner'))`), { label: 'Changing a Job banner' });
    const opened = await readouts(page);
    j.eq([opened.mode, opened.revenue, opened.expenses, opened.net], ['🏪 Retail Booth', 36500, 9500, 27000], 'the Job opens in its Mode with every input restored');
    j.check(await page.eval(el(`!!card('Lights rental')`)), 'the Job’s custom Misc Fee row is restored');
    j.check(/Changing a Job/.test(await bannerText()) && /Cruz wedding/.test(await bannerText()), 'the banner says a Job is being changed, by name', await bannerText());
    j.eq((await actionLabels())[0], 'Save changes', 'Save changes takes the place of Save as Quote');
    j.check(/^⭐ NET PROFIT ⭐$/.test(await page.eval(`document.querySelector('.profit-main-label').textContent.trim()`)) && !(await page.eval(`!!document.querySelector('.breakeven-tag')`)), 'a Job shows NET PROFIT and no break-even, as when it was logged');
    await j.shot('job-opened');

    // 4. Correct it, move it to November, and save it over the same Job.
    await page.click(el(`byText('.stepper-btn', '+ 500')`), '+ 500 space rental');
    j.eq((await readouts(page)).net, 26500, 'the correction shows in the profit');
    await page.click(el(`document.querySelector('.save-job-changes-btn')`), 'Save changes');
    await sheetOpen();
    j.eq(await page.eval(`[document.querySelector('dialog[open] input[name=record-name]').value, document.querySelector('dialog[open] input[type=date]').value]`), ['Cruz wedding', '2026-12-12'], 'the sheet starts with the Job’s name and date');
    await typeDate('11302026');
    fake.state.failNextWrite = true;
    await page.click(sheetButton('Save changes'), 'Save changes (server fails)');
    await page.waitUntil(`/not saved/.test(document.querySelector('dialog[open] [role=alert]')?.textContent ?? '')`, { label: 'update failure message' });
    j.check(await bannerShown(), 'a failed save keeps the Job open, with the sheet');
    await page.click(sheetButton('Save changes'), 'Save changes');
    await waitToast(page, 'Updated Job: Cruz wedding');
    const patch = jobWrites('PATCH').at(-1);
    j.eq(patch?.search, '?id=eq.j-cruz', 'the save updates that Job by id');
    j.eq(patch?.headers.authorization, `Bearer ${FAKE_JWT}`, 'the update carries the Neon Auth JWT');
    const sent = JSON.parse(patch.body);
    j.check(!('quote_id' in sent) && !('user_id' in sent) && !('id' in sent), 'the update never sends the Quote link, a user id or an id', Object.keys(sent));
    j.eq(jobWrites('POST').length, 0, 'no new Job was logged');
    const stored = fake.state.jobs.find((x) => x.id === 'j-cruz');
    j.eq([fake.state.jobs.length, stored.job_date, stored.net_profit, stored.inputs.spaceRentalCost, stored.quote_id], [3, '2026-11-30', 26500, 4500, 'q-cruz'], 'the Job holds the new date, figures and inputs, and keeps its Quote');
    j.eq(JSON.stringify(fake.state.quotes[0]), quoteBefore, 'the Quote it came from is unchanged');

    // 5. Saving puts back the calculation that was on screen.
    await sheetClosed();
    j.check(!(await bannerShown()), 'saving ends editing');
    j.eq((await readouts(page)).net, before.net, 'the earlier unsaved calculation is back on screen');
    j.eq((await actionLabels())[0], 'Save as Quote', 'Save as Quote is back');

    // 6. The Ledger and both months follow at once.
    await toLedger();
    listed = await months();
    j.eq(listed.map((m) => [m.name, m.total, m.jobs]), [
      ['December 2026', 'Profit ₱11,800', ['Mall weekend']],
      ['November 2026', 'Profit ₱31,500', ['Cruz wedding', 'Santos reunion']],
    ], 'the Job moved to November, and both months re-total');
    j.eq(await varianceOf('Cruz wedding'), '₱4,900 better than quoted', "the edit moves the Job's variance, against the same stored Quote");
    j.eq(await varianceOf('Mall weekend'), null, 'a Job with no Quote still shows no variance');
    await j.shot('ledger-after-edit');

    // 7. Cancel puts the earlier numbers back and saves nothing.
    const patches = jobWrites('PATCH').length;
    await openJob('Mall weekend');
    await page.click(sheetButton('Change this Job'), 'Change this Job');
    await page.waitUntil(el(`visible(document.querySelector('.quote-edit-banner'))`), { label: 'Changing a Job banner' });
    j.eq([(await readouts(page)).mode, (await readouts(page)).revenue], ['💼 Package Rental', 20000], 'a Package Job opens in Package Rental');
    await page.click(el(`byText('.stepper-btn', '+ 1k')`), '+ 1k');
    await page.click(el(`document.querySelector('.job-edit-cancel')`), 'Cancel');
    await page.waitUntil(el(`!visible(document.querySelector('.quote-edit-banner'))`), { label: 'banner gone' });
    j.eq((await readouts(page)).net, before.net, 'Cancel puts the earlier calculation back');
    j.eq(jobWrites('PATCH').length, patches, 'Cancel saves nothing');

    // 8. A reload keeps the same Job open; meanwhile nothing else can replace it.
    await toLedger();
    await openJob('Mall weekend');
    await page.click(sheetButton('Change this Job'), 'Change this Job');
    await page.waitUntil(el(`visible(document.querySelector('.quote-edit-banner'))`), { label: 'Changing a Job banner' });
    await page.click(el(`byText('.stepper-btn', '+ 1k')`), '+ 1k');
    await sleep(600);
    await page.reload();
    await page.waitUntil(el(`visible(document.querySelector('.quote-edit-banner'))`), { label: 'banner after reload' });
    j.check(/Mall weekend/.test(await bannerText()), 'after a reload, the same Job is still being changed');
    j.eq((await readouts(page)).revenue, 21000, 'after a reload, the change is still on screen');
    await page.waitUntil(`!document.querySelector('.save-job-changes-btn')?.disabled`, { label: 'signed in again' });
    await toLedger();
    await openJob('Santos reunion');
    await page.click(sheetButton('Change this Job'), 'Change another Job');
    await sheetOpen('busy-sheet');
    j.check(/changing the Job “Mall weekend”/.test(await sheetText()), 'changing another Job explains what is in the way', await sheetText());
    await page.click(sheetButton('Not now'), 'Not now');
    await sheetClosed();
    await page.click(el(`byText('.log-job-btn', 'Log a Job')`), 'Log a Job while changing a Job');
    await sheetOpen('busy-sheet');
    await page.click(sheetButton('Go to Calculator'), 'Go to Calculator');
    await page.waitUntil(el(`visible(document.querySelector('.quote-edit-banner'))`), { label: 'back on the Job' });
    j.check(await page.eval(el(`!visible(document.querySelector('.job-entry-banner'))`)), 'Job entry did not start over the Job being changed');
    await page.click(el(`document.querySelector('.job-edit-cancel')`), 'Cancel');
    await page.waitUntil(el(`!visible(document.querySelector('.quote-edit-banner'))`), { label: 'banner gone' });
    j.eq((await readouts(page)).net, before.net, 'Cancel after a reload still puts the earlier calculation back');

    // 9. Delete asks first, in plain words; Keep it keeps it; a failure deletes nothing.
    await toLedger();
    await openJob('Mall weekend');
    await page.click(sheetButton('Delete Job'), 'Delete Job');
    await sheetOpen('job-delete-sheet');
    const plain = await sheetText();
    j.check(/Delete this Job\?/.test(plain) && /Mall weekend/.test(plain) && /can't be undone/.test(plain) && !/Quote/.test(plain), 'deleting a Job on its own asks first, by name, with no Quote mentioned', plain);
    await page.click(sheetButton('Keep it'), 'Keep it');
    await sheetClosed();
    j.eq(jobWrites('DELETE').length, 0, 'Keep it sends nothing');
    await openJob('Cruz wedding');
    await page.click(sheetButton('Delete Job'), 'Delete Job');
    await sheetOpen('job-delete-sheet');
    const fromQuote = await sheetText();
    j.check(/Cruz wedding/.test(fromQuote) && /goes back to Upcoming/.test(fromQuote) && /can't be undone/.test(fromQuote), 'deleting a Job from a Quote says the Quote goes back to Upcoming', fromQuote);
    await j.shot('delete-question');
    fake.state.failNextWrite = true;
    await page.click(sheetButton('Delete Job'), 'Delete Job (server fails)');
    await page.waitUntil(`/not deleted/.test(document.querySelector('dialog[open] [role=alert]')?.textContent ?? '')`, { label: 'delete failure message' });
    j.eq(fake.state.jobs.length, 3, 'a failed delete deleted nothing');

    // 10. Deleting it: the row and its month follow, and the Quote is back in Upcoming, unchanged.
    await page.click(sheetButton('Delete Job'), 'Delete Job');
    await sheetClosed();
    await page.waitUntil(`document.querySelectorAll('.ledger-job').length === 2`, { label: 'row leaves the Ledger' });
    j.check(/Deleted Job: Cruz wedding/.test(await page.eval(`document.querySelector('.ledger-jobs .upcoming-notice')?.textContent ?? ''`)), 'the Ledger confirms the delete');
    j.eq(jobWrites('DELETE').at(-1)?.search, '?id=eq.j-cruz&select=id', 'the delete names that Job by id');
    j.eq(fake.state.jobs.map((x) => x.id), ['j-mall', 'j-nov'], 'only that Job was deleted');
    listed = await months();
    j.eq(listed.map((m) => [m.name, m.total]), [['December 2026', 'Profit ₱11,800'], ['November 2026', 'Profit ₱5,000']], "November's profit drops at once");
    await page.waitUntil(`document.querySelectorAll('.upcoming-item').length === 1`, { label: 'Quote back in Upcoming' });
    j.eq(await upcomingNames(), ['Cruz wedding'], 'the Quote is back in Upcoming');
    const back = await page.eval(`document.querySelector('.upcoming-item').innerText`);
    j.check(/₱21,600/.test(back) && (await page.eval(`!!document.querySelector('.upcoming-item-log')`)), 'as it was saved, and it can be logged as a Job again', back);
    j.eq(JSON.stringify(fake.state.quotes[0]), quoteBefore, 'the Quote itself was never changed');
    j.eq(fake.state.requests.slice(requestsBefore).filter((r) => r.path === '/db/rest/v1/quotes' && r.method !== 'GET').length, 0, 'nothing was written to the Quote');
    await j.shot('after-delete');

    // 11. 320px: the breakdown's buttons and the delete question fit.
    await page.viewport(320, 700);
    await openJob('Mall weekend');
    const fit = await page.eval(`(() => {
      const d = document.querySelector('dialog[open]').getBoundingClientRect();
      const b = [...document.querySelectorAll('dialog[open] .job-details-manage button')].map((x) => x.getBoundingClientRect());
      return { width: document.documentElement.scrollWidth, sheet: [d.left, d.right], buttons: b.map((r) => [Math.round(r.left), Math.round(r.right), Math.round(r.height)]) };
    })()`);
    j.check(fit.width <= 320 && fit.sheet[0] >= 0 && fit.sheet[1] <= 320 && fit.buttons.every(([l, r, h]) => l >= 0 && r <= 320 && h >= 44), '320px: the breakdown and its buttons fit, each at least 44px tall', fit);
    await j.shot('breakdown-320');
    await page.click(sheetButton('Delete Job'), 'Delete Job at 320px');
    await sheetOpen('job-delete-sheet');
    const sheet = await page.eval(`(() => { const r = document.querySelector('dialog[open]').getBoundingClientRect(); return [r.left, r.right]; })()`);
    j.check(sheet[0] >= 0 && sheet[1] <= 320, '320px: the delete question fits', sheet);
    await page.click(sheetButton('Keep it'), 'Keep it');
    await j.shot('320-ledger');
  },

  async variance(j) {
    const { page } = j;
    const nav = (label) => page.click(el(`byText('nav.bottom-nav .bottom-nav-item', ${JSON.stringify(label)})`), `nav ${label}`);
    const toLedger = async (jobs) => {
      await nav('Ledger');
      await page.waitUntil(`document.querySelectorAll('.ledger-job').length === ${jobs}`, { label: `${jobs} Jobs listed` });
    };
    const rowOf = (name) => page.eval(el(`(() => {
      const li = [...document.querySelectorAll('.ledger-job')].find((r) => r.querySelector('.ledger-job-name').textContent.trim() === ${JSON.stringify(name)});
      const v = li.querySelector('.ledger-job-variance');
      return { text: li.innerText, variance: v?.textContent.trim() ?? null, cls: v?.className ?? '', color: v ? getComputedStyle(v).color : null };
    })()`));
    const openJob = async (name) => {
      await page.click(el(`[...document.querySelectorAll('.ledger-job')].find((r) => r.querySelector('.ledger-job-name').textContent.trim() === ${JSON.stringify(name)})?.querySelector('button')`), `open ${name}`);
      await page.waitUntil(`!!document.querySelector('dialog.job-details-sheet[open]')`, { label: 'breakdown open' });
      return page.eval(`document.querySelector('dialog.job-details-sheet[open]').innerText`);
    };
    const closeJob = async () => {
      await page.click(el(`byText('dialog.job-details-sheet button', 'Close')`), 'Close');
      await page.waitUntil(`!document.querySelector('dialog[open]')`, { label: 'breakdown closed' });
    };
    const colors = () => page.eval(`(() => { const s = getComputedStyle(document.documentElement); const probe = (v) => { const e = document.createElement('span'); e.style.color = 'var(' + v + ')'; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c; }; return { profit: probe('--profit'), loss: probe('--loss') }; })()`);

    // 1. Sign-in unset: no variance anywhere.
    await openApp(page, await serverUrl('dev-auth-unconfigured'));
    await nav('Ledger');
    j.check(await page.eval(`!document.querySelector('.ledger-job-variance, .job-details-variance')`), 'unconfigured: no variance shown');

    // 2. Signed in: two Jobs from Quotes (one worse, one better) and one with none.
    const fake = await fakeNeon();
    const quoteWrites = () => fake.state.requests.filter((r) => r.path === '/db/rest/v1/quotes' && r.method !== 'GET').length;
    const quoteWritesBefore = quoteWrites();
    fake.state.business_costs = [];
    const breakdown = (o) => ({ photoSales: 0, printsCost: 0, staffCost: 0, organizerCut: 0, spaceRentalCost: 0, transportCost: 0, totalMiscCost: 0, totalCustomRevenue: 0, ...o });
    const inputs = (mode) => ({ mode, rentalPrice: 15000, sellingPricePerPrint: 150, printsSoldQty: 200, spaceRentalCost: 4000, commissionRate: 20, printCost: 12, printQty: 100, employeeCost: 500, employeeCount: 2, transportCost: 1000, miscFees: [], revenueItems: [] });
    const figs = (gross, parts) => {
      const b = breakdown(parts);
      const out = b.printsCost + b.staffCost + b.organizerCut + b.spaceRentalCost + b.transportCost + b.totalMiscCost;
      return { gross_revenue: gross, total_expenses: out, net_profit: gross - out, profit_margin: ((gross - out) / gross) * 100, break_even_copies: null, breakdown: b };
    };
    // The Quote's STORED prediction. Its inputs would compute to something else
    // today: the Ledger must show what was stored, never a recalculation.
    const cruzQuote = figs(30000, { photoSales: 30000, spaceRentalCost: 4000, printsCost: 2400, staffCost: 1000, transportCost: 1000 });
    fake.state.quotes = [
      { id: 'q-cruz', user_id: 'verify-user', name: 'Cruz wedding', event_date: '2026-12-12', mode: 'retail', inputs: inputs('retail'), ...cruzQuote, created_at: '2026-11-01T00:00:00.000Z' },
      { id: 'q-reyes', user_id: 'verify-user', name: 'Reyes debut', event_date: '2026-12-05', mode: 'package', inputs: inputs('package'), ...figs(15000, { printsCost: 1200, staffCost: 1000, transportCost: 1000 }), created_at: '2026-11-02T00:00:00.000Z' },
    ];
    const job = (id, name, date, mode, quoteId, f) => ({ id, user_id: 'verify-user', name, job_date: date, mode, inputs: inputs(mode), quote_id: quoteId, ...f, created_at: '2026-12-15T00:00:00.000Z' });
    fake.state.jobs = [
      // Prints cost ₱1,500 more than quoted: ₱1,500 worse.
      job('j-cruz', 'Cruz wedding', '2026-12-12', 'retail', 'q-cruz', figs(30000, { photoSales: 30000, spaceRentalCost: 4000, printsCost: 3900, staffCost: 1000, transportCost: 1000 })),
      // Package price ₱2,000 higher, gas ₱250.50 lower: ₱2,250.50 better.
      job('j-reyes', 'Reyes debut', '2026-12-05', 'package', 'q-reyes', figs(17000, { printsCost: 1200, staffCost: 1000, transportCost: 749.5 })),
      job('j-mall', 'Mall weekend', '2026-12-08', 'package', null, figs(15000, { printsCost: 1200, staffCost: 1000, transportCost: 1000 })),
    ];
    await openApp(page, await serverUrl('dev-quotes-signed-in'));
    await toLedger(3);
    const { profit, loss } = await colors();
    const cruz = await rowOf('Cruz wedding');
    j.eq(cruz.variance, '₱1,500 worse than quoted', 'a Job from a Quote shows its variance on its row, in words');
    j.check(/is-loss/.test(cruz.cls) && cruz.color === loss, 'worse is coloured --loss', [cruz.cls, cruz.color, loss]);
    const reyes = await rowOf('Reyes debut');
    j.eq(reyes.variance, '₱2,250.50 better than quoted', 'better is said in words, to the centavo');
    j.check(/is-profit/.test(reyes.cls) && reyes.color === profit, 'better is coloured --profit', [reyes.cls, reyes.color, profit]);
    const mall = await rowOf('Mall weekend');
    j.eq(mall.variance, null, 'a Job with no Quote shows no variance at all');
    j.check(!/quoted/i.test(mall.text), 'not even a zero', mall.text);
    await j.shot('ledger-variance');

    // 3. The breakdown: predicted, real and the variance, then what differed.
    const details = await openJob('Cruz wedding');
    for (const [re, label] of [
      [/Compared with the Quote/i, 'a Compared with the Quote section'],
      [/Predicted net profit\s*₱21,600/i, "the Quote's stored net profit (₱21,600)"],
      [/Real net profit\s*₱20,100/i, "the Job's net profit (₱20,100)"],
      [/₱1,500 worse than quoted/, 'the variance in words'],
      [/Prints[\s\S]*Quoted ₱2,400, really ₱3,900[\s\S]*₱1,500 more than quoted · Worse/, 'the line that differed, and that it hurt'],
    ]) j.check(re.test(details), `the breakdown shows ${label}`, details.replace(/\s+/g, ' ').slice(0, 400));
    j.eq(await page.eval(`[...document.querySelectorAll('.job-details-variance-lines .job-details-label')].map((e) => e.firstChild.textContent.trim())`), ['Prints', 'Total expenses'], 'only the lines that differed are compared; matching ones are left out');
    await j.shot('breakdown-variance');
    await page.viewport(320, 700);
    const sheet = await page.eval(`(() => { const r = document.querySelector('dialog.job-details-sheet[open]').getBoundingClientRect(); return { left: r.left, right: r.right }; })()`);
    j.check(sheet.left >= 0 && sheet.right <= 320, '320px: the breakdown with its variance fits', sheet);
    j.check(await page.eval(`[...document.querySelectorAll('.job-details-variance *')].every((e) => e.getBoundingClientRect().right <= 320.5)`), '320px: nothing in the comparison runs off the screen');
    await j.shot('breakdown-variance-320');
    await closeJob();
    j.check((await page.eval('document.documentElement.scrollWidth')) <= 320, '320px: the Ledger with variances has no horizontal overflow');
    await page.viewport(390, 844);
    const mallDetails = await openJob('Mall weekend');
    j.check(!/Compared with the Quote|quoted/i.test(mallDetails), 'a Job with no Quote has no comparison in its breakdown', mallDetails.replace(/\s+/g, ' ').slice(0, 200));
    await closeJob();

    // 4. The Job's figures change: its variance follows, and the Quote's prediction does not move.
    const quoteBefore = JSON.stringify(fake.state.quotes[0]);
    Object.assign(fake.state.jobs[0], figs(30000, { photoSales: 30000, spaceRentalCost: 4000, printsCost: 1900, staffCost: 1000, transportCost: 1000 }));
    await page.reload();
    await toLedger(3);
    j.eq((await rowOf('Cruz wedding')).variance, '₱500 better than quoted', "when the Job's figures change, its variance follows");
    j.eq(JSON.stringify(fake.state.quotes[0]), quoteBefore, "the Quote's stored prediction is unchanged");
    j.eq(quoteWrites(), quoteWritesBefore, 'showing variance never writes to a Quote');

    // 5. End to end: Log as Job from a Quote, change one figure, and its variance appears.
    fake.state.quotes.push({ id: 'q-santos', user_id: 'verify-user', name: 'Santos reunion', event_date: '2026-12-20', mode: 'package', inputs: inputs('package'), ...figs(15000, { printsCost: 1200, staffCost: 1000, transportCost: 1000 }), created_at: '2026-11-03T00:00:00.000Z' });
    await page.reload();
    await nav('Ledger');
    await page.waitUntil(`document.querySelectorAll('.upcoming-item').length === 1`, { label: 'the new Quote in Upcoming' });
    await page.click(el(`document.querySelector('.upcoming-item-log')`), 'Log as Job');
    await page.waitUntil(el(`visible(document.querySelector('.job-entry-banner'))`), { label: 'Job entry' });
    await page.click(el(`byText('.stepper-btn', '+ 1k')`), '+ 1k package price');
    await page.click(el(`document.querySelector('.save-job-btn')`), 'Save Job');
    await page.waitUntil(`!!document.querySelector('dialog.quote-sheet[open] form')`, { label: 'Job form open' });
    await page.click(el(`byText('dialog.quote-sheet button', 'Save Job')`), 'Save Job');
    await waitToast(page, 'Logged Job: Santos reunion');
    await toLedger(4);
    j.eq((await rowOf('Santos reunion')).variance, '₱1,000 better than quoted', 'a Job just logged from a Quote shows its variance');
    await j.shot('logged-from-quote');

    // 6. A Job naming a Quote that can't be read says so, rather than look like a Job with no Quote.
    const santos = fake.state.jobs.find((x) => x.name === 'Santos reunion');
    fake.state.quotes = fake.state.quotes.filter((q) => q.id !== santos.quote_id);
    await page.reload();
    await toLedger(4);
    const unread = await rowOf('Santos reunion');
    j.eq(unread.variance, 'Quote not available', 'a Job whose Quote is missing says Quote not available on its row');
    j.check(!/than quoted/.test(unread.text), 'and shows no variance', unread.text);
    j.eq((await rowOf('Mall weekend')).variance, null, 'a Job with no Quote still shows nothing');
    const unreadDetails = await openJob('Santos reunion');
    j.check(/Quote not available/i.test(unreadDetails) && /couldn't be read/.test(unreadDetails) && !/Compared with the Quote/i.test(unreadDetails), 'its breakdown says the Quote could not be read, with no comparison', unreadDetails);
    await j.shot('quote-not-available');
    await closeJob();
  },

  async provisioning(j) {
    const out = join(j.dir, 'transcript.txt');
    try {
      execFileSync(join(SKILL_DIR, 'scripts/provision-drive.sh'), [APP_DIR, j.dir], { stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (e) {
      writeFileSync(join(j.dir, 'driver-error.txt'), `${e.stdout ?? ''}\n${e.stderr ?? ''}`);
      j.check(false, 'provision-drive.sh exited 0', (e.stdout?.toString() ?? '').split('\n').filter((l) => l.startsWith('FAIL')));
    }
    const results = readFileSync(join(j.dir, 'results.txt'), 'utf8').trim().split('\n');
    for (const line of results) j.check(line.startsWith('PASS'), line.replace(/^(PASS|FAIL) /, ''));
    j.check(existsSync(out), 'terminal transcript captured');
  },
};

const NEEDS_DEV = new Set(['modes', 'steppers', 'line-items', 'actions', 'navigation', 'autosave', 'mobile-320']);

// ── Main ──────────────────────────────────────────────────────────────────
const only = opt('only', '').split(',').filter(Boolean);
const unknown = only.filter((id) => !JOURNEYS[id]);
if (unknown.length) {
  console.error(`unknown journey(s): ${unknown.join(', ')}. Known: ${Object.keys(JOURNEYS).join(', ')}`);
  process.exit(2);
}
const selected = only.length ? only : Object.keys(JOURNEYS);
const externalUrl = opt('url');
const chrome = await launchChrome({ headless: !flag('headed') });
console.log(`chrome pid ${chrome.pid}; evidence -> ${RUN_DIR}`);
const report = { started: new Date().toISOString(), appDir: APP_DIR, gitHead: '', journeys: {} };
try { report.gitHead = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: APP_DIR }).toString().trim(); } catch { /* not a checkout */ }

let failed = 0;
try {
  for (const id of selected) {
    console.log(`\n▸ ${id}`);
    const page = await openPage(chrome.browser, { isolated: id !== 'pwa' });
    const j = new Journey(id, page);
    j.browser = chrome.browser;
    try {
      const url = NEEDS_DEV.has(id) ? (externalUrl ?? await serverUrl('dev')) : undefined;
      const res = await JOURNEYS[id](j, url);
      const softFails = j.steps.filter((st) => !st.ok);
      if (softFails.length) throw new Error(`${softFails.length} check(s) failed: ${softFails.map((st) => st.claim).join('; ')}`);
      if (res?.skipped) {
        console.log(`  SKIP ${res.skipped}`);
        report.journeys[id] = { status: 'skipped', reason: res.skipped };
      } else {
        report.journeys[id] = { status: 'pass', steps: j.steps, shots: j.shots };
      }
    } catch (err) {
      failed++;
      await j.shot('failure').catch(() => {});
      console.log(`  ERROR ${err.message}`);
      report.journeys[id] = { status: 'fail', error: err.message, steps: j.steps, shots: j.shots };
    }
    writeFileSync(join(j.dir, 'console.log'), page.console.join('\n'));
    await page.close();
  }
} finally {
  await chrome.close();
  if (fakeNeonServer) await (await fakeNeonServer).close();
  if (!flag('keep-servers')) {
    for (const p of started) { try { process.kill(-p.pid, 'SIGTERM'); } catch { /* gone */ } }
  }
  writeFileSync(join(RUN_DIR, 'report.json'), JSON.stringify(report, null, 2));
}

const summary = Object.entries(report.journeys).map(([id, r]) => `${r.status.toUpperCase().padEnd(7)} ${id}${r.reason ? ` (${r.reason})` : r.error ? ` (${r.error})` : ''}`);
console.log(`\n${summary.join('\n')}\n\nevidence: ${RUN_DIR}`);
process.exit(failed ? 1 : 0);
