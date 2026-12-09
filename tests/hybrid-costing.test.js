'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const costing = require('../renderer/js/costing');
const {
  validateChangedSales,
  validateCostCorrections,
  validateCostEntries,
  validateCostingTransitions,
  hydrateCostingFields
} = require('../api/data');

const manager = { id: 'm1', name: 'Owner', role: 'owner' };
const product = (extra = {}) => ({ id: 'p1', name: 'Rice', tracked: false, stock: 10, cost: 100, defaultCost: 120, averageCost: 100, lastPurchaseCost: 100, price: 150, wholesale: 0, minPrice: 0, devs: [], ...extra });

test('legacy migration adds separate values without rewriting saved transaction costs', () => {
  const data = { v: 1, products: [product({ defaultCost: undefined, averageCost: undefined, lastPurchaseCost: undefined })], purchases: [{ id: 'pur1', no: 'PUR-1', lines: [{ pid: 'p1', qty: 2, cost: 80, landedCost: 90 }] }], sales: [{ items: [{ cost: 77 }] }] };
  delete data.products[0].defaultCost; delete data.products[0].averageCost; delete data.products[0].lastPurchaseCost;
  const first = costing.migrateData(data);
  assert.equal(first.changed, true);
  assert.equal(data.v, 2);
  assert.equal(data.products[0].averageCost, 100);
  assert.equal(data.products[0].defaultCost, 100);
  assert.equal(data.products[0].lastPurchaseCost, 90);
  assert.equal(data.sales[0].items[0].cost, 77);
  assert.equal(costing.migrateData(data).changed, false);
});

test('tracked migration rolls up in-stock serial acquisition costs without using the product default', () => {
  const data = { v: 1, products: [{ id: 'phone', tracked: true, cost: 2450, stock: 2, devs: [{ id: 'a', status: 'in', cost: 7900 }, { id: 'b', status: 'in', cost: 2450 }, { id: 'c', status: 'sold', cost: 9000 }] }] };
  costing.migrateData(data);
  assert.equal(data.products[0].defaultCost, 2450);
  assert.equal(data.products[0].averageCost, 5175);
  assert.equal(data.products[0].devs[0].cost, 7900);
});

test('migration leaves data written by a newer schema untouched', () => {
  const data = { v: 3, products: [{ id: 'p1', tracked: false, cost: 99 }] };
  const before = structuredClone(data);
  assert.equal(costing.migrateData(data).changed, false);
  assert.deepEqual(data, before);
});

test('API hydration keeps old clients compatible while preserving separate default and average costs', () => {
  const previous = { products: [product({ cost: 100, defaultCost: 120, averageCost: 100 })], purchases: [], costCorrections: [] };
  const legacyEdit = structuredClone(previous); legacyEdit.products[0].cost = 140;
  hydrateCostingFields(previous, legacyEdit);
  assert.equal(legacyEdit.products[0].defaultCost, 140);
  assert.equal(legacyEdit.products[0].averageCost, 100);
  assert.equal(legacyEdit.products[0].cost, 100);

  const oldPurchase = structuredClone(previous);
  oldPurchase.products[0].cost = 150; oldPurchase.products[0].stock = 20;
  oldPurchase.purchases = [{ id: 'pur-old-client', no: 'PUR-OLD', lines: [{ pid: 'p1', qty: 10, cost: 200, landedCost: 200 }] }];
  hydrateCostingFields(previous, oldPurchase);
  assert.equal(oldPurchase.products[0].defaultCost, 120);
  assert.equal(oldPurchase.products[0].averageCost, 150);
  assert.equal(oldPurchase.products[0].lastPurchaseCost, 200);
  assert.equal(oldPurchase.products[0].cost, 150);
});

test('moving average applies allocated freight and discounts to inventory value', () => {
  const allocation = costing.allocateLandedCosts([{ qty: 10, cost: 100 }, { qty: 2, cost: 250 }], 120, 20);
  assert.deepEqual(allocation.map(row => row.landedTotal), [1066.67, 533.33]);
  assert.equal(costing.movingAverage({ quantity: 10, averageCost: 80, receivedQuantity: 10, receivedValue: allocation[0].landedTotal }), 93.3335);
  assert.equal(costing.movingAverage({ quantity: 0, averageCost: 0, receivedQuantity: 4, receivedUnitCost: 12.5 }), 12.5);
  assert.equal(Number.isNaN(costing.movingAverage({ quantity: 1, averageCost: 20, receivedQuantity: 0, receivedUnitCost: 5 })), true);
});

