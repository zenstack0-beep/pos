'use strict';
const { db, describeDbError } = require('./_db');
const { json, authorized } = require('./_http');
const { tenantId, license, tenantForRequest } = require('./_tenant');
const { runAfterResponse } = require('./_background');
// The 4-second sync probe (?meta=1) only needs to know whether the shop is still allowed to sync, so its licence
// check may be up to 20 seconds old. Full reads and every save still use a fresh check.
const licenseCache = new Map();
async function cachedLicense(database, tid, knownTenant) {
  const hit = licenseCache.get(tid);
  if (hit && Date.now() - hit.at < 20000) return hit.value;
  const value = await license(database, tid, knownTenant);
  if (licenseCache.size > 500) licenseCache.clear();
  licenseCache.set(tid, { at: Date.now(), value });
  return value;
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const safeDataKey = key => /^[A-Za-z_][A-Za-z0-9_]*$/.test(key) && !['__proto__', 'prototype', 'constructor'].includes(key);
function keyedArray(array) {
  if (!Array.isArray(array)) return null;
  const ids = new Map();
  for (let i = 0; i < array.length; i++) {
    const id = array[i] && array[i].id;
    if ((typeof id !== 'string' && typeof id !== 'number') || id === '' || ids.has(id)) return null;
    ids.set(id, i);
  }
  return ids;
}
// Keep the snapshot API contract, but avoid replacing large history arrays for
// routine POS writes. Arrays that cannot be safely matched by unique ids use a
// whole-array set, preserving the existing result exactly.
function arrayUpdate(path, previous, next, set, push, arrayFilters) {
  const oldIds = keyedArray(previous), nextIds = keyedArray(next);
  if (!oldIds || !nextIds) { set[path] = next; return; }

  if (next.length >= previous.length) {
    let prefix = true;
    for (let i = 0; i < previous.length; i++) {
      if (next[i]?.id !== previous[i]?.id || !same(next[i], previous[i])) { prefix = false; break; }
    }
    if (prefix) {
      if (next.length > previous.length) push[path] = { $each: next.slice(previous.length) };
      return;
    }
  }

  if (previous.length === next.length) {
    let sameOrder = true;
    const changed = [];
    for (let i = 0; i < previous.length; i++) {
      if (previous[i].id !== next[i].id) { sameOrder = false; break; }
      if (!same(previous[i], next[i])) changed.push(i);
    }
    if (sameOrder) {
      if (changed.length > 10 || arrayFilters.length + changed.length > 10) { set[path] = next; return; }
      for (const i of changed) {
        const name = `row${arrayFilters.length}`;
        set[`${path}.$[${name}]`] = next[i];
        arrayFilters.push({ [`${name}.id`]: next[i].id });
      }
      return;
    }
  }

  // Newest-first capped histories (audit and stock moves) can be prepended
  // with MongoDB's $position/$slice instead of rewriting all retained rows.
  if (previous.length && next.length && next.length <= previous.length) {
    for (let prefixLength = 1; prefixLength < next.length; prefixLength++) {
      if (next[prefixLength]?.id !== previous[0]?.id) continue;
      let retainedPrefix = true;
      for (let i = prefixLength; i < next.length; i++) {
        if (next[i]?.id !== previous[i - prefixLength]?.id || !same(next[i], previous[i - prefixLength])) { retainedPrefix = false; break; }
      }
      if (retainedPrefix) {
        push[path] = { $each: next.slice(0, prefixLength), $position: 0, $slice: next.length };
        return;
      }
    }
  }
  set[path] = next;
}
function snapshotUpdate(previous = {}, next = {}) {
  const set = {}, unset = {}, push = {}, arrayFilters = [];
  const oldData = previous && typeof previous === 'object' ? previous : {};
  for (const key of Object.keys(next)) {
    if (!safeDataKey(key)) return { full: true };
    const path = `data.${key}`, oldValue = oldData[key], value = next[key];
    if (same(oldValue, value)) continue;
    if (Array.isArray(oldValue) && Array.isArray(value)) arrayUpdate(path, oldValue, value, set, push, arrayFilters);
    else set[path] = value;
  }
  for (const key of Object.keys(oldData)) {
    if (!Object.prototype.hasOwnProperty.call(next, key)) {
      if (!safeDataKey(key)) return { full: true };
      unset[`data.${key}`] = '';
    }
  }
  return { set, unset, push, arrayFilters };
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
    const hostTenantPromise = tenantForRequest(database,req);
    const entitlementPromise = hostTenantPromise.then(hostTenant => hostTenant
      ? (metaOnly ? cachedLicense(database,tid,hostTenant) : license(database,tid,hostTenant))
      : { state: 'suspended', tenant: null, daysLeft: 0 });
    const [hostTenant, user, entitlement, doc, userList] = await Promise.all([
      hostTenantPromise,
      users.findOne({id:s.userId,tenantId:tid,active:true},{projection:{_id:0,id:1,name:1,username:1,role:1,active:1,sessionVersion:1}}),
      entitlementPromise,
      isGet ? state.findOne({_id:tid}, metaOnly ? {projection:{revision:1,updatedAt:1}} : {}) : null,
      isGet && !metaOnly ? users.find({tenantId:tid}, {projection:{_id:0,hash:0,tenantId:0}}).toArray() : null
    ]);
    if (!hostTenant || hostTenant._id !== tid) return json(res,403,{error:'Session does not belong to this shop',code:'TENANT_HOST_MISMATCH'});
    if (['suspended','cancelled','deleted'].includes(entitlement.state)) return json(res,403,{error:'This shop account is suspended. Contact support.',code:'TENANT_SUSPENDED'});
    if (!user || (s.sessionVersion||0)!==(user.sessionVersion||0)) return json(res,401,{error:'Please sign in again'});
    // lastActiveAt is informational; do not write it on every sync probe.
    const lastActive = hostTenant.lastActiveAt ? new Date(hostTenant.lastActiveAt).getTime() : 0;
    if (Date.now() - lastActive > 300000) {
      const now = new Date(), staleBefore = new Date(now.getTime() - 300000);
      // Concurrent function instances may all see the same stale timestamp.
      // The conditional write lets only the first one refresh it.
      const activity = runAfterResponse(() => database.collection('tenants').updateOne(
        {_id:tid,$or:[{lastActiveAt:{$exists:false}},{lastActiveAt:{$lt:staleBefore}}]},
        {$set:{lastActiveAt:now}}
      ));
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
      const changes = snapshotUpdate(current.data || {}, clean), now = new Date();
      const update = { $set: { updatedAt: now, lastMutationId: clientMutationId }, $inc: { revision: 1 } };
      if (changes.full) update.$set.data = clean;
      else {
        Object.assign(update.$set, changes.set);
        if (Object.keys(changes.unset).length) update.$unset = changes.unset;
        if (Object.keys(changes.push).length) update.$push = changes.push;
      }
      const options = changes.full || !changes.arrayFilters.length ? {} : { arrayFilters: changes.arrayFilters };
      const result = await state.updateOne({_id:tid,revision:baseRevision,lastMutationId:{$ne:clientMutationId}},update,options);
      if (!result.matchedCount) {
        const current=await state.findOne({_id:tid},{projection:{revision:1,lastMutationId:1}});
        if (current?.lastMutationId===clientMutationId) return json(res,200,{revision:current.revision,duplicate:true});
      }
      if (!result.matchedCount) return json(res,409,{error:'Cloud data changed elsewhere; refresh before saving',conflict:true});
      return json(res,200,{revision:baseRevision + 1});
    }
    return json(res,405,{error:'Method not allowed'});
  } catch(e) { console.error('POS data failure:',e.message); return json(res,500,{error:describeDbError(e) || 'Could not sync POS data'}); }
};
