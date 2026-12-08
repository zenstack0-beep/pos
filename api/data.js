'use strict';
const { db, describeDbError } = require('./_db');
const { json, authorized } = require('./_http');
const { tenantId, license, tenantForRequest } = require('./_tenant');
const { runAfterResponse } = require('./_background');
// The 4-second sync probe (?meta=1) only needs to know whether the shop is still allowed to sync, so its licence
// check may be up to 20 seconds old. Full reads and every save still use a fresh check.
const licenseCache = new Map();
async function cachedLicense(database, tid) {
  const hit = licenseCache.get(tid);
  if (hit && Date.now() - hit.at < 20000) return hit.value;
  const value = await license(database, tid);
  if (licenseCache.size > 500) licenseCache.clear();
  licenseCache.set(tid, { at: Date.now(), value });
  return value;
}
const money = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
const near = (a, b) => Number.isFinite(Number(a)) && Math.abs(Number(a) - Number(b)) <= 0.02;
function validateChangedSales(previous = {}, next = {}, role = '') {
  const oldSales = new Map((Array.isArray(previous.sales) ? previous.sales : []).map(sale => [sale.id, sale]));
  const oldProducts = new Map((Array.isArray(previous.products) ? previous.products : []).map(product => [product.id, product]));
  const products = new Map((Array.isArray(next.products) ? next.products : []).map(product => [product.id, product]));
  const oldCustomers = new Map((Array.isArray(previous.customers) ? previous.customers : []).map(customer => [customer.id, customer]));
  const customers = new Map((Array.isArray(next.customers) ? next.customers : []).map(customer => [customer.id, customer]));
  const financialSnapshot = sale => JSON.stringify({
    status: sale.status,
    items: (Array.isArray(sale.items) ? sale.items : []).map(item => ({ pid: item.pid, qty: item.qty, price: item.price, disc: item.disc })),
    itemsGross: sale.itemsGross, lineDisc: sale.lineDisc, billDisc: sale.billDisc, itemsNet: sale.itemsNet,
    chargeLines: sale.chargeLines, tax: sale.tax, total: sale.total
  });
  for (const sale of Array.isArray(next.sales) ? next.sales : []) {
    const oldSale = oldSales.get(sale.id);
    if (sale.status !== 'done' || (oldSale && financialSnapshot(oldSale) === financialSnapshot(sale))) continue;
    const items = Array.isArray(sale.items) ? sale.items : [];
    if (!items.length) return `Sale ${sale.no || ''}: add at least one valid item`;
    let gross = 0, lineDiscount = 0;
    const lines = [];
    const customer = oldCustomers.get(sale.customerId) || customers.get(sale.customerId);
    for (const item of items) {
      const product = oldProducts.get(item.pid) || products.get(item.pid);
      const qty = Number(item.qty), price = Number(item.price), discount = Number(item.disc || 0);
      if (!product || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0 || !Number.isFinite(discount) || discount < 0) return `Sale ${sale.no || ''}: invalid item, quantity, price or discount`;
      const lineGross = qty * price;
      if (discount > lineGross + 0.005) return `Sale ${sale.no || ''}: an item discount exceeds its line total`;
      const cost = Math.max(0, Number(product.cost) || 0);
      const floor = Math.max(cost, Number(product.minPrice) || 0) || Math.max(0, Number(product.price) || 0);
      const wholesale = Number(product.wholesale) || 0;
      const wholesaleTier = customer?.type === 'Wholesale' && wholesale > 0 && wholesale >= cost && wholesale < floor && Math.abs(price - wholesale) < 0.005;
      const unitFloor = wholesaleTier ? wholesale : floor;
      const lineNet = lineGross - discount;
      if (lineNet + 0.005 < unitFloor * qty) return `Sale ${sale.no || ''}: discounted ${item.name || product.name} price is below its minimum of ${unitFloor}`;
      lines.push({ qty, lineNet, unitFloor, product });
      gross += lineGross; lineDiscount += discount;
    }
    gross = money(gross); lineDiscount = money(lineDiscount);
    const subtotal = money(gross - lineDiscount), billDiscount = Number(sale.billDisc || 0);
    if (!near(sale.itemsGross, gross) || !near(sale.lineDisc, lineDiscount) || !near(sale.itemsNet, subtotal)) return `Sale ${sale.no || ''}: sale subtotal or line discount does not match its items`;
    if (!Number.isFinite(billDiscount) || billDiscount < 0 || billDiscount > subtotal + 0.005) return `Sale ${sale.no || ''}: invalid bill discount`;
    const afterLines = lines.reduce((sum, line) => sum + line.lineNet, 0);
    for (const line of lines) {
      const billShare = afterLines > 0 ? billDiscount * line.lineNet / afterLines : 0;
      if (line.lineNet - billShare + 0.005 < line.unitFloor * line.qty) return `Sale ${sale.no || ''}: bill discount takes ${line.product.name} below its minimum of ${line.unitFloor}`;
    }
    const charges = Array.isArray(sale.chargeLines) ? sale.chargeLines : [];
    const tax = money(charges.reduce((sum, charge) => sum + (Number(charge.amount) || 0), 0));
    const total = money(subtotal - billDiscount + tax);
    if (!near(sale.tax, tax) || !near(sale.total, total)) return `Sale ${sale.no || ''}: total or tax does not match its discounts`;
    const discountPct = gross > 0 ? (lineDiscount + billDiscount) / gross * 100 : 0;
    const maxDiscountPct = Math.max(0, Number(previous.settings?.maxDiscountPct ?? 20) || 0);
    if (role === 'cashier' && discountPct > maxDiscountPct + 0.005) return `Sale ${sale.no || ''}: discount exceeds the cashier limit of ${maxDiscountPct}%`;
  }
  return '';
}
function validatePurchaseVoids(previous = {}, next = {}, role = '') {
  const oldPurchases = new Map((Array.isArray(previous.purchases) ? previous.purchases : []).map(purchase => [purchase.id, purchase]));
  for (const purchase of Array.isArray(next.purchases) ? next.purchases : []) {
    const oldPurchase = oldPurchases.get(purchase.id);
    const isNewVoidedPurchase = !oldPurchase && (purchase.status === 'void' || purchase.void);
    const isVoidingPurchase = oldPurchase && oldPurchase.status !== 'void' && !oldPurchase.void && (purchase.status === 'void' || purchase.void);
    if ((isNewVoidedPurchase || isVoidingPurchase) && role !== 'owner') return `Only an owner/admin can void purchase ${purchase.no || ''}`;
  }
  return '';
}
function validateProtectedPricing(previous = {}, next = {}, role = '') {
  if (role === 'cashier') {
    const oldProducts = new Map((Array.isArray(previous.products) ? previous.products : []).map(product => [product.id, product]));
    for (const product of Array.isArray(next.products) ? next.products : []) {
      const oldProduct = oldProducts.get(product.id);
      if (!oldProduct) return `Only a manager or owner can add ${product.name || 'a product'}`;
      for (const key of ['cost', 'price', 'wholesale', 'minPrice']) {
        if (JSON.stringify(oldProduct[key]) !== JSON.stringify(product[key])) return `Only a manager or owner can change ${key} for ${product.name || 'a product'}`;
      }
    }
  }
  const oldMaxDiscount = Number(previous.settings?.maxDiscountPct ?? 20), newMaxDiscount = Number(next.settings?.maxDiscountPct ?? 20);
  if (role !== 'owner' && oldMaxDiscount !== newMaxDiscount) return 'Only the owner/admin can change the cashier discount limit';
  return '';
}
module.exports = async (req,res) => {
  const s = authorized(req,res); if (!s) return;
  try {
    // Keep the snapshot, user, and entitlement reads scoped to this tenant.
    const database = await db({ fast: true });
    const tid = tenantId(s), users = database.collection('users'), state = database.collection('pos_state');
    const isGet = req.method === 'GET', metaOnly = isGet && req.query?.meta === '1';
    // Independent reads run together instead of one after another. The 2-second
    // sync probe uses ?meta=1, which reads only the revision, not the whole shop.
    const [hostTenant, user, entitlement, doc, userList] = await Promise.all([
      tenantForRequest(database,req),
      users.findOne({id:s.userId,tenantId:tid,active:true},{projection:{_id:0,id:1,name:1,username:1,role:1,active:1,sessionVersion:1}}),
      metaOnly ? cachedLicense(database,tid) : license(database,tid),
      isGet ? state.findOne({_id:tid}, metaOnly ? {projection:{revision:1,updatedAt:1}} : {}) : null,
      isGet && !metaOnly ? users.find({tenantId:tid}, {projection:{_id:0,hash:0,tenantId:0}}).toArray() : null
    ]);
    if (!hostTenant || hostTenant._id !== tid) return json(res,403,{error:'Session does not belong to this shop',code:'TENANT_HOST_MISMATCH'});
    if (['suspended','cancelled','deleted'].includes(entitlement.state)) return json(res,403,{error:'This shop account is suspended. Contact support.',code:'TENANT_SUSPENDED'});
    if (!user || (s.sessionVersion||0)!==(user.sessionVersion||0)) return json(res,401,{error:'Please sign in again'});
    // lastActiveAt is informational; writing it on every poll was a database write every 2 seconds.
    const lastActive = hostTenant.lastActiveAt ? new Date(hostTenant.lastActiveAt).getTime() : 0;
    if (Date.now() - lastActive > 300000) {
      const activity = runAfterResponse(() => database.collection('tenants').updateOne({_id:tid},{$set:{lastActiveAt:new Date()}}));
      if (!activity.deferred) await activity.promise;
    }
    if (isGet) {
      if (!doc) return json(res,404,{error:'Shop data is not initialized'});
      if (metaOnly) return json(res,200,{revision:doc.revision||0,updatedAt:doc.updatedAt||null});
      const data = doc.data; data.users = userList;
      return json(res,200,{data,revision:doc.revision || 0});
    }
    if (req.method === 'PUT') {
      const {data,baseRevision,clientMutationId} = req.body || {};
      if (!data || typeof data !== 'object' || Buffer.byteLength(JSON.stringify(data)) > 4_000_000 || !Number.isInteger(baseRevision) || typeof clientMutationId !== 'string' || clientMutationId.length > 100) return json(res,400,{error:'Invalid or oversized POS data'});
      const clean = JSON.parse(JSON.stringify(data)); delete clean.users;
      const current = await state.findOne({_id:tid},{projection:{data:1,revision:1,lastMutationId:1}});
      if (!current) return json(res,409,{error:'Shop data changed; refresh before saving',conflict:true});
      if (current.lastMutationId === clientMutationId) return json(res,200,{revision:current.revision,duplicate:true});
      if ((current.revision || 0) !== baseRevision) return json(res,409,{error:'Cloud data changed elsewhere; refresh before saving',conflict:true});
      const saleError = validateChangedSales(current.data || {},clean,user.role);
      if (saleError) return json(res,400,{error:saleError,code:'SALE_VALIDATION'});
      const purchaseError = validatePurchaseVoids(current.data || {},clean,user.role);
      if (purchaseError) return json(res,403,{error:purchaseError,code:'PURCHASE_VOID_FORBIDDEN'});
      const pricingError = validateProtectedPricing(current.data || {},clean,user.role);
      if (pricingError) return json(res,403,{error:pricingError,code:'PRICING_CHANGE_FORBIDDEN'});
      let result = await state.findOneAndUpdate({_id:tid,revision:baseRevision,lastMutationId:{$ne:clientMutationId}},{$set:{data:clean,updatedAt:new Date(),lastMutationId:clientMutationId},$inc:{revision:1}},{returnDocument:'after',includeResultMetadata:false});
      if (!result) {
        const current=await state.findOne({_id:tid},{projection:{revision:1,lastMutationId:1}});
        if (current?.lastMutationId===clientMutationId) return json(res,200,{revision:current.revision,duplicate:true});
      }
      if (!result) return json(res,409,{error:'Cloud data changed elsewhere; refresh before saving',conflict:true});
      return json(res,200,{revision:result.revision});
    }
    return json(res,405,{error:'Method not allowed'});
  } catch(e) { console.error('POS data failure:',e.message); return json(res,500,{error:describeDbError(e) || 'Could not sync POS data'}); }
};
