'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  validateChangedSales,
  validateCostCorrections,
  validateNewReturns,
  validateCostEntries,
  validateCostingTransitions
} = require('../api/data');

const actor = { id: 'manager-1', name: 'Shop Manager', role: 'manager' };
function serialSnapshot(mode = 'block', cost = 7900) {
  return {
    settings: { belowCostMode: mode, maxDiscountPct: 20 },
    products: [{ id: 'decoder', name: 'Dialog Decoder', tracked: true, cost: 2450, price: 3000, minPrice: 0, wholesale: 0, stock: 1, devs: [{ id: 'device-1', imei: 'SN-1', status: 'in', cost }] }],
    customers: [], sales: []
  };
}
function newSale(cost, approval = null, price = 3000) {
  return {
    id: 'sale-1', no: 'INV-000001', day: '2026-12-09', status: 'done', customerId: '',
    items: [{ pid: 'decoder', name: 'Dialog Decoder', qty: 1, price, disc: 0, cost, dev: 'device-1', imei: 'SN-1' }],
    itemsGross: price, lineDisc: 0, billDisc: 0, itemsNet: price, chargeLines: [], tax: 0, total: price,
    ...(approval ? { belowCostApproval: approval } : {})
  };
}

test('serial sale validation uses the selected device acquisition cost, not product master cost', () => {
  const previous = serialSnapshot('block', 7900), next = structuredClone(previous);
  next.products[0].devs[0].status = 'sold'; next.products[0].devs[0].saleId = 'sale-1';
  next.products[0].stock = 0;
  next.sales.push(newSale(7900));
  const error = validateChangedSales(previous, next, actor);
  assert.match(error, /below its minimum of 7900/);
});

test('API rejects a browser-submitted serial cost that differs from inventory', () => {
  const previous = serialSnapshot('approval', 7900), next = structuredClone(previous);
  next.products[0].devs[0].status = 'sold'; next.products[0].devs[0].saleId = 'sale-1';
  next.products[0].stock = 0;
  next.sales.push(newSale(2450));
  assert.match(validateChangedSales(previous, next, actor), /does not match the current inventory record/);
});

test('authorized below-cost sale approval is accepted with an administrator reason', () => {
  const previous = serialSnapshot('approval', 7900), approval = {
    at: '2026-12-09T10:00:00.000Z', user: actor.name, userId: actor.id, role: actor.role,
    mode: 'approval', reason: 'Supplier promotion approved', fingerprint: 'cart-hash'
  };
  const next = structuredClone(previous);
  next.products[0].devs[0].status = 'sold'; next.products[0].devs[0].saleId = 'sale-1';
  next.products[0].stock = 0;
  next.sales.push(newSale(7900, approval));
  assert.equal(validateChangedSales(previous, next, actor), '');
  assert.match(validateChangedSales(previous, next, { ...actor, role: 'cashier' }), /authorized manager or owner must approve/);
});

test('zero is a valid acquisition cost for a serialized device', () => {
  const previous = serialSnapshot('block', 0), next = structuredClone(previous);
  next.products[0].devs[0].status = 'sold'; next.products[0].devs[0].saleId = 'sale-1';
  next.products[0].stock = 0;
  next.sales.push(newSale(0, null, 3000));
  assert.equal(validateChangedSales(previous, next, actor), '');
});