test('reversing a purchase removes its recorded landed value and refuses negative value', () => {
  assert.deepEqual(costing.reverseReceipt({ quantity: 20, averageCost: 150, removedQuantity: 10, removedValue: 2000, emptyCost: 120 }), { quantity: 10, averageCost: 100, inventoryValue: 1000 });
  assert.equal(costing.reverseReceipt({ quantity: 5, averageCost: 100, removedQuantity: 2, removedValue: 600 }), null);
});

test('cloud sales use the moving average and reject a client-submitted default cost', () => {
  const previous = { settings: { belowCostMode: 'block', maxDiscountPct: 100 }, products: [product({ cost: 120, averageCost: 100 })], customers: [], sales: [] };
  const next = structuredClone(previous);
  next.products[0].stock = 9;
  next.sales = [{ id: 's1', no: 'INV-1', day: '2026-12-09', at: '2026-12-09T10:00:00Z', status: 'done', customerId: '', items: [{ pid: 'p1', name: 'Rice', qty: 1, price: 150, disc: 0, cost: 100 }], itemsGross: 150, lineDisc: 0, billDisc: 0, itemsNet: 150, chargeLines: [], tax: 0, total: 150 }];
  assert.equal(validateChangedSales(previous, next, manager), '');
  next.sales[0].items[0].cost = 120;
  assert.match(validateChangedSales(previous, next, manager), /does not match the current inventory record/);
});

test('sales can reduce quantity but cannot silently rewrite the remaining moving average', () => {
  const previous = { products: [product()], purchases: [], returns: [], sales: [], moves: [], costCorrections: [] };
  const next = structuredClone(previous);
  next.products[0].stock = 9; next.products[0].averageCost = 250; next.products[0].cost = 250;
  next.sales.push({ id: 'sale1', no: 'INV-1', at: '2026-12-09T10:00:00Z', status: 'done', items: [{ pid: 'p1', qty: 1, cost: 100 }] });
  assert.match(validateCostingTransitions(previous, next), /moving-average cost does not match/);
  next.products[0].averageCost = 100; next.products[0].cost = 100;
  assert.equal(validateCostingTransitions(previous, next), '');
});

test('purchase snapshots validate landed cost, abnormal review and computed average transition', () => {
  const previous = { v: 2, products: [product()], purchases: [], returns: [], sales: [], moves: [], costCorrections: [] };
  const next = structuredClone(previous);
  next.products[0].stock = 20; next.products[0].averageCost = 150; next.products[0].cost = 150; next.products[0].lastPurchaseCost = 200;
  next.purchases.push({ id: 'pur2', no: 'PUR-2', at: '2026-12-09T10:00:00Z', day: '2026-12-09', supplier: 'supplier-1', freight: 0, discount: 0, total: 2000, paid: 0, lines: [{ pid: 'p1', name: 'Rice', qty: 10, cost: 200, landedCost: 200, landedTotal: 2000, averageCostBefore: 100, averageCostAfter: 150, stockBefore: 10, stockAfter: 20 }] });
  assert.match(validateCostEntries(previous, next, manager), /authorized manager or owner/);
  next.purchases[0].costReview = { at: '2026-12-09T10:00:00Z', user: manager.name, userId: manager.id, role: manager.role, reason: 'Supplier invoice INV-X confirmed', varianceCount: 1, zeroCount: 0 };
  assert.equal(validateCostEntries(previous, next, manager), '');
  assert.equal(validateCostingTransitions(previous, next), '');
  next.products[0].averageCost = 149;
  assert.match(validateCostingTransitions(previous, next), /moving-average cost does not match/);
});

test('restocked returns and found-stock adjustments recalculate moving average', () => {
  const previous = { products: [product()], purchases: [], returns: [], sales: [], moves: [], costCorrections: [] };
  const returned = structuredClone(previous);
  returned.products[0].stock = 11; returned.products[0].averageCost = 95.45454545; returned.products[0].cost = returned.products[0].averageCost;
  returned.returns = [{ id: 'r1', no: 'RET-1', at: '2026-12-09T10:00:00Z', items: [{ pid: 'p1', qty: 1, cost: 50, restock: true }] }];
  assert.equal(validateCostingTransitions(previous, returned), '');
  const adjusted = structuredClone(previous);
  adjusted.products[0].stock = 11; adjusted.products[0].averageCost = 109.09090909; adjusted.products[0].cost = adjusted.products[0].averageCost;
  adjusted.moves = [{ id: 'm1', pid: 'p1', qty: 1, type: 'adjust:Found', at: '2026-12-09T10:00:00Z', unitCost: 200 }];
  assert.equal(validateCostingTransitions(previous, adjusted), '');
});

