// Minimal Chrome DevTools Protocol client. No npm dependencies: it launches the
// system Chrome headless with a throwaway profile and speaks CDP over Node's
// built-in WebSocket, so the verify skill never adds a package to the app.
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].filter(Boolean);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function findChrome() {
  const found = CHROME_CANDIDATES.find((p) => existsSync(p));
  if (!found) throw new Error(`No Chrome found. Set CHROME_PATH. Tried: ${CHROME_CANDIDATES.join(', ')}`);
  return found;
}

export async function launchChrome({ headless = true } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'litrato-verify-chrome-'));
  const args = [
    `--user-data-dir=${profile}`,
    '--remote-debugging-port=0',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--password-store=basic',
    '--use-mock-keychain',
    ...(headless ? ['--headless=new'] : []),
    'about:blank',
  ];
  const proc = spawn(findChrome(), args, { stdio: 'ignore' });
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await sleep(100);
  if (!existsSync(portFile)) throw new Error('Chrome did not write DevToolsActivePort');
  const [port, path] = readFileSync(portFile, 'utf8').trim().split('\n');
  const browser = await Connection.open(`ws://127.0.0.1:${port}${path}`);
  return {
    browser,
    pid: proc.pid,
    async close() {
      try { await browser.send('Browser.close'); } catch { /* already gone */ }
      await sleep(300);
      if (proc.exitCode === null) proc.kill('SIGKILL');
      rmSync(profile, { recursive: true, force: true });
    },
  };
}

class Connection {
  static open(url) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.onopen = () => resolve(new Connection(ws));
      ws.onerror = (e) => reject(new Error(`CDP socket error: ${e.message ?? e}`));
    });
  }

  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Set();
    ws.onmessage = (msg) => {
      const data = JSON.parse(msg.data);
      if (data.id && this.pending.has(data.id)) {
        const { resolve, reject, method } = this.pending.get(data.id);
        this.pending.delete(data.id);
        if (data.error) reject(new Error(`${method}: ${data.error.message}`));
        else resolve(data.result);
      } else if (data.method) {
        for (const l of this.listeners) l(data);
      }
    };
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject, method }));
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  waitFor(method, predicate = () => true, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { off(); reject(new Error(`timed out waiting for ${method}`)); }, timeoutMs);
      const off = this.on((e) => {
        if (e.method === method && predicate(e.params, e.sessionId)) {
          clearTimeout(timer); off(); resolve(e.params);
        }
      });
    });
  }
}

// A page in its own browser context: fresh localStorage, cache, and service
// workers, so journeys never see each other's state.
// Pass { isolated: false } for the profile's default context, which Chrome
// treats as a normal (non-incognito) window: PWA installability needs it.
export async function openPage(browser, { isolated = true } = {}) {
  const { browserContextId } = isolated
    ? await browser.send('Target.createBrowserContext', { disposeOnDetach: true })
    : {};
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank', ...(browserContextId ? { browserContextId } : {}) });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Emulation.setFocusEmulationEnabled', { enabled: true });
  return new Page(browser, send, sessionId, targetId, browserContextId);
}

export class Page {
  constructor(browser, send, sessionId, targetId, browserContextId) {
    Object.assign(this, { browser, send, sessionId, targetId, browserContextId });
    this.console = [];
    browser.on((e) => {
      if (e.sessionId !== sessionId) return;
      if (e.method === 'Runtime.consoleAPICalled') {
        this.console.push(`${e.params.type}: ${e.params.args.map((a) => a.value ?? a.description).join(' ')}`);
      } else if (e.method === 'Runtime.exceptionThrown') {
        this.console.push(`exception: ${e.params.exceptionDetails.exception?.description ?? e.params.exceptionDetails.text}`);
      }
    });
  }

  async eval(expression) {
    const r = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(`eval failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}\n${expression}`);
    return r.result.value;
  }

  // Waits on document state rather than Page.loadEventFired, which never
  // fires for a same-document (hash-only) navigation.
  async goto(url) {
    await this.send('Page.navigate', { url });
    await this.waitUntil(`location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`, { timeoutMs: 30000, label: `load ${url}` });
  }

  async reload() {
    const loaded = this.browser.waitFor('Page.loadEventFired', (_, s) => s === this.sessionId, 30000);
    await this.send('Page.reload', { ignoreCache: false });
    await loaded;
  }

