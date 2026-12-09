'use strict';
const { db, describeDbError } = require('./_db');
const { json, authorized } = require('./_http');
const { tenantId, license, tenantForRequest } = require('./_tenant');
const { runAfterResponse } = require('./_background');
const POS_COSTING = require('../renderer/js/costing');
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
function costState(value) {
  if (value === undefined || value === null || value === '') return 'missing';
  const n = Number(value);
  if (!Number.isFinite(n)) return 'invalid';
  if (n < 0) return 'negative';
  return n === 0 ? 'zero' : 'valid';
}
function serverAcquisitionCost(product, item) {
  if (!product) return null;
  if (product.tracked) {
    const device = (Array.isArray(product.devs) ? product.devs : []).find(d => d.id === item.dev);
    if (!device) return null;
    const state = costState(device.cost);
    return state === 'valid' || state === 'zero' ? { value: Number(device.cost), device } : null;
  }
  const value = product.averageCost ?? product.cost, state = costState(value);
  return state === 'valid' || state === 'zero' ? { value: Number(value), device: null } : null;
}
function latestPurchaseCosts(purchases = []) {
  const latest = new Map();
  for (const purchase of (Array.isArray(purchases) ? purchases : []).filter(row => !(row.status === 'void' || row.void)).slice().sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')))) {
    for (const line of purchase.lines || []) latest.set(line.pid, line.landedCost ?? line.cost);
  }
  return latest;
}
function hydrateCostingFields(previous = {}, next = {}) {
  const oldProducts = new Map((previous.products || []).map(product => [product.id, product]));
  const newlyReceived = new Map();
  const oldPurchases = new Map((previous.purchases || []).map(row => [row.id, row])), oldPurchaseIds = new Set(oldPurchases.keys());
  const oldMoveIds = new Set((previous.moves || []).map(row => row.id));
  const voidedProducts = new Set(), lastPurchaseCosts = latestPurchaseCosts(next.purchases);
  for (const purchase of next.purchases || []) {
    const before = oldPurchases.get(purchase.id);
    if (before && !(before.status === 'void' || before.void) && (purchase.status === 'void' || purchase.void)) for (const line of purchase.lines || []) voidedProducts.add(line.pid);
  }
  for (const purchase of (next.purchases || []).filter(row => !oldPurchaseIds.has(row.id))) for (const line of purchase.lines || []) {
    const lines = newlyReceived.get(line.pid) || []; lines.push(line); newlyReceived.set(line.pid, lines);
  }
  for (const movement of (next.moves || []).filter(row => !oldMoveIds.has(row.id))) {
    const type = String(movement.type || ''), quantity = Number(movement.qty);
    if (!(type.startsWith('adjust:') || type === 'stocktake' || type === 'opening') || !Number.isFinite(quantity) || !quantity || movement.unitCost !== undefined) continue;
    const product = oldProducts.get(movement.pid) || (next.products || []).find(row => row.id === movement.pid);
    const value = Number(Number(product?.stock || 0) > 0 ? product?.averageCost ?? product?.cost : product?.defaultCost ?? product?.cost);
    if (POS_COSTING.validAmount(value)) { movement.unitCost = value; movement.value = POS_COSTING.money(Math.abs(quantity) * value); movement.costMethod = product?.tracked ? 'specific-identification' : 'moving-weighted-average'; }
  }
  for (const product of next.products || []) {
    const old = oldProducts.get(product.id);
    if (old) {
      const hasLegacyCostEdit = !same(product.cost, old.cost), hasNewPurchase = newlyReceived.has(product.id);
      const addedCorrections = (next.costCorrections || []).length > (previous.costCorrections || []).length;
      const isAverageCorrection = addedCorrections && (next.costCorrections || []).slice((previous.costCorrections || []).length).some(row => (row.changes || []).some(change => change.type === 'product-average' && change.productId === product.id));
      const explicitDefaultChange = Object.prototype.hasOwnProperty.call(product, 'defaultCost') && !same(product.defaultCost, old.defaultCost ?? old.cost);
      if (!Object.prototype.hasOwnProperty.call(product, 'defaultCost') || (!explicitDefaultChange && hasLegacyCostEdit && !hasNewPurchase && !isAverageCorrection)) product.defaultCost = explicitDefaultChange ? product.defaultCost : (hasNewPurchase ? old.defaultCost ?? old.cost : hasLegacyCostEdit ? product.cost : old.defaultCost ?? old.cost) ?? null;
      if (!Object.prototype.hasOwnProperty.call(product, 'averageCost')) {
        const devices = (product.devs || []).filter(device => device.status === 'in');
        product.averageCost = product.tracked
          ? devices.length && devices.every(device => POS_COSTING.validAmount(device.cost)) ? POS_COSTING.unitCost(devices.reduce((sum, device) => sum + Number(device.cost), 0) / devices.length) : devices.length ? null : (product.defaultCost ?? null)
          : hasNewPurchase ? product.cost : (old.averageCost ?? old.cost ?? null);
      } else if (hasNewPurchase && !newlyReceived.get(product.id).some(line => line.averageCostAfter !== undefined)) {
        const devices = (product.devs || []).filter(device => device.status === 'in');
        product.averageCost = product.tracked
          ? devices.length && devices.every(device => POS_COSTING.validAmount(device.cost)) ? POS_COSTING.unitCost(devices.reduce((sum, device) => sum + Number(device.cost), 0) / devices.length) : devices.length ? null : (product.defaultCost ?? null)
          : product.cost;
      }
      if (newlyReceived.has(product.id) || voidedProducts.has(product.id)) {
        product.lastPurchaseCost = lastPurchaseCosts.has(product.id) ? Number(lastPurchaseCosts.get(product.id)) : null;
      } else if (!Object.prototype.hasOwnProperty.call(product, 'lastPurchaseCost')) product.lastPurchaseCost = old.lastPurchaseCost ?? old.lastCost ?? null;
      product.cost = product.tracked ? (product.defaultCost ?? product.cost) : (product.averageCost ?? product.cost);
    }
    POS_COSTING.migrateProduct(product, next.purchases || []);
  }
  if (Number(next.v || 0) < 2) next.v = 2;
  return next;
}
function validateCostingTransitions(previous = {}, next = {}) {
  const oldProducts = new Map((previous.products || []).map(product => [product.id, product]));
  const addedIds = (rows, oldRows) => {
    const ids = new Set((oldRows || []).map(row => row.id));
    return (rows || []).filter(row => !ids.has(row.id));
  };
  const newPurchases = addedIds(next.purchases, previous.purchases), newReturns = addedIds(next.returns, previous.returns);
  const oldSales = new Map((previous.sales || []).map(row => [row.id, row])), oldPurchases = new Map((previous.purchases || []).map(row => [row.id, row]));
  const oldMoveIds = new Set((previous.moves || []).map(row => row.id)), eventsByProduct = new Map();
  const corrections = (next.costCorrections || []).slice((previous.costCorrections || []).length).flatMap(row => row.changes || []).filter(change => change.type === 'product-average');
  const push = (pid, at, kind, quantity, value = 0, reference = '') => {
    if (!Number.isFinite(Number(quantity)) || Number(quantity) <= 0 || !Number.isFinite(Number(value)) || Number(value) < 0) return;
    const events = eventsByProduct.get(pid) || [];
    events.push({ at: String(at || ''), kind, quantity: Number(quantity), value: Number(value), reference }); eventsByProduct.set(pid, events);
  };
  const voidedPurchases = (next.purchases || []).filter(purchase => {
    const old = oldPurchases.get(purchase.id);
    return old && !(old.status === 'void' || old.void) && (purchase.status === 'void' || purchase.void);
  });
  const purchaseChangedProducts = new Set([...newPurchases, ...voidedPurchases].flatMap(row => (row.lines || []).map(line => line.pid)));
  const lastPurchaseByProduct = latestPurchaseCosts(next.purchases);
  for (const purchase of newPurchases) if (!(purchase.status === 'void' || purchase.void)) for (const line of purchase.lines || []) if (line.pid != null) {
    const qty = Number(line.qty), landed = Number(line.landedCost ?? line.cost), total = Number(line.landedTotal ?? landed * qty);
    if (POS_COSTING.validAmount(landed)) push(line.pid, purchase.at, 'receipt', qty, total, purchase.no);
  }
  for (const purchase of voidedPurchases) for (const line of purchase.lines || []) if (line.pid != null) {
    const qty = Number(line.qty), landed = Number(line.landedCost ?? line.cost), total = Number(line.landedTotal ?? landed * qty);
    if (POS_COSTING.validAmount(landed)) push(line.pid, purchase.voidAt, 'reverse', qty, total, purchase.no);
  }
  for (const ret of newReturns) for (const item of ret.items || []) if (item.restock) {
    const qty = Number(item.qty), cost = Number(item.cost);
    if (POS_COSTING.validAmount(cost)) push(item.pid, ret.at, 'receipt', qty, cost * qty, ret.no);
  }
  for (const sale of next.sales || []) {
    const before = oldSales.get(sale.id);
    if (before?.status === 'done' && sale.status === 'void') {
      for (const item of sale.items || []) if (!item.dev) {
        const qty = Number(item.qty), cost = Number(item.cost);
        if (POS_COSTING.validAmount(cost)) push(item.pid, sale.voidAt || sale.at, 'receipt', qty, cost * qty, sale.no);
      }
    } else if (!before && sale.status === 'done') {
      for (const item of sale.items || []) if (!item.dev) {
        const qty = Number(item.qty);
        if (Number.isFinite(qty) && qty > 0) push(item.pid, sale.at, 'out', qty, 0, sale.no);
      }
    }
  }
  for (const move of (next.moves || []).filter(row => !oldMoveIds.has(row.id))) {
    const type = String(move.type || ''), quantity = Number(move.qty), product = oldProducts.get(move.pid), average = Number(product?.averageCost ?? product?.cost ?? 0), unitCost = Number(move.unitCost);
    if (type === 'opening' && quantity > 0 && !product?.tracked) push(move.pid, move.at, 'receipt', quantity, quantity * unitCost, move.ref || 'Opening stock');
    else if (type === 'sale-adjustment' && quantity < 0) push(move.pid, move.at, 'receipt', -quantity, -quantity * (Number.isFinite(unitCost) ? unitCost : average), move.ref);
    else if (type === 'sale-adjustment' && quantity > 0) push(move.pid, move.at, 'out', quantity, 0, move.ref);
    else if ((type.startsWith('adjust:') || type === 'stocktake') && quantity > 0) push(move.pid, move.at, 'receipt', quantity, quantity * (Number.isFinite(unitCost) ? unitCost : average), move.ref);
    else if ((type.startsWith('adjust:') || type === 'stocktake') && quantity < 0) push(move.pid, move.at, 'out', -quantity, 0, move.ref);
  }
  for (const product of next.products || []) {
    const old = oldProducts.get(product.id);
    const devices = (product.devs || []).filter(device => device.status === 'in');
    if (old) {
      const receiptChanged = purchaseChangedProducts.has(product.id);
      if (receiptChanged) {
        const latest = lastPurchaseByProduct.get(product.id);
        if (latest !== undefined ? !near(product.lastPurchaseCost, latest) : product.lastPurchaseCost != null) return `Product ${product.name || ''}: last purchase cost does not match its latest active purchase`;
      } else if (!same(old.lastPurchaseCost, product.lastPurchaseCost)) return `Product ${product.name || ''}: last purchase cost cannot change without a linked purchase or purchase void`;
    }
    if (product.tracked) {
      // Existing customer files can contain stock-count or serial-cost
      // discrepancies from older releases. Do not make unrelated saves fail;
      // enforce the roll-up only when this serialized inventory changes.
      const trackedInventoryChanged = !old || !same(old.stock, product.stock) || !same(old.devs, product.devs) || !same(old.averageCost, product.averageCost);
      if (!trackedInventoryChanged) continue;
      if (Math.abs(Number(product.stock || 0) - devices.length) > 0.000001) return `Product ${product.name || ''}: serialized stock count does not match its in-stock devices`;
      if (devices.length && devices.every(device => POS_COSTING.validAmount(device.cost))) {
        const expected = POS_COSTING.unitCost(devices.reduce((sum, device) => sum + Number(device.cost), 0) / devices.length);
        if (!near(product.averageCost, expected)) return `Product ${product.name || ''}: specific-identification average roll-up does not match its in-stock device costs`;
      } else if (devices.length && product.averageCost !== null) return `Product ${product.name || ''}: incomplete serial costs must be shown as an incomplete average roll-up`;
      continue;
    }
    if (!old) {
      const initial = product.averageCost ?? product.cost;
      if (costState(initial) !== 'valid' && costState(initial) !== 'zero') return `Product ${product.name || ''}: opening moving-average cost must be valid`;
      if (!product.tracked) {
        const events = (eventsByProduct.get(product.id) || []).slice().sort((a, b) => a.at.localeCompare(b.at));
        if (Number(product.stock || 0) > 0 && !events.length) return `Product ${product.name || ''}: opening stock needs a recorded acquisition-cost movement`;
        if (events.length) {
          let quantity = 0, average = Number(product.defaultCost ?? initial);
          for (const event of events) {
            if (event.kind === 'receipt') {
              average = POS_COSTING.movingAverage({ quantity, averageCost: average, receivedQuantity: event.quantity, receivedValue: event.value });
              quantity += event.quantity;
            } else if (event.kind === 'out') quantity = Math.max(0, quantity - event.quantity);
          }
          if (!near(product.averageCost ?? product.cost, average) || Math.abs(Number(product.stock || 0) - quantity) > 0.000001) return `Product ${product.name || ''}: opening stock value does not match its recorded cost movement`;
        }
      }
      continue;
    }
    const oldAverage = old.averageCost ?? old.cost, newAverage = product.averageCost ?? product.cost;
    if (corrections.some(change => change.productId === product.id)) continue;
    const stockChanged = Math.abs(Number(old.stock || 0) - Number(product.stock || 0)) > 0.000001;
    if (same(oldAverage, newAverage) && !stockChanged) continue;
    const events = (eventsByProduct.get(product.id) || []).slice();
    if (!events.length) return `Product ${product.name || ''}: stock or moving-average cost cannot change without a linked receipt, sale, return, adjustment or verified cost correction`;
    events.sort((a, b) => a.at.localeCompare(b.at));
    let quantity = Number(old.stock || 0), average = Number(oldAverage);
    if (!Number.isFinite(quantity) || quantity < 0 || !POS_COSTING.validAmount(average)) return `Product ${product.name || ''}: current stock or moving-average cost needs review before it can change`;
    for (const event of events) {
      if (event.kind === 'receipt') {
        average = POS_COSTING.movingAverage({ quantity, averageCost: average, receivedQuantity: event.quantity, receivedValue: event.value });
        if (!Number.isFinite(average)) return `Product ${product.name || ''}: could not validate cost for ${event.reference}`;
        quantity += event.quantity;
      } else if (event.kind === 'reverse') {
        const reversed = POS_COSTING.reverseReceipt({ quantity, averageCost: average, removedQuantity: event.quantity, removedValue: event.value, emptyCost: product.defaultCost ?? old.defaultCost ?? old.cost ?? 0 });
        if (!reversed) return `Product ${product.name || ''}: purchase ${event.reference} cannot be reversed without a negative or incomplete inventory value`;
        quantity = reversed.quantity; average = reversed.averageCost;
      } else {
        if (event.quantity > quantity + 0.000001) return `Product ${product.name || ''}: stock event ${event.reference} exceeds available stock`;
        quantity = Math.max(0, quantity - event.quantity);
      }
    }
    if (!near(newAverage, average)) return `Product ${product.name || ''}: moving-average cost does not match the verified inventory movement (expected ${average})`;
    if (!Number.isFinite(Number(product.stock)) || Math.abs(Number(product.stock) - quantity) > 0.000001) return `Product ${product.name || ''}: stock quantity does not match its receipt, sale and adjustment events`;
  }
  return '';
}
function validateNewReturns(previous = {}, next = {}) {
  const oldReturns = Array.isArray(previous.returns) ? previous.returns : [], newReturns = Array.isArray(next.returns) ? next.returns : [];
  const oldById = new Map(oldReturns.map(row => [row.id, row]));
  if (newReturns.length < oldReturns.length || oldReturns.some((row, i) => !same(stripReturnCosts(row), stripReturnCosts(newReturns[i]))) || newReturns.slice(oldReturns.length).some(row => oldById.has(row?.id)) || new Set(newReturns.map(row => row?.id)).size !== newReturns.length) return 'Existing return records cannot be edited; create a cost correction for verified cost changes';
  const oldSales = new Map((Array.isArray(previous.sales) ? previous.sales : []).map(row => [row.id, row]));
  const nextSales = new Map((Array.isArray(next.sales) ? next.sales : []).map(row => [row.id, row]));
  const returnedQty = new Map(), newReturnRows = newReturns.filter(row => !oldById.has(row.id));
  for (const ret of newReturnRows) {
    const sale = oldSales.get(ret.saleId), updatedSale = nextSales.get(ret.saleId);
    if (!ret.id || !sale || sale.status !== 'done' || !updatedSale || !Array.isArray(ret.items) || !ret.items.length || (ret.saleNo && ret.saleNo !== sale.no)) return `Return ${ret.no || ''}: original completed invoice is missing`;
    const ratio = Number(sale.itemsNet) ? Number(sale.total) / Number(sale.itemsNet) : 1, seenLines = new Set(); let expectedRefund = 0;
    for (const item of ret.items) {
      const index = item.n === undefined || item.n === null || item.n === '' ? NaN : Number(item.n), original = Number.isInteger(index) ? sale.items?.[index] : null, revised = Number.isInteger(index) ? updatedSale.items?.[index] : null;
      const qty = Number(item.qty), soldQty = Number(original?.qty), price = Number(original?.price), discount = Number(original?.disc || 0);
      if (!original || !revised || original.pid !== item.pid || (original.dev || '') !== (item.dev || '') || !near(item.cost, original.cost) || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(soldQty) || soldQty <= 0 || qty > soldQty || seenLines.has(index) || typeof item.restock !== 'boolean') return `Return ${ret.no || ''}: item or recorded acquisition cost does not match the original invoice`;
      seenLines.add(index);
      const amount = money(((soldQty * price - discount) / soldQty) * qty * ratio);
      if (!near(item.amount, amount)) return `Return ${ret.no || ''}: refund line does not match the original invoice price and discounts`;
      expectedRefund += amount;
      const key = JSON.stringify([ret.saleId, index]);
      returnedQty.set(key, (returnedQty.get(key) || 0) + qty);
    }
    expectedRefund = money(expectedRefund);
    const expectedTax = Number(sale.total) ? money(expectedRefund * Number(sale.tax || 0) / Number(sale.total)) : 0;
    if (!near(ret.refund, expectedRefund) || !near(ret.tax, expectedTax) || typeof ret.method !== 'string' || !ret.method.trim()) return `Return ${ret.no || ''}: refund total, tax or payment method does not match the original invoice`;
  }
  for (const [sid, oldSale] of oldSales) {
    const nextSale = nextSales.get(sid);
    if (!nextSale) continue;
    for (let index = 0; index < (oldSale.items || []).length; index++) {
      const before = Number(oldSale.items[index].returned || 0), after = Number(nextSale.items?.[index]?.returned || 0), qty = returnedQty.get(JSON.stringify([sid, index])) || 0;
      const expected = after - before;
      if (expected < -0.005 || expected > Number(oldSale.items[index].qty || 0) - before + 0.005 || Math.abs(expected - qty) > 0.02) return `Return ${nextSale.no || ''}: returned quantity does not match the invoice update`;
    }
  }
  return '';
}
function stripReturnCosts(row) {
  const copy = JSON.parse(JSON.stringify(row));
  for (const item of copy.items || []) { delete item.cost; delete item.originalCost; delete item.costCorrectionId; }
  return copy;
}
function correctionIsolationSnapshot(data = {}, changes = []) {
  const copy = JSON.parse(JSON.stringify(data)); delete copy.costCorrections; delete copy.audit; delete copy.users;
  const averageProducts = new Set(changes.filter(change => change.type === 'product-average').map(change => change.productId));
  const serialProducts = new Set(changes.filter(change => change.type === 'device').map(change => change.productId));
  const allowedDevices = new Set(changes.filter(change => change.type === 'device').map(change => `${change.productId}:${change.deviceId}`));
  const allowedSales = new Set(changes.filter(change => change.type === 'sale').map(change => `${change.saleId}:${change.itemIndex}`));
  const allowedReturns = new Set(changes.filter(change => change.type === 'return').map(change => `${change.returnId}:${change.itemIndex}`));
  for (const p of copy.products || []) {
    for (const d of p.devs || []) if (allowedDevices.has(`${p.id}:${d.id}`)) { delete d.cost; delete d.originalCost; delete d.costHistory; delete d.costVerification; }
    if (averageProducts.has(p.id)) { delete p.averageCost; delete p.cost; delete p.averageCostHistory; delete p.costVerification; }
    else if (serialProducts.has(p.id)) delete p.averageCost;
  }
  for (const s of copy.sales || []) for (let i = 0; i < (s.items || []).length; i++) if (allowedSales.has(`${s.id}:${i}`)) { const item = s.items[i]; delete item.cost; delete item.originalCost; delete item.costCorrectionId; }
  for (const r of copy.returns || []) for (let i = 0; i < (r.items || []).length; i++) if (allowedReturns.has(`${r.id}:${i}`)) { const item = r.items[i]; delete item.cost; delete item.originalCost; delete item.costCorrectionId; }
  return copy;
}
function validateChangedSales(previous = {}, next = {}, user = {}) {
  const role = typeof user === 'string' ? user : user.role || '';
  const protectionMode = previous.settings?.belowCostMode ?? 'block';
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
    const lines = [], neededByProduct = new Map(), usedDevices = new Set();
    const customer = oldCustomers.get(sale.customerId) || customers.get(sale.customerId);
    for (const item of items) {
      // Inventory records from the persisted snapshot are authoritative. The
      // browser may submit a sale snapshot but cannot choose its own cost.
      const product = oldProducts.get(item.pid);
      const qty = Number(item.qty), price = Number(item.price), discount = Number(item.disc || 0);
      if (!product || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0 || !Number.isFinite(discount) || discount < 0) return `Sale ${sale.no || ''}: invalid item, quantity, price or discount`;
      const lineGross = qty * price;
      if (discount > lineGross + 0.005) return `Sale ${sale.no || ''}: an item discount exceeds its line total`;
      const priorItem = oldSale?.items?.find(x => x.pid === item.pid && (x.dev || '') === (item.dev || ''));
      const authoritative = priorItem ? null : serverAcquisitionCost(product, item);
      const state = costState(priorItem ? priorItem.cost : item.cost);
      const cost = priorItem ? Number(priorItem.cost) : authoritative?.value;
      if (state !== 'valid' && state !== 'zero') return `Sale ${sale.no || ''}: ${item.name || product.name} has a ${state} acquisition cost; verify it before saving`;
      if (!priorItem && (!authoritative || state !== costState(authoritative.value) || !near(item.cost, authoritative.value))) return `Sale ${sale.no || ''}: acquisition cost for ${item.name || product.name} does not match the current inventory record`;
      if (product.tracked) {
        if (qty !== 1 || usedDevices.has(item.dev)) return `Sale ${sale.no || ''}: a serialized device must appear once in the bill`;
        usedDevices.add(item.dev);
        const device = authoritative?.device || (product.devs || []).find(d => d.id === item.dev);
        if (!device) return `Sale ${sale.no || ''}: selected serial number was not found in inventory`;
        const oldItemForDevice = oldSale?.items?.some(x => x.dev === device.id);
        if (!oldItemForDevice && device.status !== 'in') return `Sale ${sale.no || ''}: serial ${device.imei || ''} is not available in stock`;
        if (oldItemForDevice && device.status === 'sold' && device.saleId !== oldSale.id) return `Sale ${sale.no || ''}: serial ${device.imei || ''} belongs to another invoice`;
      } else {
        const priorQty = Number(priorItem?.qty || 0), additional = Math.max(0, qty - priorQty);
        neededByProduct.set(product.id, (neededByProduct.get(product.id) || 0) + additional);
      }
      const configuredFloor = Math.max(protectionMode === 'block' ? cost : 0, Number(product.minPrice) || 0);
      const floor = configuredFloor || (cost === 0 ? Math.max(0, Number(product.price) || 0) : 0);
      const wholesale = Number(product.wholesale) || 0;
      const wholesaleTier = customer?.type === 'Wholesale' && wholesale > 0 && wholesale >= cost && wholesale < floor && Math.abs(price - wholesale) < 0.005;
      const unitFloor = wholesaleTier ? wholesale : floor;
      const lineNet = POS_COSTING.saleLineNet(item);
      if (lineNet + 0.005 < unitFloor * qty) return `Sale ${sale.no || ''}: discounted ${item.name || product.name} price is below its minimum of ${unitFloor}`;
      lines.push({ qty, lineNet, unitFloor, product, cost });
      gross += lineGross; lineDiscount += discount;
    }
    for (const [pid, qty] of neededByProduct) if (Number(oldProducts.get(pid)?.stock || 0) + 0.000001 < qty) return `Sale ${sale.no || ''}: insufficient inventory for ${oldProducts.get(pid)?.name || 'product'}`;
    gross = money(gross); lineDiscount = money(lineDiscount);
    const subtotal = money(gross - lineDiscount), billDiscount = Number(sale.billDisc || 0);
    if (!near(sale.itemsGross, gross) || !near(sale.lineDisc, lineDiscount) || !near(sale.itemsNet, subtotal)) return `Sale ${sale.no || ''}: sale subtotal or line discount does not match its items`;
    if (!Number.isFinite(billDiscount) || billDiscount < 0 || billDiscount > subtotal + 0.005) return `Sale ${sale.no || ''}: invalid bill discount`;
    const discountShares = POS_COSTING.billDiscountShares(items, billDiscount);
    let transactionLoss = 0;
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index], billShare = discountShares[index] || 0;
      if (line.lineNet - billShare + 0.005 < line.unitFloor * line.qty) return `Sale ${sale.no || ''}: bill discount takes ${line.product.name} below its minimum of ${line.unitFloor}`;
      transactionLoss += Math.max(0, line.cost * line.qty - (line.lineNet - billShare));
    }
    const charges = Array.isArray(sale.chargeLines) ? sale.chargeLines : [];
    const tax = money(charges.reduce((sum, charge) => sum + (Number(charge.amount) || 0), 0));
    const total = money(subtotal - billDiscount + tax);
    if (!near(sale.tax, tax) || !near(sale.total, total)) return `Sale ${sale.no || ''}: total or tax does not match its discounts`;
    const discountPct = gross > 0 ? (lineDiscount + billDiscount) / gross * 100 : 0;
    const maxDiscountPct = Math.max(0, Number(previous.settings?.maxDiscountPct ?? 20) || 0);
    if (role === 'cashier' && discountPct > maxDiscountPct + 0.005) return `Sale ${sale.no || ''}: discount exceeds the cashier limit of ${maxDiscountPct}%`;
    const oldLoss = oldSale ? money(POS_COSTING.saleCostImpact(oldSale.items || [], oldSale.billDisc).reduce((sum, line) => sum + (line.loss || 0), 0)) : 0;
    if (transactionLoss > 0.005 && protectionMode === 'block') return `Sale ${sale.no || ''}: below-cost sales are blocked by shop settings`;
    const needsApproval = transactionLoss > oldLoss + 0.005;
    if (needsApproval) {
      const approval = sale.belowCostApproval, actor = typeof user === 'object' ? user : {};
      if (!['owner', 'manager'].includes(role) || !approval || approval.userId !== actor.id || approval.user !== actor.name || approval.role !== role || !String(approval.reason || '').trim() || !Number.isFinite(Date.parse(approval.at || ''))) return `Sale ${sale.no || ''}: an authorized manager or owner must approve the below-cost sale with a reason`;
    }
  }
  return '';
}
function validatePurchaseVoids(previous = {}, next = {}, role = '') {
  const oldPurchases = new Map((Array.isArray(previous.purchases) ? previous.purchases : []).map(purchase => [purchase.id, purchase]));
  for (const purchase of Array.isArray(next.purchases) ? next.purchases : []) {
    const oldPurchase = oldPurchases.get(purchase.id);
    if (oldPurchase) {
      const financial = row => JSON.stringify({ supplier: row.supplier, invoice: row.invoice, freight: row.freight, discount: row.discount, total: row.total, paid: row.paid, method: row.method, lines: row.lines });
      if (financial(oldPurchase) !== financial(purchase)) return `Purchase ${purchase.no || ''}: recorded purchase and landed cost history cannot be edited`;
    }
    const isNewVoidedPurchase = !oldPurchase && (purchase.status === 'void' || purchase.void);
    const isVoidingPurchase = oldPurchase && oldPurchase.status !== 'void' && !oldPurchase.void && (purchase.status === 'void' || purchase.void);
    if ((isNewVoidedPurchase || isVoidingPurchase) && role !== 'owner') return `Only an owner/admin can void purchase ${purchase.no || ''}`;
  }
  return '';
}
function validateCostEntries(previous = {}, next = {}, user = {}) {
  const oldProducts = new Map((Array.isArray(previous.products) ? previous.products : []).map(product => [product.id, product]));
  const oldPurchases = new Set((Array.isArray(previous.purchases) ? previous.purchases : []).map(row => row.id));
  const oldMoveIds = new Set((previous.moves || []).map(row => row.id));
  for (const product of Array.isArray(next.products) ? next.products : []) {
    const old = oldProducts.get(product.id);
    if ((!old || !same(old.defaultCost ?? old.cost, product.defaultCost ?? product.cost)) && costState(product.defaultCost ?? product.cost) !== 'valid' && costState(product.defaultCost ?? product.cost) !== 'zero') {
      return `Product ${product.name || ''}: default acquisition cost must be a valid non-negative number`;
    }
    if ((!old || !same(old.cost, product.cost)) && (costState(product.cost) !== 'valid' && costState(product.cost) !== 'zero')) {
      const state = costState(product.cost);
      if (state !== 'valid' && state !== 'zero') return `Product ${product.name || ''}: default acquisition cost must be a valid non-negative number`;
    }
    if (product.averageCost !== null && product.averageCost !== undefined && !POS_COSTING.validAmount(product.averageCost)) return `Product ${product.name || ''}: average acquisition cost must be a valid non-negative number`;
    if (!old && (costState(product.averageCost ?? product.cost) !== 'valid' && costState(product.averageCost ?? product.cost) !== 'zero')) return `Product ${product.name || ''}: opening average cost must be valid`;
    if (!old && costState(product.price) !== 'valid' && costState(product.price) !== 'zero') return `Product ${product.name || ''}: selling price must be a valid non-negative amount`;
    for (const key of ['price', 'wholesale', 'minPrice']) if (Object.prototype.hasOwnProperty.call(product, key) && (!old || !same(old[key], product[key])) && (costState(product[key]) === 'missing' || costState(product[key]) === 'invalid' || costState(product[key]) === 'negative')) return `Product ${product.name || ''}: ${key} must be a valid non-negative amount`;
    const oldDevices = new Map((old?.devs || []).map(device => [device.id, device]));
    for (const device of product.devs || []) if (!oldDevices.has(device.id)) {
      const state = costState(device.cost);
      if (state !== 'valid' && state !== 'zero') return `Serial ${device.imei || ''}: acquisition cost must be entered and verified`;
      if (state === 'zero') {
        const verification = device.costVerification, purchase = (next.purchases || []).find(row => row.no === device.purchase && !oldPurchases.has(row.id) && (row.lines || []).some(line => line.pid === product.id && (line.imeis || []).includes(device.imei)));
        const opening = (next.moves || []).find(row => row.pid === product.id && row.type === 'opening' && !oldMoveIds.has(row.id) && row.costReview?.deviceImeis?.includes(device.imei));
        const review = purchase?.costReview || opening?.costReview;
        if (!verification || verification.kind !== 'zero-cost-confirmation' || Number(verification.value) !== 0 || verification.user !== user.name || !String(verification.reason || '').trim() || !Number.isFinite(Date.parse(verification.at || '')) || !review || !['owner', 'manager'].includes(review.role) || review.role !== user.role || review.user !== user.name || review.userId !== user.id || review.at !== verification.at || review.reason !== verification.reason || !String(review.reason || '').trim() || !Number.isFinite(Date.parse(review.at || ''))) return `Serial ${device.imei || ''}: zero acquisition cost requires an authorized manager or owner verification and reason`;
      }
    }
  }
  for (const purchase of (Array.isArray(next.purchases) ? next.purchases : []).filter(row => !oldPurchases.has(row.id))) {
    if (!Array.isArray(purchase.lines) || !purchase.lines.length) return `Purchase ${purchase.no || ''}: add at least one item`;
    const allocated = POS_COSTING.allocateLandedCosts(purchase.lines.map(line => ({ qty: line.qty, cost: line.cost })), purchase.freight || 0, purchase.discount || 0);
    if (allocated.length !== purchase.lines.length) return `Purchase ${purchase.no || ''}: freight, discount or landed cost allocation is invalid`;
    let baseTotal = 0;
    for (const line of purchase.lines) {
      const state = costState(line.cost), qty = Number(line.qty), landed = line.landedCost === undefined ? line.cost : line.landedCost;
      const landedState = costState(landed);
      if ((state !== 'valid' && state !== 'zero') || !Number.isFinite(qty) || qty <= 0 || (landedState !== 'valid' && landedState !== 'zero')) return `Purchase ${purchase.no || ''}: item quantity and acquisition cost must be valid and non-negative`;
      baseTotal += qty * Number(line.cost);
    }
    if (!near(purchase.total, money(baseTotal + Number(purchase.freight || 0) - Number(purchase.discount || 0)))) return `Purchase ${purchase.no || ''}: total does not match its item costs, freight and discount`;
    let abnormalCount = 0, zeroCount = 0; const projected = new Map();
    for (let i = 0; i < purchase.lines.length; i++) {
      const line = purchase.lines[i], product = (previous.products || []).find(row => row.id === line.pid), expectedLanded = allocated[i];
      const actualLanded = Number(line.landedCost ?? expectedLanded.landedUnitCost), actualTotal = Number(line.landedTotal ?? actualLanded * Number(line.qty));
      if (!near(actualLanded, expectedLanded.landedUnitCost) || !near(actualTotal, expectedLanded.landedTotal)) return `Purchase ${purchase.no || ''}: saved landed unit cost or line value does not match its freight and discount allocation`;
      if (actualLanded === 0) zeroCount++;
      if (!product || product.tracked) continue;
      const state = projected.get(line.pid) || { quantity: Number(product.stock || 0), average: Number(product.averageCost ?? product.cost) };
      if (state.quantity > 0 && POS_COSTING.abnormalVariance(state.average, actualLanded, 30)) abnormalCount++;
      state.average = POS_COSTING.movingAverage({ quantity: state.quantity, averageCost: state.average, receivedQuantity: Number(line.qty), receivedValue: actualTotal });
      state.quantity += Number(line.qty); projected.set(line.pid, state);
    }
    if (abnormalCount || zeroCount) {
      const review = purchase.costReview;
      if (!['owner', 'manager'].includes(user.role) || !review || review.user !== user.name || review.userId !== user.id || review.role !== user.role || !String(review.reason || '').trim() || !Number.isFinite(Date.parse(review.at || '')) || Number(review.varianceCount) !== abnormalCount || Number(review.zeroCount) !== zeroCount) return `Purchase ${purchase.no || ''}: an authorized manager or owner must record a reason for its unusual or zero acquisition cost`;
    }
  }
  for (const move of (next.moves || []).filter(row => !oldMoveIds.has(row.id))) {
    const type = String(move.type || ''), quantity = Number(move.qty), product = oldProducts.get(move.pid) || (next.products || []).find(row => row.id === move.pid);
    if (!product || !Number.isFinite(quantity) || quantity === 0 || !(type.startsWith('adjust:') || type === 'stocktake' || type === 'opening')) continue;
    const unitCost = move.unitCost === undefined ? Number(product.averageCost ?? product.cost) : Number(move.unitCost);
    if (!POS_COSTING.validAmount(unitCost)) return `Stock adjustment for ${product.name || ''}: inventory movement needs a valid acquisition-cost snapshot`;
    if (move.value !== undefined && !near(move.value, money(Math.abs(quantity) * unitCost))) return `Stock adjustment for ${product.name || ''}: saved inventory value does not match its quantity and unit cost`;
    if (type === 'opening') {
      if (quantity < 0) return `Opening stock for ${product.name || ''} cannot be negative`;
      if (!product.tracked) {
        const old = oldProducts.get(product.id), expected = Number(old && Number(old.stock || 0) > 0 ? old.averageCost ?? old.cost : product.defaultCost ?? product.cost);
        if (!near(unitCost, expected)) return `Opening stock for ${product.name || ''} must use its verified default acquisition cost`;
      }
      continue;
    }
    if (quantity < 0) {
      const expectedCost = Number(product.averageCost ?? product.cost);
      if (!near(unitCost, expectedCost)) return `Stock adjustment for ${product.name || ''}: a stock loss must use the current moving-average cost`;
      continue;
    }
    const baseline = Number(Number(product.stock || 0) > 0 ? product.averageCost ?? product.cost : product.defaultCost ?? product.cost);
    const previouslyVerifiedZero = Number(product.costVerification?.value) === 0 && product.costVerification?.kind === 'zero-cost-confirmation';
    if (unitCost === 0 && !previouslyVerifiedZero || POS_COSTING.abnormalVariance(baseline, unitCost, 30)) {
      const review = move.costReview;
      if (!['owner', 'manager'].includes(user.role) || !review || review.user !== user.name || review.userId !== user.id || review.role !== user.role || !String(review.reason || '').trim() || !Number.isFinite(Date.parse(review.at || ''))) return `Stock adjustment for ${product.name || ''}: an authorized manager or owner must verify the unusual or zero unit cost and record a reason`;
    }
  }
  return '';
}
function validateProtectedPricing(previous = {}, next = {}, role = '') {
  if (role === 'cashier') {
    const oldProducts = new Map((Array.isArray(previous.products) ? previous.products : []).map(product => [product.id, product]));
    for (const product of Array.isArray(next.products) ? next.products : []) {
      const oldProduct = oldProducts.get(product.id);
      if (!oldProduct) return `Only a manager or owner can add ${product.name || 'a product'}`;
      for (const key of ['defaultCost', 'price', 'wholesale', 'minPrice']) {
        if (JSON.stringify(oldProduct[key]) !== JSON.stringify(product[key])) return `Only a manager or owner can change ${key} for ${product.name || 'a product'}`;
      }
    }
  }
  const oldMaxDiscount = Number(previous.settings?.maxDiscountPct ?? 20), newMaxDiscount = Number(next.settings?.maxDiscountPct ?? 20);
  if (role !== 'owner' && oldMaxDiscount !== newMaxDiscount) return 'Only the owner/admin can change the cashier discount limit';
  const oldCostMode = previous.settings?.belowCostMode ?? 'block', newCostMode = next.settings?.belowCostMode ?? 'block';
  if (!['block', 'approval', 'warning'].includes(newCostMode)) return 'Choose a valid below-cost protection mode';
  if (role !== 'owner' && oldCostMode !== newCostMode) return 'Only the owner/admin can change below-cost protection';
  return '';
}
function findById(rows, id) { return (Array.isArray(rows) ? rows : []).find(row => row?.id === id); }
function validateCostCorrections(previous = {}, next = {}, user = {}) {
  const oldRows = Array.isArray(previous.costCorrections) ? previous.costCorrections : [];
  const newRows = Array.isArray(next.costCorrections) ? next.costCorrections : [];
  if (newRows.length < oldRows.length || oldRows.some((row, i) => !same(row, newRows[i]))) return 'Cost correction history is append-only and cannot be changed or removed';
  const added = newRows.slice(oldRows.length), authorized = ['owner', 'manager'].includes(user.role);
  if (added.length && !authorized) return 'Only an authorized manager or owner can correct acquisition costs';
  const changes = added.flatMap(correction => correction?.changes || []);
  if (added.length && !same(correctionIsolationSnapshot(previous, changes), correctionIsolationSnapshot(next, changes))) return 'A cost-only correction cannot change stock, sales totals, refunds, payments, customer balances or other business records';
  if (added.length) {
    if (added.length !== 1) return 'Apply one reviewed cost correction at a time';
    const oldAudit = Array.isArray(previous.audit) ? previous.audit : [], newAudit = Array.isArray(next.audit) ? next.audit : [], row = newAudit[0], correction = added[0];
    const expectedLength = Math.min(oldAudit.length + 1, 2000);
    if (newAudit.length !== expectedLength || !same(newAudit.slice(1), oldAudit.slice(0, 1999)) || !row || row.action !== 'cost correction' || row.user !== correction.user || row.at !== correction.at || !String(row.detail || '').includes(String(correction.targetLabel || '')) || !String(row.detail || '').includes(String(correction.reason || ''))) return 'Cost correction must append a matching, preserved audit record';
  }
  const listed = new Set();
  const deviceAt = (products, pid, did) => findById(findById(products, pid)?.devs, did);
  const saleAt = (sales, sid, index) => findById(sales, sid)?.items?.[index];
  const returnAt = (returns, rid, index) => findById(returns, rid)?.items?.[index];
  for (const correction of added) {
    if (!correction || typeof correction.id !== 'string' || !correction.id || !String(correction.reason || '').trim() || correction.userId !== user.id || correction.user !== user.name || correction.role !== user.role || !Number.isFinite(Date.parse(correction.at || '')) || !Number.isFinite(Number(correction.correctedCost)) || Number(correction.correctedCost) < 0 || !Array.isArray(correction.changes) || !correction.changes.length) return 'Cost correction requires an authorized administrator, verified cost, timestamp and reason';
    if (newRows.filter(x => x?.id === correction.id).length !== 1) return 'Duplicate cost correction ID';
    const types = { device: 0, sale: 0, return: 0, 'product-average': 0 };
    for (const change of correction.changes) {
      if (!change || !Object.prototype.hasOwnProperty.call(types, change.type) || !Number.isFinite(Number(change.value)) || Number(change.value) < 0 || !near(change.value, correction.correctedCost)) return 'Cost correction contains an invalid target';
      let before, after, key;
      if (change.type === 'device') {
        before = deviceAt(previous.products, change.productId, change.deviceId)?.cost;
        after = deviceAt(next.products, change.productId, change.deviceId)?.cost;
        key = `device:${change.productId}:${change.deviceId}`;
      } else if (change.type === 'sale') {
        before = saleAt(previous.sales, change.saleId, change.itemIndex)?.cost;
        after = saleAt(next.sales, change.saleId, change.itemIndex)?.cost;
        key = `sale:${change.saleId}:${change.itemIndex}`;
      } else if (change.type === 'return') {
        before = returnAt(previous.returns, change.returnId, change.itemIndex)?.cost;
        after = returnAt(next.returns, change.returnId, change.itemIndex)?.cost;
        key = `return:${change.returnId}:${change.itemIndex}`;
      } else {
        const oldProduct = findById(previous.products, change.productId), newProduct = findById(next.products, change.productId);
        before = oldProduct?.averageCost ?? oldProduct?.cost;
        after = newProduct?.averageCost;
        key = `product-average:${change.productId}`;
        const oldHistory = Array.isArray(oldProduct?.averageCostHistory) ? oldProduct.averageCostHistory : [], newHistory = Array.isArray(newProduct?.averageCostHistory) ? newProduct.averageCostHistory : [], history = newHistory.at(-1);
        const verification = newProduct?.costVerification, verificationKind = Number(change.value) === 0 ? 'zero-cost-confirmation' : 'verified-average-cost';
        if (!oldProduct || oldProduct.tracked || newProduct?.tracked || newHistory.length !== oldHistory.length + 1 || oldHistory.some((entry, i) => !same(entry, newHistory[i])) || history?.correctionId !== correction.id || !same(history.previous, change.previous) || !near(history.value, change.value) || history.reason !== correction.reason || history.user !== correction.user || history.at !== correction.at || !near(newProduct?.cost, change.value) || !same(newProduct?.defaultCost ?? oldProduct.defaultCost ?? oldProduct.cost, oldProduct.defaultCost ?? oldProduct.cost) || !same(newProduct?.lastPurchaseCost, oldProduct.lastPurchaseCost) || verification?.kind !== verificationKind || !near(verification.value, change.value) || verification.user !== correction.user || verification.at !== correction.at || verification.reason !== correction.reason) return 'Average-cost correction history or protected product values are invalid';
      }
      if (!same(before, change.previous) || !near(after, change.value)) return 'A cost correction target changed after it was reviewed';
      if (change.type === 'device') {
        const oldDevice = deviceAt(previous.products, change.productId, change.deviceId), newDevice = deviceAt(next.products, change.productId, change.deviceId);
        const oldHistory = Array.isArray(oldDevice?.costHistory) ? oldDevice.costHistory : [], newHistory = Array.isArray(newDevice?.costHistory) ? newDevice.costHistory : [];
        const history = newHistory.at(-1);
        const verification = newDevice.costVerification, verificationKind = Number(change.value) === 0 ? 'zero-cost-confirmation' : 'verified-device-cost';
        if (newHistory.length !== oldHistory.length + 1 || oldHistory.some((entry, i) => !same(entry, newHistory[i])) || history?.correctionId !== correction.id || !same(history.previous, change.previous) || !near(history.value, change.value) || history.reason !== correction.reason || history.user !== correction.user || history.at !== correction.at || verification?.kind !== verificationKind || !near(verification.value, change.value) || verification.user !== correction.user || verification.at !== correction.at || verification.reason !== correction.reason) return 'Serial correction history is incomplete or was altered';
        if (!same(newDevice.originalCost, oldDevice.originalCost ?? before)) return 'Original serial acquisition cost must be preserved';
      } else if (change.type === 'sale' || change.type === 'return') {
        const oldItem = change.type === 'sale' ? saleAt(previous.sales, change.saleId, change.itemIndex) : returnAt(previous.returns, change.returnId, change.itemIndex);
        const newItem = change.type === 'sale' ? saleAt(next.sales, change.saleId, change.itemIndex) : returnAt(next.returns, change.returnId, change.itemIndex);
        if (newItem?.costCorrectionId !== correction.id || !same(newItem.originalCost, oldItem.originalCost ?? before)) return 'Original transaction cost and correction reference must be preserved';
      }
      if (listed.has(key)) return 'Duplicate cost correction target';
      listed.add(key); types[change.type]++;
    }
    if ((correction.kind === 'device' && types.device !== 1) || (correction.kind === 'sale' && types.sale !== 1) || (correction.kind === 'average-cost' && types['product-average'] !== 1) || !['device', 'sale', 'average-cost'].includes(correction.kind)) return 'Cost correction does not match its reviewed record';
    if (correction.kind === 'device') {
      const deviceChange = correction.changes.find(x => x.type === 'device'), device = deviceAt(previous.products, deviceChange.productId, deviceChange.deviceId);
      if (!device || !findById(previous.products, deviceChange.productId)?.tracked || !same(correction.previousCost, deviceChange.previous) || !near(correction.correctedCost, deviceChange.value)) return 'Serial correction does not match the verified device cost';
      for (const change of correction.changes) {
        if (change.type === 'sale') { const item = saleAt(previous.sales, change.saleId, change.itemIndex); if (item?.pid !== deviceChange.productId || item?.dev !== deviceChange.deviceId) return 'Serial correction contains an unrelated sale line'; }
        if (change.type === 'return') { const item = returnAt(previous.returns, change.returnId, change.itemIndex); if (item?.pid !== deviceChange.productId || item?.dev !== deviceChange.deviceId) return 'Serial correction contains an unrelated return line'; }
      }
      for (const sale of previous.sales || []) for (let i = 0; i < (sale.items || []).length; i++) if (sale.items[i].pid === deviceChange.productId && sale.items[i].dev === deviceChange.deviceId) {
        if (!correction.changes.some(x => x.type === 'sale' && x.saleId === sale.id && x.itemIndex === i)) return 'All linked sale snapshots must be corrected with the serial device';
      }
      for (const ret of previous.returns || []) for (let i = 0; i < (ret.items || []).length; i++) if (ret.items[i].pid === deviceChange.productId && ret.items[i].dev === deviceChange.deviceId) {
        if (!correction.changes.some(x => x.type === 'return' && x.returnId === ret.id && x.itemIndex === i)) return 'All linked return snapshots must be corrected with the serial device';
      }
    } else if (correction.kind === 'sale') {
      const saleChange = correction.changes.find(x => x.type === 'sale');
      const sale = findById(previous.sales, saleChange?.saleId), saleItem = saleAt(previous.sales, saleChange?.saleId, saleChange?.itemIndex), product = findById(previous.products, saleItem?.pid);
      if (!sale || !saleItem || saleItem.dev || product?.tracked || types.device || !same(correction.previousCost, saleChange.previous) || !near(correction.correctedCost, saleChange.value)) return 'Sale correction does not match a non-serialized verified cost';
      const returnItemLinks = item => {
        const index = item?.n === undefined || item?.n === null || item?.n === '' ? NaN : Number(item.n);
        if (Number.isInteger(index)) return index === saleChange.itemIndex;
        return sale.items.filter(line => line.pid === saleItem.pid && !line.dev).length === 1 && item?.pid === saleItem.pid;
      };
      for (const change of correction.changes) if (change.type === 'return') {
        const ret = findById(previous.returns, change.returnId), item = returnAt(previous.returns, change.returnId, change.itemIndex), index = item?.n === undefined || item?.n === null || item?.n === '' ? NaN : Number(item.n), linked = ret && (ret.saleId === sale.id || (!ret.saleId && ret.saleNo === sale.no));
        if (!linked || item?.pid !== saleItem.pid || !returnItemLinks(item)) return 'Sale correction contains an unrelated return line';
      }
      for (const ret of previous.returns || []) for (let i = 0; i < (ret.items || []).length; i++) if ((ret.saleId === saleChange.saleId || (!ret.saleId && ret.saleNo === sale.no)) && ret.items[i].pid === saleItem.pid && returnItemLinks(ret.items[i])) {
        if (!correction.changes.some(x => x.type === 'return' && x.returnId === ret.id && x.itemIndex === i)) return 'Linked return snapshots must be corrected with the sale item';
      }
    } else {
      const change = correction.changes[0], product = findById(previous.products, change.productId);
      if (!product || product.tracked || types.device || types.sale || types.return || !same(correction.previousCost, change.previous) || !near(correction.correctedCost, change.value)) return 'Average-cost correction does not match the reviewed product';
    }
  }
  // Existing device and historical snapshots can only change through the
  // append-only correction ledger. New devices, purchases and new sales remain
  // valid normal writes.
  for (const p of previous.products || []) for (const d of p.devs || []) {
    const after = deviceAt(next.products, p.id, d.id);
    if (after && !same(d.cost, after.cost) && !listed.has(`device:${p.id}:${d.id}`)) return 'Existing serial acquisition costs require a verified cost correction';
    if (after && !same(d.costVerification, after.costVerification) && !listed.has(`device:${p.id}:${d.id}`)) return 'Serial zero-cost verification requires a cost correction record';
  }
  for (const s of previous.sales || []) {
    const afterSale = findById(next.sales, s.id); if (!afterSale) continue;
    for (let i = 0; i < (s.items || []).length; i++) {
      const before = s.items[i], after = afterSale.items?.[i];
      if (after && before.pid === after.pid && (before.dev || '') === (after.dev || '') && !same(before.cost, after.cost) && !listed.has(`sale:${s.id}:${i}`)) return 'Completed sale costs require a verified cost correction';
    }
  }
  for (const r of previous.returns || []) {
    const afterReturn = findById(next.returns, r.id); if (!afterReturn) continue;
    for (let i = 0; i < (r.items || []).length; i++) if (afterReturn.items?.[i] && !same(r.items[i].cost, afterReturn.items[i].cost) && !listed.has(`return:${r.id}:${i}`)) return 'Return cost snapshots require a verified cost correction';
  }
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
      const rawPrevious = current.data || {};
      const previous = POS_COSTING.migrateData(JSON.parse(JSON.stringify(rawPrevious))).data;
      hydrateCostingFields(previous, clean);
      // Validate every new sale against persisted inventory and every return
      // against its original sale snapshot; never accept a browser-picked cost.
      const correctionError = validateCostCorrections(previous,clean,user);
      if (correctionError) return json(res,403,{error:correctionError,code:'COST_CORRECTION_FORBIDDEN'});
      const returnError = validateNewReturns(previous, clean);
      if (returnError) return json(res,400,{error:returnError,code:'RETURN_VALIDATION'});
      const costEntryError = validateCostEntries(previous, clean, user);
      if (costEntryError) return json(res,400,{error:costEntryError,code:'COST_ENTRY_INVALID'});
      const costingError = validateCostingTransitions(previous, clean);
      if (costingError) return json(res,400,{error:costingError,code:'INVENTORY_COST_TRANSITION'});
      const saleError = validateChangedSales(previous,clean,user);
      if (saleError) return json(res,400,{error:saleError,code:'SALE_VALIDATION'});
      const purchaseError = validatePurchaseVoids(previous,clean,user.role);
      if (purchaseError) return json(res,403,{error:purchaseError,code:'PURCHASE_VOID_FORBIDDEN'});
      const pricingError = validateProtectedPricing(previous,clean,user.role);
      if (pricingError) return json(res,403,{error:pricingError,code:'PRICING_CHANGE_FORBIDDEN'});
      const oldCostCorrections = Array.isArray(previous.costCorrections) ? previous.costCorrections : [];
      const newCostCorrections = Array.isArray(clean.costCorrections) ? clean.costCorrections : [];
      for (const correction of newCostCorrections.slice(oldCostCorrections.length)) {
        // Keep a tenant-scoped immutable snapshot before the atomic revision
        // update. If this backup cannot be read back exactly, stop the change.
        const backupId = `${tid}:${correction.id}`;
        const backups = database.collection('pos_cost_correction_backups');
        await backups.updateOne({_id:backupId},{$setOnInsert:{tenantId:tid,correctionId:correction.id,createdAt:new Date(),data:rawPrevious}},{upsert:true});
        const verified = await backups.findOne({_id:backupId},{projection:{_id:1,tenantId:1,correctionId:1,data:1}});
        if (!verified || verified.tenantId !== tid || verified.correctionId !== correction.id || !same(verified.data,rawPrevious)) return json(res,500,{error:'Correction backup could not be verified. No cost correction was applied.',code:'COST_CORRECTION_BACKUP_FAILED'});
      }
      const changes = snapshotUpdate(rawPrevious, clean), now = new Date();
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
module.exports.validateChangedSales = validateChangedSales;
module.exports.validateCostCorrections = validateCostCorrections;
module.exports.validateNewReturns = validateNewReturns;
module.exports.validateCostEntries = validateCostEntries;
module.exports.validateCostingTransitions = validateCostingTransitions;
module.exports.hydrateCostingFields = hydrateCostingFields;
