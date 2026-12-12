'use strict';
/* PAGES (part 1): dashboard, POS, sales/returns, products, barcodes, inventory */
const P = {};                       // page renderers: P.name()
const view = h => { $('#view').innerHTML = h; };
const isMgr = () => me.role !== 'cashier';

/* ================= DASHBOARD ================= */
let df = { from: ymd(), to: ymd() };
P.dashboard = async () => {
  const t = ymd();
  if (!df.from) df.from = t;
  if (!df.to) df.to = t;
  const td = stats(t, t), mo = stats(monthStart(), t), period = stats(df.from, df.to);
  const dayKeys = [...new Set([
    ...db.sales.filter(s => s.status === 'done' && s.day >= df.from && s.day <= df.to).map(s => s.day),
    ...db.returns.filter(r => r.day >= df.from && r.day <= df.to).map(r => r.day),
    ...db.expenses.filter(e => !e.void && e.date >= df.from && e.date <= df.to).map(e => e.date)
  ])].sort().reverse();
  const lows = db.products.filter(p => p.active !== false && stockOf(p) <= (p.min ?? S().lowStock));
  const recv = db.customers.reduce((a, c) => a + Math.max(c.balance || 0, 0), 0), pay = db.suppliers.reduce((a, c) => a + Math.max(c.balance || 0, 0), 0);
  const days = []; for (let i = 6; i >= 0; i--) { const d = new Date(); d.setDate(d.getDate() - i); const k = ymd(d); days.push([k.slice(5), stats(k, k).netSales]); }
  const mx = Math.max(...days.map(d => d[1]), 1);
  const agg = {}; db.sales.filter(s => s.status === 'done' && s.day >= ymd(new Date(Date.now() - 30 * 864e5))).forEach(s => s.items.forEach(i => { const unit = measureSymbol(i.unit || prod(i.pid)?.unit || 'each'), name = `${i.name} (${unit})`; agg[name] = (agg[name] || 0) + i.qty; }));
  const top = Object.entries(agg).sort((a, b) => b[1] - a[1]).slice(0, 6);
  let bk = 'Not available in browser mode';
  if (window.posApi) { const b = await window.posApi.backups(); const l = b.log.find(x => x.ok); bk = l ? dt(l.at) : 'No backup yet'; const bad = b.log[0] && !b.log[0].ok; if (bad) bk += ' ⚠ last attempt failed'; }
  const shift = db.shifts.find(s => !s.closeAt);
  view(`${hdr('Dashboard', `<span class="mut">${new Date().toDateString()}</span>`)}
<div class="filters"><label class="mut">From <input type="date" data-in="dashFrom" value="${esc(df.from)}"></label><label class="mut">To <input type="date" data-in="dashTo" value="${esc(df.to)}"></label><button class="btn" data-act="dashToday">Today</button><button class="btn" data-act="dashMonth">This month</button></div>
${period.incompleteCosts ? `<div class="card" role="alert" style="border-color:var(--bad);margin-bottom:12px"><b>Profit is incomplete:</b> ${period.incompleteCosts} sale or restocked-return cost record(s) in this period are missing or invalid. Review <button class="btn btn-s" data-act="nav" data-id="costHealth">Inventory Cost Health</button>.</div>` : ''}
${period.incompleteAdjustmentCosts ? `<div class="card" role="alert" style="border-color:var(--bad);margin-bottom:12px"><b>Stock loss cost is incomplete:</b> ${period.incompleteAdjustmentCosts} stock adjustment record(s) in this period have no valid saved unit cost. Review <button class="btn btn-s" data-act="nav" data-id="costHealth">Inventory Cost Health</button>.</div>` : ''}
<div class="cards">
<div class="card stat acc"><small>Today's Sales</small><b>${money(td.netSales)}</b></div>
<div class="card stat"><small>Transactions Today</small><b>${td.count}</b></div>
<div class="card stat"><small>Gross Profit Today</small><b>${money(td.gp)}</b></div>
<div class="card stat"><small>Expenses Today</small><b>${money(td.exp)}</b></div>
<div class="card stat"><small>Net Profit Today</small><b style="color:${td.net < 0 ? 'var(--bad)' : 'var(--ok)'}">${money(td.net)}</b></div>
<div class="card stat"><small>Net Profit (${esc(df.from)} – ${esc(df.to)})</small><b style="color:${period.net < 0 ? 'var(--bad)' : 'var(--ok)'}">${money(period.net)}</b></div></div>
<div class="cards">
<div class="card stat"><small>Month Sales</small><b>${money(mo.netSales)}</b></div>
<div class="card stat"><small>Month Gross Profit</small><b>${money(mo.gp)}</b></div>
<div class="card stat"><small>Stock Value (recorded cost)</small><b>${money(stockValue())}</b>${stockValueSummary().incomplete ? `<small class="b-bad">${stockValueSummary().incomplete} incomplete cost(s)</small>` : ''}</div>
<div class="card stat"><small>Customers Owe Us</small><b>${money(recv)}</b></div>
<div class="card stat"><small>We Owe Suppliers</small><b>${money(pay)}</b></div></div>
<div class="card"><b>Daily net profit</b>${dayKeys.length ? tbl(['Date', 'Net sales', 'Gross profit', 'Expenses', '>Net profit'], dayKeys.map(d => { const s = stats(d, d); return `<tr><td>${d}</td><td class="r">${money(s.netSales)}</td><td class="r">${money(s.gp)}</td><td class="r">${money(s.exp)}</td><td class="r" style="color:${s.net < 0 ? 'var(--bad)' : 'var(--ok)'}"><b>${money(s.net)}</b></td></tr>`; })) : '<div class="empty">No sales, returns or expenses in this date range</div>'}</div>
${period.lossSales.length ? `<div class="card" style="margin:12px 0"><b>Loss-making transactions in this period</b>${period.lossSales.length > 100 ? `<p class="mut sm">Showing 100 of ${period.lossSales.length} transactions. Use Reports → Sales list for the full period.</p>` : ''}${tbl(['Invoice', 'Date', 'Items', '>Cost loss after discounts', ''], period.lossSales.slice(0, 100).map(s => `<tr><td>${esc(s.no)}</td><td>${esc(s.day)}</td><td>${esc(s.items.map(i => i.name).join(', '))}</td><td class="r b-bad">${money(s.costLoss)}</td><td><button class="btn btn-s" data-act="viewSale" data-id="${s.id}">View</button></td></tr>`))}</div>` : ''}<br>
<div class="grid2">
<div class="card"><b>Sales – last 7 days</b><div class="bars">${days.map(d => `<div class="bar" style="height:${Math.max(d[1] / mx * 100, 2)}%"><span>${d[1] ? Math.round(d[1]) : ''}</span></div>`).join('')}</div><div style="display:flex;gap:10px">${days.map(d => `<div class="bl">${d[0]}</div>`).join('')}</div></div>
<div class="card"><b>Best sellers (30 days)</b>${top.length ? top.map(([n, q]) => `<div class="tot"><span>${esc(n)}</span><b>${q}</b></div>`).join('') : '<div class="empty">No sales yet</div>'}</div>
<div class="card"><b>Low / Out of stock (${lows.length})</b>${lows.slice(0, 8).map(p => `<div class="tot"><span>${esc(p.name)}</span><span class="badge ${stockOf(p) <= 0 ? 'b-bad' : 'b-warn'}">${formatMeasureQty(stockOf(p))} ${esc(measureSymbol(measureUnit(p)))}</span></div>`).join('') || '<div class="empty">All stocked</div>'}<br><button class="btn btn-s" data-act="nav" data-id="inventory">Open inventory</button></div>
<div class="card"><b>System</b><div class="tot"><span>Last backup</span><span>${esc(bk)}</span></div><div class="tot"><span>Cash register</span><span class="badge ${shift ? 'b-ok' : ''}">${shift ? 'Open' : 'Closed'}</span></div><div class="tot"><span>Active products</span><b>${db.products.filter(p => p.active !== false).length}</b></div><div class="tot"><span>Month returns</span><b>${money(mo.returns)}</b></div></div>
</div><br><div class="card"><b>Recent sales</b>${tbl(['Invoice', 'Time', 'Customer', '>Total', 'Status'], db.sales.slice(-8).reverse().map(s => `<tr><td>${esc(s.no)}</td><td>${dt(s.at)}</td><td>${esc(cust(s.customerId)?.name || 'Walk-in')}</td><td class="r">${money(s.total)}</td><td><span class="badge ${s.status === 'done' ? 'b-ok' : 'b-bad'}">${s.status}</span></td></tr>`))}</div>`);
};
I.dashFrom = v => { df.from = v; P.dashboard(); };
I.dashTo = v => { df.to = v; P.dashboard(); };
A.dashToday = () => { df = { from: ymd(), to: ymd() }; P.dashboard(); };
A.dashMonth = () => { df = { from: monthStart(), to: ymd() }; P.dashboard(); };

