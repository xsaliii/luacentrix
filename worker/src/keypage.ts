export type KeyPageOptions = {
  projectId: string
  projectName: string
  iconUrl: string
  hwid: string
  providers: string[]
  sessionId?: string
  sessionHwid?: string
}

function jsonForScript(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c')
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function buildKeyPage(opts: KeyPageOptions): string {
  const data = jsonForScript({
    projectId: opts.projectId,
    projectName: opts.projectName,
    hwid: opts.hwid,
    providers: opts.providers,
    sessionId: opts.sessionId ?? '',
    sessionHwid: opts.sessionHwid ?? '',
  })
  const title = escapeHtml(opts.projectName)
  const logo = opts.iconUrl
    ? `<img class="logo" src="${escapeHtml(opts.iconUrl)}" alt="" width="46" height="46" onerror="this.remove()">`
    : `<span class="logo logo-fallback" aria-hidden="true"><span class="logo-mark"></span></span>`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><meta name="theme-color" content="#000000"><title>${title} · Key system</title>
<link rel="icon" type="image/png" sizes="256x256" href="/favicon-light.png?v=3" media="(prefers-color-scheme: light)">
<link rel="icon" type="image/png" sizes="256x256" href="/favicon-dark.png?v=3" media="(prefers-color-scheme: dark)">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<style>
@font-face{font-family:'Satoshi Variable';src:url('/fonts/satoshi-variable.woff2') format('woff2');font-weight:300 900;font-style:normal;font-display:swap}
@font-face{font-family:'LINE Seed Sans';src:url('/fonts/LINESeedSans_W_Rg.woff2') format('woff2');font-weight:400;font-style:normal;font-display:swap}
@font-face{font-family:'LINE Seed Sans';src:url('/fonts/LINESeedSans_W_Bd.woff2') format('woff2');font-weight:700;font-style:normal;font-display:swap}
:root{color-scheme:dark;--bg:#000;--card:#070707;--raised:#121212;--input:#141414;--hover:#202020;--line:#272D2F;--line-light:#1b1b1e;--text:#F5F5F5;--muted:#A1A1AA;--subtle:#8E8E93;--accent:#F5F5F5;--contrast:#000;--focus:rgba(255,255,255,.55);--r-ctl:8px;--r-card:12px;--r-overlay:18px;--font:'Satoshi Variable','LINE Seed Sans',system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;--mono:ui-monospace,SFMono-Regular,'Cascadia Mono',Consolas,monospace;--ease:cubic-bezier(.2,.7,.2,1);--grad-surface:linear-gradient(180deg,#121212 0%,#070707 100%);--grad-raised:linear-gradient(180deg,#171717 0%,#0A0A0A 100%)}
*{box-sizing:border-box}html,body{margin:0}body{background:radial-gradient(1100px 520px at 50% -180px,#141418 0%,#070708 55%,#000 100%);color:var(--text);font:14px/1.6 var(--font);-webkit-font-smoothing:antialiased;min-height:100dvh;display:flex;flex-direction:column}
a{color:inherit}
.hdr{position:sticky;top:0;z-index:60;display:flex;align-items:center;gap:16px;min-height:60px;padding:10px max(20px,calc((100% - 1200px)/2));background:rgba(0,0,0,.88)}
.brand{display:inline-flex;align-items:center;gap:9px;font-size:20px;font-weight:750;letter-spacing:-1px;text-decoration:none;white-space:nowrap}
.brand-light{font-weight:600}.brand-period{color:var(--muted)}
.brand-mark{width:28px;height:28px;display:block;flex-shrink:0;background-color:currentColor;mask:url('/logo.png') center / contain no-repeat;-webkit-mask:url('/logo.png') center / contain no-repeat}
.nav{display:flex;align-items:center;gap:2px;flex:1;min-width:0}
.nav a{padding:7px 12px;border-radius:99px;font-size:13px;color:var(--muted);text-decoration:none;transition:color .15s,background .15s;white-space:nowrap}
.nav a:hover{color:var(--text);background:var(--hover)}
.hdr-actions{display:flex;align-items:center;gap:10px;margin-left:auto}
.signin{font-size:13px;color:var(--muted);text-decoration:none;padding:8px 10px;border-radius:99px;transition:color .15s,background .15s}
.signin:hover{color:var(--text);background:var(--hover)}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:40px;padding:0 16px;border-radius:var(--r-ctl);background:var(--accent);color:var(--contrast);font:650 13px var(--font);cursor:pointer;text-decoration:none;transition:opacity .2s,transform .15s var(--ease);user-select:none;white-space:nowrap}
.btn:hover{opacity:.9}.btn:active{transform:scale(.985)}.btn:disabled{opacity:.4;cursor:default;transform:none}
.btn-sm{min-height:34px;padding:0 12px;font-size:12px}
.btn-block{width:100%;min-height:44px;font-size:14px}
.btn-ghost{background:var(--raised);color:var(--text)}.btn-ghost:hover{background:var(--hover)}
:focus-visible{outline:2px solid var(--focus);outline-offset:2px}
main{flex:1;width:min(560px,92%);margin:0 auto;padding:clamp(16px,4vw,40px) 0 40px;display:flex;flex-direction:column;justify-content:center}
.card{background:var(--grad-surface);border-radius:var(--r-overlay);padding:clamp(20px,4vw,32px);box-shadow:0 30px 80px rgba(0,0,0,.5);position:relative;overflow:hidden}
.card:before{content:'';position:absolute;inset:0;border-radius:inherit;background:radial-gradient(560px 160px at 50% 0%,rgba(255,255,255,.05),transparent 70%);pointer-events:none}
.head{display:flex;align-items:center;gap:14px;margin-bottom:22px;position:relative}
.logo{width:46px;height:46px;border-radius:13px;object-fit:cover;flex-shrink:0;background:var(--raised)}
.logo-fallback{display:grid;place-items:center;background:var(--grad-raised)}
.logo-mark{width:24px;height:24px;display:block;background-color:var(--text);mask:url('/logo.png') center / contain no-repeat;-webkit-mask:url('/logo.png') center / contain no-repeat}
.head-copy{min-width:0}
.eyebrow{font-size:10px;font-weight:600;letter-spacing:.18em;text-transform:uppercase;color:var(--subtle)}
.head-copy h1{margin:2px 0 0;font-size:clamp(22px,4vw,28px);font-weight:750;letter-spacing:-1px;line-height:1.15;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.head-copy p{margin:2px 0 0;font-size:13px;color:var(--muted)}
.hwid{display:flex;align-items:center;gap:12px;padding:13px 15px;border-radius:var(--r-card);background:var(--grad-raised);margin-bottom:10px;position:relative;min-width:0}
.hwid svg{flex-shrink:0;opacity:.7}
.hwid-copy{min-width:0;display:flex;flex-direction:column}
.hwid-label{font-size:10px;letter-spacing:.12em;text-transform:uppercase;color:var(--subtle)}
.hwid-value{font:12px var(--mono);color:var(--text);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.hwid-note{margin:0 2px 18px;font-size:12px;color:var(--subtle);line-height:1.5}
.hwid-note.warn{color:#E8C77A}
.tiles{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:16px}
.tile{display:flex;align-items:center;gap:10px;padding:14px;border-radius:var(--r-card);background:var(--grad-raised);color:var(--text);font:600 13px var(--font);cursor:pointer;transition:background .2s,transform .2s var(--ease);min-height:56px;text-align:left}
.tile:hover{background:var(--hover);transform:translateY(-1px)}
.tile[aria-pressed="true"]{background:linear-gradient(180deg,#2E2E34,#1C1C20);box-shadow:0 8px 24px rgba(0,0,0,.4),inset 0 1px 0 rgba(255,255,255,.08)}
.tile img,.tile svg{width:20px;height:20px;flex-shrink:0}
.tile .check{margin-left:auto;opacity:0;transform:scale(.6);transition:opacity .2s,transform .25s var(--ease);font-size:14px}
.tile[aria-pressed="true"] .check{opacity:1;transform:scale(1)}
.spinner{width:16px;height:16px;border-radius:50%;background:conic-gradient(transparent 0deg,rgba(0,0,0,.55) 300deg,#000);animation:spin .8s linear infinite;display:none}
.btn.loading .spinner{display:inline-block}
.btn.loading .btn-text{opacity:.65}
@keyframes spin{to{transform:rotate(360deg)}}
.progress{height:6px;border-radius:99px;background:var(--input);overflow:hidden;margin:4px 0 8px}
.progress>i{display:block;height:100%;width:0;border-radius:99px;background:linear-gradient(90deg,#8E8E93,#F5F5F5);transition:width .4s var(--ease)}
.progress-text{font-size:12px;color:var(--muted);margin:0 0 16px}
.step{display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:var(--r-card);background:var(--grad-raised);margin-bottom:8px;transition:opacity .25s,background .25s;flex-wrap:wrap}
.step.pending{opacity:.6}
.step.current{background:linear-gradient(180deg,#232327,#17171A);opacity:1}
.step.done{opacity:1}
.step .num{width:26px;height:26px;border-radius:9px;display:grid;place-items:center;background:var(--input);color:var(--muted);font:600 11px var(--font);flex-shrink:0}
.step.done .num{background:var(--accent);color:var(--contrast)}
.step .copy{flex:1;min-width:0}
.step .copy strong{display:block;font-size:13px;font-weight:600;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.step .meta{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted)}
.step .meta img,.step .meta svg{width:15px;height:15px;flex-shrink:0}
.step .btn{width:auto;min-height:34px;font-size:12px;padding:0 12px;flex-shrink:0}
.reveal{margin-top:16px;padding:16px;border-radius:var(--r-card);background:var(--grad-raised);animation:rise .35s var(--ease)}
@keyframes rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
.reveal strong{display:block;font-size:14px}
.reveal span{font-size:12px;color:var(--muted)}
.reveal code{display:block;padding:12px;margin:10px 0;border-radius:var(--r-ctl);background:#000;font:13px/1.6 var(--mono);overflow-wrap:anywhere;color:var(--text)}
.msg{font-size:12px;color:var(--muted);margin-top:12px;min-height:18px}
.msg.err{color:#E88E8E}
.foot{text-align:center;font-size:11px;color:var(--subtle);padding:0 20px calc(18px + env(safe-area-inset-bottom))}
@media (max-width:860px){.nav{display:none}}
@media (max-width:560px){.tiles{grid-template-columns:1fr}main{width:min(560px,94%)}.step .btn{width:100%;min-height:40px}.hdr{gap:10px;padding-inline:16px}.signin{display:none}.head-copy h1{white-space:normal}}
@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
</style></head><body>
<header class="hdr">
<a class="brand" href="/" aria-label="LuaCentrix home"><span class="brand-mark" aria-hidden="true"></span><span>Lua<span class="brand-light">Centrix</span><span class="brand-period">.</span></span></a>
<nav class="nav" aria-label="Primary"><a href="/#product">Product</a><a href="/#workflow">How it works</a><a href="/#pricing">Pricing</a><a href="/docs">Documentation</a></nav>
<div class="hdr-actions"><a class="signin" href="/login">Sign in</a><a class="btn btn-sm" href="/app">Open workspace</a></div>
</header>
<main><div class="card">
<div class="head">${logo}<div class="head-copy"><span class="eyebrow">Key system</span><h1>${title}</h1><p id="subtitle">Redeem your key to continue</p></div></div>
<div id="stage" aria-live="polite"></div>
<div id="reveal"></div>
<div class="msg" id="msg" role="status" aria-live="polite"></div>
</div></main>
<footer class="foot">Keys are hardware-bound and generated only after provider verification.</footer>
<script>
const DATA=${data};
const stage=document.getElementById('stage');const revealEl=document.getElementById('reveal');const msg=document.getElementById('msg');
const LOCK_ICON='<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>';
const KEY_ICON='<svg xmlns="http://www.w3.org/2000/svg" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg>';
const ICONS={Linkvertise:'/providers/linkvertise.svg',LootLabs:'/providers/lootlabs.svg'};
function el(tag,cls,text){const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n}
function providerIcon(provider){const src=ICONS[provider];if(src){const img=document.createElement('img');img.src=src;img.alt='';img.width=15;img.height=15;img.setAttribute('aria-hidden','true');return img}if(provider==='Custom'){const s=document.createElement('span');s.innerHTML=KEY_ICON;return s.firstChild}return null}
function setMsg(text,isErr){msg.textContent=text||'';msg.className='msg'+(isErr?' err':'')}
function hwidBlock(hwid){const row=el('div','hwid');const wrap=el('div','hwid-copy');const label=el('span','hwid-label','Hardware ID');const value=el('span','hwid-value',hwid||'not attached');value.title=hwid||'';wrap.appendChild(label);wrap.appendChild(value);row.innerHTML=LOCK_ICON;row.appendChild(wrap);return row}
function hwidMissing(){return !DATA.hwid||DATA.hwid.toLowerCase()==='unknown'}

if(!DATA.sessionId){
  stage.appendChild(hwidBlock(DATA.hwid));
  stage.appendChild(el('p','hwid-note'+(hwidMissing()?' warn':''),hwidMissing()?'No device attached. Open this page with the link copied from your executor so your HWID is included.':"Your key will be bound to this device. It can't be changed later."));
  let selected=DATA.providers.length===1?DATA.providers[0]:'';
  let continueBtn=null;
  if(!DATA.providers.length){
    stage.appendChild(el('p','hwid-note warn','This project has no checkpoints configured yet. Ask the owner to set them up.'));
  }else{
    const tiles=el('div','tiles');
    DATA.providers.forEach(function(name){
      const tile=el('button','tile');tile.type='button';tile.setAttribute('aria-pressed',selected===name?'true':'false');
      const icon=providerIcon(name);if(icon)tile.appendChild(icon);
      tile.appendChild(el('span',null,name));
      tile.appendChild(el('span','check','✓'));
      tile.onclick=function(){selected=name;tiles.querySelectorAll('.tile').forEach(function(t){t.setAttribute('aria-pressed',t===tile?'true':'false')});if(continueBtn)continueBtn.disabled=hwidMissing();};
      tiles.appendChild(tile);
    });
    stage.appendChild(tiles);
  }
  continueBtn=el('button','btn btn-block');continueBtn.type='button';continueBtn.innerHTML='<span class="spinner"></span><span class="btn-text">Continue to checkpoint</span>';
  continueBtn.disabled=hwidMissing()||!selected;
  continueBtn.onclick=async function(){
    if(!selected)return setMsg('Choose a provider first.',true);
    continueBtn.classList.add('loading');continueBtn.disabled=true;setMsg('');
    try{
      const r=await fetch('/api/getkey/choose',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({projectId:DATA.projectId,provider:selected,hwid:DATA.hwid})});
      const d=await r.json();
      if(!r.ok||!d.redirectUrl)throw new Error(d.error||'Could not start your checkpoint.');
      location.href=d.redirectUrl;
    }catch(e){continueBtn.classList.remove('loading');continueBtn.disabled=false;setMsg(e.message||'Could not reach the server.',true)}
  };
  stage.appendChild(continueBtn);
}else{
  const sid=DATA.sessionId;
  const bar=el('div','progress');const fill=el('i');bar.appendChild(fill);bar.setAttribute('role','progressbar');bar.setAttribute('aria-valuemin','0');bar.setAttribute('aria-valuemax','100');
  const barText=el('p','progress-text','');const stepsEl=el('div');
  stage.appendChild(hwidBlock(DATA.sessionHwid));stage.appendChild(bar);stage.appendChild(barText);stage.appendChild(stepsEl);
  let pollTimer=null;let generating=false;let genAttempts=0;let genNextAt=0;let retryBtn=null;let lastSig='';
  async function sha256hex(v){const b=new TextEncoder().encode(v);const d=await crypto.subtle.digest('SHA-256',b);return Array.from(new Uint8Array(d),function(x){return x.toString(16).padStart(2,'0')}).join('')}
  async function pow(){const challenge=await(await fetch('/api/verify/challenge',{method:'POST'})).json();const target='0'.repeat(challenge.difficulty);for(let nonce=0;nonce<2000000;nonce++){const hash=await sha256hex(challenge.seed+'|'+nonce+'|'+challenge.ip);if(hash.startsWith(target)){const result=await(await fetch('/api/verify/submit',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({id:challenge.id,nonce:String(nonce)})})).json();return result.token||''}}return ''}
  function showKey(k){if(!k)return;if(pollTimer){clearInterval(pollTimer);pollTimer=null}revealEl.innerHTML='';const box=el('div','reveal');box.appendChild(el('strong',null,'Your key is ready'));box.appendChild(el('span',null,'Copy it into your executor key system.'));const code=el('code',null,k);box.appendChild(code);const copy=el('button','btn btn-block','Copy key');copy.type='button';copy.onclick=async function(){try{await navigator.clipboard.writeText(k);copy.textContent='Copied'}catch(_e){const range=document.createRange();range.selectNodeContents(code);const sel=window.getSelection();sel.removeAllRanges();sel.addRange(range);setMsg('Select the key and copy it manually.')}};box.appendChild(copy);revealEl.appendChild(box)}
  function addRetry(d,lastStep){if(retryBtn)return;retryBtn=el('button','btn btn-ghost btn-block','Retry key generation');retryBtn.type='button';retryBtn.onclick=function(){retryBtn.remove();retryBtn=null;genAttempts=0;genNextAt=0;maybeGenerate(d,lastStep)};stage.appendChild(retryBtn)}
  async function maybeGenerate(d,lastStep){
    if(generating||d.key)return;
    if(!d.steps.length||d.steps.some(function(s){return s.status!=='completed'}))return;
    if(Date.now()<genNextAt)return;
    if(genAttempts>=3){barText.textContent='Could not generate your key automatically.';addRetry(d,lastStep);return}
    genAttempts++;
    genNextAt=Date.now()+Math.min(20000,5000*Math.pow(2,genAttempts-1));
    generating=true;barText.textContent='Verifying and generating your key…';
    const token=await pow();
    if(!token){generating=false;barText.textContent='Verification failed. Retrying…';return}
    const rr=await fetch('/api/reward/complete',{method:'POST',headers:{'content-type':'application/json','x-verify-token':token},body:JSON.stringify({token:lastStep.token,index:lastStep.index,hwid:DATA.sessionHwid||undefined})});
    const dd=await rr.json();
    generating=false;
    if(dd.key){showKey(dd.key);barText.textContent='All checkpoints complete';lastSig='';return}
    barText.textContent=dd.error||'Waiting for provider confirmation…';
  }
  function render(d){
    stepsEl.innerHTML='';
    const doneCount=d.steps.filter(function(s){return s.status==='completed'}).length;
    d.steps.forEach(function(s){
      const locked=s.status!=='completed'&&s.index>doneCount;
      const current=s.status!=='completed'&&s.index===doneCount;
      const row=el('div','step '+(s.status==='completed'?'done':current?'current':'pending'));
      const n=el('span','num',s.status==='completed'?'✓':String(s.index+1));
      const c=el('div','copy');c.appendChild(el('strong',null,s.label));
      const meta=el('span','meta');const icon=providerIcon(s.provider);if(icon)meta.appendChild(icon);meta.appendChild(document.createTextNode(s.provider+(s.status==='completed'?' · Completed':locked?' · Locked':' · Waiting')));c.appendChild(meta);
      row.appendChild(n);row.appendChild(c);
      if(current&&s.adLink){
        const open=el('button','btn','Continue');open.type='button';
        open.onclick=async function(){open.disabled=true;try{await fetch('/api/reward/open',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({sessionId:sid,index:s.index})});location.href=s.adLink}catch(_e){open.disabled=false;setMsg('Could not open the checkpoint.',true)}};
        row.appendChild(open);
      }
      stepsEl.appendChild(row);
    });
    const allDone=d.steps.length>0&&doneCount===d.steps.length;
    const pct=d.steps.length?Math.round(doneCount/d.steps.length*100):0;
    fill.style.width=pct+'%';bar.setAttribute('aria-valuenow',String(pct));
    if(!d.key)barText.textContent=allDone?'Generating your key…':doneCount+' of '+d.steps.length+' checkpoints complete';
    if(allDone&&!d.key){const last=d.steps[d.steps.length-1];if(last)maybeGenerate(d,last)}
  }
  async function load(){
    if(document.hidden)return;
    let d;
    try{const r=await fetch('/api/reward/steps?session='+encodeURIComponent(sid));d=await r.json();if(!r.ok)throw new Error(d.error||'Session not found')}catch(e){setMsg(e.message||'Could not load your checkpoints.',true);return}
    if(d.key)showKey(d.key);
    const sig=JSON.stringify({k:d.key||'',st:d.status,s:d.steps.map(function(s){return [s.index,s.status]})});
    if(sig!==lastSig){lastSig=sig;render(d)}else if(!d.key){const allDone=d.steps.length>0&&d.steps.every(function(s){return s.status==='completed'});if(allDone){const last=d.steps[d.steps.length-1];if(last)maybeGenerate(d,last)}}
  }
  load();pollTimer=setInterval(load,3000);
}
</script></body></html>`
}
