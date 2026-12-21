// A stand-in for Neon Auth and the Neon Data API, for the quotes and jobs journeys.
// It lets the real app and the real @neon/auth SDK run signed in or signed out
// without Yuan's Neon project or a Google account. It proves the app's side of
// the contract (what it sends, how it reacts); RLS itself is proved against
// real Postgres in db/*-rls.test.ts, never here.
//
// Paths:
//   /signed-in/auth/get-session   a session with a JWT (set-auth-jwt header)
//   /signed-out/auth/get-session  no session
//   /session/auth/...             a session that changes (issue #20): get-session
//                                 answers from state.session, sign-in/social sends
//                                 the browser to /session/google, which signs in and
//                                 returns to the callbackURL with Neon's
//                                 ?neon_auth_session_verifier (or ?error= when
//                                 state.cancelNextSignIn), and sign-out ends it
//   /db/rest/v1/quotes            GET lists, POST saves (PostgREST shape)
//   /db/rest/v1/jobs              the same, ordered by job_date; a Job's quote_id
//                                 must name a Quote, at most once (409), and a
//                                 Quote with a Job can't be changed or deleted
//   /db/rest/v1/business_costs    the same, ordered by paid_on
//   PATCH/DELETE ?id=eq.<id>      update or remove one row (quotes edit, issue #27)
import { createServer } from 'node:http';

const b64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');

export const FAKE_SUB = 'verify-user';
export const FAKE_JWT = `${b64url({ alg: 'EdDSA', typ: 'JWT' })}.${b64url({ sub: FAKE_SUB, exp: Math.floor(Date.now() / 1000) + 3600 })}.c2ln`;

export async function startFakeNeon() {
  let base;
  const state = { quotes: [], jobs: [], business_costs: [], requests: [], failNextPost: false, failNextWrite: false, session: false, cancelNextSignIn: false };

  const server = createServer(async (req, res) => {
    const origin = req.headers.origin ?? '*';
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', req.headers['access-control-request-headers'] ?? '*');
    res.setHeader('Access-Control-Expose-Headers', 'set-auth-jwt');
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') return res.writeHead(204).end();

    let body = '';
    for await (const chunk of req) body += chunk;
    const url = new URL(req.url, 'http://fake');
    state.requests.push({ method: req.method, path: url.pathname, search: url.search, headers: req.headers, body });
    const json = (status, value, headers = {}) =>
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers }).end(JSON.stringify(value));

    if (url.pathname === '/signed-out/auth/get-session') return json(200, null);
    const signedIn = () => {
      const now = new Date();
      return json(200, {
        session: {
          id: 'session-1', token: 'opaque-session-token', userId: FAKE_SUB,
          expiresAt: new Date(now.getTime() + 86400000).toISOString(),
          createdAt: now.toISOString(), updatedAt: now.toISOString(),
        },
        user: {
          id: FAKE_SUB, name: 'Verify Operator', email: 'operator@example.test', emailVerified: true,
          createdAt: now.toISOString(), updatedAt: now.toISOString(),
        },
      }, { 'set-auth-jwt': FAKE_JWT });
    };
    if (url.pathname === '/signed-in/auth/get-session') return signedIn();
    if (url.pathname === '/session/auth/get-session') return state.session ? signedIn() : json(200, null);
    if (url.pathname === '/session/auth/sign-in/social' && req.method === 'POST') {
      const { callbackURL } = JSON.parse(body);
      return json(200, { url: `${base}/session/google?callback=${encodeURIComponent(callbackURL)}`, redirect: true });
    }
    if (url.pathname === '/session/google') {
      const back = new URL(url.searchParams.get('callback'));
      if (state.cancelNextSignIn) {
        // What Better Auth does when the user backs out of Google's page.
        state.cancelNextSignIn = false;
        back.searchParams.set('error', 'access_denied');
        return res.writeHead(302, { Location: back.toString() }).end();
      }
      state.session = true;
      back.searchParams.set('neon_auth_session_verifier', 'fake-verifier');
      return res.writeHead(302, { Location: back.toString() }).end();
    }
    if (url.pathname === '/session/auth/sign-out' && req.method === 'POST') {
      state.session = false;
      return json(200, { success: true });
    }
    const table = { '/db/rest/v1/quotes': ['quotes', 'event_date', 'q'], '/db/rest/v1/jobs': ['jobs', 'job_date', 'j'], '/db/rest/v1/business_costs': ['business_costs', 'paid_on', 'c'] }[url.pathname];
    if (table) {
      const [name, dateColumn, prefix] = table;
      const rows = state[name];
      if (req.headers.authorization !== `Bearer ${FAKE_JWT}`) return json(401, { message: 'JWT required' });
      if (req.method === 'GET') {
        const sorted = [...rows].sort((a, b) => b[dateColumn].localeCompare(a[dateColumn]) || b.created_at.localeCompare(a.created_at));
        return json(200, sorted);
      }
      if (req.method === 'POST') {
        if (state.failNextPost) {
          state.failNextPost = false;
          return json(503, { message: 'unavailable' });
        }
        const sent = JSON.parse(body);
        // Mirrors 0003: a Job names only an existing Quote, and each Quote at most once.
        if (name === 'jobs' && sent.quote_id != null) {
          if (!state.quotes.some((q) => q.id === sent.quote_id)) return json(403, { message: 'row-level security' });
          if (state.jobs.some((j) => j.quote_id === sent.quote_id)) return json(409, { message: 'duplicate key' });
        }
        // Mirrors the migrations: the owner comes from the JWT, never the body.
        const row = { ...sent, id: `${prefix}-${rows.length + 1}`, user_id: FAKE_SUB, created_at: new Date().toISOString() };
        rows.push(row);
        return json(201, [row]);
      }
      // PATCH and DELETE take one `id=eq.<id>` filter, as the repository sends,
      // and return the rows they touched: none for an id that isn't there,
      // which is what RLS makes another Account's row look like.
      if (req.method === 'PATCH' || req.method === 'DELETE') {
        const id = url.searchParams.get('id')?.replace(/^eq\./, '');
        if (state.failNextWrite) {
          state.failNextWrite = false;
          return json(503, { message: 'unavailable' });
        }
        // Mirrors 0003's freeze: a Quote with a Job is hidden from changes.
        const frozen = (r) => name === 'quotes' && state.jobs.some((j) => j.quote_id === r.id);
        const index = rows.findIndex((r) => r.id === id && !frozen(r));
        if (index < 0) return json(200, []);
        if (req.method === 'DELETE') return json(200, rows.splice(index, 1).map((r) => ({ id: r.id })));
        const { user_id: _ignored, id: _id, ...changes } = JSON.parse(body);
        rows[index] = { ...rows[index], ...changes };
        return json(200, [rows[index]]);
      }
    }
    json(404, { message: 'not found' });
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  return { base, state, close: () => new Promise((resolve) => server.close(resolve)) };
}