/* ================= POINT OF SALE ================= */
let cart = [], ps = { q: '', cat: '', cust: '', customerPhone: '', customerName: '', customerReady: false, phonePadOpen: false, customerMessage: '', dType: 'amt', dVal: 0, m1: 'Cash', a1: '', m2: '', a2: '', adjustmentId: '', adjustmentReason: '' };
const isWholesaleCustomer = customer => String(customer?.type || '').trim().toLowerCase() === 'wholesale';
const salePriceForCustomer = (product, customer = (ps.cust ? cust(ps.cust) : null)) => isWholesaleCustomer(customer) && num(product?.wholesale) > 0 ? num(product.wholesale) : num(product?.price);
function applyCustomerPriceTier(customer = (ps.cust ? cust(ps.cust) : null)) {
  if (ps.adjustmentId) return;
  cart.forEach(item => { const product = prod(item.pid); if (product) item.price = salePriceForCustomer(product, customer); });
}
if (window.posApi) {
  window.posApi.onCustomerPhoneInput(phone => {
    if (ps.customerReady) return;
    ps.customerPhone = String(phone || '').replace(/\D/g, '').slice(0, 20);
    P.pos();
  });
  window.posApi.onCustomerPhoneSubmit(() => { if (!ps.customerReady) A.lookupCustomer(); });
}
function posTotals() {
  let gross = 0, ld = 0; cart.forEach(i => { gross += i.qty * i.price; ld += i.disc; });
  const after = gross - ld; let bd = ps.dType === 'pct' ? after * ps.dVal / 100 : ps.dVal; bd = Math.min(Math.max(r2(bd), 0), after);
  const base = after - bd, charges = effectiveCharges().map(c => ({ name: c.name, rate: c.rate, amount: r2(base * c.rate / 100) }));
  const tax = r2(charges.reduce((sum, c) => sum + c.amount, 0));
  return { gross: r2(gross), lineDisc: r2(ld), billDisc: bd, tax, charges, total: r2(base + tax), itemsNet: r2(after) };
}
function cartAcquisitionCost(item, product) {
  if (ps.adjustmentId) {
    const original = db.sales.find(s => s.id === ps.adjustmentId)?.items?.find(i => i.pid === item.pid && (i.dev || '') === (item.dev || ''));
    if (original) { const state = costState(item.cost); return { value: state === 'valid' || state === 'zero' ? Number(item.cost) : null, state, source: 'historical-snapshot' }; }
  }
  return resolvedCost(product, item?.dev);
}
function saleUnitFloor(item, product, customer = ps.cust ? cust(ps.cust) : null) {
  const resolved = cartAcquisitionCost(item, product);
  const cost = resolved.value;
  const configuredFloor = Math.max(S().belowCostMode === 'block' && cost !== null ? cost : 0, num(product?.minPrice), 0);
  const floor = configuredFloor || (cost === 0 ? Math.max(0, num(product?.price)) : 0);
  const wholesale = num(product?.wholesale);
  // A configured wholesale tier remains valid when it is below the retail
  // minimum, but it cannot be discounted further or sold below cost.
  if (isWholesaleCustomer(customer) && wholesale > 0 && (cost === null || wholesale >= cost) && wholesale < floor && Math.abs(num(item.price) - wholesale) < 0.005) return wholesale;
  return floor;
}
function saleCostAssessment(items, totals) {
  const shares = POS_COSTING.billDiscountShares(items, totals.billDisc);
  return items.map((item, index) => {
    const product = prod(item.pid), resolved = cartAcquisitionCost(item, product), lineNet = POS_COSTING.saleLineNet(item);
    const billShare = shares[index] || 0;
    const net = r2(lineNet - billShare), cost = resolved.value === null ? null : r2(resolved.value * num(item.qty));
    return { item, product, state: resolved.state, cost, net, loss: cost === null ? null : r2(Math.max(0, cost - net)) };
  });
}
function belowCostLines(items, totals) { return saleCostAssessment(items, totals).filter(x => x.loss > 0.005); }
function savedSaleGrossLoss(sale) {
  return r2(POS_COSTING.saleCostImpact(sale.items || [], sale.billDisc).reduce((sum, line) => sum + (line.loss || 0), 0));
}
function costApprovalFingerprint(items, totals) {
  return JSON.stringify({ lines: items.map(i => [i.pid, i.dev || '', num(i.qty), num(i.price), num(i.disc), cartAcquisitionCost(i, prod(i.pid)).value]), billDisc: totals.billDisc });
}
function posDiscountError(items, totals) {
  const requestedBillDiscount = ps.dType === 'pct' ? r2(totals.itemsNet * num(ps.dVal) / 100) : r2(num(ps.dVal));
  if (!Number.isFinite(num(ps.dVal)) || num(ps.dVal) < 0 || (ps.dType === 'pct' && num(ps.dVal) > 100)) return 'Enter a valid bill discount';
  if (requestedBillDiscount > totals.itemsNet + 0.005) return 'Bill discount cannot exceed the discounted subtotal';

  const lineNets = [];
  for (const item of items) {
    const product = prod(item.pid), qty = num(item.qty), price = num(item.price), discount = num(item.disc), lineGross = qty * price;
    if (!product || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(price) || price < 0 || !Number.isFinite(discount) || discount < 0) return 'Enter valid item prices and discounts';
    if (discount > lineGross + 0.005) return `Discount on ${product.name} cannot exceed its line total`;
    const resolved = cartAcquisitionCost(item, product);
    if (resolved.value === null) return `${product.name}: acquisition cost is ${resolved.state}. Verify the cost before selling.`;
    const lineNet = POS_COSTING.saleLineNet(item), floor = saleUnitFloor(item, product);
    if (lineNet + 0.005 < floor * qty) return `${product.name}: discounted price cannot be below ${money(floor)} per ${measureSymbol(measureUnit(product))}`;
    lineNets.push({ item, product, qty, lineNet, floor });
  }

  const shares = POS_COSTING.billDiscountShares(lineNets.map(line => line.item), requestedBillDiscount);
  for (let index = 0; index < lineNets.length; index++) {
    const line = lineNets[index], allocated = shares[index] || 0;
    if (line.lineNet - allocated + 0.005 < line.floor * line.qty) return `${line.product.name}: bill discount takes the price below ${money(line.floor)} per ${measureSymbol(measureUnit(line.product))}`;
  }

  const discountPct = totals.gross > 0 ? (totals.lineDisc + requestedBillDiscount) / totals.gross * 100 : 0;
  const maxPct = Math.max(0, num(S().maxDiscountPct));
  if (me?.role === 'cashier' && discountPct > maxPct + 0.005) return `Discount ${discountPct.toFixed(1)}% exceeds limit (${maxPct}%). Manager approval needed.`;
  const losses = belowCostLines(items, totals);
  if (losses.length && S().belowCostMode === 'block') return `${losses.map(x => `${x.product.name}: cost ${money(x.cost / x.item.qty)}, selling ${money(x.net / x.item.qty)}, loss ${money(x.loss)}`).join('; ')}. Below-cost sales are blocked.`;
  if (losses.length && !['approval', 'warning'].includes(S().belowCostMode)) return 'Choose a valid below-cost protection mode in Settings.';
  return '';
}
const measureUnit = p => POS_MEASUREMENTS.resolve(p?.unit)?.id || 'each';
const measureSymbol = unit => POS_MEASUREMENTS.resolve(unit)?.symbol || 'ea';
const measureName = unit => POS_MEASUREMENTS.resolve(unit)?.name || 'Each';
const measureOptions = unit => POS_MEASUREMENTS.optionsFor(unit);
const allMeasureOptions = POS_MEASUREMENTS.groups.flatMap(group => group.units.map(unit => [unit.id, `${group.name} — ${unit.name} (${unit.symbol})`]));
const formatMeasureQty = value => POS_MEASUREMENTS.round(value).toFixed(9).replace(/\.?0+$/, '');
function parseSaleQty(raw, p, selectedUnit = measureUnit(p)) { return POS_MEASUREMENTS.parseQuantity(raw, measureUnit(p), selectedUnit); }
function effectiveCharges() { const c = Array.isArray(S().charges) ? S().charges.filter(x => x && x.enabled !== false && num(x.rate) > 0) : []; return c.length ? c : (num(S().taxRate) > 0 ? [{ name: 'VAT', rate: num(S().taxRate) }] : []); }
P.pos = () => {
  const editing = ps.adjustmentId ? db.sales.find(s => s.id === ps.adjustmentId) : null;
  view(`${editing ? `<div class="card" style="margin-bottom:12px"><b>Adjusting invoice ${esc(editing.no)}</b><p class="mut">Edit this bill in Point of Sale, then complete the adjustment to update the original invoice and its stock and balance.</p></div>` : ''}<div class="pos"><div class="l">
${ps.customerReady ? `<div class="card" style="margin-bottom:12px;display:flex;align-items:center;gap:12px"><div><small class="mut">Billing for</small><br><b>${esc(cust(ps.cust)?.name || '')}</b> · ${esc(cust(ps.cust)?.phone || '')}</div><span class="sp"></span><button class="btn btn-s" data-act="changePosCustomer">Change customer</button></div>` : `<div class="card" style="margin-bottom:12px;display:flex;align-items:center;gap:12px"><div><b>No customer selected</b><br><small class="mut">Optional. You can complete this sale without customer details.</small></div><span class="sp"></span><button class="btn btn-p" data-act="togglePosPhonePad">${ps.phonePadOpen ? 'Hide phone entry' : 'Enter customer phone'}</button></div>${ps.phonePadOpen ? `<div class="card" style="margin-bottom:12px"><h3>Enter customer mobile number</h3><p class="mut">Enter a number to find an existing customer or register a new one.</p><div class="filters"><input data-in="posPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="Customer phone number" value="${esc(ps.customerPhone)}" style="flex:1"><button class="btn btn-p" data-act="lookupCustomer">Find customer</button></div><div class="pos-numpad" aria-label="Phone number keypad">${['1','2','3','4','5','6','7','8','9','Clear','0','⌫'].map(k => `<button class="btn" data-act="phoneKey" data-key="${k}" aria-label="${k === '⌫' ? 'Backspace' : k}">${k}</button>`).join('')}</div>${ps.customerMessage ? `<p class="mut">${esc(ps.customerMessage)}</p>` : ''}</div>` : ''}`}
<div class="filters"><input id="scan" placeholder="📷 Scan barcode / IMEI and press Enter" style="flex:2;font-size:16px;border-color:var(--acc)" autofocus>
<input data-in="posq" placeholder="Search product..." style="flex:1" value="${esc(ps.q)}">${sel('poscat', [['', 'All categories'], ...db.categories], ps.cat)}</div>
<div class="pgrid" id="grid"></div></div>
<div class="card cartbox"><div class="hdr" style="margin:0"><b style="font-size:17px">${editing ? `Invoice ${esc(editing.no)}` : 'Current Bill'}</b><span class="sp"></span>${editing ? `<button class="btn btn-s" data-act="cancelSaleAdjustment">Cancel adjustment</button>` : `<button class="btn btn-s" data-act="holdSale">Hold</button><button class="btn btn-s" data-act="resumeSale">Held (${db.held.length})</button>`}<button class="btn btn-s btn-d" data-act="clearCart">Clear</button></div>
<div class="lines" id="lines"></div>
<div id="costWarning" aria-live="polite"></div>
<div class="filters" style="margin:0 0 6px"><span class="mut" style="align-self:center">Bill discount</span><input data-in="dval" type="number" min="0" value="${ps.dVal || ''}" style="width:90px">${sel('dtype', [['amt', money(0).split(' ')[0]], ['pct', '%']], ps.dType)}</div>
<div id="tots"></div>
<div class="filters" style="margin:6px 0 0">${sel('m1', methods().concat(['Credit']), ps.m1)}<input data-in="a1" type="number" placeholder="Amount (blank = full)" value="${ps.a1}" style="flex:1"></div>
<div class="filters" style="margin:6px 0 8px">${sel('m2', [['', 'Split with…'], ...methods()], ps.m2)}<input data-in="a2" type="number" placeholder="Split amount" value="${ps.a2}" style="flex:1"></div>
<button class="btn btn-p btn-lg" data-act="${editing ? 'completeSaleAdjustment' : 'completeSale'}">✔ ${editing ? 'Complete bill adjustment' : 'Complete Sale (F9)'}</button></div></div>`);
  drawGrid(); drawCart(); (ps.phonePadOpen && !ps.customerReady ? $('[data-in="posPhone"]') : $('#scan'))?.focus();
};
A.newSale = () => {
  cart = [];
  Object.assign(ps, { q: '', cat: '', cust: '', customerPhone: '', customerName: '', customerReady: false, phonePadOpen: false, customerMessage: '', dType: 'amt', dVal: 0, m1: 'Cash', a1: '', m2: '', a2: '', adjustmentId: '', adjustmentReason: '', adjustmentCustomerPending: false });
  nav('pos');
};
// Treat Sri Lankan local numbers (07x…), country-code numbers (+947x…)
// and their stored variants as the same number. Keep other numbers intact.
const normalizedPhone = value => {
  const digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('94') && digits.length === 11) return digits.slice(2);
  if (digits.startsWith('0') && digits.length === 10) return digits.slice(1);
  return digits;
};
A.phoneKey = (_id, el) => { const key = el?.dataset.key || ''; ps.customerPhone = key === 'Clear' ? '' : key === '⌫' ? ps.customerPhone.slice(0, -1) : ps.customerPhone + key; P.pos(); document.querySelector('[data-in="posPhone"]')?.focus(); };
A.togglePosPhonePad = () => { ps.phonePadOpen = !ps.phonePadOpen; P.pos(); if (ps.phonePadOpen) document.querySelector('[data-in="posPhone"]')?.focus(); };
A.lookupCustomer = () => {
  const phone = String(ps.customerPhone || '').trim(), digits = normalizedPhone(phone);
  if (digits.length < 7) return toast('Enter a valid phone number (at least 7 digits)', 'err');
  const match = db.customers.find(c => normalizedPhone(c.phone) === digits);
  if (match) { ps.cust = match.id; ps.customerReady = true; ps.phonePadOpen = false; ps.customerName = ''; ps.customerMessage = ''; applyCustomerPriceTier(); P.pos(); return; }
  ps.cust = ''; ps.customerReady = false; ps.customerName = ''; ps.customerMessage = 'No customer found.'; applyCustomerPriceTier(null); P.pos();
  modal('Register new customer', `<p class="mut">No customer is registered with ${esc(phone)}. Add their name to create a customer profile.</p><label class="f"><span>Customer name</span><input data-in="posCustomerName" autocomplete="name" placeholder="Customer name"></label>`, `<button class="btn" data-act="closeModal">Cancel</button><button class="btn btn-p" data-act="registerPosCustomer">Register customer</button>`);
  document.querySelector('[data-in="posCustomerName"]')?.focus();
};
A.registerPosCustomer = () => {
  const phone = String(ps.customerPhone || '').trim(), digits = normalizedPhone(phone), name = String(ps.customerName || '').trim();
  if (digits.length < 7) return toast('Enter a valid phone number (at least 7 digits)', 'err');
  if (!name) return toast('Enter the customer name', 'err');
  const match = db.customers.find(c => normalizedPhone(c.phone) === digits);
  if (match) { ps.cust = match.id; } else {
    const customer = { id: uid(), name, phone, type: 'Retail', balance: 0 };
    db.customers.push(customer); ps.cust = customer.id; log('customer created', `${name} ${phone}`); save();
  }
  ps.customerReady = true; ps.phonePadOpen = false; ps.customerName = ''; ps.customerMessage = ''; if(ps.adjustmentId)ps.cust=db.sales.find(s=>s.id===ps.adjustmentId)?.customerId||''; applyCustomerPriceTier(); closeTop(); P.pos(); if (ps.adjustmentCustomerPending) A.completeSaleAdjustment(ps.adjustmentId);
};
A.changePosCustomer = () => { ps.cust = ''; ps.customerReady = false; ps.phonePadOpen = true; ps.customerPhone = ''; ps.customerName = ''; ps.customerMessage = ''; applyCustomerPriceTier(null); P.pos(); document.querySelector('[data-in="posPhone"]')?.focus(); };
function drawGrid() {
  const q = ps.q.toLowerCase();
  let list;
  list = db.products.filter(p => p.active !== false && (!ps.cat || p.category === ps.cat) && (!q || (p.name + p.sku + p.barcode + (p.model || '')).toLowerCase().includes(q)));
  $('#grid').innerHTML = list.map(p => `<div class="pc" data-act="addProd" data-id="${p.id}"><b>${esc(p.name)}</b><div class="pr">${money(salePriceForCustomer(p))} / ${esc(measureSymbol(measureUnit(p)))}</div><small class="${stockOf(p) <= 0 ? 'b-bad badge' : 'mut'}">Stock: ${stockOf(p)} ${esc(measureSymbol(measureUnit(p)))}${p.tracked ? ' · IMEI' : ''}</small></div>`).join('') || '<div class="empty">No products. Add some in Products.</div>';
}
function drawCart() {
  $('#lines').innerHTML = cart.length ? cart.map((i, n) => {
    const unit = measureUnit(prod(i.pid)), saleUnit = POS_MEASUREMENTS.resolve(i.saleUnit)?.id || unit, enteredQty = POS_MEASUREMENTS.convert(i.qty, unit, saleUnit);
    const unitPicker = i.dev ? '<small class="mut">1 device</small>' : `<button data-act="qtyM" data-id="${n}" aria-label="Decrease quantity">−</button><input aria-label="Quantity in ${esc(measureName(saleUnit))}" title="Enter the quantity in the selected measure" data-in="lineQty" data-commit="change" data-n="${n}" type="text" inputmode="decimal" value="${formatMeasureQty(enteredQty)}" style="width:76px;padding:3px 6px"><select aria-label="Sale measure" data-in="lineUnit" data-commit="change" data-n="${n}" style="max-width:110px;padding:3px 4px">${measureOptions(unit).map(([value, label]) => `<option value="${esc(value)}" ${value === saleUnit ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select><button data-act="qtyP" data-id="${n}" aria-label="Increase quantity">+</button>`;
    return `<div class="line" style="${i.qty===0?'opacity:.55':''}"><div><b>${esc(i.name)}</b>${i.imei ? `<br><small class="mut">IMEI/SN ${esc(i.imei)}</small>` : ''}</div><div class="b r">${money(i.qty * i.price - i.disc)}</div>
<div class="qty">${unitPicker} <small class="mut">price / ${esc(measureSymbol(unit))}</small><input aria-label="Unit price per ${esc(measureName(unit))}" data-in="lprice" data-n="${n}" type="number" step="any" value="${i.price}" style="width:80px;padding:3px 6px"> <small class="mut">disc</small><input aria-label="Line discount" data-in="ldisc" data-n="${n}" type="number" value="${i.disc || ''}" style="width:60px;padding:3px 6px"></div>
<div class="r"><button class="btn btn-s btn-d" data-act="rmLine" data-id="${n}">✕</button></div></div>`; }).join('') : '<div class="empty">Scan or tap a product to begin</div>';
  drawTots();
}
function drawTots() {
  const t = posTotals(), a2 = num(ps.a2), a1 = ps.a1 === '' ? Math.max(t.total - a2, 0) : num(ps.a1), sum = r2(a1 + a2);
  drawCostWarning(t);
  $('#tots').innerHTML = `<div class="tot"><span>Subtotal</span><span>${money(t.gross)}</span></div><div class="tot"><span>Discount</span><span>-${money(t.lineDisc + t.billDisc)}</span></div>${t.charges.map(c => `<div class="tot"><span>${esc(c.name)} (${c.rate}%)</span><span>${money(c.amount)}</span></div>`).join('')}<div class="tot big"><span>TOTAL</span><span>${money(t.total)}</span></div><div class="tot"><span>Change due</span><b>${money(Math.max(sum - t.total, 0))}</b></div>${sum < t.total - 0.005 ? `<div class="tot" style="color:var(--bad)"><span>Balance (credit)</span><b>${money(t.total - sum)}</b></div>` : ''}`;
  syncCustomerDisplay(t);
}
function drawCostWarning(t = posTotals()) {
  const el = $('#costWarning'); if (!el) return;
  const assessed = saleCostAssessment(cart, t), missing = assessed.filter(x => x.state !== 'valid' && x.state !== 'zero'), losses = assessed.filter(x => x.loss > 0.005);
  if (missing.length) { el.innerHTML = `<div class="card" role="alert" style="border-color:var(--bad);margin:8px 0"><b>Cost verification needed.</b> ${esc(missing.map(x => `${x.product?.name || 'Item'}: ${x.state} acquisition cost`).join('; '))}. Checkout is blocked until the applicable cost is verified.</div>`; return; }
  if (!losses.length) { el.replaceChildren(); return; }
  const lines = losses.map(x => `${x.product.name}${x.item.imei ? ` (${x.item.imei})` : ''}: cost ${money(x.cost / x.item.qty)}, selling ${money(x.net / x.item.qty)}, expected loss ${money(x.loss)}`).join(' · ');
  const policy = S().belowCostMode === 'block' ? 'This sale will be blocked.' : me?.role === 'cashier' ? 'A manager or owner must approve this sale.' : 'A manager or owner must confirm and enter a reason before checkout.';
  el.innerHTML = `<div class="card" role="alert" style="border-color:var(--bad);margin:8px 0"><b>Below acquisition cost:</b> ${esc(lines)}. ${esc(policy)}</div>`;
}
function syncCustomerDisplay(t = posTotals()) {
  if (window.posApi && S().customerDisplay) window.posApi.updateCustomerDisplay({ business: S().business, description: S().description, tagline: S().tagline, logo: S().logoData, footer: S().footer, accent: S().accent, currency: S().currency, mode: ps.customerReady ? (cart.length ? 'bill' : 'ready') : 'idle', phone: ps.customerPhone, customer: ps.cust ? cust(ps.cust)?.name : '', items: cart.map(i => { const unit = measureUnit(prod(i.pid)), saleUnit = POS_MEASUREMENTS.resolve(i.saleUnit)?.id || unit, name = saleUnit === 'each' ? i.name : `${i.name} (${measureSymbol(saleUnit)})`, qty = POS_MEASUREMENTS.convert(i.qty, unit, saleUnit), price = r2(i.price * POS_MEASUREMENTS.convert(1, saleUnit, unit)); return { name, qty, price, lineTotal: r2(i.qty * i.price - i.disc) }; }), subtotal: t.gross, discount: r2(t.lineDisc + t.billDisc), charges: t.charges, tax: t.tax, taxRate: S().taxRate, total: t.total });
}
function addToCart(p, dev) {
  if (p.tracked) {
    if (dev) { if (cart.some(i => i.dev === dev.id)) return toast('Device already in cart', 'err'); pushLine(p, dev); return; }
    const inCart = new Set(cart.map(i => i.dev)), av = p.devs.filter(d => d.status === 'in' && !inCart.has(d.id));
    if (!av.length) return toast('No devices in stock for ' + p.name, 'err');
    const ov = modal('Select device – ' + p.name, `<div class="tw"><table><tbody>${av.map(d => `<tr><td>${esc(d.imei)}${d.imei2 ? ' / ' + esc(d.imei2) : ''}</td><td class="r"><button class="btn btn-s btn-p" data-act="pickDev" data-id="${p.id}|${d.id}">Select</button></td></tr>`).join('')}</tbody></table></div>`);
    return;
  }
  const ex = cart.find(i => i.pid === p.id && !i.dev), orig = ps.adjustmentId ? db.sales.find(s=>s.id===ps.adjustmentId)?.items.filter(x=>x.pid===p.id&&!x.dev).reduce((a,x)=>a+num(x.qty),0)||0 : 0, available = p.stock + orig;
  if (available <= 0) return toast('No stock available for ' + p.name, 'err');
  const step = ex ? POS_MEASUREMENTS.convert(1, ex.saleUnit || measureUnit(p), measureUnit(p)) : measureUnit(p) === 'each' ? 1 : Math.min(1, available), want = (ex ? ex.qty : 0) + step;
  if (want > available + 1e-9) return toast(`Only ${formatMeasureQty(available)} ${measureSymbol(measureUnit(p))} in stock`, 'err');
  if (ex) ex.qty = POS_MEASUREMENTS.round(ex.qty + step); else pushLine(p, null, step);
  drawCart();
}
function pushLine(p, d, quantity = 1) { const cost = resolvedCost(p, d), unit = measureUnit(p); cart.push({ pid: p.id, name: p.name, unit, saleUnit: unit, qty: quantity, price: salePriceForCustomer(p), disc: 0, cost: cost.value, dev: d ? d.id : null, imei: d ? d.imei : '', warrantyM: p.warranty || 0 }); drawCart(); }
A.pickDev = id => { const [pid, did] = id.split('|'), p = prod(pid); pushLine(p, p.devs.find(d => d.id === did)); closeTop(); $('#scan')?.focus(); };
A.addProd = id => { addToCart(prod(id)); $('#scan')?.focus(); };
A.qtyP = n => { const i = cart[+n], p = prod(i.pid), unit = measureUnit(p), step = POS_MEASUREMENTS.convert(1, i.saleUnit || unit, unit), orig = ps.adjustmentId ? db.sales.find(s=>s.id===ps.adjustmentId)?.items.find(x=>x.pid===i.pid&&!x.dev)?.qty||0 : 0; if (i.qty + step > p.stock + orig + 1e-9) return toast('Not enough stock', 'err'); i.qty = POS_MEASUREMENTS.round(i.qty + step); drawCart(); };
A.qtyM = n => { const i = cart[+n], p = prod(i.pid), unit = measureUnit(p), step = POS_MEASUREMENTS.convert(1, i.saleUnit || unit, unit), original = ps.adjustmentId ? db.sales.find(s=>s.id===ps.adjustmentId)?.items.find(x=>x.pid===i.pid&&!x.dev) : null; if (i.qty > step + 1e-9) i.qty = POS_MEASUREMENTS.round(i.qty - step); else if (unit !== 'each' || original) i.qty = 0; else cart.splice(+n, 1); drawCart(); };
A.rmLine = n => { const i=cart[+n], original=ps.adjustmentId?db.sales.find(s=>s.id===ps.adjustmentId)?.items.some(x=>x.pid===i.pid&&x.dev===i.dev):false; if(original)i.qty=0; else cart.splice(+n, 1); drawCart(); };
A.clearCart = async () => { if (cart.length && !(await confirmDlg('Clear the current bill?'))) return; cart = []; ps.a1 = ps.a2 = ''; ps.dVal = 0; P.pos(); };
A.holdSale = () => { if (!cart.length) return; db.held.push({ id: uid(), at: nowISO(), cart, cust: ps.cust }); cart = []; save(); toast('Bill held'); P.pos(); };
A.resumeSale = () => {
  if (!db.held.length) return toast('No held bills');
  modal('Held bills', tbl(['Time', 'Items', ''], db.held.map(h => `<tr><td>${dt(h.at)}</td><td>${h.cart.length}</td><td class="r"><button class="btn btn-s btn-p" data-act="loadHeld" data-id="${h.id}">Resume</button> <button class="btn btn-s btn-d" data-act="delHeld" data-id="${h.id}">Delete</button></td></tr>`)));
};
A.loadHeld = id => { const h = db.held.find(x => x.id === id); if (cart.length) return toast('Finish or hold the current bill first', 'err'); cart = h.cart; cart.forEach(i => { const p = prod(i.pid); if (p) i.cost = resolvedCost(p, i.dev).value; }); ps.cust = h.cust || ''; ps.customerReady = !!cust(ps.cust); ps.customerPhone = cust(ps.cust)?.phone || ''; db.held = db.held.filter(x => x !== h); save(); closeTop(); P.pos(); };
A.delHeld = id => { db.held = db.held.filter(x => x.id !== id); save(); closeTop(); };
I.posq = v => { ps.q = v; drawGrid(); }; I.poscat = v => { ps.cat = v; drawGrid(); };
I.adjustmentReason = v => { ps.adjustmentReason = v; };
I.posPhone = v => { ps.customerPhone = v; syncCustomerDisplay(); }; I.posCustomerName = v => { ps.customerName = v; }; I.dval = v => { ps.dVal = num(v); drawTots(); }; I.dtype = v => { ps.dType = v; drawTots(); };
I.m1 = v => { ps.m1 = v; }; I.m2 = v => { ps.m2 = v; }; I.a1 = v => { ps.a1 = v; drawTots(); }; I.a2 = v => { ps.a2 = v; drawTots(); };
const updateCartLineTotal = (index, el) => { const item = cart[index], amount = el.closest('.line')?.querySelector('.b.r'); if (item && amount) amount.textContent = money(item.qty * item.price - item.disc); };
I.lprice = (v, el) => { const n = +el.dataset.n; cart[n].price = num(v); updateCartLineTotal(n, el); drawTots(); }; I.ldisc = (v, el) => { const n = +el.dataset.n; cart[n].disc = num(v); updateCartLineTotal(n, el); drawTots(); };
I.lineUnit = (v, el) => { const i = cart[+el.dataset.n], unit = measureUnit(prod(i.pid)); if (!measureOptions(unit).some(([id]) => id === v)) return; i.saleUnit = v; drawCart(); };
I.lineQty = (v, el) => {
  const i = cart[+el.dataset.n], p = prod(i.pid), unit = measureUnit(p), selected = el.closest('.line')?.querySelector('[data-in="lineUnit"]')?.value || unit, q = parseSaleQty(v, p, selected);
  const restore = () => { el.value = formatMeasureQty(POS_MEASUREMENTS.convert(i.qty, unit, selected)); };
  if (!Number.isFinite(q) || q <= 0 || unit === 'each' && !Number.isInteger(q)) { restore(); toast(`Enter a valid quantity in ${measureName(selected)}; fractional stock is only allowed for measured products`, 'err'); return; }
  const other = cart.reduce((a, x, n) => a + (n !== +el.dataset.n && x.pid === i.pid && !x.dev ? x.qty : 0), 0), original = ps.adjustmentId ? db.sales.find(s => s.id === ps.adjustmentId)?.items.filter(x => x.pid === i.pid && !x.dev).reduce((a, x) => a + num(x.qty), 0) || 0 : 0;
  if (q + other > p.stock + original + 1e-9) { restore(); toast(`Only ${formatMeasureQty(POS_MEASUREMENTS.convert(p.stock + original - other, unit, selected))} ${measureSymbol(selected)} available`, 'err'); return; }
  i.qty = POS_MEASUREMENTS.round(q); i.saleUnit = selected; restore(); updateCartLineTotal(+el.dataset.n, el); drawTots();
};
function scanned(code) {
  const c = code.trim(); if (!c) return;
  let p = db.products.find(x => x.active !== false && (x.barcode === c || x.sku === c));
  if (p) return addToCart(p);
  for (const q of db.products) { const d = q.devs.find(x => x.imei === c || x.imei2 === c); if (d) { if (d.status !== 'in') return toast(`Device ${c} is ${d.status}`, 'err'); return addToCart(q, d); } }
  toast('Unknown barcode: ' + c, 'err');
}
A.completeSale = async (costApproval = null) => {
  if (ps.adjustmentId) return A.completeSaleAdjustment(ps.adjustmentId);
  if (!cart.length) return toast('Cart is empty', 'err');
  const t = posTotals(), c = ps.cust ? cust(ps.cust) : null;
  const discountError = posDiscountError(cart, t); if (discountError) return toast(discountError, 'err');
  const losses = belowCostLines(cart, t);
  if (losses.length) {
    if (!['owner', 'manager'].includes(me?.role)) return toast('A manager or owner must approve this below-cost sale.', 'err');
    const fingerprint = costApprovalFingerprint(cart, t), summary = losses.map(x => `${x.product.name}${x.item.imei ? ` (${x.item.imei})` : ''}: acquisition cost ${money(x.cost / x.item.qty)}, final selling price ${money(x.net / x.item.qty)}, expected loss ${money(x.loss)}`).join('\n');
    if (!costApproval || costApproval.fingerprint !== fingerprint || !String(costApproval.reason || '').trim()) {
      const ov = modal(S().belowCostMode === 'approval' ? 'Manager approval required' : 'Below-cost sale warning', `<p>Review the actual acquisition cost and final selling price after all discounts.</p><pre style="white-space:pre-wrap">${esc(summary)}</pre><label class="f"><span>Approval reason *</span><input id="costApprovalReason" required maxlength="300" placeholder="Reason for this below-cost sale"></label>`, `<button class="btn" data-act="closeModal">Cancel sale</button><button class="btn btn-p" data-act="approveBelowCost">Approve and complete sale</button>`, true);
      ov.dataset.costApprovalFingerprint = fingerprint;
      return;
    }
  }
  const need = {};
  for (const i of cart) { const p = prod(i.pid); if (!p) return toast('Product missing', 'err');
    if (!Number.isFinite(i.qty) || i.qty <= 0 || (measureUnit(p) === 'each' && !Number.isInteger(i.qty))) return toast(`Enter a valid quantity for ${p.name}`, 'err');
    if (i.dev) { const d = p.devs.find(x => x.id === i.dev); if (!d || d.status !== 'in') return toast(`Device ${i.imei} is no longer available`, 'err'); }
    else { need[i.pid] = (need[i.pid] || 0) + i.qty; if (need[i.pid] > p.stock) return toast('Insufficient stock: ' + p.name, 'err'); } }
  const a2 = ps.m2 ? num(ps.a2) : 0, a1 = ps.a1 === '' ? Math.max(t.total - a2, 0) : num(ps.a1);
  let pays = []; if (ps.m1 !== 'Credit' && a1 > 0) pays.push({ method: ps.m1, amount: r2(a1) }); if (ps.m2 && a2 > 0) pays.push({ method: ps.m2, amount: r2(a2) });
  const sum = r2(pays.reduce((a, p) => a + p.amount, 0)), change = r2(Math.max(sum - t.total, 0));
  if (change > 0) { const cp = pays.find(p => p.method === 'Cash'); if (!cp || cp.amount < change) return toast('Overpayment is only allowed with Cash', 'err'); cp.amount = r2(cp.amount - change); }
  const paid = r2(Math.min(sum, t.total)), due = r2(t.total - paid);
  if (due > 0.005 && !c) return toast('Select a customer for credit / part payment', 'err');
  if (due > 0.005 && c.limit && (c.balance || 0) + due > c.limit) return toast('Customer credit limit exceeded', 'err');
  const s = { id: uid(), no: nextNo('sale', S().invPrefix), at: nowISO(), day: ymd(), user: me.name, customerId: c ? c.id : '', status: 'done',
    items: cart.map(i => { const p = prod(i.pid), d = i.dev ? p?.devs?.find(x => x.id === i.dev) : null, resolved = resolvedCost(p, d); return ({ pid: i.pid, name: i.name, unit: i.unit || measureUnit(p), qty: i.qty, price: i.price, disc: i.disc, cost: resolved.value, dev: i.dev, imei: i.imei, warrantyM: i.warrantyM, returned: 0 }); }),
    itemsGross: t.gross, lineDisc: t.lineDisc, billDisc: t.billDisc, itemsNet: t.itemsNet, chargeLines: t.charges, tax: t.tax, total: t.total, paid, change, pays };
  const now = new Date();
  if (costApproval) s.belowCostApproval = costApproval;
  for (const i of s.items) { const p = prod(i.pid);
    if (i.dev) { const d = p.devs.find(x => x.id === i.dev); d.status = 'sold'; d.saleId = s.id; d.soldAt = s.at; d.warrantyEnd = i.warrantyM ? ymd(new Date(now.getFullYear(), now.getMonth() + i.warrantyM, now.getDate())) : ''; recount(p); }
    else p.stock = POS_MEASUREMENTS.round(p.stock - i.qty);
    move(p, -i.qty, 'sale', s.no); }
  if (c && due > 0) c.balance = r2((c.balance || 0) + due);
  db.sales.push(s); const sourceQuote = db.quotations?.find(q => q.status === 'accepted' && q.customerId === s.customerId && q.items.length === s.items.length && q.items.every((qi, n) => qi.pid === s.items[n].pid && num(qi.qty) === num(s.items[n].qty) && r2(Math.max(num(prod(qi.pid)?.price) - num(qi.price), 0) * num(qi.qty)) === r2(num(s.items[n].disc)))); if (sourceQuote) { sourceQuote.status = 'converted'; sourceQuote.saleId = s.id; sourceQuote.convertedAt = s.at; } log('sale', s.no + ' ' + money(s.total)); save();
  cart = []; ps.a1 = ps.a2 = ''; ps.m2 = ''; ps.dVal = 0; ps.cust = ''; ps.customerReady = false; ps.phonePadOpen = false; ps.customerPhone = ''; ps.customerName = ''; ps.customerMessage = '';
  showReceipt(s); P.pos();
};
 A.approveBelowCost = async (id, el) => {
  const ov = el.closest('.ov'), reason = ($('#costApprovalReason')?.value || '').trim(), totals = posTotals();
  if (!reason) return toast('Enter a reason for the below-cost approval.', 'err');
  if (ov?.dataset.costApprovalFingerprint !== costApprovalFingerprint(cart, totals)) { closeTop(); return toast('The cart or acquisition costs changed. Review the warning again.', 'err'); }
  const losses = belowCostLines(cart, totals);
  if (!losses.length) { closeTop(); return A.completeSale(); }
  if (!['owner', 'manager'].includes(me?.role)) { closeTop(); return toast('A manager or owner must approve this below-cost sale.', 'err'); }
  const approval = { at: nowISO(), user: me.name, userId: me.id || '', role: me.role, mode: S().belowCostMode, reason, fingerprint: ov.dataset.costApprovalFingerprint, losses: losses.map(x => ({ pid: x.item.pid, dev: x.item.dev || '', imei: x.item.imei || '', amount: x.loss })) };
  closeTop();
  return A.completeSale(approval);
};
function showReceipt(s) { modal('Sale ' + s.no, receipt(s), `<button class="btn" data-act="closeModal">Close</button><button class="btn btn-p" data-act="printSale" data-id="${s.id}">🖨 Print receipt</button>`); }
A.printSale = id => { const s = db.sales.find(x => x.id === id); if (s) printSaleDoc(s); };      // page size, margins and scaling come from Invoice → Printer & page setup (pages2.js)

/* ================= SALES & RETURNS ================= */
let sf = { q: '', from: monthStart(), to: ymd() };
P.sales = () => {
  view(`${hdr('Sales & Returns', '<button class="btn" data-act="salesCSV">Export CSV</button>')}<div class="filters"><input data-in="sq" placeholder="Invoice, customer, product or IMEI" value="${esc(sf.q)}" style="width:300px"><label class="mut">From <input type="date" data-in="sfrom" value="${sf.from}"></label><label class="mut">To <input type="date" data-in="sto" value="${sf.to}"></label></div><div id="list"></div>`); drawSales();
};
const salesFiltered = () => { const q = sf.q.toLowerCase(); return db.sales.filter(s => s.day >= sf.from && s.day <= sf.to && (me.role !== 'cashier' || s.user === me.name) && (!q || (s.no + (cust(s.customerId)?.name || '') + s.items.map(i => i.name + i.imei).join()).toLowerCase().includes(q))).reverse(); };
function drawSales() {
  const l = salesFiltered(); const tot = l.filter(s => s.status === 'done').reduce((a, s) => a + s.total, 0);
  $('#list').innerHTML = `<p class="mut">${l.length} invoices · total ${money(tot)}</p>` + tbl(['Invoice', 'Date', 'Customer', 'Cashier', '>Total', '>Paid', 'Status', ''], l.slice(0, 300).map(s => `<tr><td><b>${esc(s.no)}</b></td><td>${dt(s.at)}</td><td>${esc(cust(s.customerId)?.name || 'Walk-in')}</td><td>${esc(s.user)}</td><td class="r">${money(s.total)}</td><td class="r">${money(s.paid)}</td><td><span class="badge ${s.status === 'done' ? 'b-ok' : 'b-bad'}">${s.status}${s.items.some(i => i.returned) ? ' · returns' : ''}</span></td><td class="r"><button class="btn btn-s" data-act="viewSale" data-id="${s.id}">View</button></td></tr>`));
}
I.sq = v => { sf.q = v; drawSales(); }; I.sfrom = v => { sf.from = v; drawSales(); }; I.sto = v => { sf.to = v; drawSales(); };
A.viewSale = id => { const s = db.sales.find(x => x.id === id);
  modal('Invoice ' + s.no, receipt(s), `<button class="btn" data-act="closeModal">Close</button>${isMgr() && s.status === 'done' ? `<button class="btn" data-act="adjustSale" data-id="${id}">Adjust bill</button><button class="btn btn-d" data-act="voidSale" data-id="${id}">Void</button>` : ''}${s.status === 'done' && (isMgr() || true) ? `<button class="btn" data-act="returnSale" data-id="${id}">Return items</button>` : ''}<button class="btn btn-p" data-act="printSale" data-id="${id}">🖨 Reprint</button>`); };
// Adjustments are edited and completed from the regular POS cart.
A.adjustSale = id => {
  const s = db.sales.find(x => x.id === id);
  if (!s || s.status !== 'done') return toast('Only completed bills can be adjusted', 'err');
  if (s.items.some(i => i.returned)) return toast('Bills with returns cannot be adjusted', 'err');
  if (cart.length) return toast('Finish or hold the current bill before adjusting another bill', 'err');
  closeTop(); ps.adjustmentId=id; ps.adjustmentReason=''; ps.adjustmentCustomerPending=false; ps.cust=s.customerId||''; ps.customerReady=!!cust(ps.cust); ps.customerPhone=cust(ps.cust)?.phone||''; ps.phonePadOpen=false;
  ps.q=''; ps.cat=''; ps.dType='amt'; ps.dVal=num(s.billDisc); ps.a1=''; ps.a2=''; ps.m1=s.pays?.find(p=>p.method!=='Credit')?.method||'Cash'; ps.m2='';
  cart=s.items.map(i=>({pid:i.pid,name:i.name,unit:i.unit||measureUnit(prod(i.pid)),qty:num(i.qty),price:num(i.price),disc:num(i.disc),cost:num(i.cost),dev:i.dev||null,imei:i.imei||'',warrantyM:num(i.warrantyM),returned:num(i.returned)}));
  nav('pos');
};
A.cancelSaleAdjustment = async () => { if(cart.length&&!(await confirmDlg('Cancel this bill adjustment?')))return; cart=[]; ps.adjustmentId='';ps.adjustmentReason='';ps.cust='';ps.customerReady=false;ps.customerPhone='';ps.dVal=0;ps.a1=ps.a2='';nav('sales'); };
A.completeSaleAdjustment = async (id, costApproval = null) => {
  const s=db.sales.find(x=>x.id===ps.adjustmentId); if(!s||s.status!=='done'||s.items.some(i=>i.returned))return toast('This bill can no longer be adjusted','err');
  const reason=String(ps.adjustmentReason||'').trim();
  const original=s.items.map(i=>({...i})), revised=cart.filter(i=>i.qty>0).map(i=>({...i,returned:num(i.returned||0)}));
  if(!revised.length||revised.some(i=>i.qty<0||!Number.isFinite(i.qty)||!prod(i.pid)||(measureUnit(prod(i.pid))==='each'&&!Number.isInteger(i.qty))))return toast('Keep at least one valid product and use valid quantities','err');
  const oldCounts={},newCounts={}; original.forEach(i=>{if(!i.dev)oldCounts[i.pid]=(oldCounts[i.pid]||0)+num(i.qty);}); revised.forEach(i=>{if(!i.dev)newCounts[i.pid]=(newCounts[i.pid]||0)+num(i.qty);});
  for(const pid of new Set([...Object.keys(oldCounts),...Object.keys(newCounts)])){const p=prod(pid),delta=(newCounts[pid]||0)-(oldCounts[pid]||0); if(delta>p.stock)return toast(`Only ${p.stock} additional ${p.name} in stock`,'err');}
  const t=posTotals(), discountError=posDiscountError(revised,t); if(discountError)return toast(discountError,'err');
  const losses=belowCostLines(revised,t), priorLoss=savedSaleGrossLoss(s), newLoss=r2(losses.reduce((sum,x)=>sum+x.loss,0));
  if (newLoss > priorLoss + 0.005) {
    if (!['owner', 'manager'].includes(me?.role)) return toast('A manager or owner must approve this below-cost bill adjustment.', 'err');
    const fingerprint = costApprovalFingerprint(revised, t);
    if (!costApproval || costApproval.fingerprint !== fingerprint || !String(costApproval.reason || '').trim()) {
      const summary = losses.map(x => `${x.product.name}${x.item.imei ? ` (${x.item.imei})` : ''}: cost ${money(x.cost / x.item.qty)}, final selling price ${money(x.net / x.item.qty)}, expected loss ${money(x.loss)}`).join('\n');
      const ov = modal('Below-cost adjustment approval', `<p>Adjustment ${esc(s.no)} increases the expected loss from ${money(priorLoss)} to ${money(newLoss)}.</p><pre style="white-space:pre-wrap">${esc(summary)}</pre><label class="f"><span>Approval reason *</span><input id="adjustmentCostReason" required maxlength="300" placeholder="Reason for this below-cost adjustment"></label>`, `<button class="btn" data-act="closeModal">Cancel</button><button class="btn btn-p" data-act="approveSaleAdjustment" data-id="${s.id}">Approve adjustment</button>`, true);
      ov.dataset.costApprovalFingerprint = fingerprint; return;
    }
  }
  const oldDue=r2(Math.max(0,num(s.total)-num(s.paid))), newDue=r2(Math.max(0,t.total-num(s.paid))), dueDelta=r2(newDue-oldDue), customer=cust(s.customerId);
  if(dueDelta>0.005&&customer?.limit&&num(customer.balance)+dueDelta>customer.limit)return toast('Customer credit limit exceeded','err');
  const stockDeltas={}; for(const pid of new Set([...Object.keys(oldCounts),...Object.keys(newCounts)]))stockDeltas[pid]=(oldCounts[pid]||0)-(newCounts[pid]||0);
  for (const [pid, delta] of Object.entries(stockDeltas)) if (delta > 0) {
    const p = prod(pid), removed = original.filter(item => item.pid === pid && !item.dev), restoredQty = Math.min(delta, removed.reduce((sum, item) => sum + Number(item.qty || 0), 0));
    if (restoredQty > 0 && !removed.every(item => POS_COSTING.validAmount(item.cost))) return toast(`Cannot restore ${p.name} to inventory: its original bill has an incomplete cost snapshot. Review Inventory Cost Health first.`, 'err');
    if (num(p.stock) > 0 && !POS_COSTING.validAmount(averageCostOf(p))) return toast(`Cannot adjust ${p.name}: its current average cost is incomplete. Review Inventory Cost Health first.`, 'err');
  }
  const revisedDevices=new Set(revised.filter(i=>i.dev).map(i=>i.dev));
  const removedDevices=original.filter(i=>i.dev&&!revisedDevices.has(i.dev));
  for(const i of revised.filter(i=>i.dev)){
    if(!original.some(old=>old.dev===i.dev))return toast(`Device ${i.imei||i.dev} was not on the original invoice`,'err');
  }
  for(const i of removedDevices){const p=prod(i.pid),d=p?.devs.find(x=>x.id===i.dev);if(!d||d.status!=='sold'||d.saleId!==s.id)return toast(`Device ${i.imei||i.dev} is no longer assigned to this invoice`,'err');}
  s.items=revised.map(i=>({pid:i.pid,name:i.name,unit:i.unit||measureUnit(prod(i.pid)),qty:i.qty,price:i.price,disc:i.disc,cost:i.cost,dev:i.dev,imei:i.imei,warrantyM:i.warrantyM,returned:i.returned||0}));
  s.itemsGross=t.gross;s.lineDisc=t.lineDisc;s.billDisc=t.billDisc;s.itemsNet=t.itemsNet;s.chargeLines=t.charges;s.tax=t.tax;s.total=t.total;
  for(const [pid,delta] of Object.entries(stockDeltas)){const p=prod(pid);if(delta){let unitCost=Number(averageCostOf(p));if(delta>0){const prior=original.filter(item=>item.pid===pid&&!item.dev), priorQty=prior.reduce((sum,item)=>sum+Number(item.qty||0),0), priorValue=prior.reduce((sum,item)=>sum+Number(item.qty||0)*Number(item.cost||0),0);unitCost=priorQty>0?priorValue/priorQty:unitCost;p.averageCost=POS_COSTING.movingAverage({quantity:num(p.stock),averageCost:Number(averageCostOf(p))||0,receivedQuantity:delta,receivedUnitCost:unitCost});p.cost=p.averageCost;delete p.costVerification;}p.stock=POS_MEASUREMENTS.round(p.stock+delta);move(p,-delta,'sale-adjustment',s.no,reason,{unitCost});}}
  for(const i of removedDevices){const p=prod(i.pid),d=p.devs.find(x=>x.id===i.dev);d.status='in';d.saleId='';d.soldAt='';d.warrantyEnd='';recount(p);move(p,1,'adjustment',s.no,reason||`Serialized device ${i.imei||i.dev} removed from bill`);}
  if(customer&&Math.abs(dueDelta)>0.005)customer.balance=r2(num(customer.balance)+dueDelta);
  s.change=r2(Math.max(0,num(s.paid)-s.total));const adjustment={at:nowISO(),user:me.name,reason,oldTotal:num(original.reduce((a,i)=>a+i.qty*i.price-i.disc,0)),newTotal:s.total,oldItems:original,newItems:s.items.map(i=>({...i})),dueDelta};s.adjustments=Array.isArray(s.adjustments)?s.adjustments:[];s.adjustments.push(adjustment);
  if (costApproval) { s.belowCostApproval = costApproval; s.belowCostApprovals = Array.isArray(s.belowCostApprovals) ? s.belowCostApprovals : []; s.belowCostApprovals.push(costApproval); adjustment.belowCostApproval = costApproval; }
  log('sale adjustment',`${s.no}: ${reason || 'No reason provided'} (${money(adjustment.oldTotal)} → ${money(s.total)})`);save();cart=[];ps.adjustmentId='';ps.adjustmentReason='';ps.adjustmentCustomerPending=false;ps.dVal=0;ps.a1=ps.a2='';ps.cust='';ps.customerReady=false;nav('sales');toast('Bill adjusted');
};
A.approveSaleAdjustment = async (id, el) => {
  const ov = el.closest('.ov'), reason = ($('#adjustmentCostReason')?.value || '').trim(), s = db.sales.find(x => x.id === id), totals = posTotals(), revised = cart.filter(i => i.qty > 0);
  if (!reason) return toast('Enter a reason for the below-cost adjustment approval.', 'err');
  if (!s || s.id !== ps.adjustmentId || ov?.dataset.costApprovalFingerprint !== costApprovalFingerprint(revised, totals)) { closeTop(); return toast('The cart or acquisition costs changed. Review the warning again.', 'err'); }
  if (!['owner', 'manager'].includes(me?.role)) { closeTop(); return toast('A manager or owner must approve this adjustment.', 'err'); }
  const losses = belowCostLines(revised, totals), approval = { at: nowISO(), user: me.name, userId: me.id || '', role: me.role, mode: S().belowCostMode, reason, fingerprint: ov.dataset.costApprovalFingerprint, losses: losses.map(x => ({ pid: x.item.pid, dev: x.item.dev || '', imei: x.item.imei || '', amount: x.loss })) };
  closeTop(); return A.completeSaleAdjustment(id, approval);
};
A.voidSale = async id => {
  const s = db.sales.find(x => x.id === id); if (s.items.some(i => i.returned)) return toast('Sale has returns – cannot void', 'err');
  for (const item of s.items) if (!item.dev && !POS_COSTING.validAmount(item.cost)) return toast(`Cannot void this sale safely: ${item.name} has no valid saved acquisition-cost snapshot. Review it in Inventory Cost Health first.`, 'err');
  for (const item of s.items) { const p = prod(item.pid); if (!item.dev && num(p?.stock) > 0 && !POS_COSTING.validAmount(averageCostOf(p))) return toast(`Cannot void this sale safely: ${p?.name || item.name} has an incomplete current average cost. Review Inventory Cost Health first.`, 'err'); }
  if (!(await confirmDlg(`Void invoice ${s.no}? Stock will be restored.`))) return;
  s.items.forEach(i => { const p = prod(i.pid); if (i.dev) { const d = p.devs.find(x => x.id === i.dev); d.status = 'in'; d.saleId = ''; recount(p); } else { const avg = Number(averageCostOf(p)); p.averageCost = POS_COSTING.movingAverage({ quantity: num(p.stock), averageCost: avg, receivedQuantity: Number(i.qty), receivedValue: Number(i.cost) * Number(i.qty) }); p.cost = p.averageCost; p.stock = POS_MEASUREMENTS.round(p.stock + i.qty); delete p.costVerification; } move(p, i.qty, 'void', s.no, '', { unitCost: Number(i.cost) }); });
  const c = cust(s.customerId); if (c) c.balance = r2((c.balance || 0) - (s.total - s.paid));
  s.status = 'void'; s.voidAt = nowISO(); s.voidBy = me.name; log('void', s.no); save(); document.querySelectorAll('.ov').forEach(o => o.remove()); P.sales(); toast('Invoice voided');
};
A.returnSale = id => {
  const s = db.sales.find(x => x.id === id); closeTop();
  const rows = s.items.map((i, n) => { const max = i.qty - (i.returned || 0), u=measureUnit(prod(i.pid)); return `<tr><td>${esc(i.name)}${i.imei ? `<br><small>${esc(i.imei)}</small>` : ''}</td><td>${formatMeasureQty(max)} ${esc(measureSymbol(u))}</td><td><input name="q${n}" type="number" min="0" step="${u==='each'?'1':'any'}" max="${max}" value="0" style="width:90px" ${max ? '' : 'disabled'}></td><td><label><input type="checkbox" name="r${n}" checked> restock</label></td></tr>`; }).join('');
  const ov = modal('Return – ' + s.no, `<form><div class="tw"><table><thead><tr><th>Item</th><th>Returnable</th><th>Return qty</th><th>Condition</th></tr></thead><tbody>${rows}</tbody></table></div><br><div class="fg"><label class="f"><span>Refund method</span><select name="rm">${methods().concat(['Reduce customer balance']).map(m => `<option>${esc(m)}</option>`).join('')}</select></label><label class="f"><span>Reason</span><input name="reason" value="Customer return"></label></div><p class="mut sm">Un-tick "restock" for defective items; they will NOT return to sellable stock.</p></form>`, `<button class="btn" data-act="closeModal">Cancel</button><button class="btn btn-p" data-act="doReturn" data-id="${id}">Process return</button>`);
};
A.doReturn = (id, el) => {
  const s = db.sales.find(x => x.id === id), f = el.closest('.ov').querySelector('form'), items = []; let refund = 0;
  const method = f.elements.rm.value, c = cust(s.customerId);
  if (method === 'Reduce customer balance' && !c) return toast('No customer on this invoice', 'err');
  const ratio = s.itemsNet ? s.total / s.itemsNet : 1;
  s.items.forEach((i, n) => { const q = num(f.elements['q' + n]?.value); if (q <= 0 || q > i.qty - (i.returned || 0) || (measureUnit(prod(i.pid)) === 'each' && !Number.isInteger(q))) return; const amt = r2((i.qty * i.price - i.disc) / i.qty * q * ratio); refund += amt; items.push({ n, pid: i.pid, name: i.name, qty: q, amount: amt, cost: i.cost, dev: i.dev, imei: i.imei, restock: f.elements['r' + n].checked }); });
  if (!items.length) return toast('Enter a quantity to return', 'err');
  for (const item of items) if (item.restock && !item.dev) {
    const p = prod(item.pid);
    if (!POS_COSTING.validAmount(item.cost)) return toast(`Cannot restock ${item.name}: the original bill has an incomplete acquisition-cost snapshot.`, 'err');
    if (num(p?.stock) > 0 && !POS_COSTING.validAmount(averageCostOf(p))) return toast(`Cannot restock ${item.name}: its current average cost is incomplete. Review Inventory Cost Health first.`, 'err');
  }
  refund = r2(refund); const tax = s.total ? r2(refund * s.tax / s.total) : 0;
  items.forEach(it => { const si = s.items[it.n], p = prod(it.pid); si.returned = (si.returned || 0) + it.qty;
    if (it.dev) { const d = p.devs.find(x => x.id === it.dev); d.status = it.restock ? 'in' : 'returned'; recount(p); } else if (it.restock) { const avg = Number(averageCostOf(p)); p.averageCost = POS_COSTING.movingAverage({ quantity: num(p.stock), averageCost: avg, receivedQuantity: Number(it.qty), receivedValue: Number(it.cost) * Number(it.qty) }); p.cost = p.averageCost; p.stock = POS_MEASUREMENTS.round(p.stock + it.qty); delete p.costVerification; }
    move(p, it.restock ? it.qty : 0, 'return', s.no, it.restock ? 'restocked' : 'not restocked (defective)', it.restock ? { unitCost: Number(it.cost) } : null); });
  if (method === 'Reduce customer balance') c.balance = r2((c.balance || 0) - refund);
  db.returns.push({ id: uid(), no: nextNo('ret', S().retPrefix), saleId: s.id, saleNo: s.no, at: nowISO(), day: ymd(), items, refund, tax, method, reason: f.elements.reason.value, user: me.name });
  log('return', s.no + ' ' + money(refund)); save(); document.querySelectorAll('.ov').forEach(o => o.remove()); toast('Return processed: ' + money(refund)); if ($('#list')) drawSales();
};
A.salesCSV = (id, el) => {
  const q = sf.q.toLowerCase(), header = ['Invoice', 'Date', 'Customer', 'Cashier', 'Total', 'Paid', 'Status'];
  return downloadCSV('sales.csv', () => csvRows(header, db.sales, s => [s.no, s.at, cust(s.customerId)?.name || 'Walk-in', s.user, s.total, s.paid, s.status], s => s.day >= sf.from && s.day <= sf.to && (me.role !== 'cashier' || s.user === me.name) && (!q || (s.no + (cust(s.customerId)?.name || '') + s.items.map(i => i.name + i.imei).join()).toLowerCase().includes(q)), true), el);
};

/* ================= PRODUCTS ================= */
let pf = { q: '', cat: '', st: '' }, picked = new Set();
P.products = () => {
  view(`${hdr('Products', `<button class="btn" data-act="impProd">Import CSV</button><button class="btn" data-act="expProd">Export CSV</button><button class="btn" data-act="manageLists">Categories / Brands</button><button class="btn btn-p" data-act="newProd">+ New product</button>`)}
<div class="filters"><input data-in="pq" placeholder="Search name, SKU, barcode, IMEI…" style="width:300px" value="${esc(pf.q)}">${sel('pcat', [['', 'All categories'], ...db.categories], pf.cat)}${sel('pst', [['', 'All stock'], ['low', 'Low stock'], ['out', 'Out of stock'], ['arch', 'Archived']], pf.st)}<button class="btn" data-act="labelsSel">🏷 Labels for selected</button><button class="btn btn-d" data-act="delSel">Delete selected</button></div><div id="list"></div>`); drawProducts();
};
function drawProducts() {
  const q = pf.q.toLowerCase();
  const l = db.products.filter(p => (pf.st === 'arch' ? p.active === false : p.active !== false) && (!pf.cat || p.category === pf.cat) &&
    (pf.st === 'low' ? stockOf(p) <= (p.min ?? S().lowStock) && stockOf(p) > 0 : pf.st === 'out' ? stockOf(p) <= 0 : true) &&
    (!q || (p.name + p.sku + p.barcode + (p.brand || '') + (p.model || '') + p.devs.map(d => d.imei + d.imei2).join()).toLowerCase().includes(q)));
  const shown = l.slice(0, 300);
  $('#list').innerHTML = `<p class="mut">${l.length} products · ${picked.size} selected</p>` + tbl(['!<input type="checkbox" data-in="pickAll" aria-label="Select all filtered products" title="Select all filtered products">', 'Product', 'Category', 'Barcode', '>Average cost', '>Last purchase', '>Price', '>Stock', ''], shown.map(p => { const unit = measureSymbol(measureUnit(p)); return `<tr><td><input type="checkbox" data-in="pick" data-n="${p.id}" ${picked.has(p.id) ? 'checked' : ''}></td><td><b>${esc(p.name)}</b><br><small class="mut">${esc(p.brand || '')} ${esc(p.model || '')} · ${esc(p.sku)}${p.tracked ? ' · specific identification' : ' · moving average'}</small></td><td>${esc(p.category || '')}</td><td>${esc(p.barcode)}</td><td class="r">${p.tracked ? 'per device' : `${money(averageCostOf(p))} / ${esc(unit)}`}</td><td class="r">${p.lastPurchaseCost == null ? '—' : `${money(p.lastPurchaseCost)} / ${esc(unit)}`}</td><td class="r">${money(p.price)} / ${esc(unit)}</td><td class="r"><span class="badge ${stockOf(p) <= 0 ? 'b-bad' : stockOf(p) <= (p.min ?? S().lowStock) ? 'b-warn' : 'b-ok'}">${formatMeasureQty(stockOf(p))} ${esc(unit)}</span></td><td class="r" style="white-space:nowrap">${p.tracked ? `<button class="btn btn-s" data-act="devices" data-id="${p.id}">IMEI</button> ` : ''}<button class="btn btn-s" data-act="hist" data-id="${p.id}">History</button> <button class="btn btn-s" data-act="editProd" data-id="${p.id}">Edit</button> <button class="btn btn-s" data-act="dupProd" data-id="${p.id}">Copy</button> <button class="btn btn-s btn-d" data-act="delProd" data-id="${p.id}">Delete</button> <button class="btn btn-s btn-d" data-act="archProd" data-id="${p.id}">${p.active === false ? 'Restore' : 'Archive'}</button></td></tr>`; }));
  const selectAll = $('#list [data-in="pickAll"]');
  if (selectAll) {
    const selectedCount = l.filter(p => picked.has(p.id)).length;
    selectAll.checked = l.length > 0 && selectedCount === l.length;
    selectAll.indeterminate = selectedCount > 0 && selectedCount < l.length;
    selectAll.disabled = l.length === 0;
  }
}
I.pq = v => { pf.q = v; drawProducts(); }; I.pcat = v => { pf.cat = v; drawProducts(); }; I.pst = v => { pf.st = v; drawProducts(); };
I.pick = (v, el) => { el.checked ? picked.add(el.dataset.n) : picked.delete(el.dataset.n); drawProducts(); };
I.pickAll = v => {
  const q = pf.q.toLowerCase();
  const matching = db.products.filter(p => (pf.st === 'arch' ? p.active === false : p.active !== false) && (!pf.cat || p.category === pf.cat) &&
    (pf.st === 'low' ? stockOf(p) <= (p.min ?? S().lowStock) && stockOf(p) > 0 : pf.st === 'out' ? stockOf(p) <= 0 : true) &&
    (!q || (p.name + p.sku + p.barcode + (p.brand || '') + (p.model || '') + p.devs.map(d => d.imei + d.imei2).join()).toLowerCase().includes(q)));
  matching.forEach(p => v ? picked.add(p.id) : picked.delete(p.id));
  drawProducts();
};
const prodFields = (p = {}) => [
  { k: 'name', l: 'Product name', v: p.name, req: 1, cls: 'full' }, { k: 'brand', l: 'Brand', t: 'select', v: p.brand, o: ['', ...db.brands] }, { k: 'category', l: 'Category', t: 'select', v: p.category, o: ['', ...db.categories] },
  { k: 'model', l: 'Model / Variant (e.g. 8GB/256GB Black)', v: p.model }, { k: 'sku', l: 'SKU (blank = auto)', v: p.sku }, { k: 'barcode', l: 'Barcode (blank = auto)', v: p.barcode },
  { k: 'unit', l: 'Base stock and pricing unit', t: 'select', v: measureUnit(p), o: allMeasureOptions },
  { k: 'defaultCost', l: 'Default acquisition cost for new stock (per base unit)', t: 'number', v: defaultCostOf(p) ?? 0, req: 1 }, { k: 'price', l: 'Selling price (per base unit)', t: 'number', v: p.price ?? 0, req: 1 }, { k: 'wholesale', l: 'Wholesale price (per base unit)', t: 'number', v: p.wholesale ?? 0 }, { k: 'minPrice', l: 'Minimum selling price (per base unit)', t: 'number', v: p.minPrice ?? 0 },
  ...(p.id ? [] : [{ k: 'stock', l: 'Opening stock (in selected unit)', t: 'number', v: 0 }]), { k: 'min', l: 'Low-stock level (selected unit)', t: 'number', v: p.min ?? S().lowStock }, { k: 'warranty', l: 'Warranty (months)', t: 'number', v: p.warranty ?? 0 },
  { k: 'tracked', l: 'Track by IMEI / serial number (phones, watches)', t: 'checkbox', v: p.tracked, cls: 'full' }, { k: 'notes', l: 'Notes', t: 'textarea', v: p.notes, cls: 'full' }];
async function saveProduct(p, v) {
  if (![v.defaultCost, v.price, v.wholesale, v.minPrice].every(x => Number.isFinite(x) && x >= 0)) return 'Costs and selling prices must be valid non-negative amounts. Enter zero only when it is intentional.';
  if (!POS_MEASUREMENTS.resolve(v.unit)) return 'Choose a valid stock unit';
  if (!Number.isFinite(num(v.min)) || num(v.min) < 0 || (!p.id && (!Number.isFinite(num(v.stock)) || num(v.stock) < 0))) return 'Opening stock and low-stock level must be valid non-negative quantities.';
  if (v.tracked && v.unit !== 'each') return 'IMEI/serial tracked products must use Each';
  if (!p.id && v.tracked && num(v.stock) > 0) return 'Register IMEI/serial-tracked opening stock through Purchases & Goods Receiving so each device has its own acquisition cost.';
  const hasUnitHistory = p.id && (db.sales.some(s => s.items.some(i => i.pid === p.id)) || db.purchases.some(s => s.lines?.some(i => i.pid === p.id)) || db.moves.some(m => m.pid === p.id));
  if (p.id && measureUnit(p) !== v.unit && (stockOf(p) !== 0 || hasUnitHistory)) return 'This product has stock or transaction history. Create a new product to use a different base unit.';
  if (p.id && !!p.tracked !== !!v.tracked && (stockOf(p) > 0 || db.sales.some(s => s.items.some(i => i.pid === p.id)) || db.purchases.some(x => x.lines?.some(i => i.pid === p.id)))) return 'This product has stock or transaction history. Do not change its serial-tracking type; create a new product instead.';
  if (v.unit === 'each' && (!Number.isInteger(num(v.min)) || (!p.id && !Number.isInteger(num(v.stock))))) return 'Each-unit stock quantities must be whole numbers';
  if (p.id && Number(defaultCostOf(p)) !== Number(v.defaultCost) && stockOf(p) > 0) {
    let explanation;
    if (p.tracked) {
      const inStock = p.devs.filter(d => d.status === 'in');
      const costList = inStock.map(d => `${d.imei || d.id}: ${costState(d.cost) === 'valid' || costState(d.cost) === 'zero' ? money(d.cost) : `Cost ${costState(d.cost)}`}`).join('\n') || 'No in-stock devices';
      explanation = `${p.name}\nDefault product cost: ${money(defaultCostOf(p))} → ${money(v.defaultCost)}\nExisting inventory: ${inStock.length} device(s)\n${costList}\n\nThis changes the default for future entries only. Existing device acquisition costs, sales and inventory valuation stay unchanged. Use Inventory Cost Health to correct a verified device cost.`;
    } else {
      const currentValue = r2(stockOf(p) * num(averageCostOf(p)));
      explanation = `${p.name}\nPrevious default cost: ${money(defaultCostOf(p))}\nNew default cost: ${money(v.defaultCost)}\nExisting average inventory cost: ${money(averageCostOf(p))} / ${measureUnit(p)}\nCurrent selling price: ${money(p.price)} / ${measureUnit(p)}\nExisting stock value remains ${money(currentValue)}\nExpected margin on new stock changes from ${money(num(p.price) - Number(defaultCostOf(p)))} to ${money(num(p.price) - Number(v.defaultCost))} per ${measureUnit(p)}.\n\nThis changes the default for new stock only. It does not revalue existing stock or rewrite past sale snapshots.`;
    }
    if (!(await confirmDlg(explanation, 'Update default cost'))) return false;
  }
  const dup = db.products.find(x => x.id !== p.id && v.barcode && x.barcode === v.barcode); if (dup) return 'Barcode already used by ' + dup.name;
  const dupS = db.products.find(x => x.id !== p.id && v.sku && x.sku === v.sku); if (dupS) return 'SKU already used by ' + dupS.name;
  if (p.id && (p.price !== v.price || Number(defaultCostOf(p)) !== Number(v.defaultCost))) log('price change', `${p.name}: default cost ${defaultCostOf(p)}→${v.defaultCost}, price ${p.price}→${v.price}`);
  const isNew = !p.id; if (isNew) { p.id = uid(); p.devs = []; p.stock = 0; p.active = true; p.created = nowISO(); db.products.push(p); }
  const { stock, ...rest } = v; Object.assign(p, rest);
  p.costMethod = p.tracked ? 'specific-identification' : 'moving-weighted-average';
  p.defaultCost = v.defaultCost;
  if (isNew) p.averageCost = v.defaultCost;
  else if (p.averageCost === undefined) p.averageCost = p.tracked ? null : p.cost;
  p.cost = p.tracked ? v.defaultCost : (p.averageCost ?? v.defaultCost);
  if (!p.sku) { db.counters.sku++; p.sku = 'SKU' + String(db.counters.sku).padStart(5, '0'); }
  if (!p.barcode) p.barcode = newBarcode();
  if (isNew && !p.tracked && stock > 0) { p.stock = stock; move(p, stock, 'opening', '', 'Opening stock', { unitCost: p.averageCost }); }
  save(); P.products();
}
A.newProd = () => { const p = {}; formModal('New product', prodFields(), v => saveProduct(p, v), 'Create', true); };
A.editProd = id => { const p = prod(id); formModal('Edit product', prodFields(p), v => saveProduct(p, v), 'Save', true); };
A.dupProd = id => { const p = prod(id), n = { ...p, name: p.name + ' (copy)', sku: '', barcode: '' }; delete n.id; n.devs = []; formModal('Duplicate product', prodFields(n).filter(f => f.k !== 'stock'), v => saveProduct({}, v), 'Create', true); };
A.delProd = async id => { const p = prod(id); if (!p) return; await deleteProducts([p]); };
A.delSel = async () => { const ps = db.products.filter(p => picked.has(p.id)); if (!ps.length) return toast('Select products first', 'err'); await deleteProducts(ps); };
async function deleteProducts(ps) {
  const ids = new Set(ps.map(p => p.id));
  const sold = db.sales.some(s => s.items.some(i => ids.has(i.pid)));
  const purchased = db.purchases.some(p => p.lines.some(i => ids.has(i.pid)));
  if (sold || purchased) return toast('Some selected products are in sales or purchase history. Archive them instead so records stay available.', 'err');
  if (!(await confirmDlg(`Permanently delete ${ps.length} product${ps.length === 1 ? '' : 's'}? This cannot be undone.`, 'Delete'))) return;
  db.products = db.products.filter(p => !ids.has(p.id));
  picked = new Set([...picked].filter(id => !ids.has(id)));
  ps.forEach(p => log('product deleted', p.name)); save(); P.products(); toast(`${ps.length} product${ps.length === 1 ? '' : 's'} deleted`);
}
A.archProd = id => { const p = prod(id); p.active = p.active === false; log('archive', p.name); save(); P.products(); };
A.hist = id => { const p = prod(id), unit = measureSymbol(measureUnit(p));
  modal('Stock history – ' + p.name, tbl(['Date', 'Type', `>Qty (${unit})`, 'Ref', 'Note', 'User'], db.moves.filter(m => m.pid === id).slice(0, 200).map(m => `<tr><td>${dt(m.at)}</td><td>${m.type}</td><td class="r">${formatMeasureQty(m.qty)} ${esc(unit)}</td><td>${esc(m.ref)}</td><td>${esc(m.note)}</td><td>${esc(m.user)}</td></tr>`)), '', true); };
A.manageLists = () => {
  const box = (key, title) => `<div><b>${title}</b><div class="filters" style="margin:6px 0"><input id="add_${key}" placeholder="Add new…"><button class="btn btn-p btn-s" data-act="addList" data-id="${key}">Add</button></div>${db[key].map((x, i) => `<div class="tot" style="gap:8px"><span>${esc(x)}</span><span class="sp"></span><button class="btn btn-s" data-act="editList" data-id="${key}|${i}">Edit</button><button class="btn btn-s btn-d" data-act="delList" data-id="${key}|${i}">Remove</button></div>`).join('') || '<div class="mut">No entries yet</div>'}</div>`;
  modal('Product categories & brands', `<div class="fg"><div class="full">${box('categories', 'Product categories')}</div><div class="full">${box('brands', 'Brands')}</div></div>`, '', true);
};
A.addList = k => { const input = $('#add_' + k), v = input.value.trim(); if (!v) return; if (db[k].some(x => x.toLowerCase() === v.toLowerCase())) return toast(`${v} already exists`, 'err'); db[k].push(v); save(); closeTop(); A.manageLists(); };
A.editList = id => {
  const [k, rawIndex] = id.split('|'), index = Number(rawIndex), old = db[k]?.[index]; if (old == null) return;
  formModal(`Edit ${k === 'categories' ? 'category' : 'brand'}`, [{ k: 'name', l: 'Name', v: old, req: 1 }], ({ name }) => {
    if (db[k].some((x, i) => i !== index && x.toLowerCase() === name.toLowerCase())) return `${name} already exists`;
    db[k][index] = name;
    const productField = k === 'categories' ? 'category' : k === 'brands' ? 'brand' : null;
    if (productField) db.products.forEach(p => { if (p[productField] === old) p[productField] = name; });
    log('list edit', `${k}: ${old} → ${name}`); save(); A.manageLists();
  }, 'Save');
};
A.delList = async id => {
  const [k, rawIndex] = id.split('|'), index = Number(rawIndex), value = db[k]?.[index]; if (value == null) return;
  const field = k === 'categories' ? 'category' : k === 'brands' ? 'brand' : null;
  const used = field ? db.products.filter(p => p[field] === value).length : 0;
  if (used && !(await confirmDlg(`Remove “${value}”? It is assigned to ${used} product${used === 1 ? '' : 's'}; those assignments will be cleared.`))) return;
  if (field && used) db.products.forEach(p => { if (p[field] === value) p[field] = ''; });
  db[k].splice(index, 1); log('list remove', `${k}: ${value}`); save(); closeTop(); A.manageLists();
};
A.expProd = (id, el) => downloadCSV('products.csv', () => csvRows(['name', 'sku', 'barcode', 'category', 'brand', 'model', 'cost', 'defaultCost', 'averageCost', 'lastPurchaseCost', 'price', 'stock', 'min', 'tracked', 'unit'], db.products, p => [p.name, p.sku, p.barcode, p.category, p.brand, p.model, p.averageCost ?? p.cost, defaultCostOf(p), p.tracked ? '' : averageCostOf(p), p.lastPurchaseCost ?? '', p.price, stockOf(p), p.min, p.tracked ? 1 : 0, measureUnit(p)]), el);
A.impProd = () => {
  modal('Import products (CSV)', `<p>Columns: <code>name,sku,barcode,category,brand,model,cost,price,stock,min,tracked,unit</code>. The unit column accepts any listed base unit ID (for example each, cm, m, ft, g, kg, mL, L, or ft2). Cost, price, stock, and minimum stock use that unit. Existing barcodes/SKUs are skipped, nothing is overwritten.</p>`, `<button class="btn" data-act="tplProd">Download template</button><button class="btn btn-p" data-act="pickProdCSV">Choose CSV file</button>`);
};
A.tplProd = () => download('products_template.csv', toCSV([['name', 'sku', 'barcode', 'category', 'brand', 'model', 'cost', 'price', 'stock', 'min', 'tracked', 'unit'], ['Samsung Charger 25W', '', '', 'Chargers', 'Brand', '25W', 1200, 1990, 10, 3, 0, 'each'], ['Rice', '', '', 'Groceries', '', '', 250, 350, 20, 2, 0, 'kg']]));
A.pickProdCSV = () => pickFile('.csv', txt => {
  const rows = parseCSV(txt), h = rows.shift().map(x => x.trim().toLowerCase()), g = (r, k) => (r[h.indexOf(k)] || '').trim(); let ok = 0; const errs = [];
  rows.forEach((r, i) => { const name = g(r, 'name'); if (!name) return errs.push(`Row ${i + 2}: no name`);
    const bc = g(r, 'barcode'), sk = g(r, 'sku'); if ((bc && db.products.some(p => p.barcode === bc)) || (sk && db.products.some(p => p.sku === sk))) return errs.push(`Row ${i + 2}: duplicate barcode/SKU – skipped`);
    const rawCost = g(r, 'cost'), rawPrice = g(r, 'price'), cost = Number(rawCost), price = Number(rawPrice), rawStock = g(r, 'stock'), stock = rawStock === '' ? 0 : Number(rawStock), rawMin = g(r, 'min'), min = rawMin === '' ? S().lowStock : Number(rawMin);
    if (rawCost === '' || !Number.isFinite(cost) || cost < 0) return errs.push(`Row ${i + 2}: cost is missing, invalid or negative – skipped`);
    if (rawPrice === '' || !Number.isFinite(price) || price < 0) return errs.push(`Row ${i + 2}: selling price is missing, invalid or negative – skipped`);
    if (!Number.isFinite(stock) || stock < 0) return errs.push(`Row ${i + 2}: opening stock is invalid or negative – skipped`);
    if (!Number.isFinite(min) || min < 0) return errs.push(`Row ${i + 2}: minimum stock level is invalid or negative – skipped`);
    const rawUnit = g(r, 'unit') || 'each', unit = POS_MEASUREMENTS.resolve(rawUnit)?.id, tracked = ['1', 'true', 'yes'].includes(g(r, 'tracked').toLowerCase()); if (!unit || (tracked && unit !== 'each')) return errs.push(`Row ${i + 2}: unsupported unit for product – skipped`);
    if (unit === 'each' && (!Number.isInteger(min) || !tracked && !Number.isInteger(stock))) return errs.push(`Row ${i + 2}: Each-unit stock and minimum levels must be whole numbers – skipped`);
    if (tracked && stock > 0) return errs.push(`Row ${i + 2}: serial-tracked opening stock must be received with device records – skipped`);
    const p = { id: uid(), name, sku: sk, barcode: bc, category: g(r, 'category'), brand: g(r, 'brand'), model: g(r, 'model'), cost, defaultCost: cost, averageCost: cost, lastPurchaseCost: null, costMethod: tracked ? 'specific-identification' : 'moving-weighted-average', price, min, unit, tracked, devs: [], stock: 0, active: true, created: nowISO() };
    if (!p.sku) { db.counters.sku++; p.sku = 'SKU' + String(db.counters.sku).padStart(5, '0'); } if (!p.barcode) p.barcode = newBarcode();
    if (g(r, 'category') && !db.categories.includes(p.category)) db.categories.push(p.category); if (p.brand && !db.brands.includes(p.brand)) db.brands.push(p.brand);
    if (!p.tracked && stock > 0) { p.stock = stock; move(p, p.stock, 'opening', '', 'CSV import', { unitCost: p.averageCost }); } db.products.push(p); ok++; });
  save(); closeTop(); P.products(); modal('Import result', `<p><b>${ok}</b> imported, <b>${errs.length}</b> skipped.</p><pre style="white-space:pre-wrap">${esc(errs.join('\n'))}</pre>`);
});

/* ---- IMEI devices ---- */
A.devices = id => {
  if (!['owner', 'manager'].includes(me?.role)) return toast('Only managers and owners can view acquisition costs.', 'err');
  const p = prod(id), st = ['in', 'reserved', 'sold', 'returned', 'inspection', 'repair', 'supplier-returned', 'written-off'];
  const ov = modal('Devices – ' + p.name, `<div class="filters"><input data-in="devsearch" data-n="${p.id}" placeholder="Search IMEI…" style="flex:1"></div><div id="deviceList">${tbl(['IMEI / Serial', 'IMEI 2', 'Status', '>Acquisition cost', '>Master cost', '>Selling / result', 'Purchase ref', 'Sales ref', 'Corrections', 'Stock status'], p.devs.map(d => {
    const cost = resolvedCost(p, d), sale = db.sales.find(s => (s.items || []).some(i => i.dev === d.id)), item = sale?.items.find(i => i.dev === d.id);
    const lineNet = item ? Number(item.qty || 0) * Number(item.price || 0) - Number(item.disc || 0) : 0, beforeBill = sale ? sale.items.reduce((sum, x) => sum + Number(x.qty || 0) * Number(x.price || 0) - Number(x.disc || 0), 0) : 0;
    const sell = item ? (lineNet - (beforeBill > 0 ? Number(sale.billDisc || 0) * lineNet / beforeBill : 0)) / Math.max(1, Number(item.qty || 1)) : Number(p.price), profit = cost.value === null ? null : r2(sell - cost.value);
    return `<tr data-device-search="${esc(`${d.imei} ${d.imei2 || ''}`.toLowerCase())}"><td>${esc(d.imei)}</td><td>${esc(d.imei2 || '')}</td><td>${esc(d.status)}</td><td class="r">${cost.value === null ? `Missing / ${cost.state}` : money(cost.value)}</td><td class="r">${money(p.cost)}</td><td class="r">${money(sell)}${profit === null ? '' : `<br><small class="${profit < 0 ? 'b-bad' : 'mut'}">Expected ${profit < 0 ? 'loss' : 'profit'} ${money(Math.abs(profit))}</small>`}</td><td>${esc(d.purchase || 'Opening stock')}</td><td>${esc(sale?.no || '')}</td><td>${d.costHistory?.length || 0}</td><td><select data-in="devst" data-n="${p.id}|${d.id}">${st.map(x => `<option ${x === d.status ? 'selected' : ''}>${x}</option>`).join('')}</select></td></tr>`;
  }), 'No devices yet')}</div>
<br><b>Add devices (one per line: IMEI or IMEI,IMEI2)</b><textarea id="newdevs" rows="4" style="width:100%" placeholder="356938035643809"></textarea><label class="f"><span>Unit cost for these devices (opening stock)</span><input id="devcost" type="number" min="0" step="0.01" required value="${defaultCostOf(p)}"></label><label class="f"><span>Cost verification reason (required if zero)</span><input id="devreason" maxlength="500" placeholder="Supplier invoice or other evidence"></label>`, `<button class="btn" data-act="closeModal">Close</button><button class="btn btn-p" data-act="addDevs" data-id="${id}">Add devices</button>`, true);
  ov.dataset.productId = p.id;
};
I.devsearch = (v, el) => { const ov = el.closest('.ov'), p = prod(el.dataset.n); if (!ov || !p) return; const q = v.toLowerCase(); ov.querySelectorAll('[data-device-search]').forEach(row => { row.hidden = !row.dataset.deviceSearch.includes(q); }); };
I.devst = (v, el) => { const [pid, did] = el.dataset.n.split('|'), p = prod(pid), d = p.devs.find(x => x.id === did); if (d.voidPurchase) { el.value = d.status; return toast(`Device ${d.imei} was removed with voided purchase ${d.voidPurchase}`, 'err'); } log('device status', `${d.imei}: ${d.status}→${v}`); d.status = v; recount(p); move(p, 0, 'device-status', d.imei, v); save(); };
A.addDevs = id => { const p = prod(id), r = parseDevices($('#newdevs').value); if (r.errors.length) return toast(r.errors.join('; '), 'err');
  const raw = $('#devcost').value, cost = Number(raw); if (raw === '' || !Number.isFinite(cost) || cost < 0) return toast('Enter a valid non-negative unit cost. Use zero only when it is intentional.', 'err');
  const reason = ($('#devreason')?.value || '').trim(); if (cost === 0 && (!['owner', 'manager'].includes(me?.role) || !reason)) return toast('A manager or owner must verify zero-cost devices and enter the supporting reason.', 'err');
  const at = nowISO(), verification = cost === 0 ? { kind: 'zero-cost-confirmation', value: 0, at, user: me.name, reason } : null;
  r.items.forEach(x => p.devs.push({ id: uid(), imei: x.imei, imei2: x.imei2, status: 'in', cost, at, ...(verification ? { costVerification: verification } : {}) })); recount(p); if (r.items.length) move(p, r.items.length, 'opening', '', 'Devices added', { unitCost: cost, ...(verification ? { costReview: { at, user: me.name, userId: me.id || '', role: me.role, reason, deviceImeis: r.items.map(x => x.imei) } } : {}) }); log('devices added', p.name + ' x' + r.items.length); save(); closeTop(); A.devices(id); drawProducts && $('#list') && drawProducts(); };

/* ================= BARCODE LABELS ================= */
let lq = {};
P.barcodes = () => {
  const s = S();
  view(`${hdr('Barcode Labels', '<button class="btn btn-p" data-act="printLabels">🖨 Print labels</button>')}
<div class="card" style="margin-bottom:14px"><div class="fg" style="grid-template-columns:repeat(6,1fr)">${[['labelW', 'Label width (mm)'], ['labelH', 'Label height (mm)'], ['labelCols', 'Columns']].map(([k, l]) => `<label class="f"><span>${l}</span><input type="number" data-in="lset" data-n="${k}" value="${s[k]}"></label>`).join('')}
${[['labelBiz', 'Business name'], ['labelName', 'Product name'], ['labelSku', 'SKU'], ['labelPrice', 'Price']].map(([k, l]) => `<label class="f ck"><input type="checkbox" data-in="lchk" data-n="${k}" ${s[k] ? 'checked' : ''}> ${l}</label>`).join('')}</div></div>
<div class="filters"><input data-in="lsearch" placeholder="Search product…" style="width:300px"></div><div id="list"></div>`);
  const search = $('[data-in="lsearch"]');
  search?.closest('.filters')?.insertAdjacentHTML('beforebegin', `<div class="card" style="margin-bottom:14px"><h3>Printer page and alignment</h3><p class="mut">Auto center places labels on the configured paper. Set page size to match the printer driver, then use offsets to calibrate feed alignment.</p><div class="fg" style="grid-template-columns:repeat(4,minmax(130px,1fr))">${[['labelPageW','Paper width (mm)'],['labelPageH','Paper height (mm)'],['labelMarginTop','Top margin (mm)'],['labelMarginRight','Right margin (mm)'],['labelMarginBottom','Bottom margin (mm)'],['labelMarginLeft','Left margin (mm)'],['labelGapX','Horizontal gap (mm)'],['labelGapY','Vertical gap (mm)'],['labelPadding','Label inner padding (mm)'],['labelOffsetX','Manual X offset (mm)'],['labelOffsetY','Manual Y offset (mm)']].map(([k,l]) => `<label class="f"><span>${l}</span><input type="number" step="0.5" data-in="lset" data-n="${k}" value="${s[k] ?? 0}"></label>`).join('')}<label class="f ck"><input type="checkbox" data-in="lchk" data-n="labelAutoAlign" ${s.labelAutoAlign !== false ? 'checked' : ''}> Auto center labels</label></div></div>`);
  drawLabelList('');
};
function drawLabelList(q) {
  q = q.toLowerCase(); const l = db.products.filter(p => p.active !== false && (!q || (p.name + p.sku + p.barcode).toLowerCase().includes(q))).slice(0, 200);
  $('#list').innerHTML = tbl(['Product', 'Barcode', 'Preview', '>Copies'], l.map(p => `<tr><td><b>${esc(p.name)}</b><br><small class="mut">${esc(p.sku)}</small></td><td>${esc(p.barcode)}</td><td style="background:#fff">${barcodeSVG(p.barcode, 28, 1)}</td><td class="r"><input type="number" min="0" data-in="lqty" data-n="${p.id}" value="${lq[p.id] || (picked.has(p.id) ? 1 : 0)}" style="width:70px"></td></tr>`));
}
I.lsearch = v => drawLabelList(v); I.lqty = (v, el) => { lq[el.dataset.n] = Math.max(0, Math.floor(num(v))); };
I.lset = (v, el) => { const k = el.dataset.n; const offset = k === 'labelOffsetX' || k === 'labelOffsetY'; const nonNegative = /^label(Margin|Gap|Padding)/.test(k); S()[k] = offset ? num(v) : nonNegative ? Math.max(0, num(v)) : Math.max(1, k === 'labelCols' ? Math.floor(num(v)) : num(v)); save(); };
I.lchk = (v, el) => { S()[el.dataset.n] = el.checked; save(); };
A.labelsSel = () => { lq = {}; picked.forEach(id => lq[id] = 1); if (!picked.size) return toast('Tick products first', 'err'); nav('barcodes'); };
A.printLabels = () => {
  const s = S(), items = []; db.products.forEach(p => { const n = lq[p.id] || 0; for (let i = 0; i < n; i++) items.push(p); });
  if (!items.length) return toast('Set copies for at least one product', 'err');
  const html = items.map(p => `<div class="lb">${s.labelBiz ? `<div class="t">${esc(s.business)}</div>` : ''}${s.labelName ? `<div class="n">${esc(p.name)}</div>` : ''}${barcodeSVG(p.barcode, Math.max(s.labelH * 0.9 * 0.9 * 1, 20), 1.2).replace('<svg', '<svg style="max-width:100%;height:auto"')}<div class="c">${esc(p.barcode)}${s.labelSku ? ' · ' + esc(p.sku) : ''}</div>${s.labelPrice ? `<div class="p">${money(p.price)} / ${esc(measureSymbol(measureUnit(p)))}</div>` : ''}</div>`).join('');
  const pageW = Math.max(1, num(s.labelPageW || 210)), pageH = Math.max(1, num(s.labelPageH || 297));
  const mt = Math.max(0, num(s.labelMarginTop ?? 3)), mr = Math.max(0, num(s.labelMarginRight ?? 3)), mb = Math.max(0, num(s.labelMarginBottom ?? 3)), ml = Math.max(0, num(s.labelMarginLeft ?? 3));
  const gapX = Math.max(0, num(s.labelGapX ?? 1)), gapY = Math.max(0, num(s.labelGapY ?? 1)), padding = Math.max(0, num(s.labelPadding ?? 1));
  const offsetX = num(s.labelOffsetX || 0), offsetY = num(s.labelOffsetY || 0);
  const align = s.labelAutoAlign !== false ? 'center' : 'start';
  const css = `@page{size:${pageW}mm ${pageH}mm;margin:${mt}mm ${mr}mm ${mb}mm ${ml}mm}html,body{margin:0}.g{display:grid;grid-template-columns:repeat(${Math.max(1,Math.floor(num(s.labelCols)))},${Math.max(1,num(s.labelW))}mm);column-gap:${gapX}mm;row-gap:${gapY}mm;justify-content:${align};position:relative;left:${offsetX}mm;top:${offsetY}mm}.lb{width:${Math.max(1,num(s.labelW))}mm;height:${Math.max(1,num(s.labelH))}mm;overflow:hidden;text-align:center;border:.1mm dashed #bbb;padding:${padding}mm;box-sizing:border-box;page-break-inside:avoid;break-inside:avoid;font-size:7pt}.t{font-size:6pt}.n{font-weight:bold;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.c{font-size:6pt}.p{font-weight:bold;font-size:9pt}`;
  printHTML(`<div class="g">${html}</div>`, css, 'Labels', { pageSizeMm: { width: pageW, height: pageH } });
};

/* ================= INVENTORY ================= */
let invf = { q: '', st: '' };
P.inventory = () => {
  const valuation = stockValueSummary();
  view(`${hdr('Inventory', '<button class="btn" data-act="invCSV">Export CSV</button><button class="btn" data-act="stocktake">Stocktake</button>')}<div class="cards"><div class="card stat acc"><small>Stock value (recorded cost)</small><b>${money(valuation.value)}</b>${valuation.incomplete ? `<small class="b-bad">Incomplete: ${valuation.incomplete} cost record(s) need review</small>` : ''}</div><div class="card stat"><small>Products in stock</small><b>${db.products.filter(p => p.active !== false && stockOf(p) > 0).length}</b></div><div class="card stat"><small>Low stock</small><b>${db.products.filter(p => p.active !== false && stockOf(p) > 0 && stockOf(p) <= (p.min ?? S().lowStock)).length}</b></div><div class="card stat"><small>Out of stock</small><b>${db.products.filter(p => p.active !== false && stockOf(p) <= 0).length}</b></div></div>
<div class="filters"><input data-in="iq" placeholder="Search…" style="width:280px">${sel('ist', [['', 'All'], ['low', 'Low stock'], ['out', 'Out of stock']], invf.st)}</div><div id="list"></div><br><h3>Recent stock movements</h3>${tbl(['Date', 'Product', 'Type', '>Qty', 'Ref', 'User'], db.moves.slice(0, 40).map(m => { const unit = measureSymbol(prod(m.pid)?.unit || 'each'); return `<tr><td>${dt(m.at)}</td><td>${esc(m.name)}</td><td>${esc(m.type)}</td><td class="r">${formatMeasureQty(m.qty)} ${esc(unit)}</td><td>${esc(m.ref)} ${esc(m.note)}</td><td>${esc(m.user)}</td></tr>`; }))}`); drawInv();
};
function drawInv() { const q = invf.q.toLowerCase();
  const l = db.products.filter(p => p.active !== false && (!q || (p.name + p.sku + p.barcode).toLowerCase().includes(q)) && (invf.st === 'low' ? stockOf(p) > 0 && stockOf(p) <= (p.min ?? S().lowStock) : invf.st === 'out' ? stockOf(p) <= 0 : true));
  $('#list').innerHTML = tbl(['Product', '>Stock', '>Average cost', '>Last purchase', '>Recorded value', ''], l.slice(0, 300).map(p => { const value = productStockValue(p), unit = measureSymbol(measureUnit(p)); return `<tr><td>${esc(p.name)}</td><td class="r">${formatMeasureQty(stockOf(p))} ${esc(unit)}</td><td class="r">${p.tracked ? 'per device' : `${money(averageCostOf(p))} / ${esc(unit)}`}</td><td class="r">${p.lastPurchaseCost == null ? '—' : `${money(p.lastPurchaseCost)} / ${esc(unit)}`}</td><td class="r">${money(value.value)}${value.incomplete ? `<br><small class="b-bad">${value.incomplete} missing / invalid</small>` : ''}</td><td class="r">${p.tracked ? '<span class="mut sm">per device</span>' : `<button class="btn btn-s" data-act="adjust" data-id="${p.id}">Adjust</button>`}</td></tr>`; })); }
I.iq = v => { invf.q = v; drawInv(); }; I.ist = v => { invf.st = v; drawInv(); };
A.adjust = id => { const p = prod(id), baseUnit = measureUnit(p); formModal('Adjust stock – ' + p.name, [{ k: 'qty', l: 'Change (+ add / − remove)', t: 'number', v: 0 }, { k: 'unit', l: 'Measurement', t: 'select', v: baseUnit, o: measureOptions(baseUnit) }, { k: 'unitCost', l: 'Unit cost for added stock (base unit)', t: 'number', v: averageCostOf(p) ?? defaultCostOf(p) ?? 0 }, { k: 'type', l: 'Reason', t: 'select', o: ['Correction', 'Damaged', 'Lost', 'Found', 'Expired/Obsolete', 'Other'] }, { k: 'note', l: 'Note (required for unusual or zero cost)', cls: 'full' }], v => {
  const delta = POS_MEASUREMENTS.convert(v.qty, v.unit, baseUnit); if (!Number.isFinite(delta) || !delta) return 'Enter a valid non-zero quantity'; if (p.stock + delta < -1e-9) return 'Cannot go below zero'; if (baseUnit === 'each' && !Number.isInteger(p.stock + delta)) return 'Each-unit stock must remain a whole number'; const change = POS_MEASUREMENTS.round(delta), before = num(averageCostOf(p));
  let costReview = null; const priorCostVerification = p.costVerification;
  if (change > 0) { if (num(p.stock) > 0 && !POS_COSTING.validAmount(averageCostOf(p))) return 'Verify the existing average cost before adding stock'; if (!POS_COSTING.validAmount(v.unitCost)) return 'Enter a valid non-negative cost for added stock'; const baseline = num(p.stock) > 0 ? averageCostOf(p) : defaultCostOf(p), zeroNeedsReview = Number(v.unitCost) === 0 && Number(p.costVerification?.value) !== 0, unusual = zeroNeedsReview || POS_COSTING.abnormalVariance(baseline, v.unitCost, 30); if (unusual) { if (!['owner', 'manager'].includes(me?.role)) return 'Only a manager or owner can verify an unusual or zero stock cost'; if (!String(v.note || '').trim()) return 'A manager or owner must enter the invoice or count evidence in Note'; const at = nowISO(); costReview = { at, user: me.name, userId: me.id || '', role: me.role, reason: v.note.trim() }; } const next = POS_COSTING.movingAverage({ quantity: num(p.stock), averageCost: before, receivedQuantity: change, receivedUnitCost: v.unitCost }); if (!Number.isFinite(next)) return 'Could not calculate the new average cost'; p.averageCost = next; p.cost = next; delete p.costVerification; if (next === 0 && Number(v.unitCost) === 0 && (costReview || Number(priorCostVerification?.value) === 0)) p.costVerification = costReview ? { kind: 'zero-cost-confirmation', value: 0, at: costReview.at, user: me.name, reason: costReview.reason } : priorCostVerification; }
  p.stock = POS_MEASUREMENTS.round(p.stock + change); move(p, change, 'adjust:' + v.type, '', v.note, { unitCost: change > 0 ? Number(v.unitCost) : before, ...(costReview ? { costReview } : {}) }); log('stock adjust', `${p.name} ${change} ${measureSymbol(baseUnit)} (${v.type})`); save(); P.inventory(); }); };
A.stocktake = () => { const l = db.products.filter(p => p.active !== false && !p.tracked);
  modal('Stocktake – enter counted quantities', `<form>${tbl(['Product', 'System stock', 'Counted stock'], l.map(p => `<tr><td>${esc(p.name)}</td><td>${formatMeasureQty(p.stock)} ${esc(measureSymbol(measureUnit(p)))}</td><td><label><input name="c_${p.id}" type="number" min="0" step="${measureUnit(p) === 'each' ? '1' : 'any'}" style="width:110px" placeholder="skip"> ${esc(measureSymbol(measureUnit(p)))}</label></td></tr>`))}</form>`, `<button class="btn" data-act="closeModal">Cancel</button><button class="btn btn-p" data-act="applyCount">Apply differences</button>`, true); };
A.applyCount = (id, el) => { const f = el.closest('.ov').querySelector('form'); let n = 0;
  const changes = []; for (const p of db.products) { const e = f.elements['c_' + p.id]; if (!e || e.value === '') continue; const c = Number(e.value); if (!Number.isFinite(c) || c < 0 || measureUnit(p) === 'each' && !Number.isInteger(c)) return toast(`${p.name}: enter a valid counted quantity in ${measureSymbol(measureUnit(p))}`,'err'); const counted = POS_MEASUREMENTS.round(c), d = POS_MEASUREMENTS.round(counted - p.stock); let cost = averageCostOf(p); if (d > 0 && !POS_COSTING.validAmount(cost)) { if (num(p.stock) > 0 || !POS_COSTING.validAmount(defaultCostOf(p))) return toast(`${p.name}: verify an acquisition cost before adding the counted stock.`,'err'); cost = defaultCostOf(p); } if (d > 0 && Number(cost) === 0 && Number(p.costVerification?.value) !== 0) return toast(`${p.name}: use Adjust stock to add this zero-cost quantity with an authorized verification reason.`,'err'); changes.push({ p, c: counted, d, cost }); }
  changes.forEach(({ p, c, d, cost }) => { if (d) { const priorVerification = p.costVerification; p.stock = c; if (d > 0) { p.averageCost = POS_COSTING.movingAverage({ quantity: c - d, averageCost: Number(cost), receivedQuantity: d, receivedUnitCost: cost }); p.cost = p.averageCost; delete p.costVerification; if (p.averageCost === 0 && Number(cost) === 0 && Number(priorVerification?.value) === 0) p.costVerification = priorVerification; } move(p, d, 'stocktake', '', `counted ${c} ${measureSymbol(measureUnit(p))}; added units valued at current average cost`, { unitCost: cost }); n++; } });
  log('stocktake', n + ' differences'); save(); closeTop(); P.inventory(); toast(n + ' products adjusted'); };
A.invCSV = (id, el) => downloadCSV('inventory.csv', () => csvRows(['Product', 'SKU', 'Stock', 'Unit', 'Average cost per unit', 'Last purchase cost', 'Default acquisition cost', 'Recorded value', 'Incomplete cost records'], db.products, p => { const value = productStockValue(p); return [p.name, p.sku, stockOf(p), measureUnit(p), p.tracked ? '' : averageCostOf(p), p.lastPurchaseCost ?? '', defaultCostOf(p), value.value, value.incomplete]; }), el);
