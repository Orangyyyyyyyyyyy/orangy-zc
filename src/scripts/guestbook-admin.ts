import type {MessagePage,MessageStatus} from '../shared/guestbook';
import {api,ApiError,card,element} from './guestbook-client';
const filter=document.querySelector<HTMLSelectElement>('#admin-filter')!,list=document.querySelector<HTMLElement>('#admin-list')!,status=document.querySelector<HTMLElement>('#admin-status')!,more=document.querySelector<HTMLButtonElement>('#admin-more')!;
const labels:Record<MessageStatus,string>={pending:'待审核',approved:'已公开',hidden:'已隐藏',rejected:'已拒绝'};
const actions:Record<MessageStatus,{label:string;target:MessageStatus}[]>={pending:[{label:'通过并公开',target:'approved'},{label:'拒绝',target:'rejected'}],approved:[{label:'隐藏留言',target:'hidden'}],hidden:[{label:'重新公开',target:'approved'},{label:'拒绝',target:'rejected'}],rejected:[{label:'恢复为待审核',target:'pending'}]};
let cursor:string|null=null,busy=false,generation=0;
const login = document.querySelector<HTMLAnchorElement>('#admin-login')!;
const toolbar = document.querySelector<HTMLElement>('.guestbook-admin-toolbar')!;
const logout = document.querySelector<HTMLButtonElement>('#admin-logout')!;
const reasons = new Map([
  ['denied','当前 GitHub 账号不是站主，请切换账号。'],
  ['expired','登录请求已失效，请重新登录。'],
  ['cancelled','已取消 GitHub 登录。'],
  ['unavailable','暂时无法连接 GitHub，请稍后再试。']
]);
const reason = new URLSearchParams(location.search).get('login');
if (reason) history.replaceState(null, '', location.pathname);
function signedOut(message: string) {
  generation++;
  cursor=null;
  list.replaceChildren();
  toolbar.hidden=more.hidden=true;
  login.hidden=false;
  status.textContent=message;
}
function failed(error: unknown) {
  if(error instanceof ApiError && error.code==='LOGIN_REQUIRED') {
    signedOut(reasons.get(reason || '') || error.message);
  } else status.textContent=(error as Error).message;
}
logout.addEventListener('click', async () => {
  logout.disabled=true;
  try {
    await api('/api/admin/guestbook/logout','POST');
    signedOut('已退出管理后台。');
  } catch (error) { failed(error); }
  finally { logout.disabled=false; }
});
window.addEventListener('pageshow', e=>{ if(e.persisted) location.reload(); });
async function load(reset=false){
  if(busy)return;busy=true;more.disabled=true;status.textContent='正在读取留言……';const current=++generation;const state=filter.value;filter.disabled=true;
  try{
    const page=await api<MessagePage>(`/api/admin/guestbook/messages?status=${state}&limit=20${!reset&&cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`);
    if(current!==generation)return;if(reset)list.replaceChildren();
    login.hidden=true;toolbar.hidden=false;
    for(const message of page.messages){
      const {article,content}=card(message);content.append(element('span','guestbook-admin-badge',labels[message.status!]));
      const toolbar=element('div','guestbook-admin-actions');
      const mutate=async(path:string,method:string,body:Record<string,unknown>)=>{
        article.querySelectorAll('button').forEach(b=>b.disabled=true);
        try{await api(`/api/admin/guestbook/messages/${message.id}/${path}`,method,{...body,version:message.version});await load(true);}
        catch(error){failed(error);article.querySelectorAll('button').forEach(b=>b.disabled=false);}
      };
      for(const action of actions[message.status!]){const button=element('button','',action.label);button.type='button';button.addEventListener('click',()=>void mutate('status','PATCH',{status:action.target}));toolbar.append(button);}content.append(toolbar);
      const label=element('label','guestbook-owner','站主回复（保存后随已公开留言展示）'),textarea=element('textarea','guestbook-admin-reply');textarea.value=message.reply?.body||'';textarea.rows=3;textarea.maxLength=4000;textarea.id=`reply-${message.id}`;label.htmlFor=textarea.id;content.append(label,textarea);
      const replyActions=element('div','guestbook-admin-actions'),save=element('button','','保存回复');save.type='button';save.addEventListener('click',()=>{const body=textarea.value.trim();if(!body||[...body].length>2000){status.textContent='回复需为 1–2000 字。';return;}void mutate('reply','PUT',{body});});replyActions.append(save);
      if(message.reply){const remove=element('button','','移除回复');remove.type='button';remove.addEventListener('click',()=>void mutate('reply','DELETE',{}));replyActions.append(remove);}content.append(replyActions);list.append(article);
    }
    cursor=page.nextCursor;more.hidden=!cursor;status.textContent=list.children.length?'':'这个分类暂时没有留言。';
  }catch(error){if(current===generation)failed(error);}finally{busy=false;more.disabled=false;filter.disabled=false;}
}
filter.addEventListener('change',()=>void load(true));document.querySelector('#admin-refresh')!.addEventListener('click',()=>void load(true));more.addEventListener('click',()=>void load());void load(true);