test('a verified serial correction changes the device, linked sale and return snapshots with a reason', () => {
  const previous = serialSnapshot('approval', 7900);
  previous.products[0].devs[0].status = 'in';
  previous.products[0].averageCost = 4200;
  previous.products[0].devs.push({ id: 'device-2', imei: 'SN-2', status: 'in', cost: 500 });
  previous.products[0].stock = 2;
  previous.sales = [{ ...newSale(7900), items: [{ ...newSale(7900).items[0], returned: 1 }] }];
  previous.returns = [{ id: 'return-1', no: 'RET-1', saleId: 'sale-1', saleNo: 'INV-000001', day: '2026-12-09', items: [{ n: 0, pid: 'decoder', name: 'Dialog Decoder', qty: 1, amount: 3000, cost: 7900, dev: 'device-1', imei: 'SN-1', restock: true }] }];
  previous.costCorrections = [];
  const next = structuredClone(previous), at = '2026-12-09T10:00:00.000Z';
  next.products[0].devs[0].originalCost = 7900;
  next.products[0].devs[0].cost = 2450;
  next.products[0].devs[0].costVerification = { kind: 'verified-device-cost', value: 2450, at, user: actor.name, reason: 'Verified supplier invoice' };
  next.products[0].devs[0].costHistory = [{ correctionId: 'correction-1', at, user: actor.name, previous: 7900, value: 2450, reason: 'Verified supplier invoice' }];
  next.products[0].averageCost = 1475;
  next.sales[0].items[0] = { ...next.sales[0].items[0], originalCost: 7900, cost: 2450, costCorrectionId: 'correction-1' };
  next.returns[0].items[0] = { ...next.returns[0].items[0], originalCost: 7900, cost: 2450, costCorrectionId: 'correction-1' };
  next.costCorrections.push({
    id: 'correction-1', at, user: actor.name, userId: actor.id, role: actor.role,
    reason: 'Verified supplier invoice', kind: 'device', targetLabel: 'Dialog Decoder · SN-1',
    previousCost: 7900, correctedCost: 2450, changes: [
      { type: 'device', productId: 'decoder', deviceId: 'device-1', previous: 7900, value: 2450 },
      { type: 'sale', saleId: 'sale-1', itemIndex: 0, previous: 7900, value: 2450 },
      { type: 'return', returnId: 'return-1', itemIndex: 0, previous: 7900, value: 2450 }
    ]
  });
  next.audit = [{ at, user: actor.name, action: 'cost correction', detail: 'device Dialog Decoder · SN-1: Rs 7,900.00 → Rs 2,450.00; Verified supplier invoice' }];
  assert.equal(validateCostCorrections(previous, next, actor), '');
  assert.equal(validateCostingTransitions(previous, next), '');
  const tampered = structuredClone(next); tampered.sales[0].total += 1;
  assert.match(validateCostCorrections(previous, tampered, actor), /cannot change stock, sales totals, refunds, payments/);
  const mixedMutation = structuredClone(next); mixedMutation.expenses = [{ id: 'new-expense', amount: 5 }];
  assert.match(validateCostCorrections(previous, mixedMutation, actor), /cannot change stock, sales totals, refunds, payments/);
  const unrelated = structuredClone(next); unrelated.products[0].devs[1].cost = 900;
  assert.match(validateCostCorrections(previous, unrelated, actor), /cannot change stock, sales totals, refunds, payments/);
  assert.match(validateCostCorrections(previous, next, { ...actor, role: 'cashier' }), /Only an authorized manager or owner/);
});

test('return API validation preserves the cost recorded on the original sale', () => {
  const previous = { sales: [{ id: 'sale-1', no: 'INV-1', status: 'done', itemsNet: 150, tax: 0, total: 150, items: [{ pid: 'p1', dev: null, cost: 120, qty: 1, price: 150, disc: 0, returned: 0 }] }], returns: [] };
  const next = structuredClone(previous);
  next.sales[0].items[0].returned = 1;
  next.returns.push({ id: 'return-1', no: 'RET-1', saleId: 'sale-1', saleNo: 'INV-1', items: [{ n: 0, pid: 'p1', dev: null, qty: 1, amount: 150, cost: 120, restock: true }], refund: 150, tax: 0, method: 'Cash' });
  assert.equal(validateNewReturns(previous, next), '');
  next.returns[0].items[0].cost = 0;
  assert.match(validateNewReturns(previous, next), /recorded acquisition cost does not match/);
  next.returns[0].items[0].cost = 120;
  next.returns[0].refund = 1000;
  assert.match(validateNewReturns(previous, next), /refund total, tax or payment method/);
});

test('new products and purchase entries reject missing or negative acquisition costs but allow zero', () => {
  const previous = { products: [], purchases: [] };
  const next = { products: [{ id: 'p', name: 'Cable', cost: 0, price: 100, devs: [] }], purchases: [] };
  assert.equal(validateCostEntries(previous, next), '');
  next.products[0].cost = -1;
  assert.match(validateCostEntries(previous, next), /default acquisition cost/);
});