test('purchase voids reverse their saved landed receipt cost and stock quantity', () => {
  const previous = {
    products: [product({ stock: 20, averageCost: 150, cost: 150 })],
    purchases: [{ id: 'pur1', no: 'PUR-1', at: '2026-12-01T10:00:00Z', lines: [{ pid: 'p1', qty: 10, cost: 200, landedCost: 200, landedTotal: 2000 }] }],
    returns: [], sales: [], moves: [], costCorrections: []
  };
  const next = structuredClone(previous);
  next.products[0].stock = 10; next.products[0].averageCost = 100; next.products[0].cost = 100;
  next.products[0].lastPurchaseCost = null;
  next.purchases[0].status = 'void'; next.purchases[0].voidAt = '2026-12-09T10:00:00Z';
  assert.equal(validateCostingTransitions(previous, next), '');
  next.products[0].averageCost = 101; next.products[0].cost = 101;
  assert.match(validateCostingTransitions(previous, next), /moving-average cost does not match/);
});

test('sales voids restore stock at the preserved sale cost snapshot', () => {
  const previous = {
    products: [product({ stock: 9, averageCost: 100, cost: 100 })], purchases: [], returns: [], moves: [], costCorrections: [],
    sales: [{ id: 's1', no: 'INV-1', at: '2026-12-01T10:00:00Z', status: 'done', items: [{ pid: 'p1', qty: 1, cost: 80 }] }]
  };
  const next = structuredClone(previous);
  next.products[0].stock = 10; next.products[0].averageCost = 98; next.products[0].cost = 98;
  next.sales[0].status = 'void'; next.sales[0].voidAt = '2026-12-09T10:00:00Z';
  assert.equal(validateCostingTransitions(previous, next), '');
  next.products[0].averageCost = 100;
  assert.match(validateCostingTransitions(previous, next), /moving-average cost does not match/);
});

test('unchanged serialized records with legacy count mismatches do not block unrelated saves', () => {
  const previous = {
    products: [{ id: 'phone', name: 'Phone', tracked: true, stock: 2, cost: 100, defaultCost: 100, averageCost: 100, price: 200, devs: [{ id: 'd1', status: 'in', cost: 100 }] }],
    purchases: [], returns: [], sales: [], moves: [], costCorrections: []
  };
  const next = structuredClone(previous); next.products[0].price = 210;
  assert.equal(validateCostingTransitions(previous, next), '');
  next.products[0].stock = 3;
  assert.match(validateCostingTransitions(previous, next), /serialized stock count/);
});

test('verified average-cost correction is append-only, audited and cannot alter default or latest purchase cost', () => {
  const previous = { products: [product()], purchases: [], returns: [], sales: [], moves: [], costCorrections: [], audit: [] };
  const next = structuredClone(previous), at = '2026-12-09T10:00:00.000Z';
  next.products[0].averageCost = 110; next.products[0].cost = 110;
  next.products[0].costVerification = { kind: 'verified-average-cost', value: 110, at, user: manager.name, reason: 'Verified ledger reconciliation' };
  next.products[0].averageCostHistory = [{ correctionId: 'c1', at, user: manager.name, previous: 100, value: 110, reason: 'Verified ledger reconciliation' }];
  next.costCorrections.push({ id: 'c1', at, user: manager.name, userId: manager.id, role: manager.role, reason: 'Verified ledger reconciliation', kind: 'average-cost', targetLabel: 'Rice · moving average', previousCost: 100, correctedCost: 110, changes: [{ type: 'product-average', productId: 'p1', previous: 100, value: 110 }] });
  next.audit = [{ at, user: manager.name, action: 'cost correction', detail: 'Rice · moving average 100 → 110; Verified ledger reconciliation' }];
  assert.equal(validateCostCorrections(previous, next, manager), '');
  assert.equal(validateCostingTransitions(previous, next), '');
  const unauthorized = validateCostCorrections(previous, next, { ...manager, role: 'cashier' });
  assert.match(unauthorized, /authorized manager or owner/);
  const tampered = structuredClone(next); tampered.products[0].lastPurchaseCost = 250;
  assert.match(validateCostCorrections(previous, tampered, manager), /cannot change stock, sales totals/);
});

