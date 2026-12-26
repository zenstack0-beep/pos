'use strict';
(() => {
  const $=s=>document.querySelector(s), main=$('#main'), nav=$('#nav'), notice=$('#notice'), modal=$('#modal');
  let csrf='', admin=null, page=1, tenantName='';
  let usagePeriod='month';
  const el=(tag,text,cls)=>{const x=document.createElement(tag);if(text!==undefined)x.textContent=String(text);if(cls)x.className=cls;return x;};
  const safeCsv=rows=>rows.map(row=>row.map(value=>{let s=String(value??'');if(typeof value==='string'&&/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}).join(',')).join('\r\n');
  const btn=(label,fn,cls='')=>{const b=el('button',label,cls);b.type='button';b.addEventListener('click',fn);return b;};
  const api=async(route,body,method)=>{
    const m=method|| (body?'POST':'GET'),h={'Accept':'application/json'},parts=route.split('&'),name=parts[0],url=`/api/superadmin?r=${encodeURIComponent(parts.shift())}${parts.length?'&'+parts.join('&'):''}`;
    if(body)h['Content-Type']='application/json';
    if(csrf&&m!=='GET')h['X-CSRF-Token']=csrf;
    let r;
    try{r=await fetch(url,{method:m,headers:h,credentials:'same-origin',body:body?JSON.stringify(body):undefined});}
    catch(_){throw Object.assign(Error('Cannot reach the server. Check your connection and try again.'),{code:'NETWORK'});}
    let d={};try{d=await r.json();}catch(_){}
    if(!r.ok){
      const err=Object.assign(Error(d.error||(r.status===404?'The superadmin API was not found on this server.':`Request failed (${r.status})`)),{status:r.status,code:d.code});
      if(admin&&name!=='session.login'&&(d.code==='UNAUTHENTICATED'||d.code==='MFA_REQUIRED')){
        err.handled=true;
        endSession(d.code==='MFA_REQUIRED'?'MFA is not configured for this account. Ask the system owner to set it up, then sign in again.':'Your session has expired. Please sign in again.');
      }
      throw err;
    }
    return d;
  };
  let toastTimer;
  const toast=(msg,bad=false)=>{clearTimeout(toastTimer);notice.replaceChildren();const x=el('div',msg,`toast${bad?' error':''}`);x.setAttribute('role','status');notice.append(x);toastTimer=setTimeout(()=>{if(notice.firstElementChild===x)notice.replaceChildren();},4000);};
  const heading=(title,...actions)=>{const h=el('div',undefined,'title');h.append(el('h1',title));for(const a of actions)h.append(a);main.replaceChildren(h);};
  const card=(title)=>{const c=el('section',undefined,'card');if(title)c.append(el('h2',title));main.append(c);return c;};
  const field=(label,type='text',value='',name='')=>{const l=el('label',undefined,'field');l.append(el('span',label));const x=type==='textarea'?el('textarea'):el(type==='select'?'select':'input');if(type!=='textarea'&&type!=='select')x.type=type;if(value!==undefined)x.value=value;if(name)x.name=name;l.append(x);Object.defineProperty(l,'control',{value:x});return l;};
  const row=()=>{const x=el('div',undefined,'row');main.append(x);return x;};
  const table=(headers,items,render)=>{const wrap=el('div',undefined,'scroll'),t=el('table'),thead=el('thead'),tr=el('tr');headers.forEach(h=>tr.append(el('th',h)));thead.append(tr);t.append(thead);const tb=el('tbody');items.forEach(item=>{const r=el('tr');render(r,item);tb.append(r);});t.append(tb);wrap.append(t);return wrap;};
  const modalShow=(title,content,actions)=>{$('#modal-title').textContent=title;const b=$('#modal-body');b.replaceChildren();if(typeof content==='string')b.append(el('p',content));else b.append(content);const a=$('#modal-actions');a.replaceChildren(...actions);modal.hidden=false;actions[0]?.focus();};
  const secret=(label,value)=>{const box=el('div'),x=el('p',label),v=el('code',value,'mono');box.append(x,v);modal.dataset.secret='true';modalShow('Save this secret now',box,[btn('Copy',async()=>{await navigator.clipboard.writeText(value);toast('Copied to clipboard');}),btn('I have saved it',()=>{modal.dataset.secret='false';modal.hidden=true;})]);};
  /* ================= Sign-in, MFA setup and session handling ================= */
  const boot=$('#boot'), authBox=$('#auth'), appBox=$('#app'), loginForm=$('#login-form');
  const loginCode=$('#login-code'), loginSubmit=$('#login-submit'), loginError=$('#login-error');
  const formMsg=(box,text,info)=>{box.textContent=text||'';box.hidden=!text;box.classList.toggle('info',!!info);};
  const view=name=>{
    boot.hidden=true;
    appBox.hidden=name!=='app';
    authBox.hidden=name==='app';
    loginForm.hidden=name!=='login';
    document.title=name==='app'?'Smart POS Superadmin':'Sign in · Smart POS Superadmin';
  };
  function showLogin(message,info=true){
    view('login');
    formMsg(loginError,message,info);
    loginCode.value='';
    loginCode.focus();
  }
  function showApp(){
    view('app');
    notice.replaceChildren();
    nav.classList.remove('open');$('#menu').setAttribute('aria-expanded','false');
    $('#who').textContent=admin?`${admin.email} · ${admin.role}`:'';
    const staffLink=nav.querySelector('a[href="#/staff"]');if(staffLink)staffLink.hidden=!['root','support'].includes(admin?.role);
    const billingLink=nav.querySelector('a[href="#/billing"]');if(billingLink)billingLink.hidden=!['root','billing','readonly'].includes(admin?.role);
    const licenseLink=nav.querySelector('a[href="#/licenses"]');if(licenseLink)licenseLink.hidden=!['root','billing','readonly'].includes(admin?.role);
    const settingsLink=nav.querySelector('a[href="#/settings"]');if(settingsLink)settingsLink.hidden=admin?.role!=='root';
  }
  function endSession(message,info=true){
    csrf='';admin=null;
    modal.hidden=true;modal.dataset.secret='false';
    notice.replaceChildren();
    showLogin(message,info);
  }
  const go=hash=>{if(location.hash===hash)return route();location.hash=hash;};
  const cleanCode=v=>String(v||'').replace(/\s+/g,'').toLowerCase();

  loginForm.addEventListener('submit',async e=>{
    e.preventDefault();
    const code=cleanCode(loginCode.value);
    if(!/^\d{6}$/.test(code)&&!/^[a-f0-9]{16}$/.test(code)){formMsg(loginError,'Enter a 6-digit authenticator code or a one-time recovery code.');loginCode.focus();return;}
    formMsg(loginError,'');
    loginSubmit.disabled=true;loginSubmit.textContent='Signing in…';
    try{
      const r=await api('session.login',{code});
      csrf=r.csrf;
      loginCode.value='';
      admin=r.admin||{email:'',role:''};
      showApp();
      await go(location.hash&&location.hash!=='#/'?location.hash:'#/dashboard');
    }catch(err){
      loginCode.value='';
      formMsg(loginError,err.message,false);
      loginCode.focus();
    }finally{
      loginSubmit.disabled=false;loginSubmit.textContent='Sign in';
    }
  });

  /* ================= Shared helpers ================= */
  const num=v=>Number(v||0).toLocaleString();
  const mbText=b=>Number(b||0)>=1048576?`${(Number(b||0)/1048576).toFixed(2)} MB`:Number(b||0)>=1024?`${(Number(b||0)/1024).toFixed(1)} KB`:`${num(b)} B`;
  const usagePatterns=[['today','Today'],['7d','Last 7 days'],['30d','Last 30 days'],['month','This month'],['all','All time']];
  const periodLabel=range=>range?.from?`${range.from} – ${range.to} (Sri Lanka)`:'All recorded dates';
  const usageText=(u,key,format=num)=>u?.available?format(u[key]):'—';
  const amountText=(u,key)=>u?.available?money(u.currency,u[key])+(u.missingAmounts?' *':''):'—';
  const metric=(label,value,hint='',tone='')=>{const c=el('div',undefined,'card metric '+tone);c.append(el('small',label),el('b',value));if(hint)c.append(el('small',hint,'muted'));return c;};
  function usagePeriodField(){const f=field('Reporting period','select');options(f.control,usagePatterns,usagePeriod);return f;}
  function usageNote(){return el('p','Completed cloud POS sales (including credit and tax); returns shown separately. Net = billed sales less refunds, not cash received or profit. Storage is snapshot BSON size, not the entire database or offline device storage.','muted usage-note');}
  function currencyBreakdown(parent,currencies){
    if(!currencies?.length){parent.append(el('p','No recorded sale amounts for this period.','empty'));return;}
    const wrap=el('div',undefined,'currency-grid');
    for(const c of currencies){const x=el('div',undefined,'currency-row');x.append(el('strong',c.currency),el('span','Billed '+money(c.currency,c.salesAmount)),el('span','Refunds '+money(c.currency,c.refundAmount)),el('b','Net '+money(c.currency,c.netAmount)));wrap.append(x);}
    parent.append(wrap);
  }
  function usageTable(parent,rows){
    if(!rows.length){parent.append(el('p','No available cloud snapshots yet.','empty'));return;}
    const t=table(['Shop','Status','Completed sales','Billed amount','Returns / refunds','Stored data',''],rows,(tr,r)=>{
      const name=el('td'),u=r.usage;name.append(el('strong',r.name),el('small',r.slug||'','muted'));const st=el('td');st.append(pill(r.status));
      const refunds=el('td');refunds.append(el('strong',usageText(u,'returnCount')),el('small',amountText(u,'refundAmount')));
      tr.append(name,st,el('td',usageText(u,'salesCount'),'numeric'),el('td',amountText(u,'salesAmount'),'numeric'),refunds,el('td',usageText(u,'dataBytes',mbText),'numeric'));
      const a=el('td',undefined,'actions');a.append(btn('Open',()=>{location.hash=`#/tenants/${encodeURIComponent(r.id)}`;}));tr.append(a);
    });t.classList.add('usage-table');parent.append(t);
  }
  function attachOverviewUsage(target,run){
    const top=el('div',undefined,'section-toolbar'),copy=el('div');copy.append(el('h2','Tenant usage monitor'),el('p','Read-only visibility to guide future plan decisions. No limits applied.','muted'));
    const period=usagePeriodField(),refresh=btn('Refresh usage',()=>load());top.append(copy,period,refresh);target.append(top,usageNote());
    const out=el('div');target.append(out);let serial=0,ranking='sales';
    async function load(){
      const mine=++serial;out.replaceChildren(el('p','Loading usage summaries…','loading-state'));refresh.disabled=true;
      try{
        const d=await api(`dashboard&view=usage&period=${encodeURIComponent(usagePeriod)}`);
        if(run!==dashRun||!admin||mine!==serial||!target.isConnected)return;
        out.replaceChildren();const t=d.totals;
        out.append(el('p',periodLabel(d.range),'period-badge'));
        const grid=el('div',undefined,'grid usage-kpis');
        const one=t.currencies?.length===1?t.currencies[0]:null;
        grid.append(metric('Completed sales',num(t.salesCount),'Cloud snapshots'),metric('Billed amount',one?money(one.currency,one.salesAmount):t.currencies?.length?'Multiple currencies':'—','Including tax and credit'),metric('Net billed',one?money(one.currency,one.netAmount):t.currencies?.length?'See breakdown':'—','Sales less refunds'),metric('Returns',num(t.returnCount),'Recorded return events'),metric('Stored POS data',mbText(t.storageBytes),'Across current tenants'),metric('Shops reporting',`${d.tenantCount-t.unavailable} / ${d.tenantCount}`,'Snapshots available'));
        out.append(grid);
        if(t.unavailable||t.missingAmounts)out.append(el('p',`${t.unavailable} unavailable snapshot(s); ${t.missingAmounts} record(s) with missing amount. Displayed totals may be incomplete.`,'warning-note'));
        currencyBreakdown(out,t.currencies);
        const toolbar=el('div',undefined,'section-toolbar'),caption=el('h3','Highest usage by shop');const sort=field('Rank by','select');options(sort.control,[['sales','Completed sales'],['storage','Stored data']],ranking);toolbar.append(caption,sort,btn('All tenants',()=>{location.hash='#/tenants';},'primary'));out.append(toolbar);
        const rankOut=el('div');out.append(rankOut);
        const render=()=>{rankOut.replaceChildren();usageTable(rankOut,ranking==='storage'?d.storageRanking:d.ranking);};
        sort.control.addEventListener('change',()=>{ranking=sort.control.value;render();});render();
      }catch(e){if(run===dashRun&&mine===serial&&target.isConnected&&!e.handled)out.replaceChildren(el('p',e.message,'error-text'),btn('Retry usage',load));}
      finally{if(mine===serial)refresh.disabled=false;}
    }
    period.control.addEventListener('change',()=>{usagePeriod=period.control.value;load();});load();
  }
  function appendTenantUsage(parent,u,range){
    parent.replaceChildren();parent.append(el('p',periodLabel(range),'period-badge'));
    if(!u?.available){parent.append(el('p','Cloud usage snapshot is not available.','empty'));return;}
    const grid=el('div',undefined,'grid usage-kpis');
    grid.append(metric('Completed sales',num(u.salesCount),'Recorded sale receipts'),metric('Billed amount',amountText(u,'salesAmount'),'Including tax and credit'),metric('Returns / refunds',num(u.returnCount),amountText(u,'refundAmount')),metric('Net billed amount',amountText(u,'netAmount'),'Sales less refunds'),metric('Stored POS data',mbText(u.dataBytes),'Cloud snapshot size'),metric('Last snapshot',fmt(u.lastSyncAt),`Revision ${num(u.revision)}`));
    parent.append(grid);
    if(u.missingAmounts)parent.append(el('p',`${u.missingAmounts} record(s) with unavailable amounts.`,'warning-note'));
  }
  const fmt=v=>{const d=v?new Date(v):null;return d&&!Number.isNaN(d.getTime())?d.toLocaleString([],{dateStyle:'medium',timeStyle:'short'}):'—';};
  const fmtDay=v=>{const d=v?new Date(v):null;return d&&!Number.isNaN(d.getTime())?d.toLocaleDateString([],{dateStyle:'medium'}):'—';};
  const cap=v=>String(v||'').charAt(0).toUpperCase()+String(v||'').slice(1);
  const expiryOf=t=>t.status==='trial'?(t.trialEndsAt||t.expiresAt):(t.expiresAt||t.trialEndsAt);
  const pill=status=>el('span',status,`pill pl-${status}`);
  const qs=o=>Object.entries(o).filter(([,v])=>v!==undefined&&v!==null&&v!=='').map(([k,v])=>`${k}=${encodeURIComponent(v)}`).join('&');
  const can={
    tenantCreate:()=>admin?.role==='root',
    tenantEdit:()=>['root','billing'].includes(admin?.role),
    tenantDelete:()=>admin?.role==='root',
    staff:()=>['root','support'].includes(admin?.role)
  };
  const rowIn=parent=>{const x=el('div',undefined,'row');parent.append(x);return x;};
  const options=(select,list,current)=>{select.replaceChildren();for(const [v,l] of list){const o=el('option',l);o.value=v;select.append(o);}select.value=current??'';};
  const closeModal=()=>{modal.hidden=true;};
  const busy=async(button,fn)=>{button.disabled=true;try{await fn();}catch(e){if(!e.handled)toast(e.message,true);}finally{button.disabled=false;}};
  // Dialog with fields and a submit button. onSubmit may throw; the message is shown and the dialog stays open.
  function dialog(title,intro,fields,submitLabel,onSubmit,danger=false){
    const box=el('div');
    if(intro)box.append(el('p',intro));
    const err=el('p','','error-text');err.hidden=true;
    for(const f of fields)box.append(f);
    box.append(err);
    const submit=btn(submitLabel,()=>busy(submit,async()=>{err.hidden=true;try{await onSubmit();}catch(e){if(e.handled)return;err.textContent=e.message;err.hidden=false;}}),danger?'danger':'primary');
    modalShow(title,box,[submit,btn('Cancel',closeModal)]);
  }
  const slugify=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,48);
  function pager(parent,state,total,reload){
    const pages=Math.max(1,Math.ceil(total/state.limit)),r=rowIn(parent);
    r.append(el('span',`${num(total)} total · page ${state.page} of ${pages}`,'muted'),
      btn('Previous',()=>{state.page--;reload();}),btn('Next',()=>{state.page++;reload();}));
    r.children[1].disabled=state.page<=1;r.children[2].disabled=state.page>=pages;
  }
  async function downloadTenant(id){
    const d=await api(`backups.export&tenantId=${encodeURIComponent(id)}`),blob=new Blob([JSON.stringify(d,null,2)],{type:'application/json'}),a=el('a');
    a.href=URL.createObjectURL(blob);a.download=`tenant-${id}-backup.json`;a.click();URL.revokeObjectURL(a.href);
  }

  /* ================= Dashboard (one request) ================= */
  let dashRun=0;
  async function dashboard(){
    const run=++dashRun;
    heading('Command centre',btn('Refresh dashboard',()=>dashboard(),'primary'));
    const intro=el('div',undefined,'dashboard-intro');intro.append(el('span','PLATFORM OVERVIEW','eyebrow'),el('h2','Your POS network at a glance'),el('p','Monitor shop activity, subscription health and cloud usage in one place.'));main.append(intro);
    if(admin?.role==='root'){const usage=card();usage.classList.add('usage-panel');attachOverviewUsage(usage,run);}
    const status=el('p','Loading platform overview…','loading-state');main.append(status);
    let d;
    try{d=await api('dashboard');}
    catch(e){
      if(run!==dashRun)return;
      status.remove();
      if(!e.handled){const c=card('Dashboard could not be loaded');c.append(el('p',e.message,'error-text'),btn('Try again',()=>dashboard(),'primary'));}
      return;
    }
    if(run!==dashRun||!admin)return;
    status.remove();
    const counts=d.counts||{};
    main.append(el('p',`Live data · updated ${new Date().toLocaleTimeString()}`,'muted'));
    const kpis=[
      ['Total shops',num(d.tenantCount),'excluding cancelled / deleted'],
      ['Active',num(counts.active),'licensed'],
      ['On trial',num(counts.trial),''],
      ['Expiring in 7 days',num(d.expiringIn7Days),'renewal needed soon',d.expiringIn7Days>0?'warn':''],
      ['Expiring in 30 days',num(d.expiringIn30Days),''],
      ['Grace period',num(counts.grace),'past expiry, still working',counts.grace>0?'warn':''],
      ['Expired',num(counts.expired),'',counts.expired>0?'bad':''],
      ['Suspended',num(counts.suspended),''],
      ['New shops this month',num(d.newTenantsThisMonth),''],
      ['Staff accounts',num(d.totalUsers),`${num(d.activeUsers)} active`],
      ['Stored POS data',mbText(d.storageBytes),'all cloud snapshots incl. archived']
    ];
    const grid=el('div',undefined,'grid kpis platform-kpis');
    for(const [label,value,hint,tone] of kpis){const c=el('div',undefined,`card metric${tone?' '+tone:''}`);c.append(el('small',label),el('b',value));if(hint)c.append(el('small',hint,'muted'));grid.append(c);}
    main.append(grid);

    const dist=card('Shops by status'),keys=['active','trial','grace','expired','suspended'],total=keys.reduce((n,k)=>n+(Number(counts[k])||0),0);
    if(!total)dist.append(el('p','No shops yet. Create the first one from Tenants.','empty'));
    else{
      const list=el('div',undefined,'status-bars');
      for(const k of keys){const n=Number(counts[k])||0,r=el('div',undefined,'status-bar'),label=el('span',undefined,'status-name');label.append(el('i',undefined,`dot st-${k}`),el('span',cap(k)));const progress=el('progress');progress.max=total;progress.value=n;progress.className=`progress-${k}`;progress.setAttribute('aria-label',`${cap(k)}: ${n}`);r.append(label,progress,el('b',num(n)));list.append(r);}
      dist.append(list);
    }

    const cols=el('div',undefined,'cols');main.append(cols);
    const mk=title=>{const c=el('section',undefined,'card');c.append(el('h2',title));cols.append(c);return c;};
    const openBtn=t=>btn('Open',()=>{location.hash=`#/tenants/${encodeURIComponent(t._id)}`;});
    const now=Date.now(),attention=mk('Needs attention');
    const rows=(d.attention||[]).map(t=>({t,e:expiryOf(t)})).sort((x,y)=>(x.e?new Date(x.e).getTime():0)-(y.e?new Date(y.e).getTime():0)).slice(0,8);
    if(!rows.length)attention.append(el('p','Nothing needs attention right now.','empty'));
    else attention.append(table(['Shop','Status','Expires','',''],rows,(tr,{t,e})=>{
      const days=e?Math.ceil((new Date(e).getTime()-now)/86400000):null,td=el('td');td.append(pill(t.status));
      tr.append(el('td',t.name),td,el('td',fmtDay(e)),el('td',days===null?'':days<0?`${-days} d overdue`:`${days} d left`));
      const a=el('td',undefined,'actions');a.append(openBtn(t));tr.append(a);
    }));
    const recent=mk('Newest shops');
    if(!(d.recent||[]).length)recent.append(el('p','No shops yet.','empty'));
    else recent.append(table(['Shop','Status','Plan','Staff','Created',''],d.recent,(tr,t)=>{
      const td=el('td');td.append(pill(t.status));
      tr.append(el('td',t.name),td,el('td',t.planSnapshot?.name||'—'),el('td',`${num(t.staffCount)} / ${num(t.planSnapshot?.userLimit)}`),el('td',fmtDay(t.createdAt)));
      const a=el('td',undefined,'actions');a.append(openBtn(t));tr.append(a);
    }));

    const act=card('Recent activity');
    if(!(d.recentAudit||[]).length)act.append(el('p','No activity recorded yet.','empty'));
    else act.append(table(['When','Actor','Action','Summary'],d.recentAudit,(tr,x)=>[fmt(x.ts),x.actorEmail,x.action,x.summary].forEach(v=>tr.append(el('td',v||'')))));
  }

  /* ================= Tenants: list ================= */
  const tState={page:1,limit:25,search:'',state:''};
  async function tenants(){
    heading('Tenants',...(can.tenantCreate()?[btn('Create tenant',createTenant,'primary')]:[]));
    const filters=row(),q=field('Search','search',tState.search,'search'),st=field('Status','select');
    q.control.placeholder='Name, slug or email';
    options(st.control,[['','All (not deleted)'],['trial','Trial'],['active','Active'],['grace','Grace'],['expired','Expired'],['suspended','Suspended'],['cancelled','Cancelled'],['deleted','Deleted']],tState.state);
    const go2=()=>{tState.search=q.control.value.trim();tState.state=st.control.value;tState.page=1;load();};
    q.control.addEventListener('keydown',e=>{if(e.key==='Enter')go2();});
    st.control.addEventListener('change',go2);
    filters.append(q,st,btn('Search',go2,'primary'));
    if(admin.role==='root'){const period=usagePeriodField();filters.append(period);period.control.addEventListener('change',()=>{usagePeriod=period.control.value;tState.page=1;load();});}
    const out=el('div');main.append(out);
    const mine=++dashRun;let requestSerial=0;
    async function load(){
      const request=++requestSerial;
      out.replaceChildren(el('p','Loading…','muted'));
      let d;
      try{d=await api(`tenants.list&${qs({page:tState.page,limit:tState.limit,search:tState.search,state:tState.state,usage:admin.role==='root'?'1':undefined,period:usagePeriod})}`);}
      catch(e){out.replaceChildren();if(!e.handled)out.append(el('p',e.message,'error-text'));return;}
      if(mine!==dashRun||request!==requestSerial)return;
      out.replaceChildren();
      if(!d.items.length){out.append(el('p','No tenants match.','empty'));return;}
      const root=admin.role==='root';
      if(root)out.append(el('p',periodLabel(d.range)+' · Read-only cloud usage; * means an incomplete amount.','period-badge'));
      const headers=['Shop','Status','Plan / staff','Expires',...(root?['Completed sales','Billed amount','Returns / refunds']:[]),'Stored data','Last activity',''];
      out.append(table(headers,d.items,(tr,t)=>{
        const name=el('td');name.append(el('strong',t.name),el('small',t.slug||'—'),el('small',t.contact?.phone||'—'));
        const td=el('td');td.append(pill(t.status));const plan=el('td');plan.append(el('strong',t.planSnapshot?.name||'—'),el('small',`${num(t.activeStaff)} / ${num(t.planSnapshot?.userLimit)} staff`),el('small','Created '+fmtDay(t.createdAt)));
        tr.append(name,td,plan,el('td',fmtDay(expiryOf(t))));
        const u=t.transactionUsage;
        if(root){const refunds=el('td');refunds.append(el('strong',usageText(u,'returnCount')),el('small',amountText(u,'refundAmount')));tr.append(el('td',usageText(u,'salesCount'),'numeric'),el('td',amountText(u,'salesAmount'),'numeric'),refunds);}
        tr.append(el('td',root?usageText(u,'dataBytes',mbText):mbText(t.dataBytes),'numeric'),el('td',fmt(t.lastActiveAt)));
        const a=el('td',undefined,'actions');a.append(btn('Open',()=>{location.hash=`#/tenants/${encodeURIComponent(t._id)}`;}));tr.append(a);
      }));
      pager(out,tState,d.total,load);
    }
    await load();
  }
  function createTenant(){
    const f={};
    [['Shop name','name','text','',true],['Slug (web id)','slug','text','',true],['Owner name','ownerName','text','',true],['Owner username','username','text','',true],['Owner email','email','email','',true],['Phone','phone','tel','',false],['Staff limit','userLimit','number','5',false],['Trial days','trialDays','number','14',false],['Plan name','planName','text','Standard',false]]
      .forEach(([l,n,t,v])=>{f[n]=field(l,t,v,n);});
    let slugTouched=false;
    f.slug.control.addEventListener('input',()=>{slugTouched=true;});
    f.name.control.addEventListener('input',()=>{if(!slugTouched)f.slug.control.value=slugify(f.name.control.value);});
    dialog('Create tenant with owner','A temporary password is generated for the owner and shown once.',Object.values(f),'Create',async()=>{
      const b={};for(const [k,v] of Object.entries(f))b[k]=v.control.value.trim();
      const d=await api('tenants.create',b);
      closeModal();
      secret(`Temporary password for ${d.owner.username}${d.domainRegistration&&d.domainRegistration.error?` — WARNING, shop address not set up: ${d.domainRegistration.error}`:''}`,d.temporaryPassword);
      location.hash=`#/tenants/${encodeURIComponent(d.tenant._id)}`;
    });
    const hint=el('small','Enter a slug to check its subdomain.','muted');f.slug.append(hint);let checkTimer;
    f.slug.control.addEventListener('input',()=>{clearTimeout(checkTimer);hint.textContent='Checking subdomain…';checkTimer=setTimeout(async()=>{try{const r=await fetch(`/api/auth?mode=slug&value=${encodeURIComponent(f.slug.control.value.trim().toLowerCase())}`,{credentials:'same-origin'}),d=await r.json();hint.textContent=d.valid?(d.available?`${d.subdomain||f.slug.control.value} is available`:`${f.slug.control.value} is already taken`):'Use 2–49 lowercase letters, numbers, and dashes.';}catch{hint.textContent='Could not check subdomain availability.';}},250);});
  }

  /* ================= Tenants: detail (edit, status, delete, staff) ================= */
  async function tenantDetail(id){
    const run=++dashRun;
    heading('Loading…');
    let d;
    try{d=await api(`tenants.get&${qs({id,usage:admin.role==='root'?'1':undefined,period:usagePeriod})}`);}
    catch(e){main.replaceChildren();const c=card('Tenant could not be loaded');if(!e.handled)c.append(el('p',e.message,'error-text'));c.append(btn('Back to tenants',()=>{location.hash='#/tenants';}));return;}
    if(run!==dashRun)return;
    const t=d.tenant,u=d.usage,contact=t.contact||{},deleted=t.status==='deleted';
    tenantName=t.name;
    const head=[btn('Back',()=>{location.hash='#/tenants';})];
    if(['root','support'].includes(admin.role))head.push(btn('Export data',()=>busy(head[head.length-1],async()=>{await downloadTenant(id);toast('Tenant data exported.');})));
    heading(t.name,...head);

    const ov=card('Overview'),grid=el('div',undefined,'grid kpis');
    for(const [l,v] of [['Status',cap(t.status)],['Plan',t.planSnapshot?.name||'—'],['Contact number',contact.phone||'—'],['Staff (active / limit)',`${num(u.activeStaff)} / ${num(t.planSnapshot?.userLimit)}`],['All staff accounts',num(u.users)],['Expires',fmtDay(expiryOf(t))],['Grace days',num(t.graceDays)],['POS data',mbText(u.dataBytes)],['Last activity',fmt(u.lastActiveAt)],['Created',fmtDay(t.createdAt)]]){
      const c=el('div',undefined,'card metric');c.append(el('small',l),el('b',v));grid.append(c);
    }
    ov.append(grid);
    if(admin.role==='root'){
      const usage=card(),top=el('div',undefined,'section-toolbar'),copy=el('div'),period=usagePeriodField(),out=el('div');
      copy.append(el('h2','Tenant usage & transactions'),el('p','Cloud POS snapshot, read-only.','muted'));top.append(copy,period);usage.append(top,usageNote(),out);appendTenantUsage(out,d.transactionUsage,d.range);
      let serial=0;
      period.control.addEventListener('change',async()=>{
        usagePeriod=period.control.value;const seq=++serial;out.replaceChildren(el('p','Loading usage…','loading-state'));
        try{const updated=await api(`tenants.get&${qs({id,usage:'1',period:usagePeriod})}`);if(run===dashRun&&seq===serial&&out.isConnected)appendTenantUsage(out,updated.transactionUsage,updated.range);}
        catch(e){if(run===dashRun&&seq===serial&&!e.handled)out.replaceChildren(el('p',e.message,'error-text'));}
      });
    }

    if(deleted){
      const c=card('This tenant is deleted');
      c.append(el('p',`Deleted ${fmt(t.deletedAt)}${t.deleteReason?` — ${t.deleteReason}`:''}. It can be restored for 30 days.`));
      if(can.tenantDelete())c.append(btn('Restore tenant',()=>confirmRestore(t),'primary'));
      return;
    }

    // Edit form
    const edit=card('Shop details'),r1=rowIn(edit),r2=rowIn(edit),r3=rowIn(edit);
    const name=field('Shop name','text',t.name),cName=field('Contact name','text',contact.name||''),cEmail=field('Contact email','email',contact.email||''),phone=field('Phone','tel',contact.phone||'');
    const expiryValue=t.status==='trial'?t.trialEndsAt:t.expiresAt, expiryDate=expiryValue?new Date(expiryValue):null;
    const planName=field('Plan name','text',t.planSnapshot?.name||'Standard'),limit=field('Staff limit','number',t.planSnapshot?.userLimit??5),grace=field('Grace days','number',t.graceDays??7),expiry=field('Expiry date','date',expiryDate?expiryDate.toISOString().slice(0,10):''),expiryTime=field('Expiry time','time',expiryDate?expiryDate.toISOString().slice(11,16):'23:59');
    const notes=field('Internal notes','textarea',t.notes||'');
    r1.append(name,cName,cEmail,phone);r2.append(planName,limit,grace,expiry,expiryTime);r3.append(notes);
    if(!can.tenantEdit()){for(const f of [name,cName,cEmail,phone,planName,limit,grace,expiry,expiryTime,notes])f.control.disabled=true;}
    else{
      const save=btn('Save changes',()=>busy(save,async()=>{
        const body={id,name:name.control.value,notes:notes.control.value,contact:{...contact,name:cName.control.value,email:cEmail.control.value,phone:phone.control.value},planName:planName.control.value,userLimit:Number(limit.control.value),graceDays:Number(grace.control.value)};
        if(expiry.control.value){const iso=new Date(`${expiry.control.value}T${expiryTime.control.value||'23:59'}:00`).toISOString();if(t.status==='trial')body.trialEndsAt=iso;else body.expiresAt=iso;}
        await api('tenants.update',body);toast('Tenant saved');await tenantDetail(id);
      }),'primary');
      edit.append(save);
    }

    // Status + delete
    if(can.tenantEdit()||can.tenantDelete()){
      const sc=card('Status'),ar=rowIn(sc);
      if(can.tenantEdit())for(const [label,status] of [['Activate','active'],['Suspend','suspended'],['Cancel','cancelled']]){
        if(t.status===status)continue;
        ar.append(btn(label,()=>confirmStatus(t,status),status==='active'?'primary':'danger'));
      }
      if(can.tenantDelete())ar.append(btn('Delete tenant',()=>confirmDelete(t),'danger'));
      sc.append(el('p','Suspended and cancelled shops cannot sign in to the POS. Deleting is soft: the data is kept and the tenant can be restored for 30 days.','muted'));
    }

    if(can.staff()){const sc=card('Staff accounts');await staffPanel(sc,{tenantId:id,tenant:t,onChange:()=>tenantDetail(id)});}
  }
  function confirmStatus(t,status){
    const reason=field('Reason (optional)','text');
    dialog('Change tenant status',`Set ${t.name} to ${status}?`,[reason],'Confirm',async()=>{await api('tenants.update',{id:t._id,status,reason:reason.control.value});closeModal();toast(`Tenant ${status}`);await tenantDetail(t._id);},status!=='active');
  }
  function confirmDelete(t){
    const name=field(`Type ${t.name} to confirm`),reason=field('Reason (optional)');
    dialog('Delete tenant','The tenant data is exported to your computer first, then the tenant is soft-deleted. You can restore it for 30 days.',[name,reason],'Export and delete',async()=>{
      if(name.control.value!==t.name)throw new Error('The name you typed does not match.');
      await downloadTenant(t._id);
      await api('tenants.delete',{id:t._id,confirmName:name.control.value,reason:reason.control.value});
      closeModal();toast('Tenant deleted. Restore is available for 30 days.');location.hash='#/tenants';
    },true);
  }
  function confirmRestore(t){
    const name=field(`Type ${t.name} to confirm`);
    dialog('Restore tenant','A safety snapshot is created before the tenant is reactivated.',[name],'Restore',async()=>{await api('tenants.restore',{id:t._id,confirmName:name.control.value});closeModal();toast('Tenant restored');await tenantDetail(t._id);});
  }

  /* ================= Staff panel (per tenant, or all tenants) ================= */
  const ROLE_OPTS=[['owner','Owner'],['manager','Manager'],['cashier','Cashier']];
  async function staffPanel(parent,{tenantId='',tenant=null,onChange=null}){
    const st={page:1,limit:25,search:'',role:'',status:''},box=el('div');
    parent.append(box);
    let tenantList=[];
    if(!tenantId){try{tenantList=(await api('tenants.list&limit=100&state=all&picker=1')).items;}catch(e){if(!e.handled)toast(e.message,true);}}
    const refresh=()=>{if(onChange)return onChange();return load();};
    const bar=rowIn(box),q=field('Search','search','','search'),role=field('Role','select'),status=field('Status','select'),tsel=field('Shop','select');
    q.control.placeholder='Name or username';
    options(role.control,[['','All roles'],...ROLE_OPTS],'');options(status.control,[['','Any status'],['active','Active'],['disabled','Disabled']],'');
    options(tsel.control,[['','All shops'],...tenantList.map(t=>[t._id,t.name])],'');
    const apply=()=>{st.search=q.control.value.trim();st.role=role.control.value;st.status=status.control.value;st.page=1;load();};
    q.control.addEventListener('keydown',e=>{if(e.key==='Enter')apply();});
    role.control.addEventListener('change',apply);status.control.addEventListener('change',apply);
    if(!tenantId){bar.append(tsel);tsel.control.addEventListener('change',apply);}
    bar.append(q,role,status,btn('Search',apply),btn('Add staff',()=>staffForm(null),'primary'));
    const out=el('div');box.append(out);
    const scope=()=>tenantId||tsel.control.value;
    async function load(){
      out.replaceChildren(el('p','Loading…','muted'));
      let d;
      try{d=await api(`staff.list&${qs({tenantId:scope(),page:st.page,limit:st.limit,search:st.search,role:st.role,status:st.status})}`);}
      catch(e){out.replaceChildren();if(!e.handled)out.append(el('p',e.message,'error-text'));return;}
      out.replaceChildren();
      if(!d.users.length){out.append(el('p','No staff accounts match.','empty'));return;}
      const heads=['Name','Username','Role',...(tenantId?[]:['Shop']),'Status','Created',''];
      out.append(table(heads,d.users,(tr,u)=>{
        const sp=el('td');sp.append(pill(u.active?'active':'suspended'));sp.firstChild.textContent=u.active?'active':'disabled';
        tr.append(el('td',u.name),el('td',u.username),el('td',cap(u.role)));
        if(!tenantId)tr.append(el('td',u.tenantName));
        tr.append(sp,el('td',fmtDay(u.createdAt)));
        const a=el('td',undefined,'actions');
        a.append(btn('Edit',()=>staffForm(u)),btn('Reset password',()=>resetStaff(u)),btn('Sign out',()=>signOutStaff(u)),btn(u.active?'Disable':'Enable',()=>toggleStaff(u),u.active?'danger':''),btn('Delete',()=>deleteStaff(u),'danger'));
        tr.append(a);
      }));
      pager(out,st,d.total,load);
    }
    // create / edit dialog
    function staffForm(u){
      const f={name:field('Full name','text',u?.name||''),username:field('Username','text',u?.username||''),role:field('Role','select')};
      options(f.role.control,ROLE_OPTS,u?.role||'cashier');
      const list=[f.name,f.username,f.role];let shop=null,pw=null;
      if(!u){
        if(!tenantId){shop=field('Shop','select');options(shop.control,tenantList.filter(t=>!['deleted','cancelled'].includes(t.status)).map(t=>[t._id,t.name]),tsel.control.value||'');list.unshift(shop);}
        pw=field('Password (leave empty to generate)','text','');list.push(pw);
      }
      dialog(u?`Edit ${u.username}`:'Add staff account',u?'Changing the username or role signs this person out of the POS.':(tenant?`New account for ${tenant.name}. The staff limit is checked automatically.`:'The shop staff limit is checked automatically.'),list,u?'Save':'Create',async()=>{
        if(u){
          await api('staff.update',{tenantId:u.tenantId,userId:u.id,name:f.name.control.value,username:f.username.control.value,role:f.role.control.value});
          closeModal();toast('Staff account updated');
        }else{
          const tid=tenantId||shop.control.value;if(!tid)throw new Error('Choose a shop.');
          const d=await api('staff.create',{tenantId:tid,name:f.name.control.value,username:f.username.control.value,role:f.role.control.value,password:pw.control.value});
          closeModal();secret(`Password for ${d.user.username}`,d.temporaryPassword);
        }
        await refresh();
      });
    }
    function resetStaff(u){
      const pw=field('New password (leave empty to generate)','text','');
      dialog(`Reset password for ${u.username}`,'The person is signed out everywhere and must use the new password.',[pw],'Reset password',async()=>{
        const d=await api('staff.reset',{tenantId:u.tenantId,userId:u.id,password:pw.control.value});
        closeModal();secret(`New password for ${u.username}`,d.temporaryPassword);
      });
    }
    function signOutStaff(u){
      dialog(`Sign out ${u.username}`,'Ends every active POS session for this account. They can sign in again.',[],'Sign out',async()=>{await api('staff.update',{tenantId:u.tenantId,userId:u.id,signOut:true});closeModal();toast('Signed out');});
    }
    function toggleStaff(u){
      dialog(`${u.active?'Disable':'Enable'} ${u.username}`,u.active?'A disabled account cannot sign in and no longer uses a staff slot.':'Enabling uses one staff slot of the shop plan.',[],u.active?'Disable':'Enable',async()=>{await api('staff.update',{tenantId:u.tenantId,userId:u.id,active:!u.active});closeModal();toast(u.active?'Account disabled':'Account enabled');await refresh();},u.active);
    }
    function deleteStaff(u){
      dialog(`Delete ${u.username}`,'This permanently removes the login. Sales and records created by this person stay in the shop data. This cannot be undone.',[],'Delete account',async()=>{await api('staff.delete',{tenantId:u.tenantId,userId:u.id});closeModal();toast('Staff account deleted');await refresh();},true);
    }
    await load();
  }
  async function staffPage(){
    heading('Staff');
    if(!can.staff()){card().append(el('p','Your role cannot manage staff accounts.','muted'));return;}
    const c=card('Staff accounts across all shops');
    await staffPanel(c,{});
  }

  async function licensesPage(){
    heading('Desktop licenses',btn('Refresh',()=>licensesPage()));
    if(!['root','billing','readonly'].includes(admin?.role)){card().append(el('p','Your role cannot view desktop licenses.','muted'));return;}
    const create=card('Create offline license keys');
    create.append(el('p','Keys are signed by the live server and can be activated in the desktop POS while offline. A revoked key cannot be blocked on a computer that is already offline; timed keys stop working at expiry.','muted'));
    const f={kind:field('License duration','select'),count:field('Number of keys','number','1')};
    options(f.kind.control,[['7','7 days'],['30','1 month (30 days)'],['permanent','Permanent']],'7');f.count.control.min='1';f.count.control.max='100';
    create.append(f.kind,f.count);
    const generate=btn('Generate keys',async()=>busy(generate,async()=>{
      const d=await api('licenses.generate',{kind:f.kind.control.value,count:Number(f.count.control.value)});
      secret('Copy and deliver these keys now. They will not be shown again.',d.keys.join('\n'));
      await licensesPage();
    }),'primary');
    if(admin?.role==='readonly')generate.disabled=true;
    create.append(generate);
    const inventory=card('Issued desktop licenses'),out=el('p','Loading licenses…','muted');inventory.append(out);
    let d;try{d=await api('licenses.list');}catch(e){out.textContent=e.message;out.className='error-text';return;}
    out.remove();
    if(!d.items.length){inventory.append(el('p','No desktop licenses have been issued.','empty'));return;}
    inventory.append(table(['Type','Key ending','Status','Created','Expires',''],d.items,(tr,item)=>{
      tr.append(el('td',['7','temporary'].includes(String(item.kind))?'7 days':['30','monthly'].includes(String(item.kind))?'1 month':'Permanent'),el('td',item.keyHint?`…${item.keyHint}`:'—','mono'),el('td',item.status),el('td',fmt(item.createdAt)),el('td',item.expiresAt?fmt(item.expiresAt):'Never'));
      const actions=el('td',undefined,'actions');
      if(item.status==='active'&&admin?.role!=='readonly')actions.append(btn('Revoke',()=>dialog('Revoke desktop license','The key will be blocked from future activations. An already activated offline copy cannot receive revocation until it connects; timed access ends at its expiry.',[],'Revoke',async()=>{await api('licenses.revokeDesktop',{id:item._id});closeModal();toast('Desktop license revoked');await licensesPage();},true)));
      tr.append(actions);
    }));
  }

  /* ================= Billing: monthly subscriptions, bank details, activation ================= */
  const bState={page:1,limit:25,search:'',filter:''},hState={page:1,limit:10};
  const money=(cur,n)=>`${cur||'LKR'} ${Number(n||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2})}`;
  const dueText=t=>{if(t.exempt)return 'Exempt';const d=t.daysLeft;return d===null?'—':d<0?`${-d} d overdue`:d===0?'Due today':`${d} d left`;};
  async function billingPage(){
    heading('Billing',btn('Refresh',()=>billingPage()));
    if(!['root','billing','readonly'].includes(admin?.role)){card().append(el('p','Your role cannot view billing.','muted'));return;}
    const mine=++dashRun,editable=['root','billing'].includes(admin.role);
    // ---- payment details shown to shops ----
    const bank=card('Payment details shown to shops');
    bank.append(el('p','Shops can keep using the POS while payment is due. The amount, bank details, and this contact number appear in the shop until payment is confirmed and activated here. Billing cycle: 30 days from the shop creation date.','muted'));
    // Fetch independent billing datasets concurrently. Resolve errors into
    // outcomes immediately so a slow/failed settings request cannot leak an
    // unhandled rejection. Existing edit and activation actions stay unchanged.
    const settled=p=>p.then(value=>({value}),error=>({error}));
    let initialSubs=settled(api(`billing.list&${qs({page:bState.page,limit:bState.limit,search:bState.search,filter:bState.filter})}`));
    let initialHist=settled(api(`billing.payments&${qs({page:hState.page,limit:hState.limit})}`));
    const first=async(p,f)=>{if(!p)return f();const r=await p;if(r.error)throw r.error;return r.value;};
    let settings;
    try{settings=(await api('billing.settings.get')).settings;}catch(e){if(!e.handled)bank.append(el('p',e.message,'error-text'));return;}
    if(mine!==dashRun)return;
    const f={monthlyFee:field('Monthly fee (per 30 days)','number',settings.monthlyFee,'monthlyFee'),currency:field('Currency','text',settings.currency,'currency'),bankName:field('Bank name','text',settings.bankName,'bankName'),accountName:field('Account holder name','text',settings.accountName,'accountName'),accountNumber:field('Account number','text',settings.accountNumber,'accountNumber'),branch:field('Branch','text',settings.branch,'branch'),swift:field('SWIFT / BIC (optional)','text',settings.swift,'swift'),supportContact:field('Payment support contact number','tel',settings.supportContact,'supportContact'),instructions:field('Payment instructions (optional)','textarea',settings.instructions,'instructions')};
    f.monthlyFee.control.min='1';f.monthlyFee.control.step='any';
    const r1=rowIn(bank),r2=rowIn(bank),r3=rowIn(bank);
    r1.append(f.monthlyFee,f.currency);r2.append(f.bankName,f.accountName,f.accountNumber,f.branch,f.swift);r3.append(f.supportContact,f.instructions);
    if(!editable)for(const x of Object.values(f))x.control.disabled=true;
    else{const save=btn('Save payment details',()=>busy(save,async()=>{const b={};for(const [k,v] of Object.entries(f))b[k]=v.control.value;b.monthlyFee=Number(b.monthlyFee);await api('billing.settings.save',b);toast('Payment details saved');save.textContent='Saved';setTimeout(()=>{if(save.isConnected)save.textContent='Save payment details';},1800);}), 'primary');bank.append(save);}

    // ---- shop subscriptions ----
    const subs=card('Shop subscriptions'),filters=rowIn(subs),q=field('Search','search',bState.search,'search'),st=field('Show','select');
    q.control.placeholder='Shop name or slug';
    options(st.control,[['','All shops'],['overdue','Overdue / locked'],['soon','Due in 7 days']],bState.filter);
    const apply=()=>{bState.search=q.control.value.trim();bState.filter=st.control.value;bState.page=1;loadSubs();};
    q.control.addEventListener('keydown',e=>{if(e.key==='Enter')apply();});st.control.addEventListener('change',apply);
    filters.append(q,st,btn('Search',apply,'primary'));
    const subsOut=el('div');subs.append(subsOut);
    const hist=card('Payment history'),histOut=el('div');hist.append(histOut);

    async function loadSubs(){
      subsOut.replaceChildren(el('p','Loading…','muted'));
      let d;try{const p=initialSubs;initialSubs=null;d=await first(p,()=>api(`billing.list&${qs({page:bState.page,limit:bState.limit,search:bState.search,filter:bState.filter})}`));}
      catch(e){subsOut.replaceChildren();if(!e.handled)subsOut.append(el('p',e.message,'error-text'));return;}
      if(mine!==dashRun)return;
      subsOut.replaceChildren();
      if(!d.items.length){subsOut.append(el('p','No shops match.','empty'));return;}
      subsOut.append(table(['Shop','Status','Billing started','Due date','Time left','Amount due','Last payment',''],d.items,(tr,t)=>{
        const sc=el('td');sc.append(pill(t.status));
        const left=el('td',dueText(t));if(!t.exempt&&t.daysLeft!==null&&t.daysLeft<0)left.className='error-text';
        tr.append(el('td',t.name),sc,el('td',fmtDay(t.billingStart)),el('td',t.exempt?'—':fmtDay(t.dueAt)),left,el('td',t.exempt?'—':money(t.currency,t.amountDue)),el('td',t.lastPaidAt?`${fmtDay(t.lastPaidAt)} · ${money(t.currency,t.lastPaymentAmount)}`:'—'));
        const a=el('td',undefined,'actions');
        if(editable){if(!t.exempt)a.append(btn('Activate 30 days',()=>activateDialog(t),'primary'));a.append(btn('Terms',()=>termsDialog(t)));}
        a.append(btn('Open',()=>{location.hash=`#/tenants/${encodeURIComponent(t._id)}`;}));
        tr.append(a);
      }));
      pager(subsOut,bState,d.total,loadSubs);
    }
    async function loadHist(){
      histOut.replaceChildren(el('p','Loading…','muted'));
      let d;try{const p=initialHist;initialHist=null;d=await first(p,()=>api(`billing.payments&${qs({page:hState.page,limit:hState.limit})}`));}
      catch(e){histOut.replaceChildren();if(!e.handled)histOut.append(el('p',e.message,'error-text'));return;}
      if(mine!==dashRun)return;
      histOut.replaceChildren();
      if(!d.items.length){histOut.append(el('p','No payments recorded yet.','empty'));return;}
      histOut.append(table(['Received','Shop','Amount','Paid period','Method','Reference','Active until'],d.items,(tr,p)=>{
        const amount=el('td',money(p.currency,p.amount));if(p.voidedAt){amount.textContent+=' (voided)';amount.className='muted';}
        tr.append(el('td',fmt(p.createdAt)),el('td',p.tenantName),amount,el('td',p.days?`${p.days} days`:p.cycles?`${p.cycles} cycles`:'—'),el('td',p.method),el('td',p.reference||'—'),el('td',p.periodEnd?fmtDay(p.periodEnd):'—'));
      }));
      pager(histOut,hState,d.total,loadHist);
    }
    const refreshAll=()=>Promise.all([loadSubs(),loadHist()]);

    function activateDialog(t){
      const days=field('Activation period (days)','number','30','days'),amount=field(`Amount received (${t.currency})`,'number',String(t.monthlyFee),'amount'),method=field('Payment method','select'),ref=field('Bank reference / slip number','text','','reference'),from=field('Count the activation period from','select');
      days.control.min='1';days.control.max='3650';amount.control.step='any';
      options(method.control,[['bank transfer','Bank transfer'],['cash','Cash'],['card','Card'],['other','Other']],'bank transfer');
      options(from.control,[['due','POS creation date billing schedule (recommended)'],['today','Today']],'due');
      let edited=false;amount.control.addEventListener('input',()=>{edited=true;});
      days.control.addEventListener('input',()=>{if(!edited)amount.control.value=String(t.monthlyFee*(Number(days.control.value)||0)/30);});
      const intro=`${t.name}: created ${fmtDay(t.billingStart)} · current due date ${fmtDay(t.dueAt)} · amount due ${money(t.currency,t.amountDue)}. Confirm the manual payment before activating. Default access is 30 days from the existing creation-date billing schedule; you can change the period.`;
      dialog('Confirm payment and activate',intro,[days,amount,method,ref,from],'Activate POS',async()=>{
        const d=await api('billing.activate',{tenantId:t._id,days:Number(days.control.value),amount:Number(amount.control.value),method:method.control.value,reference:ref.control.value,from:from.control.value});
        closeModal();toast(`${t.name} is active until ${fmtDay(d.expiresAt)}`);await refreshAll();
      });
    }
    function termsDialog(t){
      const fee=field(`Monthly fee for this shop (blank = default ${money(t.currency,settings.monthlyFee)})`,'number',t.monthlyFee===settings.monthlyFee?'':String(t.monthlyFee),'fee'),grace=field('Grace days after due date (0 = lock immediately)','number',String(t.graceDays??0),'grace'),exempt=field('Billing','select');
      fee.control.step='any';grace.control.min='0';grace.control.max='90';
      options(exempt.control,[['no','Billed every 30 days'],['yes','Exempt (never locked for payment)']],t.exempt?'yes':'no');
      dialog(`Billing terms · ${t.name}`,'',[fee,grace,exempt],'Save terms',async()=>{
        await api('billing.tenant',{tenantId:t._id,monthlyFee:fee.control.value.trim()===''?null:Number(fee.control.value),graceDays:Number(grace.control.value),exempt:exempt.control.value==='yes'});
        closeModal();toast('Billing terms saved');await loadSubs();
      });
    }
    await refreshAll();
  }

  /* ================= Global settings and site branding ================= */
  async function settingsPage(){
    heading('Settings');
    const c=card('Site logo and favicon');
    c.append(el('p','These images are shown across the POS site, including pos.zenstack360.com and shop subdomains. Shop owners can still use their own business logo inside the POS.','muted'));
    let settings;
    try{settings=(await api('settings.get')).settings||{};}catch(e){c.append(el('p',e.message,'error-text'));return;}
    const previews=[];
    const sms=card('Online POS creation SMS');
    sms.append(el('p','Send a Text.lk notification to the super admin when a customer creates a POS through online registration. Offline POS creation is not included.','muted'));
    const smsFields={
      smsOAuthEndpoint:field('OAuth 2.0 API endpoint (optional)','url',settings.smsOAuthEndpoint||'','smsOAuthEndpoint'),
      smsHttpEndpoint:field('HTTP API endpoint','url',settings.smsHttpEndpoint||'https://app.text.lk/api/v3/sms/send','smsHttpEndpoint'),
      smsApiToken:field(settings.smsTokenConfigured?'API token (saved; leave blank to keep it)':'API token','password','','smsApiToken'),
      smsAdminPhone:field('Super admin phone number (e.g. 94771234567)','tel',settings.smsAdminPhone||'','smsAdminPhone'),
      smsSenderId:field('Sender ID (your approved Text.lk sender name)','text',settings.smsSenderId||'TextLKDemo','smsSenderId')
    };
    Object.values(smsFields).forEach(x=>sms.append(x));
    sms.append(el('small','Uses Text.lk Bearer token authentication. OAuth endpoint is saved for reference; Text.lk v3 uses the API token directly.','muted'));
    const upload=(label,key,accept,hint)=>{
      const wrapper=el('div',undefined,'field');wrapper.append(el('span',label));
      const input=el('input');input.type='file';input.accept=accept;input.setAttribute('aria-label',label);
      const note=el('small',hint);const preview=el('img');preview.alt=`${label} preview`;preview.style.cssText='display:none;max-width:240px;max-height:100px;object-fit:contain;border:1px solid var(--line);border-radius:10px;padding:8px;margin-top:8px;background:#fff';
      let value=settings[key]||'';const update=()=>{if(value){preview.src=value;preview.style.display='block';}else{preview.removeAttribute('src');preview.style.display='none';}};
      input.addEventListener('change',()=>{const file=input.files?.[0];if(!file)return;if(!['image/png','image/jpeg','image/webp','image/x-icon','image/vnd.microsoft.icon'].includes(file.type)){toast('Choose a PNG, JPEG, WebP or ICO image',true);input.value='';return;}if(file.size>1024*1024){toast('Image must be 1 MB or smaller',true);input.value='';return;}const reader=new FileReader();reader.onload=()=>{value=String(reader.result||'');update();};reader.onerror=()=>toast('Could not read image',true);reader.readAsDataURL(file);});
      wrapper.append(input,note,preview);c.append(wrapper);previews.push({key,get:()=>value,update,clear:()=>{value='';input.value='';update();}});update();
    };
    upload('Main POS logo','siteLogo','image/png,image/jpeg,image/webp','PNG, JPEG or WebP. Used as the default POS logo when a shop has not set its own. Maximum 1 MB.');
    upload('Site favicon','siteFavicon','image/png,image/jpeg,image/webp,image/x-icon,image/vnd.microsoft.icon','PNG, JPEG, WebP or ICO. Appears in browser tabs on the root POS domain and tenant subdomains. Maximum 1 MB.');
    const brandingActions=rowIn(c);
    brandingActions.append(btn('Clear logo',()=>{previews[0].clear();}));
    brandingActions.append(btn('Clear favicon',()=>{previews[1].clear();}));
    const saveBranding=btn('Save logo and favicon',()=>busy(saveBranding,async()=>{await api('settings.branding.save',{siteLogo:previews[0].get(),siteFavicon:previews[1].get()});toast('Site logo and favicon saved');}), 'primary');brandingActions.append(saveBranding);
    const smsActions=rowIn(sms);
    const saveSms=btn('Save Text.lk SMS settings',()=>busy(saveSms,async()=>{const payload={smsOAuthEndpoint:smsFields.smsOAuthEndpoint.control.value.trim(),smsHttpEndpoint:smsFields.smsHttpEndpoint.control.value.trim(),smsApiToken:smsFields.smsApiToken.control.value,smsAdminPhone:smsFields.smsAdminPhone.control.value.trim(),smsSenderId:smsFields.smsSenderId.control.value.trim()};const d=await api('settings.sms.save',payload);settings={...settings,...d,smsApiToken:''};smsFields.smsApiToken.control.value='';smsFields.smsApiToken.control.placeholder=settings.smsTokenConfigured?'API token (saved; leave blank to keep it)':'API token';toast('Text.lk SMS settings saved');}), 'primary');smsActions.append(saveSms);
  }

  /* ================= Routing ================= */
  async function route(){
    if(!admin){if(authBox.hidden)showLogin();return;}
    ++dashRun;
    nav.classList.remove('open');$('#menu').setAttribute('aria-expanded','false');
    const hash=location.hash||'#/dashboard',parts=hash.slice(2).split('?')[0].split('/').filter(Boolean);
    document.querySelectorAll('#nav a').forEach(a=>a.classList.toggle('active',a.getAttribute('href')===`#/${parts[0]||'dashboard'}`));
    try{
      switch(parts[0]){
        case 'tenants':parts[1]?await tenantDetail(decodeURIComponent(parts[1])):await tenants();break;
        case 'staff':await staffPage();break;
        case 'billing':await billingPage();break;
        case 'licenses':await licensesPage();break;
        case 'settings':if(admin.role==='root')await settingsPage();else await dashboard();break;
        default:await dashboard();
      }
    }catch(e){if(!e.handled)toast(e.message,true);}
  }
  $('#logout').addEventListener('click',async()=>{
    try{await api('session.logout',{});}catch(_){}
    history.replaceState(null,'',location.pathname+location.search);
    endSession('You have been signed out.');
  });
  $('#menu').addEventListener('click',()=>{const open=nav.classList.toggle('open');$('#menu').setAttribute('aria-expanded',String(open));});
  nav.addEventListener('click',e=>{if(e.target.closest('a')){nav.classList.remove('open');$('#menu').setAttribute('aria-expanded','false');}});
  modal.addEventListener('click',e=>{if(e.target===modal&&modal.dataset.secret!=='true')modal.hidden=true;});
  window.addEventListener('hashchange',route);
  (async()=>{
    try{const s=await api('session.me');csrf=s.csrfToken;admin=s.admin;showApp();await route();}
    catch(_){if(!admin)showLogin();}
  })();
})();
