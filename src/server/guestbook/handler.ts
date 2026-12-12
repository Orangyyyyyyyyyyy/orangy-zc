import type { GuestbookMessage, MessageStatus } from '../../shared/guestbook';
import { admin, authRoute } from './auth';
import { checkOrigin,hash,HttpError,ipKey,notFound,rate,readJson,ready,text,uuid,values,visitor,writable,type Env } from './core';
type Row={id:string;nickname:string;body:string;created_at:number;approved_at:number|null;status:MessageStatus;version:number;likes:number;liked:number;reply_body:string|null;reply_updated:number|null;payload_hash:string};
const projection=`m.id,m.nickname,m.body,m.created_at,m.approved_at,m.status,m.version,
(SELECT COUNT(*) FROM guestbook_likes l WHERE l.message_id=m.id) AS likes,
EXISTS(SELECT 1 FROM guestbook_likes l WHERE l.message_id=m.id AND l.visitor_key=?) AS liked,
r.body AS reply_body,r.updated_at AS reply_updated`;
function dto(r: Row,privateView=false): GuestbookMessage {
  return {id:r.id,nickname:r.nickname,body:r.body,createdAt:new Date(r.created_at).toISOString(),publishedAt:r.approved_at?new Date(r.approved_at).toISOString():null,likeCount:Number(r.likes),viewerLiked:Boolean(r.liked),reply:r.reply_body?{body:r.reply_body,updatedAt:new Date(r.reply_updated!).toISOString()}:null,...(privateView?{status:r.status,version:r.version}:{})};
}
function json(data:unknown,status=200,cookie?:string) {
  return new Response(JSON.stringify({ok:true,data}),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(cookie?{'Set-Cookie':cookie}:{})}});
}
async function verify(token:unknown,env: Env) {
  if(!env.GUESTBOOK_TURNSTILE_SECRET || !env.GUESTBOOK_TURNSTILE_SITE_KEY || !values(env.GUESTBOOK_ALLOWED_HOSTNAMES).length) throw new HttpError(503,'NOT_CONFIGURED','留言验证暂未就绪，请稍后再来。');
  if(typeof token!=='string'||!token||token.length>2048) throw new HttpError(403,'VERIFICATION_REQUIRED','请先完成验证。');
  let result:{success?:boolean;hostname?:string;action?:string};
  try {
    const res=await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({secret:env.GUESTBOOK_TURNSTILE_SECRET,response:token}),signal:AbortSignal.timeout(8000)});
    if(!res.ok) throw new Error();
    result=await res.json();
  } catch {throw new HttpError(503,'VERIFICATION_UNAVAILABLE','验证服务暂时无法连接，你填写的内容会保留。');}
  if(!result.success || !values(env.GUESTBOOK_ALLOWED_HOSTNAMES).includes(result.hostname||'') || result.action!=='guestbook_submit') throw new HttpError(403,'VERIFICATION_FAILED','验证已失效，请重新验证后发送。');
}
function pagination(url:URL,privateView:boolean) {
  const raw=url.searchParams.get('limit')||'20';
  if(!/^\d{1,3}$/.test(raw)||Number(raw)<1||Number(raw)>50) throw new HttpError(400,'INVALID_LIMIT','每页数量需在 1–50 之间。');
  const cursor=url.searchParams.get('cursor');
  if(!cursor) return {limit:Number(raw),cursor:null};
  if(cursor.length>180) throw new HttpError(400,'INVALID_CURSOR','分页标识有误，请刷新列表。');
  try {
    const c=JSON.parse(atob(cursor));
    if(!Number.isSafeInteger(c.time)||c.time<0 || c.scope!==(privateView?url.searchParams.get('status')||'pending':'public')) throw new Error();
    uuid(c.id); return {limit:Number(raw),cursor:c as {time:number;id:string}};
  } catch {throw new HttpError(400,'INVALID_CURSOR','分页标识已失效，请刷新列表。');}
}
const transitions:Record<MessageStatus,MessageStatus[]>={pending:['approved','rejected'],approved:['hidden'],hidden:['approved','rejected'],rejected:['pending']};
export async function handle(request:Request,env:Env):Promise<Response> {
  const requestId=crypto.randomUUID();
  try {
    const url=new URL(request.url), path=url.pathname.replace(/\/$/,'');
    const privateView=path.startsWith('/api/admin/guestbook');
    ready(env);
    if(request.method!=='GET') checkOrigin(request,env);
    if(privateView) {
      const response=await authRoute(request,env,url,path);
      if(response) return response;
    }
    const actor=privateView?await admin(request,env):'';
    if(path==='/api/guestbook/session' && request.method==='POST') {
      await readJson(request);
      if(env.GUESTBOOK_ENABLED!=='true') return json({enabled:false,siteKey:''});
      writable(env);
      const key=await ipKey(request,env);await rate(env,`session:${key}`,120,3600);
      const v=(await visitor(request,env,true))!;
      return json({enabled:true,siteKey:env.GUESTBOOK_TURNSTILE_SITE_KEY||''},200,v.cookie);
    }
    const base=privateView?'/api/admin/guestbook/messages':'/api/guestbook/messages';
    if(path===base && request.method==='GET') {
      const {limit,cursor}=pagination(url,privateView);
      const status=privateView?(url.searchParams.get('status')||'pending'):'approved';
      if(!Object.hasOwn(transitions,status)) throw new HttpError(400,'INVALID_STATUS','请选择有效状态。');
      const v=await visitor(request,env), field=privateView?'m.created_at':'m.approved_at';
      const args:unknown[]=[v?.key||'',status];
      let sql=`SELECT ${projection} FROM guestbook_messages m LEFT JOIN guestbook_owner_replies r ON r.message_id=m.id WHERE m.context_key='guestbook' AND m.status=?`;
      if(!privateView) sql+=' AND m.approved_at IS NOT NULL';
      if(cursor){sql+=` AND (${field} < ? OR (${field} = ? AND m.id < ?))`;args.push(cursor.time,cursor.time,cursor.id);}
      sql+=` ORDER BY ${field} DESC,m.id DESC LIMIT ?`;args.push(limit+1);
      const {results}=await env.GUESTBOOK_DB.prepare(sql).bind(...args).all<Row>();
      const rows=results.slice(0,limit),last=rows.at(-1);
      const next=results.length>limit&&last?btoa(JSON.stringify({time:privateView?last.created_at:last.approved_at,id:last.id,scope:privateView?status:'public'})):null;
      return json({messages:rows.map(r=>dto(r,privateView)),nextCursor:next});
    }
    if(path===base && !privateView && request.method==='POST') {
      writable(env);
      const v=await visitor(request,env);
      if(!v) throw new HttpError(401,'SESSION_REQUIRED','请刷新页面后重新发送，你的草稿会保留。');
      const input=await readJson(request),nickname=text(input.nickname,30,'昵称'),body=text(input.body,2000,'留言');
      if(input.contextKey!=='guestbook') throw new HttpError(400,'INVALID_CONTEXT','留言栏目有误。');
      const submissionKey=uuid(input.submissionKey),digest=await hash(JSON.stringify([nickname,body,'guestbook']));
      const previous=await env.GUESTBOOK_DB.prepare('SELECT id,payload_hash FROM guestbook_messages WHERE visitor_key=? AND submission_key=?').bind(v.key,submissionKey).first<{id:string;payload_hash:string}>();
      if(previous){if(previous.payload_hash!==digest)throw new HttpError(409,'SUBMISSION_CONFLICT','这次提交的内容已改变，请重新发送。');return json({id:previous.id,status:'pending'});}
      await rate(env,`attempt:${await ipKey(request,env)}`,60,3600);
      await verify(input.turnstileToken,env);
      await rate(env,`submit-minute:${v.key}`,1,60);await rate(env,`submit-hour:${v.key}`,5,3600);await rate(env,`submit-ip:${await ipKey(request,env)}`,20,3600);
      const now=Date.now();
      await env.GUESTBOOK_DB.prepare(`INSERT INTO guestbook_messages(id,context_key,nickname,body,visitor_key,submission_key,payload_hash,created_at,updated_at) VALUES(?,'guestbook',?,?,?,?,?,?,?) ON CONFLICT(visitor_key,submission_key) DO NOTHING`).bind(crypto.randomUUID(),nickname,body,v.key,submissionKey,digest,now,now).run();
      const saved=await env.GUESTBOOK_DB.prepare('SELECT id,payload_hash FROM guestbook_messages WHERE visitor_key=? AND submission_key=?').bind(v.key,submissionKey).first<{id:string;payload_hash:string}>();
      if(!saved) throw new Error('missing_submission');
      if(saved.payload_hash!==digest) throw new HttpError(409,'SUBMISSION_CONFLICT','提交内容已改变，请重新发送。');
      return json({id:saved.id,status:'pending'},201);
    }
    const like=path.match(/^\/api\/guestbook\/messages\/([^/]+)\/like$/);
    if(like && ['PUT','DELETE'].includes(request.method)) {
      writable(env);const id=uuid(like[1]),v=await visitor(request,env);
      if(!v)throw new HttpError(401,'SESSION_REQUIRED','请刷新页面后重试。');
      await readJson(request);await rate(env,`like:${v.key}`,120,3600);await rate(env,`like-ip:${await ipKey(request,env)}`,500,3600);
      const visible=await env.GUESTBOOK_DB.prepare("SELECT id FROM guestbook_messages WHERE id=? AND status='approved'").bind(id).first();if(!visible)throw notFound();
      if(request.method==='PUT') await env.GUESTBOOK_DB.prepare("INSERT INTO guestbook_likes(message_id,visitor_key,created_at) SELECT id,?,? FROM guestbook_messages WHERE id=? AND status='approved' ON CONFLICT(message_id,visitor_key) DO NOTHING").bind(v.key,Date.now(),id).run();
      else await env.GUESTBOOK_DB.prepare('DELETE FROM guestbook_likes WHERE message_id=? AND visitor_key=?').bind(id,v.key).run();
      const state=await env.GUESTBOOK_DB.prepare("SELECT (SELECT COUNT(*) FROM guestbook_likes WHERE message_id=m.id) AS likeCount, EXISTS(SELECT 1 FROM guestbook_likes WHERE message_id=m.id AND visitor_key=?) AS viewerLiked FROM guestbook_messages m WHERE m.id=? AND m.status='approved'").bind(v.key,id).first<{likeCount:number;viewerLiked:number}>();
      if(!state)throw notFound();return json({likeCount:Number(state.likeCount),viewerLiked:Boolean(state.viewerLiked)});
    }
    const edit=path.match(/^\/api\/admin\/guestbook\/messages\/([^/]+)\/(status|reply)$/);
    if(privateView && edit && ['PATCH','PUT','DELETE'].includes(request.method)) {
      const id=uuid(edit[1]),input=await readJson(request);
      const old=await env.GUESTBOOK_DB.prepare('SELECT status,version FROM guestbook_messages WHERE id=?').bind(id).first<{status:MessageStatus;version:number}>();if(!old)throw notFound();
      if(!Number.isSafeInteger(input.version)||input.version!==old.version)throw new HttpError(409,'STALE_VERSION','留言状态已经变化，请刷新后操作。');
      const now=Date.now(),auditId=crypto.randomUUID();let mutation:D1PreparedStatement;let action:string;
      if(edit[2]==='status' && request.method==='PATCH') {
        const status=input.status as MessageStatus;
        if(!transitions[old.status].includes(status))throw new HttpError(409,'INVALID_TRANSITION','该状态不能这样修改，请刷新后操作。');
        action=`status:${status}`;
        mutation=env.GUESTBOOK_DB.prepare('UPDATE guestbook_messages SET status=?,approved_at=CASE WHEN ?=\'approved\' THEN ? ELSE approved_at END,updated_at=?,version=version+1 WHERE id=? AND version=?').bind(status,status,now,now,id,old.version);
      } else if(edit[2]==='reply' && ['PUT','DELETE'].includes(request.method)) {
        action=request.method==='PUT'?'reply:save':'reply:remove';
        const reply=request.method==='PUT'?text(input.body,2000,'回复'):'';
        // Conditional audit insertion below claims this version before dependent writes.
        mutation=request.method==='PUT'?env.GUESTBOOK_DB.prepare('INSERT INTO guestbook_owner_replies(message_id,body,admin_sub,created_at,updated_at) SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM guestbook_admin_audit WHERE id=?) ON CONFLICT(message_id) DO UPDATE SET body=excluded.body,admin_sub=excluded.admin_sub,updated_at=excluded.updated_at').bind(id,reply,actor,now,now,auditId):env.GUESTBOOK_DB.prepare('DELETE FROM guestbook_owner_replies WHERE message_id=? AND EXISTS(SELECT 1 FROM guestbook_admin_audit WHERE id=?)').bind(id,auditId);
      } else throw new HttpError(405,'METHOD_NOT_ALLOWED','不支持的操作。');
      const audit=env.GUESTBOOK_DB.prepare('INSERT INTO guestbook_admin_audit(id,admin_sub,action,message_id,created_at) SELECT ?,?,?,id,? FROM guestbook_messages WHERE id=? AND version=?').bind(auditId,actor,action,now,id,old.version);
      const statements=edit[2]==='status'?[audit,mutation]:[audit,mutation,env.GUESTBOOK_DB.prepare('UPDATE guestbook_messages SET version=version+1,updated_at=? WHERE id=? AND version=? AND EXISTS(SELECT 1 FROM guestbook_admin_audit WHERE id=?)').bind(now,id,old.version,auditId)];
      const results=await env.GUESTBOOK_DB.batch(statements);
      if(!results[0].meta.changes)throw new HttpError(409,'STALE_VERSION','其他操作已修改这条留言，请刷新。');
      return json({id,version:old.version+1});
    }
    throw new HttpError(405,'METHOD_NOT_ALLOWED','不支持的请求。');
  } catch(error) {
    const known=error instanceof HttpError;
    if(!known) console.error(JSON.stringify({requestId,code:'GUESTBOOK_INTERNAL_ERROR',type:error instanceof Error?error.name:'unknown'}));
    return new Response(JSON.stringify({ok:false,error:{code:known?error.code:'SERVICE_UNAVAILABLE',message:known?error.message:'留言服务暂时无法连接，请稍后重试。'},requestId}),{status:known?error.status:503,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',...(known&&error.retryAfter?{'Retry-After':String(error.retryAfter)}:{})}});
  }
}
