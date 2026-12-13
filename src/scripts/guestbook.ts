import type {GuestbookSession,MessagePage} from '../shared/guestbook';
import {api,card,element} from './guestbook-client';
type Turnstile={render:(selector:HTMLElement,options:Record<string,unknown>)=>string;reset:(id:string)=>void};
declare global {interface Window {turnstile?:Turnstile;orangyTurnstileReady?:()=>void}}
const form=document.querySelector<HTMLFormElement>('#guestbook-form')!;
const nickname=document.querySelector<HTMLInputElement>('#nickname')!;
const message=document.querySelector<HTMLTextAreaElement>('#message')!;
const submit=document.querySelector<HTMLButtonElement>('#guestbook-submit')!;
const status=document.querySelector<HTMLElement>('#form-status')!;
const list=document.querySelector<HTMLElement>('#guestbook-list')!;
const listStatus=document.querySelector<HTMLElement>('#list-status')!;
const more=document.querySelector<HTMLButtonElement>('#load-more')!;
let token='',widget='',nextCursor:string|null=null,loading=false,enabled=false,busy=false;
let submissionKey=crypto.randomUUID();let fingerprint='';
function saveDraft(){try{sessionStorage.setItem('ozc-guestbook-draft',JSON.stringify({nickname:nickname.value,body:message.value,submissionKey,fingerprint}));}catch{/* Storage can be unavailable in private browsing. */}}
try{const saved=JSON.parse(sessionStorage.getItem('ozc-guestbook-draft')||'null');if(saved&&typeof saved.nickname==='string'&&typeof saved.body==='string'){nickname.value=saved.nickname;message.value=saved.body;if(typeof saved.submissionKey==='string')submissionKey=saved.submissionKey;if(typeof saved.fingerprint==='string')fingerprint=saved.fingerprint;}}catch{/* Ignore an invalid local draft. */}
function count(){document.querySelector('#message-count')!.textContent=`${[...message.value.normalize('NFC')].length} / 2000`;saveDraft();}
message.addEventListener('input',count);nickname.addEventListener('input',saveDraft);count();
function update(){submit.disabled=!enabled||!token||busy;}
async function connect(){
  try{
    const session=await api<GuestbookSession>('/api/guestbook/session','POST');
    if(!session.enabled||!session.siteKey){status.textContent='留言簿暂时休息中。你可以先看看大家留下的话，或通过邮件和我联系。';return;}
    enabled=true;
    const render=()=>{
      if(!window.turnstile)return;
      widget=window.turnstile.render(document.querySelector<HTMLElement>('#turnstile-container')!,{sitekey:session.siteKey,action:'guestbook_submit',theme:'light',callback:(value:string)=>{token=value;status.textContent='留言审核后会出现在这里。';update();},'expired-callback':()=>{token='';update();status.textContent='验证已过期，请重新验证。';},'error-callback':()=>{token='';update();status.textContent='验证暂时未能加载，请刷新页面重试。';}});
    };
    if(window.turnstile)render();else{
      window.orangyTurnstileReady=render;
      const script=document.createElement('script');script.src='https://challenges.cloudflare.com/turnstile/v0/api.js?onload=orangyTurnstileReady&render=explicit';script.async=true;script.defer=true;script.onerror=()=>{status.textContent='验证组件无法连接，请刷新页面或通过邮件联系。';};document.head.append(script);
    }
    status.textContent='完成下方验证，即可发送。';
  }catch(error){status.textContent=(error as Error).message;}
}
async function load(reset=false){
  if(loading)return;loading=true;more.disabled=true;listStatus.textContent='正在翻开留言簿……';
  try{
    const page=await api<MessagePage>(`/api/guestbook/messages?limit=20${!reset&&nextCursor?`&cursor=${encodeURIComponent(nextCursor)}`:''}`);
    if(reset)list.replaceChildren();
    for(const [index,item] of page.messages.entries()){
      if(list.querySelector(`[data-id="${CSS.escape(item.id)}"]`))continue;
      const {article,content}=card(item),like=element('button','guestbook-like',`${item.viewerLiked?'♥':'♡'} ${item.likeCount}`);
      like.type='button';like.setAttribute('aria-pressed',String(item.viewerLiked));like.setAttribute('aria-label',`为 ${item.nickname} 的留言点赞，当前 ${item.likeCount} 赞`);
      like.disabled=!enabled;
      like.addEventListener('click',async()=>{like.disabled=true;try{const updated=await api<{likeCount:number;viewerLiked:boolean}>(`/api/guestbook/messages/${item.id}/like`,like.getAttribute('aria-pressed')==='true'?'DELETE':'PUT');like.textContent=`${updated.viewerLiked?'♥':'♡'} ${updated.likeCount}`;like.setAttribute('aria-pressed',String(updated.viewerLiked));like.setAttribute('aria-label',`为 ${item.nickname} 的留言点赞，当前 ${updated.likeCount} 赞`);listStatus.textContent='';}catch(error){listStatus.textContent=(error as Error).message;}finally{like.disabled=!enabled;}});
      article.dataset.fly=index%2?'right':'left';
      content.append(like);list.append(article);
    }
    nextCursor=page.nextCursor;more.hidden=!nextCursor;
    listStatus.textContent=list.children.length?'':'还没有公开的留言。留下一句问候，成为这本留言簿的第一位朋友。';
  }catch(error){listStatus.textContent=(error as Error).message;}
  finally{loading=false;more.disabled=false;}
}
form.addEventListener('submit',async event=>{
  event.preventDefault();if(busy||!enabled||!token)return;
  const name=nickname.value.trim().normalize('NFC'),body=message.value.trim().normalize('NFC');
  if(!name||[...name].length>30||!body||[...body].length>2000){status.textContent='请填写 1–30 字的昵称和 1–2000 字的留言。';return;}
  const current=JSON.stringify([name,body]);if(fingerprint&&fingerprint!==current)submissionKey=crypto.randomUUID();fingerprint=current;saveDraft();
  busy=true;update();status.textContent='正在把你的话放进留言簿……';
  try{
    await api('/api/guestbook/messages','POST',{nickname:name,body,contextKey:'guestbook',submissionKey,turnstileToken:token});
    message.value='';submissionKey=crypto.randomUUID();fingerprint='';count();status.textContent='已经收到，谢谢你的留言。审核通过后会公开在这里。';
  }catch(error){status.textContent=(error as Error).message;}
  finally{busy=false;token='';if(widget)window.turnstile?.reset(widget);update();}
});
more.addEventListener('click',()=>void load());document.querySelector('#refresh-messages')!.addEventListener('click',()=>void load(true));
void connect().then(()=>load(true));
