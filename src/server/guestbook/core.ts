export interface Env {
  GUESTBOOK_DB: D1Database;
  GUESTBOOK_ENABLED?: string;
  GUESTBOOK_TURNSTILE_SITE_KEY?: string;
  GUESTBOOK_TURNSTILE_SECRET?: string;
  GUESTBOOK_VISITOR_SECRET?: string;
  GUESTBOOK_IP_SECRET?: string;
  GUESTBOOK_ALLOWED_ORIGINS?: string;
  GUESTBOOK_ALLOWED_HOSTNAMES?: string;
  GUESTBOOK_GITHUB_CLIENT_ID?: string;
  GUESTBOOK_GITHUB_CLIENT_SECRET?: string;
  GUESTBOOK_ADMIN_GITHUB_ID?: string;
}
export class HttpError extends Error {
  constructor(public status: number, public code: string, message: string, public retryAfter?: number) { super(message); }
}
export const values = (input?: string) => (input || '').split(',').map(v => v.trim()).filter(Boolean);
export function ready(env: Env) {
  if (!env.GUESTBOOK_DB) throw new HttpError(503, 'NOT_CONFIGURED', '留言服务暂未就绪，请稍后再来。');
}
export function writable(env: Env) {
  ready(env);
  if (env.GUESTBOOK_ENABLED !== 'true') throw new HttpError(503, 'DISABLED', '留言暂时休息中，欢迎稍后再来。');
  if (!env.GUESTBOOK_VISITOR_SECRET || env.GUESTBOOK_VISITOR_SECRET.length < 32 || !env.GUESTBOOK_IP_SECRET || env.GUESTBOOK_IP_SECRET.length < 32) {
    throw new HttpError(503, 'NOT_CONFIGURED', '留言服务暂未就绪，请稍后再来。');
  }
}
export function checkOrigin(request: Request, env: Env) {
  const origin = request.headers.get('origin');
  if (!origin || !values(env.GUESTBOOK_ALLOWED_ORIGINS).includes(origin) || origin !== new URL(request.url).origin) {
    throw new HttpError(403, 'BAD_ORIGIN', '请从本站页面重新操作。');
  }
}
export async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') throw new HttpError(415, 'JSON_REQUIRED', '请使用 JSON 请求。');
  const declared = Number(request.headers.get('content-length'));
  if (declared > 16384) throw new HttpError(413, 'BODY_TOO_LARGE', '内容太长，请精简后再发送。');
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, 'INVALID_JSON', '请求内容为空。');
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const {done,value} = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16384) { await reader.cancel(); throw new HttpError(413, 'BODY_TOO_LARGE', '内容太长，请精简后再发送。'); }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size); let offset=0;
  for(const chunk of chunks) { bytes.set(chunk,offset); offset+=chunk.length; }
  try {
    const value: unknown = JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:false}).decode(bytes));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value as Record<string,unknown>;
  } catch { throw new HttpError(400,'INVALID_JSON','请求格式有误，请重试。'); }
}
export function text(value: unknown, max: number, name: string) {
  if (typeof value !== 'string') throw new HttpError(400, 'INVALID_FIELD', `请填写${name}。`);
  const result = value.trim().normalize('NFC');
  if (!result || [...result].length > max || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(result)) throw new HttpError(400,'INVALID_FIELD',`${name}需为 1–${max} 个字，且不包含控制字符。`);
  return result;
}
export function uuid(value: unknown) {
  if(typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) throw new HttpError(400,'INVALID_ID','请求标识有误，请刷新重试。');
  return value;
}
export async function hash(value: string) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
export async function hmac(secret: string, value: string) {
  const key=await crypto.subtle.importKey('raw',new TextEncoder().encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  return Array.from(new Uint8Array(await crypto.subtle.sign('HMAC',key,new TextEncoder().encode(value))),n=>n.toString(16).padStart(2,'0')).join('');
}
function equal(a: string,b: string) { let result=a.length^b.length; for(let i=0;i<Math.max(a.length,b.length);i++) result|=(a.charCodeAt(i)||0)^(b.charCodeAt(i)||0); return result===0; }
export async function visitor(request: Request, env: Env, create=false) {
  const secret=env.GUESTBOOK_VISITOR_SECRET;
  if(!secret || secret.length<32) { if(create) throw new HttpError(503,'NOT_CONFIGURED','留言服务暂未就绪。'); return null; }
  const raw=request.headers.get('cookie')?.split(';').map(v=>v.trim()).find(v=>v.startsWith('ozc_guest='))?.slice(10);
  let id='', expires=0;
  if(raw && raw.length<200) {
    const parts=raw.split('.');
    if(parts.length===3 && /^[a-f0-9-]{36}$/.test(parts[0]) && /^\d{13}$/.test(parts[1]) && /^[a-f0-9]{64}$/.test(parts[2])) {
      const expiration=Number(parts[1]);
      if(expiration>Date.now() && expiration<=Date.now()+181*86400000 && equal(await hmac(secret,`cookie:${parts[0]}.${parts[1]}`),parts[2])) {id=parts[0];expires=expiration;}
    }
  }
  if(!id && !create) return null;
  let cookie: string | undefined;
  if(!id) {
    id=crypto.randomUUID(); expires=Date.now()+180*86400000;
    const token=`${id}.${expires}.${await hmac(secret,`cookie:${id}.${expires}`)}`;
    cookie=`ozc_guest=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=15552000${new URL(request.url).protocol==='https:'?'; Secure':''}`;
  }
  return {key:await hmac(secret,`visitor:${id}`),cookie};
}
export async function rate(env: Env, key: string, max: number, seconds: number) {
  const now=Date.now(), window=Math.floor(now/(seconds*1000));
  const result=await env.GUESTBOOK_DB.prepare(`INSERT INTO guestbook_rate_limits(bucket_key,count,expires_at) VALUES(?,1,?) ON CONFLICT(bucket_key) DO UPDATE SET count=count+1 RETURNING count`).bind(`${key}:${window}`, (window+1)*seconds*1000+86400000).first<{count:number}>();
  if(!result || result.count>max) throw new HttpError(429,'RATE_LIMITED','操作有些频繁，请稍后再试。',Math.ceil(((window+1)*seconds*1000-now)/1000));
  await env.GUESTBOOK_DB.prepare('DELETE FROM guestbook_rate_limits WHERE bucket_key IN (SELECT bucket_key FROM guestbook_rate_limits WHERE expires_at < ? LIMIT 30)').bind(now).run();
}
export async function ipKey(request: Request,env: Env) {
  const ip=request.headers.get('CF-Connecting-IP')||'local';
  if(!env.GUESTBOOK_IP_SECRET) throw new HttpError(503,'NOT_CONFIGURED','留言服务暂未就绪。');
  return hmac(env.GUESTBOOK_IP_SECRET,`ip:${new Date().toISOString().slice(0,10)}:${ip}`);
}
export const notFound=()=>new HttpError(404,'NOT_FOUND','这条留言暂不可见。');
