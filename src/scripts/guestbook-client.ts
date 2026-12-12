import type {GuestbookMessage} from '../shared/guestbook';
export class ApiError extends Error {
  constructor(public code: string, message: string) { super(message); }
}
export async function api<T>(path:string,method='GET',body?:unknown):Promise<T> {
  let response:Response;
  try {response=await fetch(path,{method,credentials:'same-origin',cache:'no-store',headers:method==='GET'?{Accept:'application/json'}:{Accept:'application/json','Content-Type':'application/json'},...(method!=='GET'?{body:JSON.stringify(body??{})}:{}),signal:AbortSignal.timeout(18000)});}
  catch {throw new Error('暂时无法连接，你填写的内容会保留，请稍后重试。');}
  if(!response.headers.get('Content-Type')?.includes('application/json')) throw new Error('请先登录站主管理，或刷新后重试。');
  const result=await response.json();
  if(!response.ok||!result.ok)throw new ApiError(result.error?.code, result.error?.message||'操作没有完成，请稍后重试。');
  return result.data as T;
}
export function element<K extends keyof HTMLElementTagNameMap>(tag:K,className:string,content?:string) {
  const el=document.createElement(tag);el.className=className;if(content!==undefined)el.textContent=content;return el;
}
export function card(message:GuestbookMessage) {
  const article=element('article','guestbook-message');article.dataset.id=message.id;
  const avatar=element('div','guestbook-avatar',[...message.nickname][0]||'客');avatar.setAttribute('aria-hidden','true');
  const content=element('div','guestbook-message-content'),top=element('header','guestbook-message-top'),name=element('h3','',message.nickname);
  const date=element('time','',new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(message.publishedAt||message.createdAt)));date.dateTime=message.publishedAt||message.createdAt;
  top.append(name,date);content.append(top,element('p','guestbook-body',message.body));
  if(message.reply){const reply=element('div','guestbook-reply');reply.append(element('span','guestbook-owner','ORANGY · 站主回复'),element('p','guestbook-body',message.reply.body));content.append(reply);}
  article.append(avatar,content);return {article,content};
}