test('Rs 7,900 serial cost remains specific to that device and correction preserves reported arithmetic', () => {
  const costs = costing.saleCostImpact([{ qty: 1, price: 3000, disc: 0, cost: 2450 }, { qty: 1, price: 5900, disc: 0, cost: 5500 }]);
  const netSales = costs.reduce((sum, line) => sum + line.net, 0), cogs = costs.reduce((sum, line) => sum + line.cogs, 0);
  assert.equal(netSales, 8900);
  assert.equal(cogs, 7950);
  assert.equal(netSales - cogs, 950);
  assert.equal(costing.saleCostImpact([{ qty: 1, price: 3000, cost: 7900 }])[0].loss, 4900);
});

test('zero-cost serial opening stock requires an administrator verification record', () => {
  const previous = { products: [{ id: 'phone', name: 'Phone', tracked: true, stock: 0, cost: 100, defaultCost: 100, averageCost: 100, price: 200, devs: [] }], purchases: [], moves: [] };
  const next = structuredClone(previous), at = '2026-12-09T10:00:00.000Z';
  next.products[0].stock = 1;
  next.products[0].devs.push({ id: 'd1', imei: 'SN-1', status: 'in', cost: 0, costVerification: { kind: 'zero-cost-confirmation', value: 0, at, user: manager.name, reason: 'Supplier invoice confirms complimentary device' } });
  next.moves.push({ id: 'm1', pid: 'phone', qty: 1, type: 'opening', unitCost: 0, costReview: { at, user: manager.name, userId: manager.id, role: manager.role, reason: 'Supplier invoice confirms complimentary device', deviceImeis: ['SN-1'] } });
  assert.equal(validateCostEntries(previous, next, manager), '');
  delete next.moves[0].costReview;
  assert.match(validateCostEntries(previous, next, manager), /zero acquisition cost requires/);
});

test('abnormal or zero adjustment costs require a manager reason and save review metadata', () => {
  const previous = { products: [product()], purchases: [], moves: [] };
  const next = structuredClone(previous), at = '2026-12-09T10:00:00.000Z';
  next.moves.push({ id: 'm1', pid: 'p1', qty: 1, type: 'adjust:Found', unitCost: 200, costReview: { at, user: manager.name, userId: manager.id, role: manager.role, reason: 'Count sheet and supplier invoice verified' } });
  assert.equal(validateCostEntries(previous, next, manager), '');
  delete next.moves[0].costReview;
  assert.match(validateCostEntries(previous, next, manager), /authorized manager or owner must verify/);
});

test('stock loss adjustments preserve a verified average-cost snapshot for financial reporting', () => {
  const previous = { products: [product()], purchases: [], moves: [] };
  const next = structuredClone(previous);
  next.products[0].stock = 9;
  next.moves.push({ id: 'loss1', pid: 'p1', qty: -1, type: 'adjust:Lost', at: '2026-12-09T10:00:00.000Z', unitCost: 100, value: 100 });
  assert.equal(validateCostEntries(previous, next, manager), '');
  assert.equal(validateCostingTransitions(previous, next), '');

  const tampered = structuredClone(next);
  tampered.moves[0].unitCost = 101; tampered.moves[0].value = 101;
  assert.match(validateCostEntries(previous, tampered, manager), /must use the current moving-average cost/);

  const olderClient = structuredClone(next);
  delete olderClient.moves[0].unitCost; delete olderClient.moves[0].value;
  hydrateCostingFields(previous, olderClient);
  assert.equal(olderClient.moves[0].unitCost, 100);
  assert.equal(olderClient.moves[0].value, 100);
});

test('opening stock is validated against the product acquisition cost and movement value', () => {
  const previous = { products: [], purchases: [], returns: [], sales: [], moves: [], costCorrections: [] };
  const next = { products: [product({ stock: 5, defaultCost: 100 })], purchases: [], returns: [], sales: [], moves: [{ id: 'open1', pid: 'p1', qty: 5, type: 'opening', unitCost: 100, value: 500 }], costCorrections: [] };
  assert.equal(validateCostEntries(previous, next, manager), '');
  assert.equal(validateCostingTransitions(previous, next), '');
  const tampered = structuredClone(next);
  tampered.moves[0].unitCost = 120; tampered.moves[0].value = 600;
  assert.match(validateCostEntries(previous, tampered, manager), /verified default acquisition cost/);
  const missingMovement = structuredClone(next); missingMovement.moves = [];
  assert.match(validateCostingTransitions(previous, missingMovement), /opening stock needs a recorded/);
});
