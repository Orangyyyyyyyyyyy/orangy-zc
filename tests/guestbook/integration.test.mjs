import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { createHash } from 'node:crypto';
let mf, db, temp;
const challenges = new Map();
const origin='https://site.example';
const env={GUESTBOOK_ENABLED:'true',GUESTBOOK_TURNSTILE_SITE_KEY:'test-sitekey',GUESTBOOK_TURNSTILE_SECRET:'test-secret',GUESTBOOK_VISITOR_SECRET:'test-visitor-secret-that-is-at-least-32-characters',GUESTBOOK_IP_SECRET:'test-ip-secret-that-is-at-least-32-characters',GUESTBOOK_ALLOWED_ORIGINS:origin,GUESTBOOK_ALLOWED_HOSTNAMES:'site.example',GUESTBOOK_GITHUB_CLIENT_ID:'test-client',GUESTBOOK_GITHUB_CLIENT_SECRET:'test-secret',GUESTBOOK_ADMIN_GITHUB_ID:'1234'};
before(async()=>{
  temp=await mkdtemp(join(tmpdir(),'orangy-guestbook-'));
  const built=await build({stdin:{contents:"import {handle} from './src/server/guestbook/handler.ts'; export default {fetch:handle};",resolveDir:process.cwd()},bundle:true,format:'esm',platform:'browser',target:'es2022',write:false});
  mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:built.outputFiles[0].text,compatibilityDate:'2026-12-09',d1Databases:{GUESTBOOK_DB:'test-db'},bindings:env,outboundService:async req=>{
    const url=new URL(req.url);
    if(url.href==='https://github.com/login/oauth/access_token') {
      const form=new URLSearchParams(await req.text());
      const code=form.get('code');
      const challenge=createHash('sha256').update(form.get('code_verifier')).digest('base64url');
      if(challenges.get(code)!==challenge || form.get('client_secret')!=='test-secret' || form.get('redirect_uri')!==origin+'/api/admin/guestbook/callback')return Response.json({error:'invalid'});
      challenges.delete(code);
      return Response.json({access_token:code.startsWith('owner')?'owner-test':'other-test'});
    }
    if(url.href==='https://api.github.com/user')return Response.json({id:req.headers.get('authorization')==='Bearer owner-test'?1234:5678});
    if(url.hostname==='challenges.cloudflare.com'){
      const input=await req.json();
      return Response.json({success:input.response==='valid-token',hostname:input.response==='wrong-host'?'elsewhere.example':'site.example',action:'guestbook_submit'});
    }
    return new Response('unexpected outbound request',{status:500});
  }}));
  db=await mf.getD1Database('GUESTBOOK_DB');
  const schema=await readFile('migrations/guestbook/0001_init.sql','utf8')+await readFile('migrations/guestbook/0002_admin_sessions.sql','utf8');
  await db.batch(schema.split(';').map(s=>s.trim()).filter(Boolean).map(sql=>db.prepare(sql)));
});
after(async()=>{await mf?.dispose();if(temp)await rm(temp,{recursive:true,force:true});});
async function request(path,method='GET',body,headers={}){
  const res=await mf.dispatchFetch(origin+path,{method,headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':crypto.randomUUID(),...headers},...(method==='GET'?{}:{body:typeof body==='string'?body:JSON.stringify(body??{})})});
  return {res,json:await res.json()};
}
async function session(){const result=await request('/api/guestbook/session','POST',{});assert.equal(result.res.status,200);const cookie=result.res.headers.get('Set-Cookie').split(';')[0];return cookie;}
async function oauth(who='owner',wrongState=false){
  const start=await mf.dispatchFetch(origin+'/api/admin/guestbook/login',{redirect:'manual'});
  const next=new URL(start.headers.get('location'));
  assert.equal(next.origin,'https://github.com');
  assert.equal(next.searchParams.get('scope'),'');
  assert.equal(next.searchParams.get('code_challenge_method'),'S256');
  const code=who+crypto.randomUUID();
  challenges.set(code,next.searchParams.get('code_challenge'));
  const state=wrongState?'wrong':next.searchParams.get('state');
  const Cookie=start.headers.get('set-cookie').split(';')[0];
  return mf.dispatchFetch(`${origin}/api/admin/guestbook/callback?state=${state}&code=${code}`,{redirect:'manual',headers:{Cookie}});
}
async function owner(){
  const result=await oauth();
  assert.equal(result.headers.get('location'),'/admin/guestbook/');
  const cookie=result.headers.getSetCookie().find(v=>v.startsWith('__Host-ozc_admin='));
  assert.match(cookie,/Secure; HttpOnly; SameSite=Lax/);
  return {Cookie:cookie.split(';')[0]};
}
const payload=(extra={})=>({nickname:'路过的朋友',body:'你好，山水之间。',contextKey:'guestbook',submissionKey:crypto.randomUUID(),turnstileToken:'valid-token',...extra});
async function submit(cookie,body=payload()){return request('/api/guestbook/messages','POST',body,{Cookie:cookie});}
async function seed(status='approved'){
  const id=crypto.randomUUID(),now=Date.now();await db.prepare('INSERT INTO guestbook_messages(id,context_key,nickname,body,status,visitor_key,submission_key,payload_hash,created_at,updated_at,approved_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)').bind(id,'guestbook','测试朋友','<script>alert(1)</script>',status,crypto.randomUUID(),crypto.randomUUID(),'hash',now,now,status==='approved'?now:null).run();return id;
}
test('database migrations enforce uniqueness and visibility constraints',async()=>{
  await assert.rejects(()=>db.prepare("INSERT INTO guestbook_messages(id,context_key,nickname,body,status,visitor_key,submission_key,payload_hash,created_at,updated_at) VALUES('bad','guestbook','a','b','approved','v','s','p',1,1)").run());
});
test('session cookies are HttpOnly, Secure and signed; tampering is rejected',async()=>{
  const {res}=await request('/api/guestbook/session','POST',{});const cookie=res.headers.get('set-cookie');assert.match(cookie,/HttpOnly/);assert.match(cookie,/Secure/);assert.match(cookie,/SameSite=Lax/);
  const value=cookie.split(';')[0];const tampered=value.slice(0,-1)+(value.at(-1)==='a'?'b':'a');assert.equal((await submit(tampered)).res.status,401);
});
test('same-origin and JSON checks reject forged or oversized input',async()=>{
  assert.equal((await request('/api/guestbook/session','POST',{}, {Origin:'https://evil.example'})).res.status,403);
  assert.equal((await request('/api/guestbook/session','POST','{')).res.status,400);
  assert.equal((await request('/api/guestbook/session','POST',{}, {'Content-Type':'text/plain'})).res.status,415);
  assert.equal((await request('/api/guestbook/session','POST',JSON.stringify({x:'a'.repeat(20000)}))).res.status,413);
});
test('invalid content and failed human validation never create messages',async()=>{
  const cookie=await session();assert.equal((await submit(cookie,payload({body:'  '}))).res.status,400);
  assert.equal((await submit(cookie,payload({nickname:'a'.repeat(31)}))).res.status,400);
  assert.equal((await submit(cookie,payload({turnstileToken:'invalid-token'}))).res.status,403);
});
test('submission starts pending, stays private and retries are idempotent',async()=>{
  const cookie=await session(),body=payload({body:'私密待审'+crypto.randomUUID()});const created=await submit(cookie,body);assert.equal(created.res.status,201);
  const retry=await submit(cookie,body);assert.equal(retry.json.data.id,created.json.data.id);
  const collision=await submit(cookie,{...body,body:'changed'});assert.equal(collision.res.status,409);
  const list=await request('/api/guestbook/messages');assert(!list.json.data.messages.some(m=>m.id===created.json.data.id));
  const row=await db.prepare('SELECT COUNT(*) AS n FROM guestbook_messages WHERE id=?').bind(created.json.data.id).first();assert.equal(row.n,1);
});
test('rapid independent submissions are rate limited',async()=>{
  const cookie=await session();assert.equal((await submit(cookie)).res.status,201);assert.equal((await submit(cookie)).res.status,429);
});
test('GitHub callback requires a matching state and the configured numeric account ID',async()=>{
  assert.match((await oauth('owner',true)).headers.get('location'),/login=expired/);
  assert.match((await oauth('other')).headers.get('location'),/login=denied/);
  const id=await seed();const path=`/api/admin/guestbook/messages/${id}/status`;
  assert.equal((await request(path,'PATCH',{status:'hidden',version:1})).res.status,401);
  assert.equal((await request(path,'PATCH',{status:'hidden',version:1},{Cookie:await session()})).res.status,401);
});
test('admin sessions are revoked by logout and expire after eight hours', async()=>{
  const path='/api/admin/guestbook/messages', headers=await owner();
  assert.equal((await request(path,'GET',null,headers)).res.status,200);
  assert.equal((await request('/api/admin/guestbook/logout','POST',{},headers)).res.status,200);
  assert.equal((await request(path,'GET',null,headers)).res.status,401);
  const later=await owner();
  await db.prepare('UPDATE guestbook_admin_sessions SET expires_at=0').run();
  assert.equal((await request(path,'GET',null,later)).res.status,401);
});
test('approval, reply and hide form a complete moderation workflow',async()=>{
  const id=await seed('pending'),headers=await owner();
  const approve=await request(`/api/admin/guestbook/messages/${id}/status`,'PATCH',{status:'approved',version:1},headers);assert.equal(approve.res.status,200);
  const reply=await request(`/api/admin/guestbook/messages/${id}/reply`,'PUT',{body:'谢谢你。',version:2},headers);assert.equal(reply.res.status,200);
  let list=await request('/api/guestbook/messages');let item=list.json.data.messages.find(m=>m.id===id);assert.equal(item.reply.body,'谢谢你。');assert.equal(item.body,'<script>alert(1)</script>');assert(!('status' in item));assert(!('visitor_key' in item));
  const hide=await request(`/api/admin/guestbook/messages/${id}/status`,'PATCH',{status:'hidden',version:3},headers);assert.equal(hide.res.status,200);
  list=await request('/api/guestbook/messages');assert(!list.json.data.messages.some(m=>m.id===id));
  const audits=await db.prepare('SELECT COUNT(*) AS n FROM guestbook_admin_audit WHERE message_id=?').bind(id).first();assert.equal(audits.n,3);
});
test('stale moderation versions cannot overwrite newer changes or create false audits',async()=>{
  const id=await seed('pending'),headers=await owner();const path=`/api/admin/guestbook/messages/${id}/status`;
  const results=await Promise.all([request(path,'PATCH',{status:'approved',version:1},headers),request(path,'PATCH',{status:'rejected',version:1},headers)]);
  assert.deepEqual(results.map(r=>r.res.status).sort(),[200,409]);
  const audits=await db.prepare('SELECT COUNT(*) AS n FROM guestbook_admin_audit WHERE message_id=?').bind(id).first();assert.equal(audits.n,1);
});
test('likes are idempotent under concurrent retries and hidden messages cannot be liked',async()=>{
  const id=await seed(),cookie=await session(),headers={Cookie:cookie},path=`/api/guestbook/messages/${id}/like`;
  const results=await Promise.all([request(path,'PUT',{},headers),request(path,'PUT',{},headers)]);assert(results.every(r=>r.res.status===200));
  const row=await db.prepare('SELECT COUNT(*) AS n FROM guestbook_likes WHERE message_id=?').bind(id).first();assert.equal(row.n,1);
  const personalized=await request('/api/guestbook/messages','GET',undefined,headers);assert.equal(personalized.json.data.messages.find(m=>m.id===id).viewerLiked,true);assert.equal(personalized.res.headers.get('cache-control'),'no-store');
  await request(path,'DELETE',{},headers);const twice=await request(path,'DELETE',{},headers);assert.equal(twice.json.data.likeCount,0);
  await db.prepare("UPDATE guestbook_messages SET status='hidden' WHERE id=?").bind(id).run();assert.equal((await request(path,'PUT',{},headers)).res.status,404);
});
test('cursor pagination handles equal timestamps without exposing internal fields',async()=>{
  const id1=await seed(),id2=await seed();await db.prepare('UPDATE guestbook_messages SET approved_at=9999999999999 WHERE id IN (?,?)').bind(id1,id2).run();
  const page1=await request('/api/guestbook/messages?limit=1');const page2=await request(`/api/guestbook/messages?limit=1&cursor=${encodeURIComponent(page1.json.data.nextCursor)}`);
  assert.notEqual(page1.json.data.messages[0].id,page2.json.data.messages[0].id);
  assert.equal((await request('/api/guestbook/messages?cursor=invalid')).res.status,400);
  assert.equal((await request('/api/guestbook/messages?limit=1000')).res.status,400);
  const serialized=JSON.stringify(page1.json);for(const field of ['visitor_key','submission_key','payload_hash','admin_sub'])assert(!serialized.includes(field));
});
