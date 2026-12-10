import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { generateKeyPair, exportJWK, SignJWT } from 'jose';
let mf, db, temp, privateKey;
const origin='https://site.example';
const env={GUESTBOOK_ENABLED:'true',GUESTBOOK_TURNSTILE_SITE_KEY:'test-sitekey',GUESTBOOK_TURNSTILE_SECRET:'test-secret',GUESTBOOK_VISITOR_SECRET:'test-visitor-secret-that-is-at-least-32-characters',GUESTBOOK_IP_SECRET:'test-ip-secret-that-is-at-least-32-characters',GUESTBOOK_ALLOWED_ORIGINS:origin,GUESTBOOK_ALLOWED_HOSTNAMES:'site.example',GUESTBOOK_ACCESS_TEAM_DOMAIN:'test-team.cloudflareaccess.com',GUESTBOOK_ACCESS_AUD:'test-audience',GUESTBOOK_ADMIN_EMAILS:'admin@example.com'};
before(async()=>{
  temp=await mkdtemp(join(tmpdir(),'orangy-guestbook-'));
  const {publicKey,privateKey:key}=await generateKeyPair('RS256');privateKey=key;
  const jwk=await exportJWK(publicKey);jwk.kid='test-key';jwk.alg='RS256';jwk.use='sig';
  const built=await build({stdin:{contents:"import {handle} from './src/server/guestbook/handler.ts'; export default {fetch:handle};",resolveDir:process.cwd()},bundle:true,format:'esm',platform:'browser',target:'es2022',write:false});
  mf=new Miniflare(convertV4MiniflareOptions({modules:true,script:built.outputFiles[0].text,compatibilityDate:'2026-12-09',d1Databases:{GUESTBOOK_DB:'test-db'},bindings:env,outboundService:async req=>{
    const url=new URL(req.url);
    if(url.hostname==='test-team.cloudflareaccess.com')return Response.json({keys:[jwk]});
    if(url.hostname==='challenges.cloudflare.com'){
      const input=await req.json();
      return Response.json({success:input.response==='valid-token',hostname:input.response==='wrong-host'?'elsewhere.example':'site.example',action:'guestbook_submit'});
    }
    return new Response('unexpected outbound request',{status:500});
  }}));
  db=await mf.getD1Database('GUESTBOOK_DB');
  const schema=await readFile('migrations/guestbook/0001_init.sql','utf8');
  await db.batch(schema.split(';').map(s=>s.trim()).filter(Boolean).map(sql=>db.prepare(sql)));
});
after(async()=>{await mf?.dispose();if(temp)await rm(temp,{recursive:true,force:true});});
async function request(path,method='GET',body,headers={}){
  const res=await mf.dispatchFetch(origin+path,{method,headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':crypto.randomUUID(),...headers},...(method==='GET'?{}:{body:typeof body==='string'?body:JSON.stringify(body??{})})});
  return {res,json:await res.json()};
}
async function session(){const result=await request('/api/guestbook/session','POST',{});assert.equal(result.res.status,200);const cookie=result.res.headers.get('Set-Cookie').split(';')[0];return cookie;}
async function adminToken(options={}){
  return new SignJWT({email:options.email||'admin@example.com'}).setProtectedHeader({alg:'RS256',kid:'test-key'}).setIssuer('https://test-team.cloudflareaccess.com').setAudience(options.audience||'test-audience').setSubject('admin-test').setIssuedAt().setExpirationTime(options.expired?0:Math.floor(Date.now()/1000)+3600).sign(privateKey);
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
test('all admin mutations require a verified identity, audience and expiry',async()=>{
  const id=await seed();const path=`/api/admin/guestbook/messages/${id}/status`;
  assert.equal((await request(path,'PATCH',{status:'hidden',version:1})).res.status,401);
  assert.equal((await request(path,'PATCH',{status:'hidden',version:1},{'Cf-Access-Jwt-Assertion':'forged'})).res.status,403);
  for(const options of [{audience:'wrong'},{email:'stranger@example.com'},{expired:true}]){
    assert.equal((await request(path,'PATCH',{status:'hidden',version:1},{'Cf-Access-Jwt-Assertion':await adminToken(options)})).res.status,403);
  }
});
test('approval, reply and hide form a complete moderation workflow',async()=>{
  const id=await seed('pending'),headers={'Cf-Access-Jwt-Assertion':await adminToken()};
  const approve=await request(`/api/admin/guestbook/messages/${id}/status`,'PATCH',{status:'approved',version:1},headers);assert.equal(approve.res.status,200);
  const reply=await request(`/api/admin/guestbook/messages/${id}/reply`,'PUT',{body:'谢谢你。',version:2},headers);assert.equal(reply.res.status,200);
  let list=await request('/api/guestbook/messages');let item=list.json.data.messages.find(m=>m.id===id);assert.equal(item.reply.body,'谢谢你。');assert.equal(item.body,'<script>alert(1)</script>');assert(!('status' in item));assert(!('visitor_key' in item));
  const hide=await request(`/api/admin/guestbook/messages/${id}/status`,'PATCH',{status:'hidden',version:3},headers);assert.equal(hide.res.status,200);
  list=await request('/api/guestbook/messages');assert(!list.json.data.messages.some(m=>m.id===id));
  const audits=await db.prepare('SELECT COUNT(*) AS n FROM guestbook_admin_audit WHERE message_id=?').bind(id).first();assert.equal(audits.n,3);
});
test('stale moderation versions cannot overwrite newer changes or create false audits',async()=>{
  const id=await seed('pending'),headers={'Cf-Access-Jwt-Assertion':await adminToken()};const path=`/api/admin/guestbook/messages/${id}/status`;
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
