import { hash, HttpError, ipKey, rate, readJson, values, type Env } from './core';

const prefix = '/api/admin/guestbook';
const panel = '/admin/guestbook/';
const session = '__Host-ozc_admin';
const flow = '__Host-ozc_oauth';
const lifetime = 8 * 3600;
const random = () => crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
const cookie = (name: string, value: string, age: number) =>
  `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;

function readCookie(request: Request, name: string) {
  const part = request.headers.get('Cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith(`${name}=`));
  return part?.slice(name.length + 1) || '';
}

function redirect(location: string, ...cookies: string[]) {
  const headers = new Headers({ Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  for (const value of cookies) headers.append('Set-Cookie', value);
  return new Response(null, { status: 303, headers });
}

function config(url: URL, env: Env) {
  const id = env.GUESTBOOK_ADMIN_GITHUB_ID;
  const client = env.GUESTBOOK_GITHUB_CLIENT_ID;
  const secret = env.GUESTBOOK_GITHUB_CLIENT_SECRET;
  if (!id || !/^[1-9]\d*$/.test(id) || !client || !secret || url.protocol !== 'https:' ||
      !values(env.GUESTBOOK_ALLOWED_ORIGINS).includes(url.origin)) {
    throw new HttpError(503, 'ADMIN_NOT_CONFIGURED', '站主登录暂未开放。');
  }
  return { id, client, secret, callback: `${url.origin}${prefix}/callback` };
}

export async function admin(request: Request, env: Env) {
  const { id } = config(new URL(request.url), env);
  const token = readCookie(request, session);
  if (/^[a-f0-9]{64}$/.test(token)) {
    const row = await env.GUESTBOOK_DB.prepare(
      'SELECT actor FROM guestbook_admin_sessions WHERE token_hash=? AND expires_at>?'
    ).bind(await hash(token), Date.now()).first<{actor: string}>();
    if (row?.actor === `github:${id}`) return row.actor;
  }
  throw new HttpError(401, 'LOGIN_REQUIRED', '请使用站主的 GitHub 账号登录。');
}

async function githubUser(code: string, verifier: string, settings: ReturnType<typeof config>) {
  const headers = { Accept: 'application/json', 'User-Agent': 'orangy-zc-guestbook' };
  const options = { redirect: 'manual', signal: AbortSignal.timeout(10000) } as const;
  const result = await fetch('https://github.com/login/oauth/access_token', {
    ...options, method: 'POST', headers,
    body: new URLSearchParams({ client_id: settings.client, client_secret: settings.secret,
      redirect_uri: settings.callback, code, code_verifier: verifier })
  });
  if (!result.ok) throw new Error('exchange');
  const { access_token } = await result.json<{access_token?: string}>();
  if (!access_token) throw new Error('denied');
  const user = await fetch('https://api.github.com/user', {
    ...options, headers: { ...headers, Authorization: `Bearer ${access_token}` }
  });
  if (!user.ok) throw new Error('profile');
  return (await user.json<{id: number}>()).id;
}

export async function authRoute(request: Request, env: Env, url: URL, path: string) {
  if (request.method === 'POST' && path === `${prefix}/logout`) {
    await readJson(request);
    const digest = await hash(readCookie(request, session));
    await env.GUESTBOOK_DB.prepare('DELETE FROM guestbook_admin_sessions WHERE token_hash=?').bind(digest).run();
    return Response.json({ ok: true, data: {} }, { headers: {
      'Set-Cookie': cookie(session, '', 0), 'Cache-Control': 'no-store'
    } });
  }
  if (request.method !== 'GET') return;
  if (path === `${prefix}/login`) {
    const { client, callback } = config(url, env);
    await rate(env, `admin-login:${await ipKey(request, env)}`, 24, 600);
    const state = random(), verifier = random();
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(digest)))
      .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
    const query = new URLSearchParams({ client_id: client, redirect_uri: callback, state,
      code_challenge: challenge, code_challenge_method: 'S256', scope: '' });
    return redirect(`https://github.com/login/oauth/authorize?${query}`, cookie(flow, `${state}.${verifier}`, 600));
  }
  if (path !== `${prefix}/callback`) return;
  const settings = config(url, env);
  const clear = cookie(flow, '', 0);
  const fail = (reason: string) => redirect(`${panel}?login=${reason}`, clear);
  const [state, verifier] = readCookie(request, flow).split('.');
  const code = url.searchParams.get('code');
  if (!state || state !== url.searchParams.get('state') || !/^[a-f0-9]{64}$/.test(verifier || '')) return fail('expired');
  if (!code || code.length > 512) return fail('cancelled');
  let id: number;
  try { id = await githubUser(code, verifier, settings); }
  catch { return fail('unavailable'); }
  if (!Number.isSafeInteger(id) || String(id) !== settings.id) return fail('denied');
  const token = random(), now = Date.now(), db = env.GUESTBOOK_DB;
  await db.batch([
    db.prepare('DELETE FROM guestbook_admin_sessions WHERE expires_at<=? OR token_hash=?')
      .bind(now, await hash(readCookie(request, session))),
    db.prepare('INSERT INTO guestbook_admin_sessions(token_hash,actor,expires_at) VALUES(?,?,?)')
      .bind(await hash(token), `github:${id}`, now + lifetime * 1000)
  ]);
  return redirect(panel, clear, cookie(session, token, lifetime));
}
