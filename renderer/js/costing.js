'use strict';

/* Shared, deterministic inventory-cost calculations for the renderer and API. */
const POS_COSTING = (() => {
  const money = value => Math.round((Number(value) + Number.EPSILON) * 100) / 100;
  const unitCost = value => Math.round((Number(value) + Number.EPSILON) * 1e8) / 1e8;
  const costState = value => {
    if (value === undefined || value === null || value === '') return 'missing';
    const amount = Number(value);
    if (!Number.isFinite(amount)) return 'invalid';
    if (amount < 0) return 'negative';
    return amount === 0 ? 'zero' : 'valid';
  };
  const validAmount = value => ['valid', 'zero'].includes(costState(value));

  function movingAverage({ quantity = 0, averageCost = 0, receivedQuantity, receivedUnitCost, receivedValue }) {
    const priorQty = Number(quantity), incomingQty = Number(receivedQuantity), priorCost = Number(averageCost);
    const incomingTotal = receivedValue === undefined ? Number(receivedUnitCost) * incomingQty : Number(receivedValue);
    if (![priorQty, incomingQty, priorCost, incomingTotal].every(Number.isFinite) || priorQty < 0 || incomingQty <= 0 || priorCost < 0 || incomingTotal < 0) return NaN;
    if (priorQty <= 0) return unitCost(incomingTotal / incomingQty);
    return unitCost((money(priorQty * priorCost) + money(incomingTotal)) / (priorQty + incomingQty));
  }

  function reverseReceipt({ quantity = 0, averageCost = 0, removedQuantity, removedValue, emptyCost = 0 }) {
    const priorQty = Number(quantity), removeQty = Number(removedQuantity), priorCost = Number(averageCost), value = Number(removedValue);
    if (![priorQty, removeQty, priorCost, value, Number(emptyCost)].every(Number.isFinite) || priorQty < 0 || removeQty <= 0 || removeQty > priorQty + 1e-9 || priorCost < 0 || value < 0) return null;
    const remainingQty = Math.max(0, priorQty - removeQty);
    if (remainingQty <= 1e-9) return { quantity: 0, averageCost: unitCost(emptyCost), inventoryValue: 0 };
    const remainingValue = money(priorQty * priorCost) - money(value);
    if (remainingValue < -0.005) return null;
    return { quantity: remainingQty, averageCost: unitCost(Math.max(0, remainingValue) / remainingQty), inventoryValue: money(Math.max(0, remainingValue)) };
  }

  function allocateLandedCosts(lines, freight = 0, discount = 0) {
    if (!Array.isArray(lines) || !lines.length) return [];
    const extra = money(Number(freight) - Number(discount));
    if (!Number.isFinite(extra)) return [];
    const lineValues = lines.map(line => Number(line.qty) * Number(line.cost));
    if (lineValues.some((value, index) => !Number.isFinite(value) || value < 0 || !Number.isFinite(Number(lines[index].qty)) || Number(lines[index].qty) <= 0)) return [];
    const base = lineValues.reduce((sum, value) => sum + value, 0), amounts = [];
    let assigned = 0;
    lineValues.forEach((value, index) => {
      const allocation = index === lineValues.length - 1
        ? money(extra - assigned)
        : money(base > 0 ? extra * value / base : extra / lineValues.length);
      amounts.push(money(value + allocation));
      assigned = money(assigned + allocation);
    });
    if (amounts.some(value => value < -0.005)) return [];
    return lines.map((line, index) => ({
      landedTotal: amounts[index],
      landedUnitCost: unitCost(amounts[index] / Number(line.qty)),
      allocatedLandedCost: money(amounts[index] - money(lineValues[index]))
    }));
  }

  function inventoryValue(quantity, averageCost) {
    const qty = Number(quantity), cost = Number(averageCost);
    return Number.isFinite(qty) && qty >= 0 && Number.isFinite(cost) && cost >= 0 ? money(qty * cost) : null;
  }

  function saleLineNet(item) { return Math.max(0, Number(item?.qty || 0) * Number(item?.price || 0) - Number(item?.disc || 0)); }
  function billDiscountShares(items, billDiscount = 0) {
    const lines = (items || []).map(saleLineNet), basis = lines.reduce((sum, value) => sum + value, 0), discount = money(Math.max(0, Number(billDiscount) || 0));
    let assigned = 0;
    return lines.map((value, index) => {
      const share = index === lines.length - 1 ? money(discount - assigned) : money(basis > 0 ? discount * value / basis : 0);
      assigned = money(assigned + share);
      return share;
    });
  }
  function saleCostImpact(items, billDiscount = 0) {
    const shares = billDiscountShares(items, billDiscount);
    return (items || []).map((item, index) => {
      const qty = Number(item?.qty || 0), cost = Number(item?.cost), net = money(Math.max(0, saleLineNet(item) - shares[index]));
      const costStateValue = costState(item?.cost), cogs = validAmount(item?.cost) && Number.isFinite(qty) ? money(qty * cost) : null;
      return { net, cogs, loss: cogs === null ? null : money(Math.max(0, cogs - net)), costState: costStateValue };
    });
  }

  function abnormalVariance(before, after, thresholdPct = 30) {
    const oldCost = Number(before), newCost = Number(after), threshold = Number(thresholdPct);
    if (!validAmount(oldCost) || !validAmount(newCost) || oldCost === 0 || !Number.isFinite(threshold) || threshold < 0) return false;
    return Math.abs(newCost - oldCost) / oldCost * 100 >= threshold;
  }

  function migrateProduct(product, purchases = []) {
    if (!product || typeof product !== 'object') return product;
    product.costMethod = product.tracked ? 'specific-identification' : 'moving-weighted-average';
    const valid = value => validAmount(value);
    const inventoryDevices = (Array.isArray(product.devs) ? product.devs : []).filter(device => device.status === 'in');
    if (!Object.prototype.hasOwnProperty.call(product, 'defaultCost')) product.defaultCost = product.cost ?? null;
    if (!Object.prototype.hasOwnProperty.call(product, 'averageCost')) {
      if (!product.tracked) product.averageCost = product.cost ?? null;
      else if (inventoryDevices.length && inventoryDevices.every(device => valid(device.cost))) {
        product.averageCost = unitCost(inventoryDevices.reduce((sum, device) => sum + Number(device.cost), 0) / inventoryDevices.length);
      } else product.averageCost = inventoryDevices.length ? null : product.defaultCost;
    }
    if (!Object.prototype.hasOwnProperty.call(product, 'lastPurchaseCost')) {
      const latestLine = (Array.isArray(purchases) ? purchases : [])
        .filter(purchase => !(purchase.status === 'void' || purchase.void))
        .slice().reverse().flatMap(purchase => (purchase.lines || []).filter(line => line.pid === product.id).map(line => ({ purchase, line })))
        .find(row => valid(row.line.landedCost ?? row.line.cost));
      product.lastPurchaseCost = product.lastCost ?? latestLine?.line.landedCost ?? latestLine?.line.cost ?? null;
    }
    return product;
  }

  function migrateData(data) {
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { data, changed: false };
    const rawVersion = Number(data.v || 0), version = Number.isFinite(rawVersion) ? rawVersion : 0;
    if (version > 2) return { data, changed: false };
    let changed = version < 2;
    for (const product of (Array.isArray(data.products) ? data.products : [])) {
      const before = JSON.stringify(product);
      migrateProduct(product, data.purchases || []);
      if (before !== JSON.stringify(product)) changed = true;
    }
    if (version < 2) data.v = 2;
    return { data, changed };
  }

  return Object.freeze({ money, unitCost, costState, validAmount, movingAverage, reverseReceipt, allocateLandedCosts, inventoryValue, saleLineNet, billDiscountShares, saleCostImpact, abnormalVariance, migrateProduct, migrateData });
})();

if (typeof window !== 'undefined') window.POS_COSTING = POS_COSTING;
if (typeof module !== 'undefined' && module.exports) module.exports = POS_COSTING;