  async waitUntil(expression, { timeoutMs = 10000, label = expression } = {}) {
    const end = Date.now() + timeoutMs;
    while (Date.now() < end) {
      if (await this.eval(expression).catch(() => false)) return;
      await sleep(100);
    }
    throw new Error(`timed out waiting for: ${label}`);
  }

  // Resolves a JS expression that yields an Element, scrolls it into view,
  // and clicks its centre with real mouse events (not element.click()).
  //
  // Input.dispatchMouseEvent does not take client coordinates under mobile
  // emulation once the page overflows: at 320px Chrome pans the visual
  // viewport (offsetTop 90 observed, client = sent + offset) and sometimes
  // reports scale 0.877 that the mapping ignores. So start from
  // client - offset, then calibrate: hover, read the clientX/clientY Chrome
  // produced, correct, and only then press. A one-shot pointerdown listener
  // proves the press reached the target.
  async click(elementExpr, label = elementExpr) {
    const box = await this.eval(`(async () => {
      const el = ${elementExpr};
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const r = el.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      window.__verifyClick = { el, landed: null };
      addEventListener('pointerdown', (e) => {
        window.__verifyClick.landed = el.contains(e.target) ? 'target' : (e.target.className || e.target.tagName) + ' at ' + Math.round(e.clientX) + ',' + Math.round(e.clientY);
      }, { capture: true, once: true });
      const vv = visualViewport;
      return { x, y, w: r.width, h: r.height, vv: [vv.scale, vv.offsetLeft, vv.offsetTop].map((n) => Math.round(n * 1000) / 1000),
        onTarget: !!hit && el.contains(hit), hit: hit?.className || hit?.tagName };
    })()`);
    if (!box) throw new Error(`click target not found: ${label}`);
    if (box.w === 0 || box.h === 0) throw new Error(`click target has no size: ${label}`);
    if (!box.onTarget) throw new Error(`click target is covered by "${box.hit}": ${label}`);

    const move = (x, y) => this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    let [sx, sy] = [box.x - box.vv[1], box.y - box.vv[2]];
    let seen;
    for (let i = 0; i < 4; i++) {
      await move(0, 0);
      await this.eval(`window.__verifyMove = null; addEventListener('mousemove', (e) => { window.__verifyMove = [e.clientX, e.clientY]; }, { capture: true, once: true })`);
      await move(sx, sy);
      seen = await this.eval('window.__verifyMove');
      if (!seen) break;
      const [ex, ey] = [box.x - seen[0], box.y - seen[1]];
      if (Math.abs(ex) < 1 && Math.abs(ey) < 1) break;
      [sx, sy] = [sx + ex, sy + ey];
    }
    for (const type of ['mousePressed', 'mouseReleased']) {
      await this.send('Input.dispatchMouseEvent', { type, x: sx, y: sy, button: 'left', clickCount: 1 });
    }
    // A click that leaves the page (Sign in with Google) takes the marker
    // with it: no marker, or no page to ask, means the click navigated.
    const landed = await this.eval(`window.__verifyClick ? window.__verifyClick.landed : 'navigated'`).catch(() => 'navigated');
    if (landed !== 'target' && landed !== 'navigated') {
      throw new Error(`click missed: aimed at client ${Math.round(box.x)},${Math.round(box.y)}, sent ${Math.round(sx)},${Math.round(sy)}, last hover at ${seen?.map(Math.round)}, landed on ${landed ?? 'nothing'} (visualViewport scale,offsetLeft,offsetTop = ${box.vv}): ${label}`);
    }
    await sleep(60);
  }

  // Clicks an input, selects its contents, and types the value as keyboard text.
  async fill(elementExpr, value, label = elementExpr) {
    await this.click(elementExpr, label);
    await this.eval(`(() => { const el = ${elementExpr}; el.focus(); el.select(); })()`);
    await this.send('Input.insertText', { text: String(value) });
    await sleep(60);
  }

  async screenshot(path) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false });
    const { writeFileSync } = await import('node:fs');
    writeFileSync(path, Buffer.from(data, 'base64'));
    return path;
  }

  async viewport(width, height, mobile = true) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile });
  }

  async close() {
    if (this.browserContextId) await this.browser.send('Target.disposeBrowserContext', { browserContextId: this.browserContextId }).catch(() => {});
    else await this.browser.send('Target.closeTarget', { targetId: this.targetId }).catch(() => {});
  }
}

export { sleep };
