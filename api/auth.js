'use strict';
const crypto = require('node:crypto');
const { db, describeDbError } = require('./_db');
const { json, session, setSession, clearSession, authorized } = require('./_http');
const { hash, verify } = require('./_password');
const { ensureMain, tenantId, license, rootDomain, tenantForRequest, hostSlug } = require('./_tenant');
const { registerTenantDomain } = require('./_vercel-domain');
const { runAfterResponse } = require('./_background');
const { licenseView } = require('./_license-view');
// Never send credentials or internal fields to the browser.
const publicUser = (u) => { const out = { ...u }; delete out._id; delete out.hash; delete out.tenantId; delete out.sessionVersion; return out; };
// The site logo and favicon are stored as data URIs (up to ~1.5 MB each). They used to be copied into every status
// reply. Now the reply carries a small versioned image URL that the browser caches; the version is built in the
// database from the stored size and tail, so the image itself is not read here.
const BRAND_FIELDS = { logo: 'siteLogo', favicon: 'siteFavicon' };
async function brandInfo(database) {
  const settings = database.collection('superadmin_settings');
  try {
    const len = (f) => ({ $strLenBytes: { $ifNull: [`$${f}`, ''] } });
    const tail = (f) => ({ $substrBytes: [{ $ifNull: [`$${f}`, ''] }, { $max: [0, { $subtract: [len(f), 24] }] }, 24] });
    const [row] = await settings.aggregate([{ $match: { _id: 'global' } }, { $project: { _id: 0, logoLen: len('siteLogo'), favLen: len('siteFavicon'), logoTail: tail('siteLogo'), favTail: tail('siteFavicon') } }]).toArray();
    const url = (kind, n, t) => n ? `/api/auth?mode=brand&k=${kind}&v=${crypto.createHash('sha1').update(`${n}:${t}`).digest('hex').slice(0, 10)}` : '';
    return { logo: url('logo', row?.logoLen, row?.logoTail), favicon: url('favicon', row?.favLen, row?.favTail) };
  } catch (error) {
    // Safe fallback: previous behaviour (inline data URIs) if the aggregation is unavailable.
    console.error('Brand lookup fell back to inline images:', error.message);
    const row = (await settings.findOne({ _id: 'global' }, { projection: { _id: 0, siteLogo: 1, siteFavicon: 1 } })) || {};
    return { logo: row.siteLogo || '', favicon: row.siteFavicon || '' };
  }
}
async function sendBrandImage(database, req, res) {
  const params = new URL(req.url, 'https://pos.invalid').searchParams;
  const kind = params.get('k') === 'favicon' ? 'favicon' : 'logo', field = BRAND_FIELDS[kind];
  const row = await database.collection('superadmin_settings').findOne({ _id: 'global' }, { projection: { _id: 0, [field]: 1 } });
  const match = /^data:(image\/(?:png|jpeg|webp|x-icon|vnd\.microsoft\.icon));base64,([a-z0-9+/=]+)$/i.exec(String(row?.[field] || ''));
  if (!match) { res.statusCode = 404; res.setHeader('Cache-Control', 'no-store'); return res.end(); }
  const body = Buffer.from(match[2], 'base64'), etag = `"${crypto.createHash('sha1').update(body).digest('hex').slice(0, 20)}"`;
  res.setHeader('Content-Type', match[1].toLowerCase());
  res.setHeader('ETag', etag);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'");
  // A versioned URL (?v=) changes whenever the image changes, so it can be cached for a year.
  res.setHeader('Cache-Control', params.get('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=300, stale-while-revalidate=3600');
  if (req.headers['if-none-match'] === etag) { res.statusCode = 304; return res.end(); }
  res.statusCode = 200; res.setHeader('Content-Length', body.length); return res.end(body);
}
async function tenantSnapshot(database, tid) {
  const [state, userList] = await Promise.all([
    database.collection('pos_state').findOne({ _id: tid }),
    database.collection('users').find({ tenantId: tid }, { projection: { _id: 0, hash: 0, tenantId: 0 } }).toArray()
  ]);
  if (!state || !state.data || typeof state.data !== 'object' || Array.isArray(state.data)) return null;
  state.data.users = userList;
  return { data: state.data, revision: state.revision || 0 };
}
module.exports = async (req,res) => {
  res.setHeader('Cache-Control','no-store');
  if (['POST','PUT','DELETE'].includes(req.method) && req.headers.origin) { try { if (new URL(req.headers.origin).host !== req.headers.host) return json(res,403,{error:'Cross-origin request rejected'}); } catch { return json(res,403,{error:'Invalid request origin'}); } }
  const requestedMode = new URL(req.url,'https://pos.invalid').searchParams.get('mode');
  try {
    // Login and one-time handoff only read existing account indexes. Start any
    // missing index checks in the background instead of adding them to sign-in.
    const fastAuthRead = req.method === 'POST' && ['login','handoff','logout'].includes(requestedMode);
    const database = await db({ fast: req.method === 'GET' || fastAuthRead }), users = database.collection('users');
    const hostTenant = await tenantForRequest(database, req);
    const requestHost=String(req.headers.host||'').trim().toLowerCase().replace(/:\d+$/,'');
    const rootHost=!!rootDomain(req)&&requestHost===rootDomain(req);
    if (req.method === 'POST' && !['setup','register','login','handoff'].includes(requestedMode) && !authorized(req,res)) return;
    if (req.method === 'GET' && req.url.split('?')[0] === '/api/auth') {
      if (requestedMode === 'brand') return sendBrandImage(database, req, res);
      if (requestedMode === 'status' && rootHost) {const siteBrand=await brandInfo(database);return json(res,200,{setupRequired:false,registrationOpen:process.env.POS_REGISTRATION_OPEN === 'true',tenantCreationOnly:true,siteBranding:{logo:siteBrand.logo,favicon:siteBrand.favicon}});}
      if (requestedMode === 'slug') {
        const slug=String(new URL(req.url,'https://pos.invalid').searchParams.get('value')||'').trim().toLowerCase();
        if(!/^[a-z0-9][a-z0-9-]{1,48}$/.test(slug))return json(res,200,{available:false,valid:false});
        const used=await database.collection('tenants').findOne({slug},{projection:{_id:1}});
        const root=rootDomain(req);
        const currentHost=String(req.headers.host||'').trim().toLowerCase().replace(/:\d+$/,'');
        // Vercel's shared *.vercel.app hostnames cannot be delegated as wildcard domains.
        const subdomain=root&&!root.endsWith('.vercel.app')?`${slug}.${root}`:null;
        return json(res,200,{available:!!subdomain&&!used,valid:true,subdomain,displayDomain:root||currentHost,wildcardSupported:!!subdomain});
      }
      if (requestedMode === 'status') {
        if (hostSlug(req) && !hostTenant) return json(res,404,{error:'Shop subdomain was not found'});
        const scope = hostTenant?._id || 'main', registrationOpen = process.env.POS_REGISTRATION_OPEN === 'true';
        // Tenant status reads stay inside the resolved shop. Only main setup
        // needs a global emptiness check for first-owner setup.
        const brandPromise = brandInfo(database); brandPromise.catch(() => {});
        const [state, anyTenant, existing] = await Promise.all([
          database.collection('pos_state').findOne({_id:scope},{projection:{_id:1,'data.settings.business':1,'data.settings.tagline':1,'data.settings.accent':1}}),
          scope === 'main' ? database.collection('tenants').findOne({}, {projection:{_id:1}}) : Promise.resolve(null),
          users.findOne({tenantId:scope},{projection:{_id:1}})
        ]);
        const initialized = !!state;
        if (scope === 'main' && !anyTenant && !initialized && !existing && (await users.countDocuments())===0) return json(res,200,{setupRequired:true});
        if (existing || initialized || (scope==='main' && anyTenant)) {
          const entitlement = await license(database,scope,hostTenant?._id===scope?hostTenant:null), publicSettings = state?.data?.settings||{};
          const [view, siteBrand] = await Promise.all([licenseView(database,scope,entitlement,{publicView:true}), brandPromise]);
          return json(res,200,{setupRequired:false,registrationOpen,tenant:{name:hostTenant?.name||'The Smart POS',slug:hostTenant?.slug||'main',branding:{business:String(publicSettings.business||hostTenant?.name||'The Smart POS').slice(0,120),tagline:String(publicSettings.tagline||'').slice(0,160),accent:/^#[0-9a-f]{6}$/i.test(publicSettings.accent||'')?publicSettings.accent:'#f97316',logo:siteBrand.logo}},siteBranding:{favicon:siteBrand.favicon,logo:siteBrand.logo},license:view});
        }
        return json(res,200,{setupRequired:false,registrationOpen});
      }
      const s = session(req); if (!s) return json(res,200,{ authenticated:false });
      if (rootHost) return json(res,200,{authenticated:false,user:null});
      const tid = tenantId(s);
      if (!hostTenant || hostTenant._id !== tid) return json(res,200,{authenticated:false,user:null});
      if (tid === 'main') await ensureMain(database);
      const fullUser = await users.findOne({ id:s.userId, tenantId:tid, active:true });
      const user = fullUser && (s.sessionVersion||0)===(fullUser.sessionVersion||0) ? publicUser(fullUser) : null;
      const entitlement = user ? await license(database, tid, hostTenant) : null;
      if (entitlement && ['suspended','cancelled','deleted'].includes(entitlement.state)) return json(res,200,{authenticated:false,user:null,license:{state:entitlement.state,message:'This shop account is suspended. Contact support.'}});
      return json(res,200,{ authenticated:!!user, user:user || null, ...(entitlement ? {license:await licenseView(database,tid,entitlement)} : {}) });
    }
    if (req.method !== 'POST') return json(res,405,{error:'Method not allowed'});
    const mode = new URL(req.url,'https://pos.invalid').searchParams.get('mode');
    if (mode === 'setup') {
      if (rootHost) return json(res,403,{error:'Create a shop from this domain. Shop setup is only available on its shop subdomain.'});
      if (await users.countDocuments() || await database.collection('pos_state').findOne({_id:'main'},{projection:{_id:1}}) || await database.collection('tenants').findOne({},{projection:{_id:1}})) return json(res,409,{error:'Live POS setup is already complete'});
      const { name, username, password, business, phone, address, currency } = req.body || {};
      const un = String(username || '').trim().toLowerCase();
      if (!name || !/^[a-z0-9._-]{3,40}$/.test(un) || String(password || '').length < 10 || !business) return json(res,400,{error:'Enter a business name, valid username, and password of at least 10 characters'});
      const owner = {id:crypto.randomUUID(),tenantId:'main',name:String(name).trim(),username:un,role:'owner',active:true};
      const hashValue = await hash(String(password));
      try { await users.insertOne({ ...owner, hash:hashValue, createdAt:new Date() }); } catch (error) { if (error.code === 11000) return json(res,409,{error:'Live POS setup is already complete'}); throw error; }
      const d = { v:1, settings:{...Object.fromEntries(Object.entries({ business, phone, address, currency }).map(([k,v])=>[k,String(v ?? '').trim().slice(0,200)]).filter(([,v])=>v)),belowCostMode:'approval'}, categories:['Smartphones','Feature Phones','Tablets','Chargers','Charging Cables','Power Banks','Earphones','Headphones','Bluetooth Speakers','Phone Cases','Screen Protectors','Memory Cards','USB Drives','Smartwatches','Phone Parts','Repair Accessories','Other Accessories'], brands:['Apple','Samsung','Xiaomi','Huawei','Oppo','Vivo','Realme','Anker','JBL','Generic'], expCats:['Rent','Electricity','Internet','Salaries','Transport','Repairs','Packaging','Bank Charges','Marketing','Miscellaneous'], products:[], suppliers:[], customers:[], sales:[], returns:[], purchases:[], expenses:[], payments:[], moves:[], held:[], shifts:[], attendance:[], audit:[], costCorrections:[], quotations:[], quotationTemplates:[], users:[{...owner,hash:''}], counters:{sale:0,pur:0,ret:0,bar:0,sku:0,quote:0} };
      const init = await database.collection('pos_state').updateOne({ _id:'main' },{$setOnInsert:{ data:d, revision:0, updatedAt:new Date() }},{upsert:true});
      if (!init.upsertedCount) { await users.deleteOne({id:owner.id}); return json(res,409,{error:'Live POS setup is already complete'}); }
      await database.collection('tenants').updateOne({_id:'main'},{$setOnInsert:{name:String(business).trim(),slug:'main',status:'active',planSnapshot:{name:'Grandfathered',userLimit:100000,features:[]},graceDays:7,flags:{},createdAt:new Date(),updatedAt:new Date()}},{upsert:true});
      return json(res,201,{ok:true});
    }
    if (mode === 'register') {
      if (!rootHost) return json(res,403,{error:'Create a shop from the main domain.'});
      const { name, email:requestedEmail, password, business, slug:requestedSlug, phone:requestedPhone } = req.body || {};
      const email = String(requestedEmail || '').trim().toLowerCase();
      const shopName=String(business||'').trim(),slug=String(requestedSlug||'').trim().toLowerCase();
      if (hostSlug(req)) return json(res,400,{error:'Create a shop from the main domain, not a shop subdomain'});
      const configuredRoot=rootDomain(req);
      if (!configuredRoot || configuredRoot.endsWith('.vercel.app')) return json(res,503,{error:'Shop subdomains need a custom domain with wildcard DNS and TLS configured in Vercel. A *.vercel.app address cannot be used.'});
      const ownerName=String(name||'').trim();
      const phone=String(requestedPhone||'').trim();
      if (shopName.length<2 || shopName.length>120 || !/^[\p{L}\p{N}][\p{L}\p{N} .,'&()_-]*$/u.test(shopName) || !/^[a-z0-9][a-z0-9-]{1,48}$/.test(slug) || ownerName.length<2 || ownerName.length>80 || !/^[\p{L}][\p{L} .'-]*$/u.test(ownerName) || phone.length<5 || phone.length>40 || !/^[+0-9() .-]+$/.test(phone) || phone.replace(/\D/g,'').length<5 || email.length>254 || !/^[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?(?:\.[A-Z0-9](?:[A-Z0-9-]{0,61}[A-Z0-9])?)+$/i.test(email) || String(password || '').length < 10 || String(password).length > 200) return json(res,400,{error:'Enter valid business, POS address, owner name, contact number, email address, and password details'});
      const [existingTenant, existingEmail] = await Promise.all([
        database.collection('tenants').findOne({slug},{projection:{_id:1}}),
        users.findOne({email},{projection:{_id:1}})
      ]);
      if (existingTenant) return json(res,409,{error:`${slug}.${configuredRoot} is already taken`});
      if (existingEmail) return json(res,409,{error:'This email already has a POS account. Sign in with your email to open your existing shop.' ,code:'EMAIL_IN_USE'});
      const expectedDomain=`${slug}.${configuredRoot}`.toLowerCase();
      const [domainResult, passwordResult] = await Promise.allSettled([
        registerTenantDomain(slug),
        hash(String(password))
      ]);
      if (passwordResult.status === 'rejected') throw passwordResult.reason;
      if (domainResult.status === 'rejected') {
        const error=domainResult.reason;
        console.error('Vercel domain registration failed:',error.message);
        return json(res,503,{error:error.code==='VERCEL_DOMAIN_CONFIG'
          ? 'Your shop could not be opened because automatic domain setup is not configured correctly. Contact support.'
          : 'Your shop address could not be activated. Please try again or contact support.'});
      }
      const domainRegistration=domainResult.value,passwordHash=passwordResult.value;
      if(domainRegistration.domain!==expectedDomain){
        console.error('Vercel domain registration failed: configured root did not match the requested shop address');
        return json(res,503,{error:'Your shop could not be opened because automatic domain setup is not configured correctly. Contact support.'});
      }
      const id=crypto.randomUUID(),now=new Date(), owner={id:crypto.randomUUID(),tenantId:id,name:ownerName,username:email,email,role:'owner',active:true,hash:passwordHash,createdAt:now};
      const tenant={_id:id,name:shopName,slug,status:'trial',planSnapshot:{name:'24-hour trial',userLimit:5,features:[]},trialEndsAt:new Date(now.getTime()+86400000),graceDays:0,staffCount:1,contact:{name:ownerName,email,phone},flags:{},domainStatus:{domain:domainRegistration.domain,verified:domainRegistration.verified,error:null,wildcard:!!domainRegistration.wildcard,wildcardDomain:domainRegistration.wildcardDomain||null,explicitDomainVerified:domainRegistration.explicitVerified!==false,checkedAt:now},createdAt:now,updatedAt:now};
      const handoffToken=crypto.randomBytes(32).toString('base64url'),handoffHash=crypto.createHash('sha256').update(handoffToken).digest('hex');
      try {
        await Promise.all([
          database.collection('tenants').insertOne(tenant),
          users.insertOne(owner),
          database.collection('pos_state').insertOne({_id:id,data:{v:1,settings:{business:shopName,phone,address:'',currency:'LKR',belowCostMode:'approval'},categories:[],brands:[],expCats:[],products:[],suppliers:[],customers:[],sales:[],returns:[],purchases:[],expenses:[],payments:[],moves:[],held:[],shifts:[],attendance:[],audit:[],costCorrections:[],quotations:[],users:[],counters:{sale:0,pur:0,ret:0,bar:0,sku:0,quote:0}},revision:0,updatedAt:now}),
          database.collection('login_handoffs').insertOne({_id:handoffHash,userId:owner.id,tenantId:id,sessionVersion:owner.sessionVersion||0,expiresAt:new Date(Date.now()+10*60*1000),createdAt:new Date()})
        ]);
      } catch(error) {
        await Promise.allSettled([database.collection('tenants').deleteOne({_id:id}),users.deleteOne({tenantId:id}),database.collection('pos_state').deleteOne({_id:id}),database.collection('login_handoffs').deleteOne({_id:handoffHash})]);
        // Preserve the verified Vercel entry after a database failure. A
        // retry can confirm and reuse it; deleting it here could race with
        // another signup that has already attached the same hostname.
        if(error.code===11000)return json(res,409,{error:'That username or POS address is already in use'});
        throw error;
      }
      const root=configuredRoot;
      // SMS notifications are best effort and apply only to public online registration.
      const notification = async () => {
        try {
          const sms=await database.collection('superadmin_settings').findOne({_id:'global'});
          if(sms?.smsApiToken&&sms?.smsAdminPhone){
            const token=require('./_sa_auth').decryptSecret(sms.smsApiToken);
            // Text.lk needs the number as 94XXXXXXXXX (no +, spaces or leading 0).
            let recipient=String(sms.smsAdminPhone).replace(/\D/g,'');
            if(recipient.startsWith('00'))recipient=recipient.slice(2);
            if(recipient.startsWith('0'))recipient='94'+recipient.slice(1);
            else if(recipient.length===9)recipient='94'+recipient;
            const senderId=String(sms.smsSenderId||process.env.TEXTLK_SENDER_ID||'TextLKDemo').trim();
            const message=`New pos created - ${phone} - ${shopName} - ${ownerName}`;
            const response=await fetch(sms.smsHttpEndpoint||'https://app.text.lk/api/v3/sms/send',{method:'POST',headers:{Authorization:`Bearer ${token}`,Accept:'application/json','Content-Type':'application/json'},body:JSON.stringify({recipient,sender_id:senderId,type:'plain',message}),signal:AbortSignal.timeout(8000)});
            const result=await response.json().catch(()=>({}));
            const failed=!response.ok||String(result.status||'').toLowerCase()==='error';
            const detail=String(result.message||result.error||'').slice(0,200);
            if(failed)console.error('Text.lk SMS notification failed:',response.status,detail||'Provider returned an error');
            // Keep a visible record in Super admin > Audit log (action sms.sent / sms.failed).
            try{await require('./_sa_audit').audit(database,null,req,failed?'sms.failed':'sms.sent',failed?'system':'sms',id,id,failed?`Text.lk SMS failed (HTTP ${response.status}) sender ${senderId} to ${recipient}: ${detail||'no message'}`:`Text.lk SMS sent to ${recipient} for new POS ${shopName}`);}catch(_){}
          }
        } catch(error) {
          console.error('Online POS SMS notification failed:',error.message);
          try{await require('./_sa_audit').audit(database,null,req,'sms.failed','system',id,id,`Text.lk SMS error: ${error.message}`);}catch(_){}
        }
      };
      const background=runAfterResponse(notification);
      if(!background.deferred) await background.promise;
      return json(res,201,{ok:true,tenant:{name:shopName,slug},tenantUrl:`https://${slug}.${root}`,handoffToken,user:{id:owner.id,name:owner.name,email:owner.email,role:owner.role}});
    }
    if (mode === 'login') {
      const { username, password } = req.body || {}, un = String(username || '').trim().toLowerCase();
      if (rootHost) {
        if (!un || !password) return json(res,400,{error:'Enter your email and password.'});
        const matches=await users.find({$or:[{email:un},{username:un}],active:true},{projection:{id:1,tenantId:1,email:1,username:1,hash:1,sessionVersion:1,active:1}}).limit(20).toArray();
        const verified=[];
        for (const candidate of matches) if (candidate.hash && await verify(String(password),candidate.hash)) verified.push(candidate);
        if (!verified.length) return json(res,401,{error:'We couldn’t find a shop account with those details. Check your email and password.'});
        if (verified.length>1) return json(res,409,{error:'This email is linked to more than one shop. Contact support to resolve the duplicate account.' ,code:'MULTIPLE_SHOPS'});
        const user=verified[0], tenant=await database.collection('tenants').findOne({_id:user.tenantId});
        if (!tenant || tenant.status==='deleted' || tenant.slug==='main') return json(res,403,{error:'This account uses the main POS address. Please contact support to confirm your sign-in address.'});
        const entitlement=await license(database,user.tenantId,tenant);
        if (['suspended','cancelled','deleted'].includes(entitlement.state)) return json(res,403,{error:'This shop account is suspended. Contact support.',code:'TENANT_SUSPENDED'});
        const token=crypto.randomBytes(32).toString('base64url'),tokenHash=crypto.createHash('sha256').update(token).digest('hex'),expiresAt=new Date(Date.now()+2*60*1000);
        await database.collection('login_handoffs').insertOne({_id:tokenHash,userId:user.id,tenantId:user.tenantId,sessionVersion:user.sessionVersion||0,expiresAt,createdAt:new Date()});
        const root=rootDomain(req);
        return json(res,200,{ok:true,tenantUrl:`https://${tenant.slug}.${root}/?handoff=${encodeURIComponent(token)}`});
      }
      if (!hostTenant) return json(res,404,{error:'Shop subdomain was not found'});
      if (hostTenant._id === 'main') await ensureMain(database);
      const user = await users.findOne({username:un,tenantId:hostTenant._id,active:true},{projection:{id:1,tenantId:1,name:1,username:1,role:1,active:1,hash:1,sessionVersion:1}});
      if (!user || !await verify(String(password || ''),user.hash)) return json(res,401,{error:'Invalid username or password'});
      const tid=user.tenantId || 'main';
      const [entitlement,snapshot] = await Promise.all([license(database,tid,hostTenant),tenantSnapshot(database,tid)]);
      if (['suspended','cancelled','deleted'].includes(entitlement.state)) return json(res,403,{error:'This shop account is suspended. Contact support.',code:'TENANT_SUSPENDED'});
      if (!snapshot) return json(res,404,{error:'Shop data is not initialized'});
      const [,billingView] = await Promise.all([
        database.collection('tenants').updateOne({_id:tid},{$set:{lastActiveAt:new Date()}}),
        licenseView(database,tid,entitlement)
      ]);
      setSession(res,user.id,tid,user.sessionVersion||0);
      return json(res,200,{ok:true,user:{id:user.id,name:user.name,username:user.username,role:user.role,active:true},license:billingView,data:snapshot.data,revision:snapshot.revision});
    }
    if (mode === 'handoff') {
      if (rootHost || !hostTenant) return json(res,400,{error:'Open your shop address to finish signing in.'});
      const token=String(req.body?.token||'');
      if(!/^[A-Za-z0-9_-]{40,60}$/.test(token))return json(res,400,{error:'Sign-in link is invalid or expired. Please try again.'});
      const tokenHash=crypto.createHash('sha256').update(token).digest('hex'),handoffs=database.collection('login_handoffs');
      const handoff=await handoffs.findOneAndDelete({_id:tokenHash,tenantId:hostTenant._id,expiresAt:{$gt:new Date()}});
      if(!handoff)return json(res,401,{error:'Sign-in link has expired. Please enter your details again.'});
      // Older accounts predate sessionVersion and have no field stored. Treat
      // that as version 0, while still invalidating links after account edits.
      const user=await users.findOne({id:handoff.userId,tenantId:hostTenant._id,active:true});
      if(!user || (user.sessionVersion||0)!==(handoff.sessionVersion||0))return json(res,401,{error:'Your account changed. Please enter your details again.'});
      const [entitlement,snapshot]=await Promise.all([license(database,user.tenantId,hostTenant),tenantSnapshot(database,user.tenantId)]);
      if(['suspended','cancelled','deleted'].includes(entitlement.state))return json(res,403,{error:'This shop account is suspended. Contact support.',code:'TENANT_SUSPENDED'});
      if(!snapshot)return json(res,404,{error:'Shop data is not initialized'});
      const [billingView,siteBrand]=await Promise.all([licenseView(database,user.tenantId,entitlement),brandInfo(database)]);
      setSession(res,user.id,user.tenantId,user.sessionVersion||0);
      // Return the signed-in user, licence, and tenant-scoped snapshot together
      // so new-shop activation needs only the one handoff round trip.
      return json(res,200,{ok:true,user:publicUser(user),license:billingView,siteBranding:{favicon:siteBrand.favicon,logo:siteBrand.logo},data:snapshot.data,revision:snapshot.revision});
    }
    if (mode === 'verify-password') {
      const s = session(req);
      if (!s) return json(res,401,{error:'Please sign in again'});
      const tid = tenantId(s);
      if (!hostTenant || hostTenant._id !== tid) return json(res,403,{error:'Session does not belong to this shop',code:'TENANT_HOST_MISMATCH'});
      const user = await users.findOne({id:s.userId,tenantId:tid,active:true});
      if (!user || (s.sessionVersion||0)!==(user.sessionVersion||0) || !await verify(String(req.body?.password||''),user.hash)) return json(res,401,{error:'Password is incorrect. Enter your current password to continue.'});
      return json(res,200,{ok:true});
    }
    if (mode === 'staff') {
      const s = session(req);
      if (!s) return json(res,401,{error:'Please sign in again'});
      const tid = tenantId(s);
      if (!hostTenant || hostTenant._id !== tid) return json(res,403,{error:'Session does not belong to this shop',code:'TENANT_HOST_MISMATCH'});
      const actor = await users.findOne({id:s.userId,tenantId:tid,active:true});
      if (!actor || actor.role !== 'owner') return json(res,403,{error:'Only an active owner can manage staff accounts'});
      const { action, id, name, username, password, role, active } = req.body || {};
      if (action === 'create') {
        const un = String(username || '').trim().toLowerCase();
        if (!String(name || '').trim() || !/^[a-z0-9._-]{3,40}$/.test(un) || String(password || '').length < 10 || !['owner','manager','cashier'].includes(role)) return json(res,400,{error:'Enter a name, valid username, role, and password of at least 10 characters'});
        const ent = await license(database,tid);
        const limit = Number(ent.tenant?.planSnapshot?.userLimit || 5);
        if (await users.findOne({username:un,tenantId:tid})) return json(res,409,{error:'Username already exists in this shop'});
        let reservation = await database.collection('tenants').findOneAndUpdate({_id:tid,staffCount:{$lt:limit}},{$inc:{staffCount:1}},{returnDocument:'after'});
        if (!reservation) { const count=await users.countDocuments({tenantId:tid,active:true}); await database.collection('tenants').updateOne({_id:tid,staffCount:{$exists:false}},{$set:{staffCount:count}}); reservation=await database.collection('tenants').findOneAndUpdate({_id:tid,staffCount:{$lt:limit}},{$inc:{staffCount:1}},{returnDocument:'after'}); }
        if (!reservation) return json(res,409,{error:'This plan has reached its staff account limit',code:'USER_LIMIT'});
        const staff = {id:crypto.randomUUID(),tenantId:tid,name:String(name).trim(),username:un,role,active:true,hash:await hash(String(password)),createdAt:new Date()};
        try { await users.insertOne(staff); } catch (error) { await database.collection('tenants').updateOne({_id:tid},{$inc:{staffCount:-1}}); if (error.code === 11000) return json(res,409,{error:'Username already exists'}); throw error; }
        return json(res,201,{user:{id:staff.id,name:staff.name,username:staff.username,role:staff.role,active:true}});
      }
      const target = await users.findOne({id,tenantId:tid});
      if (!target) return json(res,404,{error:'Staff account not found'});
      if (action === 'reset-password') {
        if (String(password || '').length < 10) return json(res,400,{error:'Password must be at least 10 characters'});
        await users.updateOne({id,tenantId:tid},{$set:{hash:await hash(String(password)),updatedAt:new Date()},$inc:{sessionVersion:1}});
        return json(res,200,{ok:true});
      }
      if (action === 'set-active') {
        if (typeof active !== 'boolean') return json(res,400,{error:'Invalid account status'});
        if (target.active === active) return json(res,200,{ok:true});
        if (target.id === actor.id && !active) return json(res,409,{error:'You cannot disable your own account'});
        if (!target.active && active) { const entitlement=await license(database,tid),limit=Number(entitlement.tenant?.planSnapshot?.userLimit||5); let reserve=await database.collection('tenants').findOneAndUpdate({_id:tid,staffCount:{$lt:limit}},{$inc:{staffCount:1}},{returnDocument:'after'}); if(!reserve){const count=await users.countDocuments({tenantId:tid,active:true});await database.collection('tenants').updateOne({_id:tid,staffCount:{$exists:false}},{$set:{staffCount:count}});reserve=await database.collection('tenants').findOneAndUpdate({_id:tid,staffCount:{$lt:limit}},{$inc:{staffCount:1}},{returnDocument:'after'});} if(!reserve)return json(res,409,{error:'This plan has reached its staff account limit',code:'USER_LIMIT'}); }
        if (target.role === 'owner' && target.active && !active) {
          const owners=await users.countDocuments({tenantId:tid,role:'owner',active:true});
          if (owners < 2) return json(res,409,{error:'Keep at least one active owner'});
          const result=await users.updateOne({id,tenantId:tid,role:'owner',active:true},{$set:{active:false,updatedAt:new Date()},$inc:{sessionVersion:1}});
          if (!result.modifiedCount) return json(res,409,{error:'Keep at least one active owner'});
          await database.collection('tenants').updateOne({_id:tid},{$inc:{staffCount:-1}});
          return json(res,200,{ok:true});
        }
        const update={$set:{active,updatedAt:new Date()},$inc:{sessionVersion:1}}, changed=await users.updateOne({id,tenantId:tid,active:target.active},update);
        if (!changed.modifiedCount && active) await database.collection('tenants').updateOne({_id:tid},{$inc:{staffCount:-1}});
        if (!active && changed.modifiedCount) await database.collection('tenants').updateOne({_id:tid},{$inc:{staffCount:-1}});
        return json(res,200,{ok:true});
      }
      if (action === 'list') return json(res,200,{users:await users.find({tenantId:tid}, {projection:{_id:0,hash:0,tenantId:0}}).toArray()});
      return json(res,400,{error:'Invalid staff action'});
    }
    if (mode === 'logout') { clearSession(res); return json(res,200,{ok:true}); }
    return json(res,400,{error:'Invalid authentication action'});
  } catch (e) { console.error('POS auth failure:',e.name,e.codeName||e.code||'',e.message); return json(res,500,{error:e.publicMessage || (e.message.includes('not configured') ? e.message : (describeDbError(e) || 'Authentication service is temporarily unavailable'))}); }
};
