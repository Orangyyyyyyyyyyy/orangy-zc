import { createRemoteJWKSet, jwtVerify } from 'jose';
import { HttpError, values, type Env } from './core';
const resolvers = new Map<string,ReturnType<typeof createRemoteJWKSet>>();
export async function admin(request: Request,env: Env) {
  const team=env.GUESTBOOK_ACCESS_TEAM_DOMAIN?.replace(/^https:\/\//,'').replace(/\/$/,'');
  const aud=env.GUESTBOOK_ACCESS_AUD, emails=values(env.GUESTBOOK_ADMIN_EMAILS).map(v=>v.toLowerCase());
  if(!team || !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(team) || !aud || !emails.length) throw new HttpError(503,'ADMIN_NOT_CONFIGURED','管理登录尚未配置，请先完成 Cloudflare Access 设置。');
  const token=request.headers.get('Cf-Access-Jwt-Assertion');
  if(!token || token.length>16384) throw new HttpError(401,'LOGIN_REQUIRED','请先通过站主登录入口登录。');
  try {
    let keys=resolvers.get(team);
    if(!keys) {keys=createRemoteJWKSet(new URL(`https://${team}/cdn-cgi/access/certs`),{timeoutDuration:5000});resolvers.set(team,keys);}
    const {payload}=await jwtVerify(token,keys,{issuer:`https://${team}`,audience:aud,algorithms:['RS256'],requiredClaims:['exp','iat','sub','email']});
    if(typeof payload.sub!=='string' || typeof payload.email!=='string' || !emails.includes(payload.email.toLowerCase())) throw new Error('not_admin');
    return payload.sub;
  } catch {throw new HttpError(403,'FORBIDDEN','登录状态无效或当前身份没有管理权限。');}
}
