'use strict';
/* PAGES (part 2): suppliers, purchases, customers, expenses, cash register, reports, users, settings & backup */

/* ================= SUPPLIERS ================= */
const partyFields = (c = {}, isSup) => [{ k: 'name', l: isSup ? 'Company name' : 'Full name', v: c.name, req: 1, cls: 'full' }, { k: 'contact', l: 'Contact person', v: c.contact }, { k: 'phone', l: 'Phone', v: c.phone }, { k: 'whatsapp', l: 'WhatsApp', v: c.whatsapp }, { k: 'email', l: 'Email', v: c.email },
  isSup ? { k: 'terms', l: 'Payment terms', v: c.terms } : { k: 'type', l: 'Type', t: 'select', o: ['Retail', 'Wholesale'], v: c.type }, { k: 'limit', l: 'Credit limit (0 = none)', t: 'number', v: c.limit ?? 0 }, ...(c.id ? [] : [{ k: 'balance', l: 'Opening balance', t: 'number', v: 0 }]), { k: 'address', l: 'Address', v: c.address, cls: 'full' }, { k: 'notes', l: 'Notes', t: 'textarea', v: c.notes, cls: 'full' }];
let supq = '';
P.suppliers = () => {
  const activePurchases = db.purchases.filter(p => p.status !== 'void' && !p.void);
  const bal = db.suppliers.reduce((a, s) => a + Math.max(s.balance || 0, 0), 0), mo = activePurchases.filter(p => p.day >= monthStart()).reduce((a, p) => a + p.total, 0), tdy = activePurchases.filter(p => p.day === ymd()).reduce((a, p) => a + p.total, 0);
  view(`${hdr('Suppliers', '<button class="btn" data-act="supCSV">Export CSV</button><button class="btn btn-p" data-act="newSup">+ New supplier</button>')}<div class="cards"><div class="card stat"><small>Suppliers</small><b>${db.suppliers.filter(s => s.active !== false).length}</b></div><div class="card stat"><small>Purchases today</small><b>${money(tdy)}</b></div><div class="card stat"><small>Purchases this month</small><b>${money(mo)}</b></div><div class="card stat acc"><small>Outstanding balances</small><b>${money(bal)}</b></div></div><div class="filters"><input data-in="supq" placeholder="Search…" style="width:300px"></div><div id="list"></div>`); drawSup();
};
function drawSup() { const q = supq.toLowerCase();
  $('#list').innerHTML = tbl(['Supplier', 'Phone', 'Terms', '>We owe', ''], db.suppliers.filter(s => s.active !== false && (!q || (s.name + s.phone + s.contact).toLowerCase().includes(q))).map(s => `<tr><td><b>${esc(s.name)}</b><br><small class="mut">${esc(s.contact || '')}</small></td><td>${esc(s.phone || '')}</td><td>${esc(s.terms || '')}</td><td class="r b" style="color:${s.balance > 0 ? 'var(--bad)' : ''}">${money(s.balance)}</td><td class="r" style="white-space:nowrap"><button class="btn btn-s btn-p" data-act="paySup" data-id="${s.id}">Pay</button> <button class="btn btn-s" data-act="stmtSup" data-id="${s.id}">Statement</button> <button class="btn btn-s" data-act="editSup" data-id="${s.id}">Edit</button> <button class="btn btn-s btn-d" data-act="archSup" data-id="${s.id}">Archive</button></td></tr>`)); }
I.supq = v => { supq = v; drawSup(); };
A.newSup = () => formModal('New supplier', partyFields({}, 1), v => { db.suppliers.push({ id: uid(), active: true, ...v }); save(); P.suppliers(); }, 'Create');
A.editSup = id => { const s = sup(id); formModal('Edit supplier', partyFields(s, 1), v => { Object.assign(s, v); save(); P.suppliers(); }); };
A.archSup = id => { sup(id).active = false; save(); P.suppliers(); };
A.paySup = id => { const s = sup(id); formModal('Pay supplier – ' + s.name, [{ k: 'amount', l: 'Amount', t: 'number', v: Math.max(s.balance, 0), req: 1 }, { k: 'method', l: 'Method', t: 'select', o: methods() }, { k: 'note', l: 'Reference / note' }], v => {
  if (v.amount <= 0) return 'Invalid amount'; s.balance = r2(s.balance - v.amount); db.payments.push({ id: uid(), type: 'supplier', party: id, amount: v.amount, method: v.method, note: v.note, at: nowISO(), day: ymd(), user: me.name }); log('supplier payment', s.name + ' ' + v.amount); save(); P.suppliers(); }, 'Record payment'); };
A.stmtSup = id => { const s = sup(id), rows = [...db.purchases.filter(p => p.supplier === id && p.status !== 'void' && !p.void).map(p => ({ at: p.at, d: `Purchase ${p.no} ${p.invoice || ''}`, dr: p.total, cr: 0 })), ...db.payments.filter(p => p.type === 'supplier' && p.party === id).map(p => ({ at: p.at, d: 'Payment ' + p.method, dr: 0, cr: p.amount }))].sort((a, b) => a.at.localeCompare(b.at));
  modal('Statement – ' + s.name, tbl(['Date', 'Details', '>Purchases', '>Paid'], rows.map(r => `<tr><td>${dt(r.at)}</td><td>${esc(r.d)}</td><td class="r">${r.dr ? money(r.dr) : ''}</td><td class="r">${r.cr ? money(r.cr) : ''}</td></tr>`)) + `<p class="b">Balance owed: ${money(s.balance)}</p>`, `<button class="btn btn-p" data-act="printStmt" data-id="${id}">Print</button>`, true); };
A.printStmt = (id, el) => printHTML(`<h2>${esc(S().business)}</h2>` + el.closest('.modal').querySelector('.mb').innerHTML, 'table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ccc;padding:4px;text-align:left}.r{text-align:right}');
A.supCSV = (id, el) => downloadCSV('suppliers.csv', () => csvRows(['Name', 'Phone', 'Email', 'Balance'], db.suppliers, s => [s.name, s.phone, s.email, s.balance]), el);

/* ================= PURCHASES / GOODS RECEIVING ================= */
let pnew = null;
P.purchases = () => {
  if (pnew) return drawPurchaseForm();
  view(`${hdr('Purchases & Goods Receiving', '<button class="btn btn-p" data-act="newPur">+ New purchase / receive stock</button>')}${tbl(['No', 'Date', 'Supplier', 'Invoice', '>Total', '>Paid', ''], db.purchases.slice().reverse().slice(0, 200).map(p => { const voided = p.status === 'void' || p.void; return `<tr style="${voided ? 'opacity:.5;text-decoration:line-through' : ''}"><td><b>${esc(p.no)}</b>${voided ? ' <span class="badge b-bad">VOID</span>' : ''}</td><td>${dt(p.at)}</td><td>${esc(sup(p.supplier)?.name || '-')}</td><td>${esc(p.invoice || '')}</td><td class="r">${money(p.total)}</td><td class="r">${money(p.paid)}</td><td class="r"><button class="btn btn-s" data-act="viewPur" data-id="${p.id}">View</button></td></tr>`; }))}`);
};
A.newPur = () => { pnew = { supplier: '', invoice: '', freight: 0, discount: 0, paid: '', method: 'Cash', lines: [], purchaseUnit: '' }; P.purchases(); };
function purTotal() { return r2(pnew.lines.reduce((a, l) => a + l.qty * l.cost, 0) + num(pnew.freight) - num(pnew.discount)); }
function purchaseCostPreview() {
  const allocations = POS_COSTING.allocateLandedCosts(pnew.lines, pnew.freight, pnew.discount);
  if (allocations.length !== pnew.lines.length) return { rows: [], abnormal: [], error: 'Freight and discounts cannot produce a negative or invalid landed cost.' };
  const projected = new Map(), rows = [], abnormal = [], zeroCostRows = []; let error = '';
  pnew.lines.forEach((line, index) => {
    if (error) return;
    const product = prod(line.pid), state = projected.get(line.pid) || { quantity: stockOf(product), average: Number(averageCostOf(product)) || 0, value: product.tracked ? (product.devs || []).filter(d => d.status === 'in').reduce((sum, d) => sum + Number(d.cost || 0), 0) : Number(averageCostOf(product) || 0) * Number(product.stock || 0) };
    if (state.quantity > 0 && product.tracked && (product.devs || []).filter(d => d.status === 'in').some(d => !POS_COSTING.validAmount(d.cost))) { error = `${product.name}: verify each in-stock serial acquisition cost before receiving more devices.`; return; }
    if (state.quantity > 0 && !product.tracked && !POS_COSTING.validAmount(averageCostOf(product))) { error = `${product.name}: verify its current moving average before receiving more stock.`; return; }
    const priorAverage = state.average, landed = allocations[index].landedUnitCost;
    const nextAverage = product.tracked
      ? POS_COSTING.unitCost((state.value + allocations[index].landedTotal) / Math.max(1, state.quantity + line.qty))
      : POS_COSTING.movingAverage({ quantity: state.quantity, averageCost: priorAverage, receivedValue: allocations[index].landedTotal, receivedQuantity: line.qty });
    const unusual = !product.tracked && state.quantity > 0 && POS_COSTING.abnormalVariance(priorAverage, landed, 30);
    if (landed === 0) zeroCostRows.push({ product, line, lineIndex: index });
    if (unusual) abnormal.push({ product, before: priorAverage, landed, after: nextAverage, lineIndex: index });
    rows.push({ product, line, allocation: allocations[index], before: priorAverage, after: nextAverage, unusual });
    state.quantity += line.qty; state.value = Number.isFinite(nextAverage) ? POS_COSTING.money(state.value + allocations[index].landedTotal) : state.value; state.average = Number.isFinite(nextAverage) ? nextAverage : priorAverage; projected.set(line.pid, state);
  });
  return { allocations, rows, abnormal, zeroCostRows, error };
}
function drawPurchaseForm() {
  view(`${hdr('New purchase', '<button class="btn" data-act="cancelPur">Cancel</button>')}<div class="card"><div class="fg" style="grid-template-columns:repeat(4,1fr)">
<label class="f"><span>Supplier *</span><select data-in="psup"><option value="">Select…</option>${db.suppliers.filter(s => s.active !== false).map(s => `<option value="${s.id}" ${pnew.supplier === s.id ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label>
<label class="f"><span>Supplier invoice no.</span><input data-in="pinv" value="${esc(pnew.invoice)}"></label><label class="f"><span>Freight / landed cost</span><input type="number" data-in="pfr" value="${pnew.freight || ''}"></label><label class="f"><span>Discount</span><input type="number" data-in="pdis" value="${pnew.discount || ''}"></label></div></div><br>
<div class="card"><b>Add item</b><div class="fg" style="grid-template-columns:2fr 1fr 1fr 1fr auto;margin-top:8px"><select id="np" data-in="purProduct" data-commit="change"><option value="">Select product…</option>${db.products.filter(p => p.active !== false).map(p => `<option value="${p.id}">${esc(p.name)} (${esc(measureSymbol(measureUnit(p)))}) ${esc(p.model || '')} ${p.tracked ? '(IMEI)' : ''}</option>`).join('')}</select><input id="nq" type="number" step="any" placeholder="Quantity" disabled><select id="purUnit" data-in="purUnit" data-commit="change" disabled><option value="">Measure</option></select><input id="nc" type="number" step="any" placeholder="Cost per unit" disabled><button class="btn btn-p" data-act="addPurLine">Add</button><textarea id="nd" rows="3" class="full" style="grid-column:1/-1" placeholder="For IMEI products: one IMEI per line (IMEI or IMEI,IMEI2). Quantity = number of lines."></textarea></div></div><br>
<div id="plines"></div><div id="purCostPreview" class="card" style="margin-top:14px"></div><div class="card" style="margin-top:14px"><div class="fg" style="grid-template-columns:repeat(3,1fr)"><label class="f"><span>Paid now</span><input type="number" data-in="ppaid" value="${pnew.paid}" placeholder="0 = on credit"></label><label class="f"><span>Method</span><select data-in="pmeth">${methods().map(m => `<option ${m === pnew.method ? 'selected' : ''}>${esc(m)}</option>`).join('')}</select></label><div><div class="mut sm">Total</div><b style="font-size:22px" id="ptot"></b></div></div><br><button class="btn btn-p btn-lg" data-act="savePur">Receive stock & save purchase</button></div>`); drawPurLines();
}
function drawPurLines() {
  const preview = purchaseCostPreview();
  $('#plines').innerHTML = tbl(['Product', '>Qty', '>Entered cost / unit', '>Landed value', ''], pnew.lines.map((l, n) => { const unit = l.enteredUnit || measureUnit(prod(l.pid)), row = preview.rows[n]; return `<tr><td>${esc(prod(l.pid).name)}${l.devs ? `<br><small class="mut">${esc(l.devs.map(d => d.imei).join(', '))}</small>` : ''}<br><small class="mut">${prod(l.pid).tracked ? 'Specific identification' : `Average ${money(row?.before)} → ${money(row?.after)} / ${esc(measureSymbol(measureUnit(prod(l.pid))))}`}</small></td><td class="r">${formatMeasureQty(l.enteredQty ?? l.qty)} ${esc(measureSymbol(unit))}</td><td class="r">${money(l.enteredCost ?? l.cost)} / ${esc(measureSymbol(unit))}${row?.unusual ? '<br><small class="b-warn">Unusual variance</small>' : ''}</td><td class="r">${money(row?.allocation?.landedTotal ?? l.qty * l.cost)}<br><small class="mut">${money(row?.allocation?.landedUnitCost ?? l.cost)} / base unit</small></td><td class="r"><button class="btn btn-s btn-d" data-act="rmPurLine" data-id="${n}">✕</button></td></tr>`; }), 'No items added');
  const box = $('#purCostPreview');
  if (box) box.innerHTML = preview.error ? `<p class="b-bad">${esc(preview.error)}</p>` : preview.abnormal.length || preview.zeroCostRows.length ? `<div class="card" role="alert" style="border-color:var(--warn)"><b>Purchase cost review required</b>${preview.abnormal.length ? `<p class="mut sm">A received unit cost differs by 30% or more from its current moving average. Review the supplier invoice and freight allocation; variance alone does not mean it is wrong.</p>${preview.abnormal.map(x => `<div>${esc(x.product.name)}: current ${money(x.before)} → landed ${money(x.landed)} / ${esc(measureSymbol(measureUnit(x.product)))}; projected average ${money(x.after)}</div>`).join('')}` : ''}${preview.zeroCostRows.length ? `<p class="mut sm">${preview.zeroCostRows.length} line(s) have a zero landed cost. Zero is valid only when intentional; verify the invoice or gift/credit documentation.</p>${preview.zeroCostRows.map(x => `<div>${esc(x.product.name)} · line ${x.lineIndex + 1}: Rs. 0.00 / ${esc(measureSymbol(measureUnit(x.product)))}</div>`).join('')}` : ''}<label class="f"><span>Manager / owner review reason *</span><textarea data-in="purCostReason" maxlength="300" placeholder="Reference the invoice or explain the verified cost">${esc(pnew.costReason || '')}</textarea></label></div>` : '<p class="mut sm">Average cost preview includes allocated freight and purchase discounts. Serial-tracked stock keeps each unit cost separately.</p>';
  $('#ptot').textContent = money(purTotal());
}
I.psup = v => pnew.supplier = v; I.pinv = v => pnew.invoice = v; I.pfr = v => { pnew.freight = num(v); drawPurLines(); }; I.pdis = v => { pnew.discount = num(v); drawPurLines(); }; I.ppaid = v => pnew.paid = v; I.pmeth = v => pnew.method = v; I.purCostReason = v => pnew.costReason = v;
I.purProduct = id => { const p = prod(id), unitSelect = $('#purUnit'), qty = $('#nq'), cost = $('#nc'); if (!unitSelect || !qty || !cost) return; pnew.purchaseUnit = p ? measureUnit(p) : ''; unitSelect.innerHTML = p ? measureOptions(p.unit).map(([value, label]) => `<option value="${esc(value)}" ${value === pnew.purchaseUnit ? 'selected' : ''}>${esc(label)}</option>`).join('') : '<option value="">Select a product first</option>'; unitSelect.disabled = !p; qty.disabled = cost.disabled = !p; qty.placeholder = p ? `Qty (${measureSymbol(measureUnit(p))})` : 'Quantity'; cost.placeholder = p ? `Cost / ${measureSymbol(measureUnit(p))}` : 'Cost per unit'; };
I.purUnit = value => { pnew.purchaseUnit = value; const p = prod($('#np')?.value); if (p) $('#nc').placeholder = `Cost / ${measureSymbol(value)}`; };
A.cancelPur = () => { pnew = null; P.purchases(); };
A.rmPurLine = n => { pnew.lines.splice(+n, 1); drawPurLines(); };
A.addPurLine = () => {
  const p = prod($('#np').value); if (!p) return toast('Select a product', 'err'); const rawCost = $('#nc').value, cost = Number(rawCost);
  const baseUnit = measureUnit(p), enteredUnit = POS_MEASUREMENTS.resolve($('#purUnit').value)?.id, basePerEntered = POS_MEASUREMENTS.convert(1, enteredUnit, baseUnit);
  if (!enteredUnit || !Number.isFinite(basePerEntered) || basePerEntered <= 0) return toast('Choose a compatible purchase measure', 'err');
  if (rawCost === '' || !Number.isFinite(cost) || cost < 0) return toast('Enter a valid non-negative acquisition cost. Use zero only when it is intentional.', 'err');
  const baseCost = POS_MEASUREMENTS.unitPriceToBase(cost, enteredUnit, baseUnit);
  if (!Number.isFinite(baseCost)) return toast('Purchase cost could not be converted to the product base unit', 'err');
  if (p.tracked) { if (baseUnit !== 'each' || enteredUnit !== 'each') return toast('IMEI / serial-tracked products must be received as whole devices', 'err'); const used = pnew.lines.flatMap(l => (l.devs || []).flatMap(d => [d.imei, d.imei2].filter(Boolean))); const r = parseDevices($('#nd').value, used); if (r.errors.length) return toast(r.errors.join('; '), 'err'); if (!r.items.length) return toast('Enter IMEI numbers', 'err'); pnew.lines.push({ pid: p.id, qty: r.items.length, cost: baseCost, enteredQty: r.items.length, enteredUnit, enteredCost: cost, devs: r.items }); $('#nd').value = ''; }
  else { const rawQty = $('#nq').value, enteredQty = Number(rawQty), qty = POS_MEASUREMENTS.convert(enteredQty, enteredUnit, baseUnit); if (rawQty === '' || !Number.isFinite(enteredQty) || enteredQty <= 0 || !Number.isFinite(qty) || qty <= 0 || (baseUnit === 'each' && !Number.isInteger(qty))) return toast(`Enter a valid quantity that converts to ${measureName(baseUnit)} stock`, 'err'); pnew.lines.push({ pid: p.id, qty, cost: baseCost, enteredQty, enteredUnit, enteredCost: cost }); }
  $('#nq').value = ''; $('#nc').value = ''; drawPurLines();
};
A.savePur = () => {
  if (!pnew.supplier) return toast('Select a supplier', 'err'); if (!pnew.lines.length) return toast('Add items', 'err');
  if (![num(pnew.freight), num(pnew.discount)].every(Number.isFinite) || num(pnew.freight) < 0 || num(pnew.discount) < 0) return toast('Freight and purchase discount must be valid non-negative amounts.', 'err');
  const total = purTotal(), paid = pnew.paid === '' ? 0 : num(pnew.paid); if (total < 0 || paid < 0 || paid > total) return toast('Purchase total must be non-negative and paid amount cannot exceed it.', 'err');
  const preview = purchaseCostPreview();
  if (preview.error || preview.allocations.length !== pnew.lines.length) return toast(preview.error || 'A landed acquisition cost is invalid.', 'err');
  if ((preview.abnormal.length || preview.zeroCostRows.length) && (!['owner', 'manager'].includes(me?.role) || !String(pnew.costReason || '').trim())) return toast('A manager or owner must review unusual or zero purchase costs and enter an invoice-based reason.', 'err');
  if (preview.rows.some(row => !POS_COSTING.validAmount(row.allocation.landedUnitCost))) return toast('A landed acquisition cost is invalid or negative. Check purchase discount and freight allocation.', 'err');
  for (const p of new Set(pnew.lines.map(l => prod(l.pid)))) if (stockOf(p) > 0) {
    if (p.tracked) { const inStock = p.devs.filter(d => d.status === 'in'); if (inStock.some(d => !['valid', 'zero'].includes(costState(d.cost)))) return toast(`${p.name}: verify each in-stock device cost before receiving more stock.`, 'err'); }
    else if (!['valid', 'zero'].includes(costState(averageCostOf(p)))) return toast(`${p.name}: verify the current moving-average cost before receiving more stock.`, 'err');
  }
  const no = nextNo('pur', S().purPrefix);
  const receivedAt = nowISO();
  pnew.lines.forEach((l, index) => { const p = prod(l.pid), allocation = preview.allocations[index], cur = stockOf(p), before = averageCostOf(p);
    p.defaultCost ??= p.cost; p.lastPurchaseCost = allocation.landedUnitCost; p.lastCost = allocation.landedUnitCost; p.lastPurchase = receivedAt;
    if (l.devs) { l.devs.forEach(d => p.devs.push({ id: uid(), imei: d.imei, imei2: d.imei2, status: 'in', cost: allocation.landedUnitCost, at: receivedAt, purchase: no, ...(allocation.landedUnitCost === 0 ? { costVerification: { kind: 'zero-cost-confirmation', value: 0, at: receivedAt, user: me.name, reason: pnew.costReason.trim() } } : {}) })); recount(p); }
    else { p.averageCost = POS_COSTING.movingAverage({ quantity: cur, averageCost: Number(before) || 0, receivedValue: allocation.landedTotal, receivedQuantity: l.qty }); p.cost = p.averageCost; p.stock = POS_MEASUREMENTS.round(p.stock + l.qty); delete p.costVerification; if (p.averageCost === 0 && allocation.landedUnitCost === 0) p.costVerification = { kind: 'zero-cost-confirmation', value: 0, at: receivedAt, user: me.name, reason: pnew.costReason.trim() }; }
    const row = preview.rows[index]; l.averageCostBefore = before ?? null; l.averageCostAfter = averageCostOf(p); l.stockBefore = cur; l.stockAfter = stockOf(p); l.landedTotal = allocation.landedTotal; l.landedCost = allocation.landedUnitCost;
    move(p, l.qty, 'purchase', no, '', { unitCost: allocation.landedUnitCost }); });
  const s = sup(pnew.supplier); s.balance = r2((s.balance || 0) + total - paid);
  db.purchases.push({ id: uid(), no, at: receivedAt, day: ymd(), supplier: pnew.supplier, invoice: pnew.invoice, freight: num(pnew.freight), discount: num(pnew.discount), total, paid, method: pnew.method, user: me.name, ...(preview.abnormal.length || preview.zeroCostRows.length ? { costReview: { at: receivedAt, user: me.name, userId: me.id || '', role: me.role, reason: pnew.costReason.trim(), varianceCount: preview.abnormal.length, zeroCount: preview.zeroCostRows.length } } : {}), lines: pnew.lines.map((l, index) => ({ pid: l.pid, name: prod(l.pid).name, unit: measureUnit(prod(l.pid)), qty: l.qty, cost: l.cost, landedCost: preview.allocations[index].landedUnitCost, landedTotal: preview.allocations[index].landedTotal, averageCostBefore: l.averageCostBefore, averageCostAfter: l.averageCostAfter, stockBefore: l.stockBefore, stockAfter: l.stockAfter, costMethod: prod(l.pid).tracked ? 'specific-identification' : 'moving-weighted-average', enteredQty: l.enteredQty ?? l.qty, enteredUnit: l.enteredUnit || measureUnit(prod(l.pid)), enteredCost: l.enteredCost ?? l.cost, imeis: (l.devs || []).map(d => d.imei) })) });
  if (paid > 0) db.payments.push({ id: uid(), type: 'supplier', party: pnew.supplier, amount: paid, method: pnew.method, note: no, at: nowISO(), day: ymd(), user: me.name });
  log('purchase', no + ' ' + money(total)); save(); pnew = null; toast('Stock received: ' + no); P.purchases();
};

A.viewPur = id => {
  const p = db.purchases.find(x => x.id === id); if (!p) return;
  const voided = p.status === 'void' || p.void;
  modal('Purchase ' + p.no + (voided ? ' · VOID' : ''), `<p>${esc(sup(p.supplier)?.name || '')} · ${dt(p.at)} · Invoice ${esc(p.invoice || '-')}</p>` + tbl(['Item', '>Qty', '>Cost / unit'], p.lines.map(l => { const inputUnit = l.enteredUnit || l.unit || 'each'; return `<tr><td>${esc(l.name)}${l.imeis?.length ? `<br><small class="mut">${esc(l.imeis.join(', '))}</small>` : ''}</td><td class="r">${formatMeasureQty(l.enteredQty ?? l.qty)} ${esc(measureSymbol(inputUnit))}</td><td class="r">${money(l.enteredCost ?? l.cost)} / ${esc(measureSymbol(inputUnit))}</td></tr>`; })) + `<p class="b">Total ${money(p.total)} · Paid ${money(p.paid)}</p>${voided ? `<p class="badge b-bad">Voided by ${esc(p.voidBy || 'admin')} · ${dt(p.voidAt || p.at)}</p><p>${esc(p.voidReason || '')}</p>` : ''}`, `<button class="btn btn-p" data-act="printStmt">Print</button>${!voided && me?.role === 'owner' ? `<button class="btn btn-d" data-act="voidPur" data-id="${p.id}">Void purchase</button>` : ''}`, true);
};
A.voidPur = async id => {
  if (me?.role !== 'owner') return toast('Only an owner/admin can void a purchase', 'err');
  const purchase = db.purchases.find(x => x.id === id);
  if (!purchase || purchase.status === 'void' || purchase.void) return toast('Purchase is missing or already void', 'err');
  if (!Array.isArray(purchase.lines) || !purchase.lines.length) return toast('Cannot void: purchase items are missing', 'err');
  if (!(await confirmDlg(`Void purchase ${purchase.no}? Its remaining stock will be removed and its supplier balance reversed. Any amount already paid will remain as supplier credit. This cannot be undone.`))) return;

  const stockByProduct = new Map(), valueByProduct = new Map(), devicesToVoid = [];
  for (const line of purchase.lines || []) {
    const product = prod(line.pid), qty = num(line.qty);
    if (!product || !Number.isFinite(qty) || qty <= 0) return toast(`Cannot verify stock for ${line.name || 'a purchase item'}`, 'err');
    if (product.tracked && !Array.isArray(product.devs)) return toast(`Cannot verify serialized stock for ${line.name}`, 'err');
    const imeis = Array.isArray(line.imeis) ? line.imeis.filter(Boolean).map(String) : [];
    if (imeis.length) {
      for (const imei of imeis) {
        const device = (product.devs || []).find(d => d.imei === imei);
        if (!device || device.status !== 'in' || (device.purchase && device.purchase !== purchase.no) || devicesToVoid.some(x => x.device === device)) return toast(`Cannot void: device ${imei} has been sold, removed or assigned to another purchase`, 'err');
        devicesToVoid.push({ product, device, imei });
      }
      if (Math.abs(imeis.length - qty) > 0.000001) return toast(`Cannot verify serialized quantity for ${line.name}`, 'err');
    } else {
      if (product.tracked) return toast(`Cannot verify serialized stock for ${line.name}`, 'err');
      stockByProduct.set(product.id, (stockByProduct.get(product.id) || 0) + qty);
      const unitCost = Number(line.landedCost ?? line.cost), totalValue = Number(line.landedTotal ?? (unitCost * qty));
      if (!POS_COSTING.validAmount(unitCost) || !Number.isFinite(totalValue) || totalValue < 0) return toast(`Cannot verify the saved landed cost for ${line.name}`, 'err');
      valueByProduct.set(product.id, (valueByProduct.get(product.id) || 0) + totalValue);
    }
  }
  for (const [pid, qty] of stockByProduct) {
    const product = prod(pid);
    if (num(product.stock) + 1e-9 < qty) return toast(`Cannot void: only ${formatMeasureQty(num(product.stock))} ${measureSymbol(measureUnit(product))} of ${product.name} remain in stock`, 'err');
    const reversed = POS_COSTING.reverseReceipt({ quantity: num(product.stock), averageCost: Number(averageCostOf(product)), removedQuantity: qty, removedValue: valueByProduct.get(pid) || 0, emptyCost: defaultCostOf(product) || 0 });
    if (!reversed) return toast(`Cannot void safely: the remaining inventory value for ${product.name} would be negative or its average cost is incomplete. Review its cost history first.`, 'err');
  }

  for (const [pid, qty] of stockByProduct) {
    const product = prod(pid), reversed = POS_COSTING.reverseReceipt({ quantity: num(product.stock), averageCost: Number(averageCostOf(product)), removedQuantity: qty, removedValue: valueByProduct.get(pid) || 0, emptyCost: defaultCostOf(product) || 0 });
    product.stock = POS_MEASUREMENTS.round(reversed.quantity); product.averageCost = reversed.averageCost; product.cost = reversed.averageCost; delete product.costVerification;
    move(product, -qty, 'purchase-void', purchase.no, 'Purchase void', { unitCost: qty ? (valueByProduct.get(pid) || 0) / qty : 0 });
    const latestLine = db.purchases.filter(row => row.id !== purchase.id && row.status !== 'void' && !row.void).slice().sort((a, b) => String(b.at || '').localeCompare(String(a.at || ''))).flatMap(row => (row.lines || []).filter(line => line.pid === pid).map(line => line.landedCost ?? line.cost))[0];
    product.lastPurchaseCost = latestLine == null ? null : Number(latestLine); product.lastCost = product.lastPurchaseCost;
  }
  for (const { product, device, imei } of devicesToVoid) {
    device.status = 'written-off'; device.voidPurchase = purchase.no; device.voidAt = nowISO(); device.voidBy = me.name; recount(product); move(product, -1, 'purchase-void', purchase.no, `Serialized device ${imei} removed`);
  }
  const supplier = sup(purchase.supplier), total = Math.max(0, r2(num(purchase.total)));
  if (supplier && total) supplier.balance = r2(num(supplier.balance) - total);
  purchase.status = 'void'; purchase.void = true; purchase.voidAt = nowISO(); purchase.voidBy = me.name; purchase.voidReason = 'Voided by owner/admin';
  log('purchase void', `${purchase.no} · ${money(purchase.total)} · ${purchase.voidReason}`); save(); closeTop(); P.purchases(); toast('Purchase voided; remaining stock and supplier balance reversed');
};

/* ================= CUSTOMERS ================= */
let cq = '';
P.customers = () => { view(`${hdr('Customers', '<button class="btn" data-act="cusCSV">Export CSV</button><button class="btn btn-p" data-act="newCus">+ New customer</button>')}<div class="filters"><input data-in="cq" placeholder="Search name / phone…" style="width:300px"></div><div id="list"></div>`); drawCus(); };
function drawCus() { const q = cq.toLowerCase(); $('#list').innerHTML = tbl(['Customer', 'Phone', 'Type', '>Owes us', ''], db.customers.filter(c => !q || (c.name + c.phone).toLowerCase().includes(q)).map(c => `<tr><td><b>${esc(c.name)}</b></td><td>${esc(c.phone || '')}</td><td>${esc(c.type || '')}</td><td class="r b" style="color:${c.balance > 0 ? 'var(--bad)' : ''}">${money(c.balance)}</td><td class="r" style="white-space:nowrap"><button class="btn btn-s btn-p" data-act="payCus" data-id="${c.id}">Receive payment</button> <button class="btn btn-s" data-act="stmtCus" data-id="${c.id}">History</button> <button class="btn btn-s" data-act="editCus" data-id="${c.id}">Edit</button></td></tr>`)); }
I.cq = v => { cq = v; drawCus(); };
A.newCus = () => formModal('New customer', partyFields({}, 0), v => { db.customers.push({ id: uid(), ...v }); save(); P.customers(); }, 'Create');
A.editCus = id => { const c = cust(id); formModal('Edit customer', partyFields(c, 0), v => { Object.assign(c, v); save(); P.customers(); }); };
A.payCus = id => { const c = cust(id); formModal('Payment from ' + c.name, [{ k: 'amount', l: 'Amount', t: 'number', v: Math.max(c.balance, 0), req: 1 }, { k: 'method', l: 'Method', t: 'select', o: methods() }, { k: 'note', l: 'Note' }], v => {
  if (v.amount <= 0) return 'Invalid amount'; c.balance = r2(c.balance - v.amount); db.payments.push({ id: uid(), type: 'customer', party: id, amount: v.amount, method: v.method, note: v.note, at: nowISO(), day: ymd(), user: me.name }); log('customer payment', c.name + ' ' + v.amount); save(); P.customers(); }, 'Record payment'); };
A.stmtCus = id => { const c = cust(id), rows = [...db.sales.filter(s => s.customerId === id && s.status === 'done').map(s => ({ at: s.at, d: 'Sale ' + s.no, a: s.total, k: 'dr' })), ...db.payments.filter(p => p.type === 'customer' && p.party === id).map(p => ({ at: p.at, d: 'Payment ' + p.method, a: p.amount, k: 'cr' }))].sort((a, b) => a.at.localeCompare(b.at));
  modal('History – ' + c.name, tbl(['Date', 'Details', '>Amount'], rows.map(r => `<tr><td>${dt(r.at)}</td><td>${esc(r.d)}</td><td class="r">${r.k === 'cr' ? '−' : ''}${money(r.a)}</td></tr>`)) + `<p class="b">Balance: ${money(c.balance)}</p>`, '', true); };
A.cusCSV = (id, el) => downloadCSV('customers.csv', () => csvRows(['Name', 'Phone', 'Email', 'Type', 'Balance'], db.customers, c => [c.name, c.phone, c.email, c.type, c.balance]), el);

/* ================= EXPENSES ================= */
let ef = { from: monthStart(), to: ymd() };
P.expenses = () => { view(`${hdr('Expenses', '<button class="btn" data-act="manageExpCats">Expense types</button><button class="btn" data-act="expCSV">Export CSV</button><button class="btn btn-p" data-act="newExp">+ Add expense</button>')}<div class="filters"><label class="mut">From <input type="date" data-in="efrom" value="${ef.from}"></label><label class="mut">To <input type="date" data-in="eto" value="${ef.to}"></label></div><div id="list"></div>`); drawExp(); };
const cleanExpCats = () => { db.expCats = [...new Set((Array.isArray(db.expCats) ? db.expCats : []).map(c => String(c).trim()).filter(Boolean))]; };
 A.manageExpCats = () => {
  cleanExpCats();
  const draw = () => {
    const body = `<div class="fg"><label class="f"><span>New expense type</span><input id="newExpCat" maxlength="60" placeholder="e.g. Equipment"></label><button class="btn btn-p" data-add-exp-cat>Add type</button></div><br>` + (db.expCats.length ? tbl(['Expense type', ''], db.expCats.map((c, i) => `<tr><td>${esc(c)}</td><td class="r"><button class="btn btn-s btn-d" data-remove-exp-cat="${i}">Remove</button></td></tr>`)) : '<p class="mut">No expense types yet.</p>');
    modal('Expense types', body, '<button class="btn" data-close-exp-cats>Done</button>', true);
    const box = document.querySelector('.modal');
    box.querySelector('[data-add-exp-cat]').onclick = () => { const input = box.querySelector('#newExpCat'), name = input.value.trim(); if (!name) return toast('Enter an expense type', 'err'); if (db.expCats.some(c => c.toLocaleLowerCase() === name.toLocaleLowerCase())) return toast('That expense type already exists', 'err'); db.expCats.push(name); save(); draw(); };
    box.querySelectorAll('[data-remove-exp-cat]').forEach(btn => btn.onclick = () => { const category = db.expCats[Number(btn.dataset.removeExpCat)]; if (db.expenses.some(e => e.cat === category && !e.void)) return toast('This type is used by an active expense', 'err'); db.expCats.splice(Number(btn.dataset.removeExpCat), 1); save(); draw(); });
    box.querySelector('[data-close-exp-cats]').onclick = () => { document.querySelector('.modal')?.remove(); P.expenses(); };
  };
  draw();
};
const expList = () => db.expenses.filter(e => e.date >= ef.from && e.date <= ef.to).sort((a, b) => b.date.localeCompare(a.date));
function drawExp() { const l = expList(); $('#list').innerHTML = `<p class="mut">Total: <b>${money(l.filter(e => !e.void).reduce((a, e) => a + e.amount, 0))}</b></p>` + tbl(['Date', 'Category', 'Description', 'Paid to', 'Method', '>Amount', ''], l.map(e => `<tr style="${e.void ? 'opacity:.45;text-decoration:line-through' : ''}"><td>${e.date}</td><td>${esc(e.cat)}</td><td>${esc(e.desc)}</td><td>${esc(e.to || '')}</td><td>${esc(e.method)}</td><td class="r">${money(e.amount)}</td><td class="r">${e.void ? '' : `<button class="btn btn-s btn-d" data-act="voidExp" data-id="${e.id}">Void</button>`}</td></tr>`)); }
I.efrom = v => { ef.from = v; drawExp(); }; I.eto = v => { ef.to = v; drawExp(); };
A.newExp = () => {
  const ov = formModal('Add expense', [
    { k: 'date', l: 'Date', t: 'date', v: ymd() },
    { k: 'cat', l: 'Expense category', t: 'select', o: [['', 'Select a category'], ...db.expCats], req: 1 },
    { k: 'desc', l: 'Description', cls: 'full' },
    { k: 'amount', l: 'Amount', t: 'number', req: 1 },
    { k: 'method', l: 'Paid by', t: 'select', o: methods() },
    { k: 'to', l: 'Paid to' }, { k: 'ref', l: 'Reference no.' }
  ], v => {
    if (!v.cat || !db.expCats.includes(v.cat)) return 'Select a valid expense category';
    if (v.amount <= 0) return 'Invalid amount';
    const items = [...ov.querySelectorAll('[data-exp-item]')].map(row => ({
      name: row.querySelector('[data-item-name]').value.trim(),
      qty: num(row.querySelector('[data-item-qty]').value),
      amount: num(row.querySelector('[data-item-amount]').value)
    })).filter(item => item.name || item.qty || item.amount);
    if (items.some(item => !item.name || item.qty <= 0 || item.amount <= 0)) return 'Complete each expense item with a name, quantity and amount';
    const itemsTotal = r2(items.reduce((sum, item) => sum + item.qty * item.amount, 0));
    if (items.length && Math.abs(itemsTotal - v.amount) > 0.01) return 'Expense item total must match the expense amount';
    db.expenses.push({ id: uid(), ...v, items, user: me.name, at: nowISO() });
    log('expense', v.cat + ' ' + v.amount); save(); P.expenses();
  }, 'Add', true);
  const form = ov.querySelector('form');
  const itemBox = document.createElement('section');
  itemBox.className = 'full';
  itemBox.innerHTML = `<div class="tot"><b>Expense items (optional)</b><span class="sp"></span><button type="button" class="btn btn-s" data-add-exp-item>Add item</button></div><p class="mut sm">Add line items for a breakdown. Their total must match the expense amount.</p><div data-exp-items></div>`;
  form.append(itemBox);
  ov.querySelector('[data-add-exp-item]').addEventListener('click', () => {
    const row = document.createElement('div'); row.dataset.expItem = '';
    row.className = 'fg'; row.style.cssText = 'grid-template-columns:minmax(0,2fr) minmax(80px,1fr) minmax(100px,1fr) auto;margin:8px 0';
    row.innerHTML = `<label class="f"><span>Item</span><input data-item-name maxlength="120" placeholder="Expense item"></label><label class="f"><span>Qty</span><input data-item-qty type="number" min="0.01" step="any" value="1"></label><label class="f"><span>Unit amount</span><input data-item-amount type="number" min="0.01" step="any" placeholder="0.00"></label><button type="button" class="btn btn-s btn-d" aria-label="Remove item">Remove</button>`;
    row.querySelector('button').addEventListener('click', () => row.remove());
    ov.querySelector('[data-exp-items]').append(row); row.querySelector('[data-item-name]').focus();
  });
};
A.voidExp = async id => { if (!(await confirmDlg('Void this expense?'))) return; const e = db.expenses.find(x => x.id === id); e.void = true; log('expense void', e.desc + ' ' + e.amount); save(); drawExp(); };
A.expCSV = (id, el) => downloadCSV('expenses.csv', () => csvRows(['Date', 'Category', 'Description', 'Paid to', 'Method', 'Amount', 'Void'], expList(), e => [e.date, e.cat, e.desc, e.to, e.method, e.amount, e.void ? 'yes' : '']), el);

/* ================= CASH REGISTER ================= */
function cashFlow(from, to) {
  const inR = t => t >= from && t <= to; let c = { sales: 0, refunds: 0, exp: 0, custIn: 0, supOut: 0 };
  db.sales.filter(s => s.status === 'done' && inR(s.at)).forEach(s => s.pays.filter(p => p.method === 'Cash').forEach(p => c.sales += p.amount));
  db.sales.filter(s => s.status === 'void' && inR(s.at)).forEach(s => s.pays.filter(p => p.method === 'Cash').forEach(p => c.sales += 0));
  db.returns.filter(r => inR(r.at) && r.method === 'Cash').forEach(r => c.refunds += r.refund);
  db.expenses.filter(e => !e.void && inR(e.at) && e.method === 'Cash').forEach(e => c.exp += e.amount);
  db.payments.filter(p => inR(p.at) && p.method === 'Cash').forEach(p => p.type === 'customer' ? c.custIn += p.amount : c.supOut += p.amount);
  return c;
}
P.register = () => {
  const sh = db.shifts.find(s => !s.closeAt); let cur = '';
  if (sh) { const c = cashFlow(sh.openAt, nowISO()), exp = r2(sh.opening + c.sales + c.custIn - c.refunds - c.exp - c.supOut);
    cur = `<div class="card"><h3>Shift open since ${dt(sh.openAt)} (${esc(sh.openBy)})</h3><div class="tot"><span>Opening cash</span><span>${money(sh.opening)}</span></div><div class="tot"><span>+ Cash sales</span><span>${money(c.sales)}</span></div><div class="tot"><span>+ Customer payments (cash)</span><span>${money(c.custIn)}</span></div><div class="tot"><span>− Cash refunds</span><span>${money(c.refunds)}</span></div><div class="tot"><span>− Cash expenses</span><span>${money(c.exp)}</span></div><div class="tot"><span>− Supplier payments (cash)</span><span>${money(c.supOut)}</span></div><div class="tot big"><span>Expected in drawer</span><span>${money(exp)}</span></div><br><button class="btn btn-p" data-act="closeShift">Close shift</button></div>`; }
  else cur = `<div class="card"><h3>No open shift</h3><button class="btn btn-p" data-act="openShift">Open shift</button></div>`;
  view(`${hdr('Cash Register')}${cur}<br><h3>Closed shifts</h3>${tbl(['Opened', 'Closed', 'Cashier', '>Opening', '>Expected', '>Counted', '>Difference'], db.shifts.filter(s => s.closeAt).reverse().map(s => `<tr><td>${dt(s.openAt)}</td><td>${dt(s.closeAt)}</td><td>${esc(s.openBy)}</td><td class="r">${money(s.opening)}</td><td class="r">${money(s.expected)}</td><td class="r">${money(s.counted)}</td><td class="r b" style="color:${s.diff ? 'var(--bad)' : 'var(--ok)'}">${money(s.diff)}</td></tr>`))}`);
};
A.openShift = () => formModal('Open shift', [{ k: 'opening', l: 'Opening cash in drawer', t: 'number', v: 0 }], v => { db.shifts.push({ id: uid(), openAt: nowISO(), openBy: me.name, opening: v.opening }); save(); P.register(); }, 'Open');
A.closeShift = () => { const sh = db.shifts.find(s => !s.closeAt); formModal('Close shift', [{ k: 'counted', l: 'Counted cash in drawer', t: 'number', req: 1 }, { k: 'note', l: 'Notes' }], v => { const c = cashFlow(sh.openAt, nowISO()); Object.assign(sh, { closeAt: nowISO(), counted: v.counted, expected: r2(sh.opening + c.sales + c.custIn - c.refunds - c.exp - c.supOut), note: v.note }); sh.diff = r2(sh.counted - sh.expected); log('shift closed', 'diff ' + sh.diff); save(); P.register(); toast('Shift closed. Difference ' + money(sh.diff)); }, 'Close shift'); };

/* ================= REPORTS ================= */
let rf = { type: 'pl', from: monthStart(), to: ymd(), page: 0 };
const REPORT_PAGE_SIZE = 250, REPORT_PRINT_LIMIT = 2000;
const RT = [['pl', 'Profit & Loss'], ['sales', 'Sales list'], ['daily', 'Daily sales'], ['products', 'Product-wise sales & profit'], ['cats', 'Category-wise'], ['brands', 'Brand-wise'], ['cashiers', 'Cashier-wise'], ['customers', 'Customer-wise'], ['methods', 'Payment methods'], ['returns', 'Returns'], ['stock', 'Stock valuation'], ['low', 'Low / out of stock'], ['dead', 'Slow-moving / dead stock (60 days)'], ['imei', 'IMEI inventory'], ['suppliers', 'Supplier balances'], ['receivables', 'Customer balances'], ['expenses', 'Expenses by category'], ['audit', 'Audit log']];
const reportYield = () => new Promise(resolve => setTimeout(resolve, 0));
async function eachReportChunk(rows, visit, chunkSize = 250) {
  for (let i = 0; i < rows.length; i++) { visit(rows[i], i); if ((i + 1) % chunkSize === 0) await reportYield(); }
}
async function mapReportChunks(rows, visit, chunkSize = 250) {
  const result = [];
  await eachReportChunk(rows, (row, index) => result.push(visit(row, index)), chunkSize);
  return result;
}
async function filterReportChunks(rows, include, chunkSize = 250) {
  const result = [];
  await eachReportChunk(rows, (row, index) => { if (include(row, index)) result.push(row); }, chunkSize);
  return result;
}
async function reportStats(from, to) {
  const inR = day => day >= from && day <= to;
  let net = 0, gross = 0, disc = 0, tax = 0, cogs = 0, count = 0, incompleteCosts = 0, returnsNet = 0, returnsCost = 0, returnCount = 0, inventoryLoss = 0, incompleteAdjustmentCosts = 0;
  const methods = {}, lossSales = [];
  await eachReportChunk(db.sales, sale => {
    if (sale.status !== 'done' || !inR(sale.day)) return;
    count++; gross += Number(sale.itemsGross || 0); disc += Number(sale.lineDisc || 0) + Number(sale.billDisc || 0); tax += Number(sale.tax || 0); net += Number(sale.total || 0) - Number(sale.tax || 0);
    const impacts = POS_COSTING.saleCostImpact(sale.items || [], sale.billDisc);
    impacts.forEach(line => { if (line.cogs === null) incompleteCosts++; else cogs += line.cogs; });
    for (const payment of sale.pays || []) methods[payment.method] = (methods[payment.method] || 0) + Number(payment.amount || 0);
    const loss = impacts.reduce((sum, line) => sum + (line.loss || 0), 0);
    if (loss > 0.005) lossSales.push({ ...sale, costLoss: r2(loss) });
  });
  await eachReportChunk(db.returns, ret => {
    if (!inR(ret.day)) return;
    returnCount++; returnsNet += Number(ret.refund || 0) - Number(ret.tax || 0);
    for (const item of ret.items || []) if (item.restock) {
      const state = costState(item.cost);
      if (state === 'missing' || state === 'invalid' || state === 'negative') incompleteCosts++;
      else returnsCost += Number(item.cost) * Number(item.qty || 0);
    }
  });
  await eachReportChunk(db.moves, move => {
    if (!inR(String(move.at || '').slice(0, 10)) || !(String(move.type || '').startsWith('adjust:') || move.type === 'stocktake') || Number(move.qty) >= 0) return;
    const state = costState(move.unitCost);
    if (state === 'missing' || state === 'invalid' || state === 'negative') incompleteAdjustmentCosts++;
    else inventoryLoss += POS_COSTING.money(Math.abs(Number(move.qty)) * Number(move.unitCost));
  });
  let expenses = 0;
  await eachReportChunk(db.expenses, item => { if (!item.void && inR(item.date)) expenses += Number(item.amount || 0); });
  const netSales = r2(net - returnsNet), netCogs = r2(cogs - returnsCost), grossProfit = r2(netSales - netCogs);
  return { count, gross: r2(gross), disc: r2(disc), tax: r2(tax), returns: r2(returnsNet), rCount: returnCount, netSales, cogs: netCogs, gp: grossProfit, inventoryLoss: r2(inventoryLoss), exp: r2(expenses), net: r2(grossProfit - inventoryLoss - expenses), meth: methods, incompleteCosts, incompleteAdjustmentCosts, lossSales };
}
async function reportData() {
  const { type: t, from, to } = rf, sales = [];
  await eachReportChunk(db.sales, sale => { if (sale.status === 'done' && sale.day >= from && sale.day <= to) sales.push(sale); });
  const M = true;
  const agg = async keyFn => {
    const groups = new Map();
    await eachReportChunk(sales, sale => {
      const impacts = POS_COSTING.saleCostImpact(sale.items || [], sale.billDisc);
      (sale.items || []).forEach((item, index) => {
        const unit = measureSymbol(item.unit || prod(item.pid)?.unit || 'each'), key = `${keyFn(item, sale) || '-'} (${unit})`, row = groups.get(key) || { q: 0, rev: 0, cost: 0, incomplete: 0 };
        row.q += Number(item.qty || 0); row.rev += impacts[index]?.net ?? 0;
        if (impacts[index]?.cogs === null || impacts[index]?.cogs === undefined) row.incomplete++;
        else row.cost += impacts[index].cogs;
        groups.set(key, row);
      });
    });
    await eachReportChunk(db.returns, ret => {
      if (ret.day < from || ret.day > to) return;
      const amountTotal = (ret.items || []).reduce((sum, item) => sum + Number(item.amount || 0), 0), tax = Number(ret.tax || 0);
      for (const item of ret.items || []) {
        const unit = measureSymbol(item.unit || prod(item.pid)?.unit || 'each'), key = `${keyFn(item, ret) || '-'} (${unit})`, row = groups.get(key) || { q: 0, rev: 0, cost: 0, incomplete: 0 };
        row.q -= Number(item.qty || 0); row.rev -= Math.max(0, Number(item.amount || 0) - (amountTotal > 0 ? tax * Number(item.amount || 0) / amountTotal : 0));
        if (item.restock) {
          if (!POS_COSTING.validAmount(item.cost)) row.incomplete++;
          else row.cost -= Number(item.cost) * Number(item.qty || 0);
        }
        groups.set(key, row);
      }
    });
    return [...groups.entries()].map(([key, row]) => [key, row.q, r2(row.rev), row.incomplete ? null : r2(row.cost), row.incomplete ? null : r2(row.rev - row.cost), row.incomplete]).sort((a, b) => b[2] - a[2]);
  };
  const aggCols = n => [{ h: n }, { h: 'Qty' }, { h: 'Net revenue', m: M }, { h: 'Cost', m: M }, { h: 'Profit', m: M }, { h: 'Incomplete cost records' }];
  switch (t) {
    case 'pl': { const s = await reportStats(from, to); return { summary: s, cols: [{ h: 'Item' }, { h: 'Amount', m: M }], rows: [['Gross sales (before discount)', s.gross], ['Less: discounts', -s.disc], ['Less: returns & refunds (excluding tax)', -s.returns], ['Net sales tax collected (excluded from profit)', s.tax], ['NET SALES (excl. tax)', s.netSales], ['Cost of goods sold (recorded cost basis)', -s.cogs], ['GROSS PROFIT', s.gp], ['Inventory adjustments / write-offs', -s.inventoryLoss], ['Operating expenses', -s.exp], ['NET OPERATING RESULT', s.net]], note: `COGS uses the cost saved on each completed sale; restocked returns reverse their saved cost. Stock adjustment losses are expensed at their saved unit cost. Tax is excluded from profit. ${s.incompleteCosts ? `Profit is incomplete: ${s.incompleteCosts} sales/return cost record(s) are missing or invalid. ` : ''}${s.incompleteAdjustmentCosts ? `${s.incompleteAdjustmentCosts} stock adjustment loss cost(s) need review. ` : ''}${s.lossSales.length ? `Loss-making invoices: ${s.lossSales.map(x => x.no).join(', ')}.` : ''}` }; }
    case 'sales': return { cols: [{ h: 'Invoice' }, { h: 'Date' }, { h: 'Customer' }, { h: 'Cashier' }, { h: 'Total', m: M }], rows: await mapReportChunks(sales, s => [s.no, s.day, cust(s.customerId)?.name || 'Walk-in', s.user, s.total]) };
    case 'daily': { const m = {}; await eachReportChunk(sales, s => { m[s.day] = m[s.day] || [0, 0]; m[s.day][0]++; m[s.day][1] += s.total; }); return { cols: [{ h: 'Date' }, { h: 'Invoices' }, { h: 'Sales', m: M }], rows: Object.entries(m).sort().map(([d, v]) => [d, v[0], r2(v[1])]) }; }
    case 'products': return { cols: aggCols('Product'), rows: await agg(i => i.name) };
    case 'cats': return { cols: aggCols('Category'), rows: await agg(i => prod(i.pid)?.category) };
    case 'brands': return { cols: aggCols('Brand'), rows: await agg(i => prod(i.pid)?.brand) };
    case 'cashiers': { const m = {}; await eachReportChunk(sales, s => { m[s.user] = (m[s.user] || 0) + s.total; }); return { cols: [{ h: 'Cashier' }, { h: 'Sales', m: M }], rows: Object.entries(m).map(([k, v]) => [k, r2(v)]) }; }
    case 'customers': { const m = {}; await eachReportChunk(sales, s => { const k = cust(s.customerId)?.name || 'Walk-in'; m[k] = (m[k] || 0) + s.total; }); return { cols: [{ h: 'Customer' }, { h: 'Sales', m: M }], rows: Object.entries(m).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, r2(v)]) }; }
    case 'methods': { const s = await reportStats(from, to); return { cols: [{ h: 'Method' }, { h: 'Received', m: M }], rows: Object.entries(s.meth).map(([k, v]) => [k, r2(v)]) }; }
    case 'returns': return { cols: [{ h: 'No' }, { h: 'Date' }, { h: 'Invoice' }, { h: 'Reason' }, { h: 'Refund', m: M }], rows: await mapReportChunks(await filterReportChunks(db.returns, r => r.day >= from && r.day <= to), r => [r.no, r.day, r.saleNo, r.reason, r.refund]) };
    case 'stock': return { cols: [{ h: 'Product' }, { h: 'Stock' }, { h: 'Unit' }, { h: 'Average cost per unit', m: M }, { h: 'Last purchase cost', m: M }, { h: 'Recorded value', m: M }, { h: 'Incomplete cost records' }], rows: await mapReportChunks(await filterReportChunks(db.products, p => p.active !== false), p => { const value = productStockValue(p); return [p.name, stockOf(p), measureSymbol(measureUnit(p)), p.tracked ? 'Per device' : averageCostOf(p), p.lastPurchaseCost, value.value, value.incomplete]; }) };
    case 'low': return { cols: [{ h: 'Product' }, { h: 'Stock' }, { h: 'Minimum' }, { h: 'Unit' }], rows: await mapReportChunks(await filterReportChunks(db.products, p => p.active !== false && stockOf(p) <= (p.min ?? S().lowStock)), p => [p.name, stockOf(p), p.min ?? S().lowStock, measureSymbol(measureUnit(p))]) };
    case 'dead': { const cut = ymd(new Date(Date.now() - 60 * 864e5)), sold = new Set(); await eachReportChunk(db.sales, s => { if (s.day >= cut && s.status === 'done') for (const i of s.items || []) sold.add(i.pid); }); const products = await filterReportChunks(db.products, p => p.active !== false && stockOf(p) > 0 && !sold.has(p.id)); return { cols: [{ h: 'Product' }, { h: 'Stock' }, { h: 'Unit' }, { h: 'Recorded value', m: M }, { h: 'Incomplete cost records' }], rows: await mapReportChunks(products, p => { const value = productStockValue(p); return [p.name, stockOf(p), measureSymbol(measureUnit(p)), value.value, value.incomplete]; }) }; }
    case 'imei': { const rows = []; await eachReportChunk(db.products, p => { for (const device of p.devs || []) rows.push([p.name, device.imei, device.imei2 || '', device.status, device.warrantyEnd || '']); }); return { cols: [{ h: 'Product' }, { h: 'IMEI' }, { h: 'IMEI 2' }, { h: 'Status' }, { h: 'Warranty to' }], rows }; }
    case 'suppliers': return { cols: [{ h: 'Supplier' }, { h: 'Balance owed', m: M }], rows: await mapReportChunks(db.suppliers, s => [s.name, s.balance || 0]) };
    case 'receivables': return { cols: [{ h: 'Customer' }, { h: 'Phone' }, { h: 'Balance', m: M }], rows: await mapReportChunks(await filterReportChunks(db.customers, c => c.balance), c => [c.name, c.phone, c.balance]) };
    case 'expenses': { const m = {}; await eachReportChunk(db.expenses, e => { if (!e.void && e.date >= from && e.date <= to) m[e.cat] = (m[e.cat] || 0) + e.amount; }); return { cols: [{ h: 'Category' }, { h: 'Total', m: M }], rows: Object.entries(m).map(([k, v]) => [k, r2(v)]) }; }
    case 'audit': return { cols: [{ h: 'Time' }, { h: 'User' }, { h: 'Action' }, { h: 'Detail' }], rows: await mapReportChunks(db.audit.slice(0, 500), a => [dt(a.at), a.user, a.action, a.detail]) };
  }
}
let reportCacheKey = '', reportCache = null, reportDrawToken = 0;
function currentReportData() {
  const key = `${rf.type}\u0000${rf.from}\u0000${rf.to}`;
  if (!reportCache || reportCacheKey !== key) { reportCache = reportData(); reportCacheKey = key; }
  return reportCache;
}
P.reports = () => { reportCache = null; view(`${hdr('Reports', '<button class="btn" data-act="repCSV">Export CSV</button><button class="btn btn-p" data-act="repPrint">🖨 Print / PDF</button>')}<div class="filters">${sel('rtype', RT, rf.type)}<label class="mut">From <input type="date" data-in="rfrom" value="${rf.from}"></label><label class="mut">To <input type="date" data-in="rto" value="${rf.to}"></label><button class="btn" data-act="repToday">Today</button><button class="btn" data-act="repMonth">This month</button></div><div id="list"><div class="empty">Preparing report…</div></div>`); drawRep(); };
const repTable = async (limit = REPORT_PRINT_LIMIT) => {
  const r = await currentReportData(), rows = r.rows.slice(0, limit), more = r.rows.length > rows.length ? `<p class="mut">Showing the first ${rows.length.toLocaleString()} of ${r.rows.length.toLocaleString()} rows. Export CSV for the complete report.</p>` : '';
  return { r, html: (r.note ? `<p class="mut">${esc(r.note)}</p>` : '') + more + tbl(r.cols.map((c, i) => (c.m || typeof r.rows[0]?.[i] === 'number' && i ? '>' : '') + c.h), rows.map(row => `<tr>${row.map((v, i) => `<td class="${r.cols[i].m ? 'r' : ''}">${r.cols[i].m ? (v == null ? 'Incomplete' : money(v)) : esc(v)}</td>`).join('')}</tr>`)) };
};
async function drawRep() {
  const list = $('#list'); if (!list) return;
  const token = ++reportDrawToken; list.innerHTML = '<div class="empty">Preparing report…</div>';
  let r;
  try { r = await currentReportData(); }
  catch (error) { if (token === reportDrawToken && $('#list')) list.innerHTML = `<div class="empty b-bad">Report could not be prepared: ${esc(error?.message || error)}</div>`; return; }
  if (token !== reportDrawToken || !list.isConnected) return;
  const summary = r.summary || null, pages = Math.max(1, Math.ceil(r.rows.length / REPORT_PAGE_SIZE));
  rf.page = Math.min(Math.max(0, Number(rf.page) || 0), pages - 1);
  const start = rf.page * REPORT_PAGE_SIZE, visibleRows = r.rows.slice(start, start + REPORT_PAGE_SIZE);
  const pager = r.rows.length > REPORT_PAGE_SIZE ? `<div class="filters" aria-label="Report pages"><span class="mut">Rows ${start + 1}–${Math.min(start + REPORT_PAGE_SIZE, r.rows.length)} of ${r.rows.length}</span><span class="sp"></span><button class="btn btn-s" data-act="repPage" data-id="-1" ${rf.page === 0 ? 'disabled' : ''}>Previous</button><span class="mut">Page ${rf.page + 1} of ${pages}</span><button class="btn btn-s" data-act="repPage" data-id="1" ${rf.page >= pages - 1 ? 'disabled' : ''}>Next</button></div>` : '';
  const lossRows = summary?.lossSales.slice(0, 100) || [], lossMore = summary?.lossSales.length > lossRows.length ? `<p class="mut sm">Showing 100 of ${summary.lossSales.length} loss-making invoices. Use the Sales list report for more.</p>` : '';
  list.innerHTML = (r.note ? `<p class="mut">${esc(r.note)}</p>` : '') + pager + tbl(r.cols.map((c, i) => (c.m || typeof r.rows[0]?.[i] === 'number' && i ? '>' : '') + c.h), visibleRows.map(row => `<tr>${row.map((v, i) => `<td class="${r.cols[i].m ? 'r' : ''}">${r.cols[i].m ? (v == null ? 'Incomplete' : money(v)) : esc(v)}</td>`).join('')}</tr>`)) + pager + (summary?.lossSales.length ? `<h3>Loss-making transactions</h3>${lossMore}${tbl(['Invoice', 'Date', 'Products', '>Cost loss after discounts', ''], lossRows.map(s => `<tr><td>${esc(s.no)}</td><td>${esc(s.day)}</td><td>${esc(s.items.map(i => i.name).join(', '))}</td><td class="r b-bad">${money(s.costLoss)}</td><td><button class="btn btn-s" data-act="viewSale" data-id="${s.id}">View</button></td></tr>`))}` : '');
}
I.rtype = v => { rf.type = v; rf.page = 0; drawRep(); }; I.rfrom = v => { rf.from = v; rf.page = 0; drawRep(); }; I.rto = v => { rf.to = v; rf.page = 0; drawRep(); };
A.repPage = direction => { rf.page = Math.max(0, (Number(rf.page) || 0) + Number(direction)); drawRep(); };
A.repToday = () => { rf.from = rf.to = ymd(); rf.page = 0; P.reports(); }; A.repMonth = () => { rf.from = monthStart(); rf.to = ymd(); rf.page = 0; P.reports(); };
A.repCSV = (id, el) => downloadCSV(`report_${rf.type}_${rf.from}_${rf.to}.csv`, async () => { const r = await currentReportData(); return csvRows(r.cols.map(c => c.h), r.rows); }, el);
A.repPrint = async (id, el) => {
  if (el?.disabled) return;
  const label = el?.textContent || '';
  if (el) { el.disabled = true; el.textContent = 'Preparing report…'; }
  try {
    await new Promise(resolve => setTimeout(resolve, 20));
    const report = await repTable();
    if (el) el.textContent = 'Opening print dialog…';
    await printHTML(`<h2>${esc(S().business)} – ${RT.find(x => x[0] === rf.type)[1]}</h2><p>${rf.from} to ${rf.to}</p>${report.html}`, 'table{width:100%;border-collapse:collapse;font-size:12px}td,th{border-bottom:1px solid #ccc;padding:4px;text-align:left}.r{text-align:right}th.r{text-align:right}', 'Report');
  } catch (error) { toast('Report print failed: ' + (error?.message || error), 'err'); }
  finally { if (el?.isConnected) { el.disabled = false; el.textContent = label; } }
};

/* ================= INVENTORY COST HEALTH / VERIFIED CORRECTIONS ================= */
let costHealthFilter = 'all', costHealthSearch = '', costReviewPending = null;
async function persistVerifiedCostCorrection(beforeSnapshot) {
  if (window.posApi) { await window.posApi.save(db); return; }
  if (LIVE_WEB) {
    const mutationId = uid(); cloudMutationId = mutationId;
    try {
      const request = { method: 'PUT', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ data: db, baseRevision: cloudRevision, clientMutationId: mutationId }) };
      let response, transportError;
      for (let attempt = 0; attempt < 2; attempt++) { try { response = await fetch('/api/data', request); transportError = null; break; } catch (error) { transportError = error; } }
      if (!response) throw transportError || new Error('The live shop could not be reached');
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'The live shop rejected the cost correction');
      cloudRevision = result.revision; cloudBaseData = JSON.parse(JSON.stringify(db));
      localStorage.setItem(LS_KEY, JSON.stringify(db)); localStorage.removeItem(LS_KEY + ':pending'); cloudMutationId = ''; cloudLastError = '';
      return;
    } catch (error) { cloudMutationId = ''; throw error; }
  }
  const serialized = JSON.stringify(db), checked = JSON.stringify(JSON.parse(serialized));
  if (checked !== serialized) throw new Error('Local data could not be verified after correction');
  localStorage.setItem(LS_KEY, serialized);
}
function costHealthRows() {
  const rows = [], purchaseByNo = new Map(), latestPurchaseByProduct = new Map(), salesById = new Map(), salesByNo = new Map(), devicesByProduct = new Map();
  const activePurchases = (db.purchases || []).filter(row => row.status !== 'void' && !row.void).slice().sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')));
  for (const purchase of activePurchases) {
    purchaseByNo.set(purchase.no, purchase);
    for (const line of purchase.lines || []) latestPurchaseByProduct.set(line.pid, { row: purchase, line });
  }
  for (const sale of db.sales || []) { salesById.set(sale.id, sale); salesByNo.set(sale.no, sale); }
  for (const product of db.products || []) devicesByProduct.set(product.id, new Map((product.devs || []).map(device => [device.id, device])));
  for (const p of db.products) {
    const master = costState(defaultCostOf(p)), average = costState(averageCostOf(p)), stock = productStockValue(p);
    if (master !== 'valid' && master !== 'zero') rows.push({ kind: 'product', pid: p.id, product: p.name, record: `Default for new stock`, cost: defaultCostOf(p), master: defaultCostOf(p), status: `Default cost ${master}`, ref: '', action: 'editProd' });
    if (!p.tracked && stockOf(p) > 0 && average !== 'valid' && average !== 'zero') rows.push({ kind: 'product', pid: p.id, product: p.name, record: `Moving average · ${stockOf(p)} ${measureSymbol(measureUnit(p))} on hand`, cost: averageCostOf(p), master: defaultCostOf(p), status: `Average inventory cost ${average}`, ref: '', action: 'average-cost' });
    if (!p.tracked && stockOf(p) > 0 && average === 'zero' && Number(p.costVerification?.value) !== 0) rows.push({ kind: 'product', pid: p.id, product: p.name, record: `Moving average · ${stockOf(p)} ${measureSymbol(measureUnit(p))} on hand`, cost: 0, master: defaultCostOf(p), status: 'Zero inventory cost · verify it is intentional · to review', ref: '', action: 'average-cost' });
    if (!p.tracked && averageCostOf(p) != null && (average === 'valid' || average === 'zero') && costState(p.price) === 'valid' && Number(p.price) + 0.005 < Number(averageCostOf(p))) rows.push({ kind: 'product', pid: p.id, product: p.name, record: `Current sale price · ${stockOf(p)} ${measureSymbol(measureUnit(p))} stock`, cost: averageCostOf(p), master: defaultCostOf(p), status: 'Selling price below average acquisition cost · risk', ref: '', action: 'editPrice' });
    const latestPurchase = latestPurchaseByProduct.get(p.id);
    const lastPurchaseCost = p.lastPurchaseCost ?? latestPurchase?.line.landedCost ?? latestPurchase?.line.cost;
    if (!p.tracked && averageCostOf(p) != null && lastPurchaseCost != null && POS_COSTING.abnormalVariance(averageCostOf(p), lastPurchaseCost, 30) && Number(p.costVerification?.value) !== Number(averageCostOf(p))) rows.push({ kind: 'product', pid: p.id, product: p.name, record: `Average vs latest purchase · ${stockOf(p)} ${measureSymbol(measureUnit(p))} on hand`, cost: averageCostOf(p), master: defaultCostOf(p), status: `Cost variance to review · last purchase ${money(lastPurchaseCost)} (not confirmed as an error)`, ref: latestPurchase?.row.no || '', action: 'average-cost' });
    if (p.tracked) for (const d of p.devs || []) {
      const state = costState(d.cost), purchase = purchaseByNo.get(d.purchase), purchaseLine = purchase?.lines?.find(line => line.pid === p.id && (line.imeis || []).includes(d.imei)), expected = purchaseLine?.landedCost ?? purchaseLine?.cost;
      const purchaseMismatch = (state === 'valid' || state === 'zero') && expected != null && POS_COSTING.validAmount(expected) && Math.abs(Number(d.cost) - Number(expected)) > 0.005;
      const defaultDifference = (state === 'valid' || state === 'zero') && costState(defaultCostOf(p)) !== 'missing' && Math.abs(Number(d.cost) - Number(defaultCostOf(p))) > 0.005;
      const priceRisk = d.status === 'in' && (state === 'valid' || state === 'zero') && costState(p.price) === 'valid' && Number(p.price) + 0.005 < Number(d.cost);
      const zeroRisk = state === 'zero' && Number(d.costVerification?.value) !== 0;
      const sourceNeedsReview = purchaseMismatch || defaultDifference && !purchaseLine;
      if (state !== 'valid' && state !== 'zero' || sourceNeedsReview || priceRisk || zeroRisk || defaultDifference) rows.push({ kind: 'device', pid: p.id, did: d.id, product: p.name, record: `Serial ${d.imei || d.id} · ${d.status}`, cost: d.cost, master: expected ?? defaultCostOf(p), status: [state !== 'valid' && state !== 'zero' ? `Device cost ${state}` : '', defaultDifference ? 'Different from product default · expected for serial tracking' : '', purchaseMismatch ? 'Does not match its purchase line · to review' : '', defaultDifference && !purchaseLine ? 'Purchase source unavailable · to review' : '', priceRisk ? 'Current sale price below acquisition cost · risk' : '', zeroRisk ? 'Zero serial cost · verify it is intentional · to review' : ''].filter(Boolean).join('; '), ref: d.purchase || 'Opening stock', action: state !== 'valid' && state !== 'zero' || sourceNeedsReview || zeroRisk ? 'device' : priceRisk ? 'editPrice' : '' });
    }
  }
  for (const s of db.sales.filter(x => x.status === 'done')) {
    const impacts = POS_COSTING.saleCostImpact(s.items || [], s.billDisc);
    for (let n = 0; n < (s.items || []).length; n++) {
    const i = s.items[n], p = prod(i.pid), state = costState(i.cost), device = i.dev && devicesByProduct.get(p?.id)?.get(i.dev), mismatch = device && (costState(device.cost) === 'valid' || costState(device.cost) === 'zero') && Math.abs(Number(i.cost) - Number(device.cost)) > 0.005;
    const impact = impacts[n], itemCost = impact?.cogs, loss = impact?.loss > 0.005;
    if (state !== 'valid' && state !== 'zero' || mismatch || loss) rows.push({ kind: 'sale', sid: s.id, itemIndex: n, pid: i.pid, did: i.dev, product: i.name || p?.name || 'Missing product', record: `Invoice ${s.no} · ${s.day}${i.imei ? ` · ${i.imei}` : ''}`, cost: i.cost, master: p?.cost, status: mismatch ? 'Sale snapshot differs from device cost' : loss ? `Below cost · loss ${money(impact.loss)}` : `Sale cost ${state}`, ref: s.no, action: i.dev ? 'device' : 'sale' });
    }
  }
  for (const pur of db.purchases || []) {
    const allocations = POS_COSTING.allocateLandedCosts((pur.lines || []).map(line => ({ qty: line.qty, cost: line.cost })), pur.freight || 0, pur.discount || 0);
    for (let index = 0; index < (pur.lines || []).length; index++) {
      const line = pur.lines[index], product = prod(line.pid), state = costState(line.cost), landed = line.landedCost ?? line.cost, landedState = costState(landed);
      if (state !== 'valid' && state !== 'zero' || landedState !== 'valid' && landedState !== 'zero') rows.push({ kind: 'purchase', product: line.name || product?.name || 'Product', record: `Purchase ${pur.no} · ${pur.day}`, cost: landed, master: averageCostOf(product), status: `Purchase or landed cost ${state !== 'valid' && state !== 'zero' ? state : landedState}`, ref: pur.no, action: '' });
      if (landedState === 'zero' && !Number(pur.costReview?.zeroCount || 0)) rows.push({ kind: 'purchase', product: line.name || product?.name || 'Product', record: `Purchase ${pur.no} · ${pur.day}`, cost: landed, master: averageCostOf(product), status: 'Zero purchase cost · verify it is intentional · to review', ref: pur.no, action: '' });
      const expectedLanded = allocations[index];
      if (expectedLanded && (landedState === 'valid' || landedState === 'zero') && Math.abs(Number(landed) - expectedLanded.landedUnitCost) > 0.02) rows.push({ kind: 'purchase', product: line.name || product?.name || 'Product', record: `Purchase ${pur.no} · landed-cost allocation`, cost: landed, master: expectedLanded.landedUnitCost, status: `Recorded landed cost differs from the invoice allocation by ${money(Number(landed) - expectedLanded.landedUnitCost)}`, ref: pur.no, action: '' });
      if (product && !product.tracked && line.stockBefore != null && line.averageCostBefore != null && line.stockAfter != null && line.averageCostAfter != null && expectedLanded) {
        const expectedAverage = POS_COSTING.movingAverage({ quantity: line.stockBefore, averageCost: line.averageCostBefore, receivedQuantity: line.qty, receivedValue: line.landedTotal ?? expectedLanded.landedTotal });
        const expectedStock = Number(line.stockBefore) + Number(line.qty);
        if (!Number.isFinite(expectedAverage) || Math.abs(Number(line.averageCostAfter) - expectedAverage) > 0.02 || Math.abs(Number(line.stockAfter) - expectedStock) > 0.000001) rows.push({ kind: 'purchase', product: line.name || product.name, record: `Purchase ${pur.no} · weighted-average snapshot`, cost: line.averageCostAfter, master: expectedAverage, status: `Saved weighted-average cost snapshot is inconsistent${Number.isFinite(expectedAverage) ? ` · expected ${money(expectedAverage)}` : ''}`, ref: pur.no, action: '' });
      }
    }
  }
  for (const ret of db.returns || []) for (let n = 0; n < (ret.items || []).length; n++) {
    const item = ret.items[n], state = costState(item.cost), sale = ret.saleId ? salesById.get(ret.saleId) : salesByNo.get(ret.saleNo);
    const returnIndex = item.n === undefined || item.n === null || item.n === '' ? NaN : Number(item.n), original = Number.isInteger(returnIndex) ? sale?.items?.[returnIndex] : item.dev ? sale?.items?.find(row => row.dev === item.dev) : null;
    const sourceMismatch = original && (state === 'valid' || state === 'zero') && (costState(original.cost) === 'valid' || costState(original.cost) === 'zero') && Math.abs(Number(item.cost) - Number(original.cost)) > 0.005;
    if (state !== 'valid' && state !== 'zero' || sourceMismatch) rows.push({ kind: 'return', sid: sale?.id, itemIndex: Number.isInteger(returnIndex) ? returnIndex : item.n, pid: item.pid, did: item.dev, product: item.name || prod(item.pid)?.name || 'Product', record: `Return ${ret.no} · ${ret.day}`, cost: item.cost, master: original?.cost ?? prod(item.pid)?.cost, status: sourceMismatch ? `Return snapshot differs from invoice cost ${money(original.cost)}` : `Return cost ${state}`, ref: ret.saleNo || ret.no, action: item.dev ? 'device' : sale && Number.isInteger(returnIndex) ? 'sale' : '' });
  }
  for (const movement of db.moves || []) {
    const type = String(movement.type || ''), quantity = Number(movement.qty), product = prod(movement.pid);
    if (!(type.startsWith('adjust:') || type === 'stocktake') || !Number.isFinite(quantity) || quantity === 0) continue;
    const state = costState(movement.unitCost), expectedValue = POS_COSTING.validAmount(movement.unitCost) ? POS_COSTING.money(Math.abs(quantity) * Number(movement.unitCost)) : null;
    const valueMismatch = expectedValue !== null && movement.value != null && Math.abs(Number(movement.value) - expectedValue) > 0.02;
    if (state !== 'valid' && state !== 'zero' || valueMismatch) rows.push({ kind: 'adjustment', product: movement.name || product?.name || 'Product', record: `${quantity < 0 ? 'Stock loss' : 'Stock addition'} · ${movement.at || ''}`, cost: movement.unitCost, master: averageCostOf(product), status: valueMismatch ? 'Saved stock movement value differs from quantity × unit cost' : `Stock movement cost ${state}`, ref: movement.ref || movement.note || '', action: '' });
  }
  return rows;
}
const costTargetKey = target => encodeURIComponent(JSON.stringify(target));
function drawCostHealth() {
  const all = costHealthRows(), q = costHealthSearch.toLowerCase();
  const isReview = row => row.status.includes('to review') || row.status.includes('expected for serial tracking');
  const rows = all.filter(x => (costHealthFilter === 'all' || (costHealthFilter === 'errors' ? !isReview(x) : isReview(x))) && (!q || `${x.product} ${x.record} ${x.ref} ${x.status}`.toLowerCase().includes(q)));
  const canCorrect = ['owner', 'manager'].includes(me?.role);
  $('#costHealthSummary').innerHTML = `<b>${all.length}</b> record(s) need attention · <b>${all.filter(x => !isReview(x)).length}</b> invalid, missing, below-cost or inconsistent · <b>${all.filter(isReview).length}</b> cost variance(s) or expected serial-cost difference(s) to review. Variance alone is not proof of an incorrect cost.`;
  $('#costHealthList').innerHTML = tbl(['Type', 'Product / record', 'Recorded cost', 'Current master cost', 'Finding', 'Reference', ''], rows.slice(0, 1000).map(x => {
    const correction = canCorrect && x.action === 'device' ? `<button class="btn btn-s btn-p" data-act="costReview" data-id="${costTargetKey({ kind: 'device', pid: x.pid, did: x.did })}">Review / correct</button>`
      : canCorrect && x.action === 'sale' ? `<button class="btn btn-s btn-p" data-act="costReview" data-id="${costTargetKey({ kind: 'sale', sid: x.sid, itemIndex: x.itemIndex })}">Correct verified cost</button>`
      : canCorrect && x.action === 'average-cost' ? `<button class="btn btn-s btn-p" data-act="averageCostReview" data-id="${x.pid}">Review / correct average</button>`
      : canCorrect && ['editProd', 'editPrice'].includes(x.action) ? `<button class="btn btn-s" data-act="editProd" data-id="${x.pid}">Review product price / cost</button>` : '';
    return `<tr><td>${esc(x.kind)}</td><td>${esc(x.product)}<br><small class="mut">${esc(x.record)}</small></td><td class="r">${costState(x.cost) === 'missing' ? 'Missing' : esc(String(x.cost))}</td><td class="r">${x.master === undefined ? '—' : money(x.master)}</td><td>${esc(x.status)}</td><td>${esc(x.ref || '')}</td><td>${correction}</td></tr>`;
  }), 'No missing, invalid, below-cost or mismatched cost records found.');
}
P.costHealth = () => {
  if (!['owner', 'manager'].includes(me?.role)) return toast('Only managers and owners can view cost details.', 'err');
  view(`${hdr('Inventory Cost Health', '<button class="btn" data-act="nav" data-id="reports">Financial reports</button>')}<p class="mut">Moving-average cost is used for normal products. Serial-tracked products use each device’s acquisition cost; differences from the product default are expected. Purchase records and completed-sale snapshots remain preserved unless a manager or owner applies an audited, reasoned correction. Zero is valid; missing, invalid and negative costs are reported separately.</p><div class="card" id="costHealthSummary"></div><div class="filters"><input data-in="costHealthSearch" placeholder="Search products, IMEI, invoice or reference…" style="flex:1"><select data-in="costHealthFilter"><option value="all">All findings</option><option value="errors">Errors and risks</option><option value="review">Cost differences to review</option></select></div><div id="costHealthList"></div><h3>Correction history</h3>${tbl(['Time', 'Kind', 'Target', 'Recorded cost', 'Corrected cost', 'Reason', 'Administrator'], (db.costCorrections || []).slice().reverse().map(c => `<tr><td>${dt(c.at)}</td><td>${esc(c.kind)}</td><td>${esc(c.targetLabel || '')}</td><td class="r">${money(c.previousCost)}</td><td class="r">${money(c.correctedCost)}</td><td>${esc(c.reason)}</td><td>${esc(c.user)}</td></tr>`), 'No cost corrections have been recorded.')}`);
  drawCostHealth();
};
I.costHealthSearch = v => { costHealthSearch = v; drawCostHealth(); };
I.costHealthFilter = v => { costHealthFilter = v; drawCostHealth(); };
A.averageCostReview = pid => {
  if (!['owner', 'manager'].includes(me?.role)) return toast('Only a manager or owner can correct average inventory cost.', 'err');
  const product = prod(pid), current = Number(averageCostOf(product));
  if (!product || product.tracked || stockOf(product) <= 0 || !POS_COSTING.validAmount(current)) return toast('This product does not have a safely correctable moving-average cost. Review its stock and cost records first.', 'err');
  const fingerprint = JSON.stringify([product.stock, product.averageCost, product.cost, product.lastPurchaseCost]);
  costReviewPending = { kind: 'average-cost', pid, fingerprint };
  const relatedPurchases = (db.purchases || []).filter(row => row.status !== 'void' && !row.void && (row.lines || []).some(line => line.pid === product.id)), relatedSales = (db.sales || []).filter(row => row.status === 'done' && (row.items || []).some(line => line.pid === product.id)), relatedReturns = (db.returns || []).filter(row => (row.items || []).some(line => line.pid === product.id));
  const refs = relatedPurchases.slice(-5).reverse().map(row => row.no).join(', ') || 'None recorded';
  modal('Review moving-average cost', `<p><b>${esc(product.name)}</b> · ${formatMeasureQty(stockOf(product))} ${esc(measureSymbol(measureUnit(product)))} on hand</p><p>Current average: <b>${money(current)}</b> / ${esc(measureSymbol(measureUnit(product)))} · Inventory value: <b>${money(POS_COSTING.inventoryValue(stockOf(product), current))}</b></p><p>Last purchase cost: <b>${product.lastPurchaseCost == null ? 'not recorded' : money(product.lastPurchaseCost)}</b>. A large variance is a prompt to verify the supplier invoice and receiving history, not proof that the current cost is wrong.</p><p class="mut sm">Recent purchase references: ${esc(refs)} · Related completed invoices: ${relatedSales.length} · Return records: ${relatedReturns.length}. This correction changes current on-hand valuation only; saved purchase costs, invoices, return snapshots and prior reporting-period sales remain unchanged.</p><label class="f"><span>Verified average cost per base unit *</span><input id="correctedAverageCost" type="number" min="0" step="0.00000001" value="${esc(current)}" required></label><label class="f"><span>Correction reason / supporting reference *</span><textarea id="averageCostReason" rows="3" maxlength="500" required placeholder="Supplier invoice, count reconciliation, or other evidence"></textarea></label>`, `<button class="btn" data-act="closeModal">Cancel</button><button class="btn btn-p" data-act="applyAverageCostCorrection">Preview impact</button>`, true);
};
A.applyAverageCostCorrection = async () => {
  if (!costReviewPending || costReviewPending.kind !== 'average-cost' || !['owner', 'manager'].includes(me?.role)) return toast('Average-cost review expired. Reopen the record.', 'err');
  const product = prod(costReviewPending.pid), raw = $('#correctedAverageCost')?.value, corrected = Number(raw), reason = ($('#averageCostReason')?.value || '').trim();
  if (!product || product.tracked || raw === '' || !POS_COSTING.validAmount(corrected) || !reason) return toast('Enter a valid verified average cost and explain the supporting evidence.', 'err');
  const fingerprint = JSON.stringify([product.stock, product.averageCost, product.cost, product.lastPurchaseCost]);
  if (fingerprint !== costReviewPending.fingerprint) { costReviewPending = null; closeTop(); return toast('Stock or cost history changed. Reopen the review before correcting it.', 'err'); }
  const previousCost = Number(averageCostOf(product)), previousValue = POS_COSTING.inventoryValue(product.stock, previousCost), correctedValue = POS_COSTING.inventoryValue(product.stock, corrected), purchases = (db.purchases || []).filter(row => row.status !== 'void' && !row.void && (row.lines || []).some(line => line.pid === product.id)), sales = (db.sales || []).filter(row => row.status === 'done' && (row.items || []).some(line => line.pid === product.id)), returns = (db.returns || []).filter(row => (row.items || []).some(line => line.pid === product.id)), impact = { quantity: product.stock, inventoryDelta: r2(correctedValue - previousValue), previousInventoryValue: previousValue, correctedInventoryValue: correctedValue, lastPurchaseCost: product.lastPurchaseCost ?? null, purchaseReferences: purchases.slice(-10).reverse().map(row => row.no), relatedSalesCount: sales.length, relatedReturnsCount: returns.length };
  closeTop();
  const preview = `${product.name}\nAverage cost: ${money(previousCost)} → ${money(corrected)} per ${measureSymbol(measureUnit(product))}\nStock: ${formatMeasureQty(product.stock)} ${measureSymbol(measureUnit(product))}\nInventory value: ${money(previousValue)} → ${money(correctedValue)} (${impact.inventoryDelta >= 0 ? '+' : ''}${money(impact.inventoryDelta)})\nLast purchase cost remains: ${product.lastPurchaseCost == null ? 'not recorded' : money(product.lastPurchaseCost)}\n\nPast sales and return snapshots will not be rewritten. Apply this verified correction?`;
  if (!(await confirmDlg(preview, 'Apply average-cost correction'))) return;
  if (LIVE_WEB && (cloudMutationId || localStorage.getItem(LS_KEY + ':pending'))) { await flush(); await syncCloud(); if (cloudMutationId || cloudLastError) return toast(`Correction stopped: pending cloud changes must sync first. ${cloudLastError || ''}`.trim(), 'err'); }
  if (window.posApi) { try { await window.posApi.save(db); } catch (error) { return toast(`Correction stopped: current data could not be saved before backup (${error.message}).`, 'err'); } const backup = await window.posApi.backupNow(); if (!backup?.ok) return toast(`Correction stopped: the safety backup failed (${backup?.error || 'unknown error'}).`, 'err'); }
  else if (!LIVE_WEB) { const snapshot = JSON.stringify(db); if (JSON.stringify(JSON.parse(snapshot)) !== snapshot) return toast('Correction stopped: the safety copy could not be verified.', 'err'); download(`POS360_cost_correction_backup_${ymd()}.json`, snapshot, 'application/json'); if (!(await confirmDlg('A verified JSON safety copy has been prepared for download. Confirm that you saved it before applying this correction.', 'I saved the backup'))) return; }
  const beforeSnapshot = JSON.stringify(db), record = { id: uid(), at: nowISO(), user: me.name, userId: me.id || '', role: me.role, reason, kind: 'average-cost', targetLabel: `${product.name} · moving average`, previousCost, correctedCost: corrected, impact, changes: [{ type: 'product-average', productId: product.id, previous: previousCost, value: corrected }] };
  product.averageCost = POS_COSTING.unitCost(corrected); product.cost = product.averageCost;
  product.costVerification = { kind: corrected === 0 ? 'zero-cost-confirmation' : 'verified-average-cost', value: corrected, at: record.at, user: record.user, reason };
  product.averageCostHistory = Array.isArray(product.averageCostHistory) ? product.averageCostHistory : [];
  product.averageCostHistory.push({ correctionId: record.id, at: record.at, user: record.user, previous: previousCost, value: corrected, reason });
  db.costCorrections = Array.isArray(db.costCorrections) ? db.costCorrections : []; db.costCorrections.push(record);
  log('cost correction', `${record.targetLabel}: ${money(previousCost)} → ${money(corrected)}; ${reason}`);
  try { await persistVerifiedCostCorrection(beforeSnapshot); }
  catch (error) { db = JSON.parse(beforeSnapshot); costReviewPending = null; P.costHealth(); return toast(`Correction was not saved: ${error.message}. The previous records remain intact.`, 'err'); }
  costReviewPending = null; P.costHealth(); toast('Verified moving-average correction recorded. Historical transaction costs remain unchanged.');
};
function correctionTargets(target) {
  const sales = [], returns = [], devices = []; let ambiguous = false;
  if (target.kind === 'device') {
    const p = prod(target.pid), d = p?.devs?.find(x => x.id === target.did); if (!p || !d) return null;
    devices.push({ product: p, device: d, before: d.cost });
    for (const s of db.sales || []) for (let n = 0; n < (s.items || []).length; n++) if (s.items[n].dev === d.id) sales.push({ sale: s, item: s.items[n], index: n, before: s.items[n].cost });
    for (const r of db.returns || []) for (let n = 0; n < (r.items || []).length; n++) if (r.items[n].dev === d.id) returns.push({ ret: r, item: r.items[n], index: n, before: r.items[n].cost });
  } else if (target.kind === 'sale') {
    const s = db.sales.find(x => x.id === target.sid), item = s?.items?.[target.itemIndex]; if (!s || !item) return null;
    sales.push({ sale: s, item, index: target.itemIndex, before: item.cost });
    const lineMatches = s.items.map((x, n) => x.pid === item.pid && (x.dev || '') === (item.dev || '') ? n : -1).filter(n => n >= 0);
    for (const r of db.returns || []) for (let n = 0; n < (r.items || []).length; n++) {
      const returned = r.items[n], linked = r.saleId === s.id || (!r.saleId && r.saleNo === s.no); if (!linked) continue;
      if (item.dev && returned.dev === item.dev) returns.push({ ret: r, item: returned, index: n, before: returned.cost });
      else if (!item.dev && returned.pid === item.pid) {
        const returnIndex = returned.n === undefined || returned.n === null || returned.n === '' ? NaN : Number(returned.n);
        if (Number.isInteger(returnIndex) && returnIndex === target.itemIndex || !Number.isInteger(returnIndex) && lineMatches.length === 1) returns.push({ ret: r, item: returned, index: n, before: returned.cost });
        else if (!Number.isInteger(returnIndex) && lineMatches.length > 1) ambiguous = true;
      }
    }
  }
  return { target, devices, sales, returns, ambiguous };
}
function correctionPreview(targets, corrected) {
  let profitDelta = 0, inventoryDelta = 0;
  for (const x of targets.sales) profitDelta -= (corrected - Number(x.before || 0)) * Number(x.item.qty || 0);
  for (const x of targets.returns) if (x.item.restock) profitDelta += (corrected - Number(x.before || 0)) * Number(x.item.qty || 0);
  for (const x of targets.devices) if (x.device.status === 'in') inventoryDelta += corrected - Number(x.before || 0);
  return { profitDelta: r2(profitDelta), inventoryDelta: r2(inventoryDelta) };
}
A.costReview = encoded => {
  if (!['owner', 'manager'].includes(me?.role)) return toast('Only a manager or owner can correct acquisition costs.', 'err');
  let target; try { target = JSON.parse(decodeURIComponent(encoded)); } catch { return toast('Invalid cost correction target.', 'err'); }
  const targets = correctionTargets(target); if (!targets || (!targets.devices.length && !targets.sales.length)) return toast('The selected record is no longer available.', 'err');
  if (targets.ambiguous) return toast('This backup has return lines that cannot be safely matched to a repeated product line. Correct the return history manually first.', 'err');
  const product = target.kind === 'device' ? prod(target.pid) : prod(targets.sales[0].item.pid), device = target.kind === 'device' ? targets.devices[0].device : null;
  const current = target.kind === 'device' ? device.cost : targets.sales[0].item.cost, preview = correctionPreview(targets, Number(current) || 0);
  const records = [...targets.sales.map(x => `Sale ${x.sale.no} (${x.sale.day})`), ...targets.returns.map(x => `Return ${x.ret.no} (${x.ret.day})`), ...targets.devices.map(x => { const purchase = db.purchases.find(pur => pur.no === x.device.purchase); return `${x.device.status === 'in' ? 'In-stock device' : 'Device'} ${x.device.imei} · ${purchase ? `Purchase ${purchase.no} (${purchase.day})` : 'Opening stock'}`; })];
  costReviewPending = { target, fingerprint: JSON.stringify(targets.sales.map(x => [x.sale.id, x.index, x.before]).concat(targets.returns.map(x => [x.ret.id, x.index, x.before]), targets.devices.map(x => [x.device.id, x.before]))) };
  modal('Verify acquisition cost', `<p><b>${esc(product?.name || 'Product')}</b> · ${esc(device?.imei || targets.sales[0]?.sale.no || '')}</p><p>Recorded cost: <b>${current === undefined ? 'missing' : money(current)}</b> · Default for new stock: <b>${money(defaultCostOf(product))}</b></p><p>${targets.sales.length} sale line(s), ${targets.returns.length} return line(s), ${targets.devices.length} inventory device(s) will be updated to the verified cost. The purchase invoice cost, sale revenue, taxes, payments, balances and stock quantity will not change.</p><div class="mut sm">Affected records: ${esc(records.join(' · ') || 'No linked completed transactions')}</div><label class="f"><span>Verified acquisition cost *</span><input id="correctedCost" type="number" min="0" step="0.01" value="${esc(current ?? '')}" required></label><label class="f"><span>Correction reason *</span><textarea id="correctionReason" rows="3" maxlength="500" required placeholder="Explain how the actual cost was verified"></textarea></label>`, `<button class="btn" data-act="closeModal">Cancel</button><button class="btn btn-p" data-act="applyCostCorrection">Review impact</button>`, true);
};
A.applyCostCorrection = async (id, el) => {
  if (!costReviewPending || !['owner', 'manager'].includes(me?.role)) return toast('Cost correction session expired. Open the record again.', 'err');
  const raw = $('#correctedCost')?.value, corrected = Number(raw), reason = ($('#correctionReason')?.value || '').trim();
  if (raw === '' || !Number.isFinite(corrected) || corrected < 0) return toast('Enter a valid non-negative verified cost. Zero is allowed when verified.', 'err');
  if (!reason) return toast('Enter why this cost was verified.', 'err');
  const target = costReviewPending.target, targets = correctionTargets(target);
  const fingerprint = JSON.stringify(targets.sales.map(x => [x.sale.id, x.index, x.before]).concat(targets.returns.map(x => [x.ret.id, x.index, x.before]), targets.devices.map(x => [x.device.id, x.before])));
  if (fingerprint !== costReviewPending.fingerprint) { costReviewPending = null; closeTop(); return toast('A related record changed. Reopen the review before applying a correction.', 'err'); }
  const impact = correctionPreview(targets, corrected), lines = [
    ...targets.sales.map(x => `Invoice ${x.sale.no}: ${money(x.before)} → ${money(corrected)}`),
    ...targets.returns.map(x => `Return ${x.ret.no}: ${money(x.before)} → ${money(corrected)}`),
    ...targets.devices.map(x => `${x.device.imei} (${x.device.status}): ${money(x.before)} → ${money(corrected)}`)
  ];
  const impactText = `Expected gross/net profit change: ${impact.profitDelta >= 0 ? '+' : ''}${money(impact.profitDelta)}. In-stock valuation change: ${impact.inventoryDelta >= 0 ? '+' : ''}${money(impact.inventoryDelta)}.\n${lines.join('\n')}`;
  closeTop();
  if (!(await confirmDlg(`${impactText}\n\nApply this verified cost correction? This changes historical cost snapshots and reports, and cannot be removed from the audit history.`, 'Apply correction'))) return;
  if (LIVE_WEB && (cloudMutationId || localStorage.getItem(LS_KEY + ':pending'))) { await flush(); await syncCloud(); if (cloudMutationId || cloudLastError) return toast(`Correction stopped: pending cloud changes must sync first. ${cloudLastError || ''}`.trim(), 'err'); }
  if (window.posApi) { try { await window.posApi.save(db); } catch (error) { return toast(`Correction stopped: current data could not be saved before backup (${error.message}).`, 'err'); } const backup = await window.posApi.backupNow(); if (!backup?.ok) return toast(`Correction stopped: the safety backup failed (${backup?.error || 'unknown error'}).`, 'err'); }
  else if (!LIVE_WEB) {
    const snapshot = JSON.stringify(db), verified = JSON.stringify(JSON.parse(snapshot));
    if (verified !== snapshot) return toast('Correction stopped: the safety copy could not be verified.', 'err');
    download(`POS360_cost_correction_backup_${ymd()}.json`, snapshot, 'application/json');
    if (!(await confirmDlg('A verified JSON safety copy has been prepared for download. Confirm that you saved it before applying this correction.', 'I saved the backup'))) return;
  }
  const beforeSnapshot = JSON.stringify(db);
  const record = { id: uid(), at: nowISO(), user: me.name, userId: me.id || '', role: me.role, reason, kind: target.kind, targetLabel: target.kind === 'device' ? `${prod(target.pid)?.name || ''} · ${targets.devices[0].device.imei}` : `Sale ${targets.sales[0].sale.no} · ${targets.sales[0].item.name}`, previousCost: targets.devices[0]?.before ?? targets.sales[0]?.before, correctedCost: corrected, impact, changes: [] };
  for (const x of targets.devices) { x.device.originalCost ??= x.before; x.device.cost = corrected; x.device.costVerification = { kind: corrected === 0 ? 'zero-cost-confirmation' : 'verified-device-cost', value: corrected, at: record.at, user: record.user, reason }; x.device.costHistory = Array.isArray(x.device.costHistory) ? x.device.costHistory : []; x.device.costHistory.push({ correctionId: record.id, at: record.at, user: record.user, previous: x.before, value: corrected, reason }); record.changes.push({ type: 'device', productId: x.product.id, deviceId: x.device.id, previous: x.before, value: corrected }); }
  for (const x of targets.devices) recount(x.product);
  for (const x of targets.sales) { x.item.originalCost ??= x.before; x.item.cost = corrected; x.item.costCorrectionId = record.id; record.changes.push({ type: 'sale', saleId: x.sale.id, itemIndex: x.index, previous: x.before, value: corrected }); }
  for (const x of targets.returns) { x.item.originalCost ??= x.before; x.item.cost = corrected; x.item.costCorrectionId = record.id; record.changes.push({ type: 'return', returnId: x.ret.id, itemIndex: x.index, previous: x.before, value: corrected }); }
  db.costCorrections = Array.isArray(db.costCorrections) ? db.costCorrections : []; db.costCorrections.push(record);
  log('cost correction', `${record.kind} ${record.targetLabel}: ${money(record.previousCost)} → ${money(corrected)}; ${reason}`);
  try { await persistVerifiedCostCorrection(beforeSnapshot); }
  catch (error) { db = JSON.parse(beforeSnapshot); costReviewPending = null; P.costHealth(); return toast(`Correction was not saved: ${error.message}. The previous records remain intact.`, 'err'); }
  costReviewPending = null; P.costHealth(); toast('Verified cost correction recorded. Historical reports now reflect the approved cost.');
};

/* ================= TAX & CHARGES ================= */
P.taxes = () => {
  const rows = Array.isArray(S().charges) ? S().charges : (num(S().taxRate) > 0 ? [{ id: 'legacy-vat', name: 'VAT', rate: num(S().taxRate), enabled: true }] : []);
  view(`${hdr('VAT & Charges', '<button class="btn btn-p" data-act="newCharge">+ Add tax or charge</button>')}<p class="mut">Set VAT, service charge, or other percentage charges. Enabled charges are calculated on the discounted subtotal and added to every new bill. Existing completed bills keep the rates used when they were created.</p><div class="card">${tbl(['Tax / charge', '>Rate', 'Status', ''], rows.map(c => `<tr><td><b>${esc(c.name)}</b></td><td class="r">${num(c.rate)}%</td><td><span class="badge ${c.enabled === false ? 'b-warn' : 'b-ok'}">${c.enabled === false ? 'Disabled' : 'Active'}</span></td><td class="r"><button class="btn btn-s" data-act="editCharge" data-id="${esc(c.id)}">Edit</button> <button class="btn btn-s btn-d" data-act="delCharge" data-id="${esc(c.id)}">Remove</button></td></tr>`), 'No taxes or charges configured. Add VAT, service charge, or another percentage charge.')}</div><p class="mut sm">Each enabled charge appears as a separate line on the current bill, customer display, receipt, and invoice.</p>`);
};
A.newCharge = () => formModal('Add tax or charge', [{ k: 'name', l: 'Tax or charge name', v: 'VAT', req: 1 }, { k: 'rate', l: 'Rate (%)', t: 'number', v: 0, req: 1 }, { k: 'enabled', l: 'Apply to new bills', t: 'select', o: ['Yes', 'No'], v: 'Yes' }], v => {
  if (!v.name.trim()) return 'Enter a name';
  if (!Number.isFinite(v.rate) || v.rate < 0 || v.rate > 100) return 'Rate must be between 0 and 100';
  S().charges = (Array.isArray(S().charges) ? S().charges : []).concat({ id: uid(), name: v.name.trim(), rate: v.rate, enabled: v.enabled === 'Yes' });
  S().taxRate = 0;
  log('charge created', v.name + ' ' + v.rate + '%'); save(); P.taxes();
}, 'Add');
A.editCharge = id => { const c = (S().charges || []).find(x => x.id === id) || (id === 'legacy-vat' ? { id, name: 'VAT', rate: num(S().taxRate), enabled: true } : null); if (!c) return;
  formModal('Edit tax or charge', [{ k: 'name', l: 'Tax or charge name', v: c.name, req: 1 }, { k: 'rate', l: 'Rate (%)', t: 'number', v: c.rate, req: 1 }, { k: 'enabled', l: 'Apply to new bills', t: 'select', o: ['Yes', 'No'], v: c.enabled === false ? 'No' : 'Yes' }], v => {
    if (!v.name.trim()) return 'Enter a name';
    if (!Number.isFinite(v.rate) || v.rate < 0 || v.rate > 100) return 'Rate must be between 0 and 100';
    if (id === 'legacy-vat') S().charges = [{ id: uid(), name: v.name.trim(), rate: v.rate, enabled: v.enabled === 'Yes' }];
    else Object.assign(c, { name: v.name.trim(), rate: v.rate, enabled: v.enabled === 'Yes' });
    S().taxRate = 0; log('charge updated', v.name + ' ' + v.rate + '%'); save(); P.taxes();
  }, 'Save');
};
A.delCharge = id => { if (id === 'legacy-vat') S().taxRate = 0; else S().charges = (S().charges || []).filter(c => c.id !== id); log('charge removed', id); save(); P.taxes(); };

/* ================= ATTENDANCE ================= */
function attendanceRows(day) {
  return db.users.filter(u => u.active).map(u => {
    const a = db.attendance.find(x => x.userId === u.id && x.day === day) || null;
    return [u, a];
  });
}
const attendanceManager = () => ['owner', 'manager'].includes(me?.role);
const validAttendanceTime = v => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
function attendanceHours(a) {
  if (!validAttendanceTime(a?.checkIn) || !validAttendanceTime(a?.checkOut)) return 0;
  let mins = (+a.checkOut.slice(0, 2) * 60 + +a.checkOut.slice(3)) - (+a.checkIn.slice(0, 2) * 60 + +a.checkIn.slice(3));
  if (mins < 0) mins += 24 * 60;
  return Math.round(mins / 60 * 100) / 100;
}
function attendanceLate(a) { return validAttendanceTime(a?.checkIn) && validAttendanceTime(S().attendanceStart || '09:00') && a.checkIn > (S().attendanceStart || '09:00'); }
function attendanceRecord(userId, day) {
  let a = db.attendance.find(x => x.userId === userId && x.day === day);
  if (!a) { a = { id: uid(), userId, day, status: 'present', checkIn: '', checkOut: '', note: '', createdAt: nowISO() }; db.attendance.push(a); }
  return a;
}
function attendanceSelfAction() {
  const a = me?.id && db.attendance.find(x => x.userId === me.id && x.day === ymd());
  if (!a?.checkIn) return 'Check in';
  if (!a.checkOut) return 'Check out';
  return 'Attendance recorded';
}
function attendanceSelfButton() {
  const action = attendanceSelfAction();
  return `<button class="btn btn-p" data-act="attendanceSelf" ${action === 'Attendance recorded' ? 'disabled' : ''}>${action === 'Attendance recorded' ? '✓ ' : '⏱ '}${action}</button>`;
}
function saveAttendance(a, detail) {
  a.hours = attendanceHours(a); a.late = attendanceLate(a); a.updatedAt = nowISO(); a.updatedBy = me.name;
  log('attendance', detail); save();
}
P.attendance = () => {
  if (!attendanceManager()) return toast('Only owners and managers can view attendance', 'err');
  const day = ymd(), date = $('#attendanceDate')?.value || day, rows = attendanceRows(date);
  const counts = { present: 0, absent: 0, leave: 0, half: 0, unmarked: 0 };
  rows.forEach(([, a]) => { if (!a) counts.unmarked++; else if (a.status === 'half') counts.half++; else if (counts[a.status] !== undefined) counts[a.status]++; });
  const statusSelect = a => `<select data-in="attendanceField" data-id="${esc(a?.id || '')}" data-user="${esc(a?.userId || '')}" data-key="status" ${locked ? 'disabled' : ''}><option value="" ${!a ? 'selected' : ''}>Not marked</option>${[['present','Present'],['absent','Absent'],['leave','Leave'],['half','Half day']].map(([v,l]) => `<option value="${v}" ${a?.status === v ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
  const locked = date !== day;
  const summary = `<div class="filters"><label class="mut">Month <input id="attendanceMonth" type="month" value="${esc(date.slice(0,7))}" data-in="attendanceMonth"></label><button class="btn" data-act="attendanceCSV">Export monthly CSV</button></div>${attendanceMonthSummary(date.slice(0,7))}`;
  view(`${hdr('Attendance & Shifts', attendanceSelfButton())}<div class="filters"><label class="mut">Date <input id="attendanceDate" type="date" value="${esc(date)}" data-in="attendanceDate"></label><button class="btn" data-act="attendanceToday">Today</button><span class="sp"></span><span class="badge b-ok">Present ${counts.present}</span><span class="badge b-bad">Absent ${counts.absent}</span><span class="badge b-warn">Leave ${counts.leave}</span><span class="badge">Half day ${counts.half}</span><span class="badge">Not marked ${counts.unmarked}</span></div><div class="card"><p class="mut">Mark active staff attendance. Flag special days for holiday overtime. Viewing a date does not create or change records. ${locked ? 'Past dates are read-only.' : 'Entries are saved on this device and available offline.'}</p>${tbl(['Staff member','Status','Check in','Check out','Hours','Late','Special day','Notes'], rows.map(([u,a]) => `<tr><td><b>${esc(u.name)}</b><br><small class="mut">${esc(u.role)}</small></td><td>${statusSelect(a)}</td><td><input aria-label="${esc(u.name)} check-in" type="time" data-in="attendanceField" data-id="${esc(a?.id || '')}" data-user="${esc(u.id)}" data-key="checkIn" value="${esc(a?.checkIn || '')}" ${locked?'disabled':''}></td><td><input aria-label="${esc(u.name)} check-out" type="time" data-in="attendanceField" data-id="${esc(a?.id || '')}" data-user="${esc(u.id)}" data-key="checkOut" value="${esc(a?.checkOut || '')}" ${locked?'disabled':''}></td><td>${a ? attendanceHours(a).toFixed(2) : '—'}</td><td>${a ? (attendanceLate(a) ? 'Yes' : 'No') : '—'}</td><td><label><input type="checkbox" data-in="attendanceField" data-id="${esc(a?.id || '')}" data-user="${esc(u.id)}" data-key="holiday" ${a?.holiday?'checked':''} ${locked?'disabled':''}> Holiday</label></td><td><input aria-label="${esc(u.name)} attendance notes" data-in="attendanceField" data-id="${esc(a?.id || '')}" data-user="${esc(u.id)}" data-key="note" value="${esc(a?.note || '')}" placeholder="Optional note" ${locked?'disabled':''}></td></tr>`), 'No active staff users')}</div><h3>Monthly summary</h3>${summary}`);
};
function attendanceMonthSummary(month) {
  const users = db.users.filter(u => u.active);
  const rows = users.map(u => { const records = db.attendance.filter(a => a.userId === u.id && String(a.day || '').slice(0,7) === month);
    const c = { present:0, absent:0, leave:0, half:0, hours:0, late:0 };
    records.forEach(a => { if (Object.prototype.hasOwnProperty.call(c, a.status)) c[a.status]++; c.hours += attendanceHours(a); if (attendanceLate(a)) c.late++; });
    return [u, c];
  });
  return tbl(['Employee','Present','Absent','Leave','Half days','Hours worked','Late'], rows.map(([u,c]) => `<tr><td>${esc(u.name)}</td><td>${c.present}</td><td>${c.absent}</td><td>${c.leave}</td><td>${c.half}</td><td>${c.hours.toFixed(2)}</td><td>${c.late}</td></tr>`), 'No staff');
}
I.attendanceField = (value, el) => {
  if (!attendanceManager()) return toast('Only owners and managers can edit attendance', 'err');
  const day = $('#attendanceDate')?.value || ymd(); if (day !== ymd()) return toast('Past attendance is read-only', 'err');
  const key = el.dataset.key, userId = el.dataset.user;
  let a = db.attendance.find(x => x.id === el.dataset.id && x.day === day);
  if (!a && key !== 'status' && key !== 'note' && key !== 'holiday') return;
  if (!a && !value) return;
  if (!a) a = attendanceRecord(userId, day);
  a[key] = el.type === 'checkbox' ? !!value : value;
  saveAttendance(a, `${db.users.find(u => u.id === userId)?.name || 'Staff'} · ${day} · ${key === 'status' ? value : key}`);
  if (key === 'status') P.attendance();
};
A.attendanceDate = () => P.attendance();
I.attendanceMonth = (value) => { if (!/^\d{4}-\d{2}$/.test(value)) return; const date = $('#attendanceDate'); if (date) date.value = `${value}-01`; P.attendance(); };
A.attendanceToday = () => { if ($('#attendanceDate')) $('#attendanceDate').value = ymd(); P.attendance(); };
A.attendanceCSV = (id, el) => { if (!attendanceManager()) return toast('Only owners and managers can export attendance', 'err'); const month = $('#attendanceMonth')?.value || ($('#attendanceDate')?.value || ymd()).slice(0,7); return downloadCSV(`attendance_${month}.csv`, () => csvRows(['Staff member','Role','Date','Status','Check in','Check out','Hours','Late','Notes'], db.attendance, a => { const u = db.users.find(x => x.id === a.userId); return [u?.name || 'Deleted user', u?.role || '', a.day, a.status || '', a.checkIn || '', a.checkOut || '', attendanceHours(a) || 0, attendanceLate(a) ? 'yes' : 'no', a.note || '']; }, a => String(a.day || '').slice(0,7) === month), el); };
A.attendanceSelf = () => {
  if (!me?.id) return;
  const day = ymd(), existing = db.attendance.find(x => x.userId === me.id && x.day === day);
  if (existing?.checkIn && existing?.checkOut) return toast(`Today's attendance is already recorded (${existing.checkIn}–${existing.checkOut})`);
  const a = attendanceRecord(me.id, day), now = new Date(), time = `${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}`;
  if (!a.checkIn) { a.checkIn = time; a.status = 'present'; saveAttendance(a, `${me.name} · ${day} · check in`); toast(`Checked in at ${time}`); }
  else if (!a.checkOut) { a.checkOut = time; saveAttendance(a, `${me.name} · ${day} · check out`); toast(`Checked out at ${time}`); }
  document.querySelectorAll('[data-act="attendanceSelf"]').forEach(button => {
    const action = attendanceSelfAction(); button.textContent = action === 'Attendance recorded' ? 'Attendance recorded' : action;
    button.disabled = action === 'Attendance recorded';
  });
  if (current === 'attendance' && attendanceManager()) P.attendance();
};

/* ================= PAYROLL ================= */
const payrollManager = () => ['owner', 'manager'].includes(me?.role);
const payrollStaff = () => db.users.filter(u => u.active && u.role !== 'owner');
const payrollProfileDefaults = { basis: 'monthly', salary: 0, hourlyRate: 0, dailyHours: 8, workingDays: 26, otMultiplier: 1.5, allowance: 0, deduction: 0, taxPct: 0, paidLeave: false, weekendMultiplier: null, holidayMultiplier: null, epfEligible: true, etfEligible: true, employeeNo: '', bankName: '', bankAccount: '', jobTitle: '', department: '', branchId: '', employmentType: 'full-time', effectiveDate: '', active: true };
function payrollProfile(u) {
  db.payrollProfiles = Array.isArray(db.payrollProfiles) ? db.payrollProfiles : [];
  let p = db.payrollProfiles.find(x => x.employeeId === u.id);
  if (!p) {
    const old = u.payroll && typeof u.payroll === 'object' ? u.payroll : {};
    p = { id: uid(), employeeId: u.id, ...payrollProfileDefaults, ...old, createdAt: nowISO(), createdBy: me?.name || 'migration' };
    db.payrollProfiles.push(p);
  }
  return Object.assign(p, payrollProfileDefaults, p);
}
function payrollCalc(u, month) {
  const p = payrollProfile(u), records = db.attendance.filter(a => a.userId === u.id && String(a.day || '').slice(0,7) === month);
  let daysPresent = 0, leave = 0, absent = 0, hours = 0, otHours = 0, weekendOT = 0, holidayOT = 0, late = 0;
  records.forEach(a => { const h = attendanceHours(a); hours += h; if (a.status === 'present') daysPresent++; else if (a.status === 'half') daysPresent += .5; else if (a.status === 'leave') leave++; else if (a.status === 'absent') absent++; if (attendanceLate(a)) late++; const ot = Math.max(0, h - num(p.dailyHours || 8)); otHours += ot; const dow = new Date(`${a.day}T12:00:00`).getDay(); if (a.holiday) holidayOT += ot; else if (dow === 0 || dow === 6) weekendOT += ot; });
  const periodDays = new Date(Number(month.slice(0,4)), Number(month.slice(5,7)), 0).getDate(), base = p.basis === 'hourly' ? r2(hours * num(p.hourlyRate)) : p.basis === 'daily' ? r2(daysPresent * num(p.salary)) : r2((num(p.salary) / Math.max(1, num(p.workingDays) || 26)) * (daysPresent + (p.paidLeave ? leave : 0)));
  const hourly = num(p.hourlyRate) || (num(p.salary) / periodDays / num(p.dailyHours || 8)), generalOT = Math.max(0, otHours - weekendOT - holidayOT), generalOtPay = generalOT * hourly * num(p.otMultiplier || S().payrollOtMultiplier || 1.5), weekendOtPay = weekendOT * hourly * num(p.weekendMultiplier || S().payrollWeekendMultiplier || 1.5), holidayOtPay = holidayOT * hourly * num(p.holidayMultiplier || S().payrollHolidayMultiplier || 2), overtime = generalOtPay + weekendOtPay + holidayOtPay;
  const allowance = r2(num(p.allowance)), gross = r2(base + overtime + allowance), tax = r2(gross * num(p.taxPct) / 100), epfBase = p.epfEligible === false ? 0 : gross, epfEmployee = r2(epfBase * num(S().payrollEpfEmployeePct || 0) / 100), epfEmployer = r2(epfBase * num(S().payrollEpfEmployerPct || 0) / 100), etfEmployer = p.etfEligible === false ? 0 : r2(gross * num(S().payrollEtfEmployerPct || 0) / 100), apit = r2(gross * num(S().payrollApitPct || 0) / 100), advance = r2((db.payrollAdvances || []).filter(x => x.userId === u.id && x.month === month && x.status !== 'void' && !x.deductedRunId).reduce((n,x)=>n+num(x.deduction),0)), deductions = r2(num(p.deduction) + tax + epfEmployee + apit + advance), warnings = [];
  if (p.basis !== 'monthly' && !records.length) warnings.push('No attendance records for period');
  if (records.length > 0 && records.length < 5) warnings.push('Attendance data appears incomplete');
  if (deductions > gross) warnings.push('Deductions exceed gross earnings');
  return { userId:u.id, name:u.name, role:u.role, basis:p.basis, salary:num(p.salary), hourlyRate:num(p.hourlyRate), employeeNo:p.employeeNo, jobTitle:p.jobTitle, bankName:p.bankName, bankAccount:p.bankAccount, branchId:p.branchId, department:p.department, daysPresent, leave, absent, hours:r2(hours), otHours:r2(otHours), generalOT:r2(generalOT), weekendOT:r2(weekendOT), holidayOT:r2(holidayOT), late, base:r2(base), generalOtPay:r2(generalOtPay), weekendOtPay:r2(weekendOtPay), holidayOtPay:r2(holidayOtPay), overtime:r2(overtime), allowance, gross, deductions, tax, epfEmployee, epfEmployer, etfEmployer, apit, advance, net:r2(gross-deductions), warnings };
}
let payrollMonth = ymd().slice(0,7);
P.payroll = () => {
  if (!payrollManager()) return toast('Only owners and managers can manage payroll', 'err');
  const month = $('#payrollMonth')?.value || payrollMonth; payrollMonth = month;
  const staff = payrollStaff(), draftRows = staff.map(u => payrollCalc(u, month)), period = db.payroll.filter(x => x.month === month).sort((a,b) => (b.createdAt||b.submittedAt||'').localeCompare(a.createdAt||a.submittedAt||''))[0], locked = !!(period?.finalizedAt || period?.approvedAt), rows = locked || period?.status === 'pending-approval' ? period.rows : draftRows, balanceRun = locked ? period : null;
  const totals = rows.reduce((a,r) => ({gross:r2(a.gross+r.gross), ot:r2(a.ot+r.overtime), deductions:r2(a.deductions+r.deductions), net:r2(a.net+r.net), employer:r2(a.employer+num(r.epfEmployer)+num(r.etfEmployer))}), {gross:0,ot:0,deductions:0,net:0,employer:0});
  const paidRows = db.payrollPayments || [], paymentsForMonth = paidRows.filter(x=>x.month===month&&balanceRun&&x.runId===balanceRun.id), paidTotal = r2(paymentsForMonth.reduce((n,x)=>n+num(x.amount),0));
  const warningRows = draftRows.filter(r => r.warnings?.length), oldUnlinked = db.payrollPayments?.filter(x => x.month === month && !x.runId).length || 0;
  view(`${hdr('Payroll Dashboard', `<button class="btn" data-act="payrollCSV">Export payroll CSV</button> <button class="btn" data-act="payrollAdvance">Record advance / loan</button> <button class="btn btn-p" data-act="payrollRun" ${locked?'disabled':''}>${locked?'Finalized':'Calculate / refresh'}</button> ${locked?'':'<button class="btn" data-act="payrollApprove">Submit for approval</button>'}`)}
<div class="card"><b>Payroll sections</b><div class="filters" style="margin-top:10px">${[['Employee Payroll','#payrollEmployees'],['Attendance & Shifts','attendance'],['Salary Structures','#salaryStructures'],['Overtime Management','#overtimeRules'],['Leave Management','#leaveManagement'],['Allowances & Deductions','#salaryStructures'],['Advances & Loans','#advanceLedger'],['Process Payroll','#payrollRun'],['Payslips','#payslips'],['Salary Payments','#salaryPayments'],['EPF / ETF / APIT','#statutory'],['Payroll Reports','#payrollReports'],['Payroll Settings','#statutory']].map(([label,target])=>`<a class="btn btn-s" href="${target.startsWith('#')?target:`#${target}`}" ${target==='attendance'?`data-act="nav" data-id="attendance"`:''}>${label}</a>`).join('')}</div></div>
<div class="filters"><label class="mut">Pay period <input id="payrollMonth" type="month" value="${esc(month)}" data-in="payrollMonth"></label><span class="badge ${locked?'b-ok':'b-warn'}">${locked?`Finalized ${esc((period.finalizedAt||period.approvedAt).slice(0,10))}`:period?.status==='pending-approval'?'Pending approval':period?.status==='withdrawn'?'Submission withdrawn':'Draft · recalculates from attendance'}</span><span class="mut">${locked?'Payslips use the immutable payroll snapshot.':'Attendance is read from the Attendance tab.'}</span></div>
${warningRows.length&&!locked?`<div class="card" style="border-left:4px solid var(--bad)"><b>Review before processing</b><p class="mut">${warningRows.map(r=>`${esc(r.name)}: ${r.warnings.map(esc).join(', ')}`).join('<br>')}</p></div>`:''}${oldUnlinked?`<div class="card"><b>Legacy payment records</b><p class="mut">${oldUnlinked} existing payment record(s) are not linked to a finalized payroll run and are excluded from new run balances. Review against your records.</p></div>`:''}
<div class="cards"><div class="card stat"><small>Active payroll employees</small><b>${staff.length}</b></div><div class="card stat"><small>Gross payroll</small><b>${money(totals.gross)}</b></div><div class="card stat"><small>Employee deductions</small><b>${money(totals.deductions)}</b></div><div class="card stat"><small>Net payable</small><b>${money(totals.net)}</b></div><div class="card stat"><small>Employer contributions</small><b>${money(totals.employer)}</b></div><div class="card stat"><small>Paid / outstanding</small><b>${money(paidTotal)} / ${money(Math.max(0,totals.net-paidTotal))}</b></div></div>
<div class="card" id="payrollEmployees"><h3>Employee Payroll · Salary Structures</h3><p class="mut">Profiles are separate from authentication and link to existing users. Weekend and special day overtime use configured multipliers; flag special dates in Attendance.</p>${tbl(['Employee / ID','Pay basis & salary','Hourly rate','Daily hours','OT ×','Weekend ×','Holiday ×','Allowance','Deduction','Tax %','Leave','Details'], staff.map(u=>{const p=payrollProfile(u);return `<tr><td><b>${esc(u.name)}</b><br><small class="mut">${esc(p.employeeNo||u.role)}</small></td><td><select data-in="payrollProfile" data-id="${u.id}" data-key="basis" ${locked?'disabled':''}><option value="monthly" ${p.basis==='monthly'?'selected':''}>Monthly</option><option value="daily" ${p.basis==='daily'?'selected':''}>Daily</option><option value="hourly" ${p.basis==='hourly'?'selected':''}>Hourly</option></select> <input aria-label="${esc(u.name)} salary" type="number" min="0" step="0.01" data-commit="change" data-in="payrollProfile" data-id="${u.id}" data-key="salary" value="${num(p.salary)}" ${locked?'disabled':''} style="width:105px"></td>${[['hourlyRate',90],['dailyHours',65],['otMultiplier',60],['weekendMultiplier',60],['holidayMultiplier',60],['allowance',90],['deduction',90],['taxPct',60]].map(([k,w])=>`<td><input type="number" min="0" step="0.01" data-commit="change" data-in="payrollProfile" data-id="${u.id}" data-key="${k}" value="${p[k]??(k==='weekendMultiplier'?S().payrollWeekendMultiplier:k==='holidayMultiplier'?S().payrollHolidayMultiplier:0)}" ${locked?'disabled':''} style="width:${w}px"></td>`).join('')}<td><label class="mut"><input type="checkbox" data-in="payrollProfile" data-id="${u.id}" data-key="paidLeave" ${p.paidLeave?'checked':''} ${locked?'disabled':''}> Paid</label></td><td><button class="btn btn-s" data-act="payrollEditProfile" data-id="${u.id}" ${locked?'disabled':''}>Employee details</button></td></tr>`;}), 'No active non-owner staff')}</div>
<div class="card" id="overtimeRules"><h3>Overtime Management</h3><p class="mut">Rates apply to hours beyond each employee’s daily hours. General, weekend and holiday hours are classified separately; one attendance record can be flagged as a holiday using its holiday field.</p>${tbl(['Employee','Regular OT hours','Weekend OT hours','Holiday OT hours','OT pay'],rows.map(r=>`<tr><td>${esc(r.name)}</td><td>${r.otHours.toFixed(2)}</td><td>${r.weekendOT.toFixed(2)}</td><td>${r.holidayOT.toFixed(2)}</td><td>${money(r.overtime)}</td></tr>`))}</div>
<div class="card" id="statutory"><h3>Payroll Settings · EPF / ETF / APIT</h3><p class="mut"><b>Administrator verification required.</b> Statutory rates in this POS are configurable legacy defaults and have not been verified for current Sri Lankan rules. Confirm rates and eligibility with an authorized payroll adviser before finalizing payroll.</p><div class="fg">${[['payrollOtMultiplier','Standard OT ×'],['payrollWeekendMultiplier','Weekend ×'],['payrollHolidayMultiplier','Special day / holiday ×'],['payrollEpfEmployeePct','Employee EPF %'],['payrollEpfEmployerPct','Employer EPF %'],['payrollEtfEmployerPct','Employer ETF %'],['payrollApitPct','APIT withholding %']].map(([k,label])=>`<label class="f"><span>${label}</span><input type="number" min="0" step="0.01" data-commit="change" data-in="payrollSetting" data-n="${k}" value="${num(S()[k])}"></label>`).join('')}</div></div>
<div class="card" id="advanceLedger"><h3>Advances & Loans · Allowances & Deductions</h3>${tbl(['Employee','Month','Advance / loan deduction','Note'],(db.payrollAdvances||[]).filter(x=>x.month===month&&x.status!=='void').map(a=>`<tr><td>${esc(db.users.find(u=>u.id===a.userId)?.name||'')}</td><td>${esc(a.month)}</td><td>${money(a.deduction)}</td><td>${esc(a.note||'')}</td></tr>`),'No advances scheduled for this month')}</div>
<div class="card" id="payrollReports"><h3 id="payslips">${locked?'Finalized payslips':period?.submittedAt?'Submitted payroll':'Payroll preview'} · ${esc(month)}</h3>${period?.status==='pending-approval'&&me?.role==='owner'?'<button class="btn btn-p" data-act="payrollFinalize">Approve & finalize payroll</button> <button class="btn" data-act="payrollUnlock">Withdraw submission</button><br><br>':''}${tbl(['Employee','Present','Leave','Absent','Hours','OT','Base','OT pay','Allowance','Gross','EPF','APIT','Other deductions','Advance','Net pay','Documents / payment'], rows.map(r=>{const paid=paymentsForMonth.filter(x=>x.userId===r.userId).reduce((n,x)=>n+num(x.amount),0),remaining=Math.max(0,r.net-paid);return `<tr><td><b>${esc(r.name)}</b><br><small>${esc(r.employeeNo||'')}</small></td><td>${r.daysPresent}</td><td>${r.leave}</td><td>${r.absent}</td><td>${r.hours.toFixed(2)}</td><td>${r.otHours.toFixed(2)}</td><td class="r">${money(r.base)}</td><td class="r">${money(r.overtime)}</td><td class="r">${money(r.allowance)}</td><td class="r">${money(r.gross)}</td><td class="r">${money(r.epfEmployee)}</td><td class="r">${money(r.apit)}</td><td class="r">${money(Math.max(0,r.deductions-r.epfEmployee-r.apit-r.advance))}</td><td class="r">${money(r.advance)}</td><td class="r"><b>${money(r.net)}</b></td><td><button class="btn btn-s" data-act="payslip" data-id="${r.userId}">Payslip</button> <button class="btn btn-s" data-act="payrollPay" data-id="${r.userId}" ${!locked||remaining<=0?'disabled':''}>${remaining<=0?'Paid':paid>0?`Pay balance ${money(remaining)}`:'Record payment'}</button></td></tr>`; }), 'No eligible staff')}</div>
<div class="card" id="salaryPayments"><h3>Salary Payments</h3>${tbl(['Employee','Date','Method','Reference','Amount'],paymentsForMonth.map(p=>`<tr><td>${esc(db.users.find(u=>u.id===p.userId)?.name||p.name||'')}</td><td>${esc(p.date||'')}</td><td>${esc(p.method||'')}</td><td>${esc(p.reference||'')}</td><td>${money(p.amount)}</td></tr>`),'No run-linked salary payments recorded')}</div>
<div class="card" id="leaveManagement"><h3>Leave Management</h3><p class="mut">Leave and attendance are recorded in Attendance & Shifts. Leave marked as paid follows each employee’s Paid Leave setting.</p><button class="btn" data-act="nav" data-id="attendance">Open Attendance & Shifts</button></div>`);
};
I.payrollMonth = v => { if (/^\d{4}-\d{2}$/.test(v)) { payrollMonth=v; P.payroll(); } };
I.payrollProfile = (v,el) => { if (!payrollManager()) return; const u=db.users.find(x=>x.id===el.dataset.id); if (!u || db.payroll.some(x=>x.month===payrollMonth&&(x.finalizedAt||x.approvedAt))) return; const p=payrollProfile(u), k=el.dataset.key; p[k]=el.type==='checkbox'?el.checked:k==='basis'?v:Math.max(0,num(v)); p.updatedAt=nowISO(); p.updatedBy=me.name; save(); };
I.payrollSetting = (v,el) => { if(!payrollManager())return; S()[el.dataset.n]=Math.max(0,num(v)); save(); };
 A.payrollEditProfile = id => {const u=db.users.find(x=>x.id===id);if(!u)return;const p=payrollProfile(u);formModal(`Employee payroll profile · ${u.name}`,[{k:'employeeNo',l:'Employee number',v:p.employeeNo},{k:'jobTitle',l:'Designation',v:p.jobTitle},{k:'department',l:'Department',v:p.department},{k:'branchId',l:'Branch ID / name',v:p.branchId},{k:'employmentType',l:'Employment type',t:'select',o:[['full-time','Full-time'],['part-time','Part-time'],['contract','Contract'],['temporary','Temporary']],v:p.employmentType},{k:'workingDays',l:'Standard working days per month',t:'number',v:p.workingDays},{k:'bankName',l:'Bank name',v:p.bankName},{k:'bankAccount',l:'Bank account number (owner/manager only)',v:p.bankAccount},{k:'epfEligible',l:'EPF eligibility',t:'select',o:[['yes','Yes'],['no','No']],v:p.epfEligible===false?'no':'yes'},{k:'etfEligible',l:'ETF eligibility',t:'select',o:[['yes','Yes'],['no','No']],v:p.etfEligible===false?'no':'yes'}],v=>{Object.assign(p,v,{workingDays:Math.max(1,num(v.workingDays)),epfEligible:v.epfEligible==='yes',etfEligible:v.etfEligible==='yes',updatedAt:nowISO(),updatedBy:me.name});save();P.payroll();},'Save employee profile');};
 A.payrollAdvance = () => { const eligible=payrollStaff(); if(!eligible.length)return toast('Add active staff first','err'); formModal('Record advance or loan deduction',[{k:'userId',l:'Employee',t:'select',o:eligible.map(u=>[u.id,u.name]),req:1},{k:'month',l:'Deduction month',t:'month',v:payrollMonth,req:1},{k:'deduction',l:'Deduction amount',t:'number',req:1},{k:'note',l:'Note / loan reference'}],v=>{if(!eligible.some(u=>u.id===v.userId))return 'Select a valid employee';if(v.deduction<=0)return 'Enter an amount above zero';if(db.payrollAdvances.some(x=>x.userId===v.userId&&x.month===v.month&&x.note===v.note&&x.status!=='void'))return 'A matching advance deduction already exists';db.payrollAdvances.push({id:uid(),...v,deduction:r2(v.deduction),status:'active',createdAt:nowISO(),createdBy:me.name});log('payroll advance scheduled',`${v.userId} ${v.month} ${v.deduction}`);save();P.payroll();},'Save deduction'); };
 A.payrollPay = id => { if(me?.role!=='owner')return toast('Only the owner can record payroll payments','err'); const month=$('#payrollMonth')?.value||payrollMonth, run=db.payroll.find(x=>x.month===month&&(x.finalizedAt||x.approvedAt)), r=payrollRows(month).find(x=>x.userId===id); if(!run||!r)return toast('Finalize payroll before recording payment','err');db.payrollPayments=db.payrollPayments||[];const paid=db.payrollPayments.filter(x=>x.runId===run.id&&x.userId===id).reduce((n,x)=>n+num(x.amount),0),remaining=Math.max(0,r.net-paid);if(remaining<=0)return toast('This payroll is already fully paid','err');formModal(`Record salary payment · ${r.name}`,[{k:'amount',l:`Amount paid (remaining ${money(remaining)})`,t:'number',v:remaining,req:1},{k:'date',l:'Payment date',t:'date',v:ymd(),req:1},{k:'method',l:'Payment method',t:'select',o:methods(),req:1},{k:'reference',l:'Transaction / cheque reference'}],v=>{if(v.amount<=0||v.amount>remaining)return 'Payment must be above zero and no greater than the remaining balance';db.payrollPayments.push({id:uid(),runId:run.id,userId:id,name:r.name,month,...v,amount:r2(v.amount),recordedAt:nowISO(),recordedBy:me.name});log('payroll payment',`${run.id} ${id} ${v.amount}`);save();P.payroll();},'Record payment'); };
A.payrollRun = () => { const month=$('#payrollMonth')?.value||payrollMonth; if(db.payroll.some(x=>x.month===month&&(x.finalizedAt||x.approvedAt)))return toast('Finalized payroll cannot be recalculated','err'); payrollStaff().forEach(payrollProfile); save(); P.payroll(); toast('Payroll preview refreshed'); };
A.payrollApprove = async () => { const month=$('#payrollMonth')?.value||payrollMonth; if(db.payroll.some(x=>x.month===month&&(x.finalizedAt||x.approvedAt)))return toast('Payroll already finalized','err'); if(me?.role!=='owner')return toast('Only the owner can submit payroll for approval','err'); const rows=payrollStaff().map(u=>payrollCalc(u,month)); if(rows.some(r=>r.gross<0||r.deductions<0||r.deductions>r.gross))return toast('Resolve negative values and deductions above gross before submitting','err'); if(rows.some(r=>r.warnings?.length)&&!(await confirmDlg('Attendance warnings are present. Submit this preview for approval anyway?')))return; if(!(await confirmDlg(`Submit payroll for ${month} for approval? Submission locks calculation inputs until finalization or reversal.`)))return; const old=db.payroll.find(x=>x.month===month); const run={id:old?.id||uid(),month,status:'pending-approval',submittedAt:nowISO(),submittedBy:me.name,rows,rules:{currency:S().payrollCurrency||S().currency,ot:S().payrollOtMultiplier,weekendOt:S().payrollWeekendMultiplier,holidayOt:S().payrollHolidayMultiplier,epfEmployeePct:S().payrollEpfEmployeePct,epfEmployerPct:S().payrollEpfEmployerPct,etfEmployerPct:S().payrollEtfEmployerPct,apitPct:S().payrollApitPct,statutoryVerified:false},salaryProfiles:payrollStaff().map(u=>({employeeId:u.id,profile:{...payrollProfile(u)}})),createdAt:old?.createdAt||nowISO()}; if(old)Object.assign(old,run);else db.payroll.push(run);log('payroll submitted',month);save();P.payroll(); };
A.payrollFinalize = async () => { if(me?.role!=='owner')return toast('Only the owner can finalize payroll','err');const month=$('#payrollMonth')?.value||payrollMonth,run=db.payroll.find(x=>x.month===month);if(!run||run.status!=='pending-approval')return toast('Submit payroll for approval first','err');if(!(await confirmDlg(`Finalize payroll for ${month}? The calculation snapshot will be locked.`)))return;run.status='finalized';run.finalizedAt=nowISO();run.finalizedBy=me.name;run.approvedAt=run.finalizedAt;run.approvedBy=me.name;(db.payrollAdvances||[]).filter(a=>a.month===month&&a.status!=='void').forEach(a=>a.deductedRunId=run.id);log('payroll finalized',month);save();P.payroll(); };
A.payrollUnlock = async () => { const month=$('#payrollMonth')?.value||payrollMonth,run=db.payroll.filter(x=>x.month===month).sort((a,b)=>(b.createdAt||'').localeCompare(a.createdAt||''))[0];if(!run||run.finalizedAt)return toast('Finalized payroll is locked; use authorized reversal','err');if(me?.role!=='owner')return toast('Only the owner can withdraw a submission','err');if(!(await confirmDlg(`Withdraw submitted payroll ${month}? This keeps the audit record and unlocks a new draft.`)))return;run.status='withdrawn';run.withdrawnAt=nowISO();run.withdrawnBy=me.name;run.createdAt=nowISO();log('payroll submission withdrawn',month);save();P.payroll(); };
function payrollRows(month) { const frozen=db.payroll.filter(x=>x.month===month&&(x.finalizedAt||x.approvedAt)).sort((a,b)=>(b.finalizedAt||b.approvedAt||'').localeCompare(a.finalizedAt||a.approvedAt||''))[0]; const pending=db.payroll.filter(x=>x.month===month&&x.status==='pending-approval').sort((a,b)=>(b.submittedAt||'').localeCompare(a.submittedAt||''))[0]; return frozen?.rows || pending?.rows || payrollStaff().map(u=>payrollCalc(u,month)); }
A.payrollCSV = (id, el) => { const month=$('#payrollMonth')?.value||payrollMonth; return downloadCSV(`payroll_${month}.csv`, () => csvRows(['Employee','Role','Pay basis','Present days','Leave','Absent','Hours','Overtime hours','Base pay','Overtime pay','Allowance','Deductions','Net pay'], payrollRows(month), r => [r.name,r.role,r.basis,r.daysPresent,r.leave,r.absent,r.hours,r.otHours,r.base,r.overtime,r.allowance,r.deductions,r.net]), el); };
function payslipMarkup(r,month){const run=db.payroll.filter(x=>x.month===month&&(x.finalizedAt||x.approvedAt)).sort((a,b)=>(b.finalizedAt||b.approvedAt||'').localeCompare(a.finalizedAt||a.approvedAt||''))[0],payment=(db.payrollPayments||[]).filter(x=>x.month===month&&x.userId===r.userId&&(!run||x.runId===run.id)),paid=r2(payment.reduce((n,x)=>n+num(x.amount),0)),earning=[['Basic salary / wages',money(r.base)],['Standard overtime',money(r.generalOtPay)],['Weekend overtime',money(r.weekendOtPay)],['Special day / holiday overtime',money(r.holidayOtPay)],['Allowances',money(r.allowance)],['Gross earnings',money(r.gross)]],deduction=[['Tax profile withholding',money(r.tax)],['APIT withholding',money(r.apit)],['Employee EPF',money(r.epfEmployee)],['Other deductions',money(Math.max(0,r.deductions-r.apit-r.epfEmployee-r.tax-r.advance))],['Advance / loan recovery',money(r.advance)],['Total deductions',money(r.deductions)],['NET PAY',money(r.net)]];return `<article class="payslip"><header><div><h1>${esc(S().business)}</h1><div>${esc(S().address||'')}${S().phone?' · '+esc(S().phone):''}</div><div>${esc(S().email||'')}</div></div>${S().logoData?`<img src="${esc(S().logoData)}" alt="Business logo" style="max-width:100px;max-height:70px">`:''}</header><h2>EMPLOYEE PAYSLIP</h2><div class="pay-grid">${[['Pay period',month],['Employee',r.name],['Employee ID',r.employeeNo||'—'],['Job title',r.jobTitle||r.role||'—'],['Pay basis',r.basis],['Payment status',paid>=r.net?'PAID':paid>0?'PARTIALLY PAID':'UNPAID'],['Paid',money(paid)],['Outstanding',money(Math.max(0,r.net-paid))],['Payment date',payment.at(-1)?.date||'—'],['Payment method',payment.at(-1)?.method||'—'],['Payment reference',payment.at(-1)?.reference||'—'],['Approved by',run?.approvedBy||'Draft']].map(([k,v])=>`<div><small>${k}</small><b>${esc(v)}</b></div>`).join('')}</div><h3>Earnings</h3>${tbl(['Description','Amount'],earning.map(([k,v])=>`<tr><td>${k}</td><td class="r">${v}</td></tr>`))}<p class="mut">Attendance: ${r.daysPresent} present days · ${r.leave} leave days · ${r.absent} absent days · ${r.hours.toFixed(2)} hours · ${r.otHours.toFixed(2)} overtime hours (weekend ${r.weekendOT.toFixed(2)}, special day ${r.holidayOT.toFixed(2)})</p><h3>Deductions & net pay</h3>${tbl(['Description','Amount'],deduction.map(([k,v])=>`<tr><td>${k}</td><td class="r">${v}</td></tr>`))}<p class="mut">Employer contributions (informational): EPF ${money(r.epfEmployer)} · ETF ${money(r.etfEmployer)}</p><footer>Generated ${esc(ymd())} · This payslip is a payroll record. Verify statutory treatment and rates with your payroll adviser.</footer></article>`;}
A.payslip = id => { const month=$('#payrollMonth')?.value||payrollMonth,r=payrollRows(month).find(x=>x.userId===id);if(!r)return;modal(`Payslip · ${r.name}`,payslipMarkup(r,month),`<button class="btn" data-act="closeModal">Close</button><button class="btn btn-p" data-act="printPayslip" data-id="${id}">Print / save PDF</button>`,true); };
A.printPayslip = id => { const month=$('#payrollMonth')?.value||payrollMonth,r=payrollRows(month).find(x=>x.userId===id);if(!r)return;printHTML(payslipMarkup(r,month),'.payslip{font:14px Arial;color:#111;max-width:900px;margin:auto}.payslip header{display:flex;justify-content:space-between;border-bottom:2px solid #222;padding-bottom:14px}.payslip h2{text-align:center;letter-spacing:2px}.pay-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;padding:12px 0}.pay-grid div{border:1px solid #ccc;padding:8px}.pay-grid small,.pay-grid b{display:block}.pay-grid small{color:#555;margin-bottom:4px}.payslip table{width:100%;border-collapse:collapse;margin:10px 0}.payslip td,.payslip th{border:1px solid #ccc;padding:8px;text-align:left}.payslip .r{text-align:right}.payslip footer{margin-top:30px;border-top:1px solid #ccc;padding-top:10px;font-size:11px}','Employee Payslip'); };

/* ================= USERS ================= */
P.users = () => { view(`${hdr('Users & Permissions', '<button class="btn btn-p" data-act="newUser">+ New user</button>')}<p class="mut">Owner: everything · Manager: everything except users, settings & backup · Cashier: POS, own sales, customers${LIVE_WEB ? ' · Live staff passwords are managed securely by MongoDB.' : ''}</p>${tbl(['Name', 'Username', 'Role', 'Status', ''], db.users.map(u => `<tr><td>${esc(u.name)}</td><td>${esc(u.username)}</td><td>${u.role}</td><td><span class="badge ${u.active ? 'b-ok' : 'b-bad'}">${u.active ? 'active' : 'disabled'}</span></td><td class="r"><button class="btn btn-s" data-act="pwUser" data-id="${u.id}">Reset password</button> ${u.id !== me.id ? `<button class="btn btn-s btn-d" data-act="togUser" data-id="${u.id}">${u.active ? 'Disable' : 'Enable'}</button>` : ''}</td></tr>`))}`); };
async function liveStaff(action, values) { const r=await fetch('/api/auth?mode=staff',{method:'POST',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({action,...values})}), result=await r.json(); if(!r.ok) throw Error(result.error||'Staff request failed'); return result; }
A.newUser = () => formModal('New user', [{ k: 'name', l: 'Full name', req: 1 }, { k: 'username', l: 'Username', req: 1 }, { k: 'role', l: 'Role', t: 'select', o: ['cashier', 'manager', 'owner'] }, { k: 'pw', l: LIVE_WEB ? 'Password (min 10)' : 'Password (min 6)', t: 'password', req: 1 }], v => {
  if (v.pw.length < (LIVE_WEB ? 10 : 6)) return 'Password too short'; if (db.users.some(u => u.username.toLowerCase() === v.username.toLowerCase())) return 'Username exists';
  (async()=>{try{if(LIVE_WEB){const r=await liveStaff('create',{name:v.name,username:v.username,role:v.role,password:v.pw});db.users.push(r.user);}else{const h=await hashPw(v.username.toLowerCase(),v.pw);db.users.push({id:uid(),name:v.name,username:v.username.toLowerCase(),role:v.role,hash:h,active:true});save();}log('user created',v.username);P.users();}catch(e){toast(e.message,'err');}})(); });
A.pwUser = id => { const u = db.users.find(x => x.id === id); formModal('New password for ' + u.name, [{ k: 'pw', l: LIVE_WEB ? 'Password (min 10)' : 'Password (min 6)', t: 'password', req: 1 }], v => { if (v.pw.length < (LIVE_WEB ? 10 : 6)) return 'Too short'; (async()=>{try{if(LIVE_WEB)await liveStaff('reset-password',{id,password:v.pw});else{u.hash=await hashPw(u.username,v.pw);save();}log('password reset',u.username);toast('Password updated');}catch(e){toast(e.message,'err');}})(); }); };
A.togUser = id => { const u = db.users.find(x => x.id === id); if (u.role === 'owner' && db.users.filter(x => x.role === 'owner' && x.active).length < 2 && u.active) return toast('Keep at least one active owner', 'err'); (async()=>{try{if(LIVE_WEB)await liveStaff('set-active',{id,active:!u.active});u.active=!u.active;if(!LIVE_WEB)save();log('user toggle',u.username);P.users();}catch(e){toast(e.message,'err');}})(); };

/* ================= SETTINGS & BACKUP ================= */
P.settings = async () => {
  const s = S(); let bk = '<p class="mut">Automatic folder backups work in the desktop app. In a browser use Export / Import below.</p>', dp = '';
  if (window.posApi) { dp = await window.posApi.dataPath(); const b = await window.posApi.backups();
    bk = `<div class="fg"><label class="f full"><span>Backup folder (blank = Documents/TheSmartPOS-Backups)</span><div style="display:flex;gap:8px"><input id="bkdir" value="${esc(s.backupDir)}" style="flex:1"><button class="btn" data-act="pickDir">Browse…</button></div></label>
<label class="f"><span>Schedule</span><select id="bkfreq"><option value="daily" ${s.backupFrequency !== 'weekly' ? 'selected' : ''}>Every day</option><option value="weekly" ${s.backupFrequency === 'weekly' ? 'selected' : ''}>Every week</option></select></label><label class="f"><span>Backup time</span><input id="bktime" type="time" value="${esc(s.backupTime || '02:00')}"></label><label class="f" id="bkdaywrap" style="${s.backupFrequency === 'weekly' ? '' : 'display:none'}"><span>Day of week</span><select id="bkday">${['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d, i) => `<option value="${i}" ${Number(s.backupWeekday ?? 1) === i ? 'selected' : ''}>${d}</option>`).join('')}</select></label><label class="f"><span>Keep backups (days)</span><input id="bkkeep" type="number" min="1" value="${s.backupKeep}"></label><label class="f ck full"><input id="bkon" type="checkbox" ${s.backupOn ? 'checked' : ''}> Enable scheduled backups (runs after missed time on next app start)</label></div>
<br><button class="btn btn-p" data-act="saveBackupCfg">Save backup settings</button> <button class="btn" data-act="backupNow">Backup now</button> <button class="btn btn-d" data-act="restoreBk">Restore from backup…</button>
<p class="mut sm">Folder in use: ${esc(b.dir)}</p>${tbl(['When', 'Type', 'Result'], b.log.map(l => `<tr><td>${dt(l.at)}</td><td>${l.kind}</td><td><span class="badge ${l.ok ? 'b-ok' : 'b-bad'}">${l.ok ? 'OK' : 'FAILED'}</span> <small>${esc(l.ok ? l.file : l.error)}</small></td></tr>`), 'No backups yet')}`; }
  const f = (k, l, t = 'text') => `<label class="f"><span>${l}</span><input data-in="set" data-n="${k}" type="${t}" value="${esc(s[k])}"></label>`;
  const lic = licenseInfo ? `<p class="mut">Status: <b>${licenseInfo.type === 'permanent' ? 'Permanent' : licenseInfo.active ? `${licenseInfo.type === 'trial' ? '24-hour trial' : licenseInfo.type === 'monthly' ? '30-day license' : '7-day license'} · expires ${dt(licenseInfo.expiresAt)}` : 'Expired'}</b></p>` : '<p class="mut">License management is available in the desktop app.</p>';
  view(`${hdr('Settings & Backup')}<div class="grid2"><div class="card"><h3>Business identity & receipts</h3><div class="fg">${f('business', 'Business / POS name')}${f('tagline', 'Slogan / tagline')}${f('description', 'Business description')}${f('phone', 'Phone')}${f('address', 'Address')}${f('email', 'Email')}${f('currency', 'Currency symbol')}<div class="f full"><span>Business logo</span><div style="display:flex;align-items:center;gap:12px"><img ${s.logoData ? `src="${esc(s.logoData)}"` : ''} alt="Logo preview" style="width:56px;height:56px;object-fit:contain;background:#fff;border-radius:8px"><button class="btn" data-act="pickLogo">Choose logo…</button>${s.logoData ? '<button class="btn btn-d" data-act="removeLogo">Remove</button>' : ''}</div></div><div class="f full"><span>Authorized signature image (for quotation / invoice documents)</span><div style="display:flex;align-items:center;gap:12px">${s.signatureData ? `<img src="${esc(s.signatureData)}" alt="Signature preview" style="width:130px;height:48px;object-fit:contain;background:#fff;border:1px solid var(--bd);border-radius:6px">` : '<span class="mut">No signature saved</span>'}<button class="btn" data-act="pickSignature">Choose signature…</button>${s.signatureData ? '<button class="btn btn-d" data-act="removeSignature">Remove</button>' : ''}</div></div>${f('invPrefix', 'Invoice prefix')}${f('purPrefix', 'Purchase prefix')}${f('lowStock', 'Default low-stock level', 'number')}${f('maxDiscountPct', 'Max cashier discount %', 'number')}<label class="f"><span>Below-cost sale protection</span><select data-in="set" data-n="belowCostMode">${[['approval','Manager approval (recommended)'],['block','Strictly block below-cost sales'],['warning','Warn and require manager confirmation']].map(([x, label]) => `<option value="${x}" ${x === (s.belowCostMode || 'block') ? 'selected' : ''}>${label}</option>`).join('')}</select></label><p class="mut full sm">The warning uses the actual saved acquisition cost, final price after discounts, and expected loss. Cashiers cannot approve. Existing shops keep strict blocking until an owner changes this setting.</p>${f('payMethods', 'Payment methods (comma separated)')}${f('attendanceStart', 'Attendance start time', 'time')}<label class="f"><span>Invoice / receipt size</span><select data-in="set" data-n="receiptSize">${[['auto','Auto (fits any printer paper)'],['80','80 mm thermal'],['58','58 mm thermal'],['custom','Custom roll width'],['A4','A4 sheet'],['Letter','Letter sheet']].map(([x, label]) => `<option value="${x}" ${x == s.receiptSize ? 'selected' : ''}>${label}</option>`).join('')}</select></label>${f('footer', 'Receipt footer')}${f('returnPolicy', 'Return policy')}${f('warranty', 'Warranty text')}</div></div>
<div class="card"><h3>Appearance</h3><div class="fg"><label class="f"><span>Theme colour</span><input type="color" data-in="set" data-n="accent" value="${s.accent}" style="height:40px"></label><label class="f ck"><input type="checkbox" data-in="set" data-n="dark" ${s.dark ? 'checked' : ''}> Dark mode</label></div><br><h3>Customer display</h3><p class="mut">Show the live basket, discounts, tax and total in a separate customer-facing window.</p><label class="f ck"><input type="checkbox" data-in="customerDisplay" ${s.customerDisplay ? 'checked' : ''}> Enable customer display</label><br><button class="btn btn-p" data-act="openCustomerDisplay" ${s.customerDisplay ? '' : 'disabled'}>Open customer display</button><br><br><h3>License</h3>${lic}<form id="licenseSettings" class="fg"><label class="f"><span>License key</span><input name="key" autocomplete="off" required placeholder="Enter license key"></label><button class="btn btn-p" type="submit">Activate license</button></form><br><h3>Data</h3><p class="mut sm">Data file: ${esc(dp || 'browser storage')}</p><button class="btn" data-act="exportAll">Export all data (JSON)</button> <button class="btn" data-act="importAll">Import data (JSON)</button><br><br><button class="btn" data-act="demo">Load demo data</button> <button class="btn" data-act="rmDemo">Remove demo data</button><br><br><button class="btn btn-d" data-act="resetData">Reset all data to defaults</button><p class="mut sm">Permanently clears products, transactions, stock, settings, and all other shop records. User accounts and passwords are kept. A backup is required before reset.</p></div></div><br><div class="card"><h3>System update</h3><p class="mut">Updates are checked and downloaded only when you choose Check for updates. Screen updates are verified before they are offered; choose Restart to apply update when you are ready. Desktop app updates are installed only after you choose Install and restart. Your shop data stays on this computer.</p><label class="f full"><span>Update server URL</span><input id="updateManifestUrl" type="url" placeholder="https://pos360live.vercel.app/updates/latest.json" value="${esc(s.updateManifestUrl || '')}"></label><br><button class="btn" data-act="checkUpdate">Check for updates</button> <button class="btn btn-p" id="applyUiUpdateBtn" data-act="applyUiUpdate" hidden>Restart to apply update</button> <button class="btn btn-p" data-act="installUpdate" hidden>Install and restart</button><div id="updateStatus" class="mut sm" style="margin-top:10px"></div></div><br><div class="card"><h3>Backup & Restore</h3>${bk}</div>`);
  const phoneField = $('[data-in="set"][data-n="phone"]')?.closest('.f');
  phoneField?.insertAdjacentHTML('afterend', `${f('phone2', 'Additional phone (optional)')}<div class="f full"><small class="mut">The additional business phone appears beside the main number on invoices and receipts.</small></div>`);
  const receiptSizeField = $('[data-in="set"][data-n="receiptSize"]')?.closest('.f');
  receiptSizeField?.insertAdjacentHTML('afterend', `${f('receiptPadding', 'Print padding (mm)', 'number')}${f('receiptOffsetX', 'Manual horizontal offset (mm)', 'number')}${f('receiptOffsetY', 'Manual vertical offset (mm)', 'number')}<label class="f ck"><input type="checkbox" data-in="set" data-n="receiptAutoAlign" ${s.receiptAutoAlign !== false ? 'checked' : ''}> Auto center invoice</label><div class="f full"><small class="mut">Use the offsets to correct printer-specific feed or margin differences.</small></div>`);
  window.updateUi?.refreshStatus();
  $('#licenseSettings')?.addEventListener('submit', async e => { e.preventDefault(); const r = await window.posApi.activateLicense(e.target.elements.key.value); if (!r.ok) return toast(r.error, 'err'); licenseInfo = r.status; toast(licenseInfo.type === 'permanent' ? 'System permanently unlocked' : licenseInfo.type === 'monthly' ? 'System unlocked for 30 days' : 'System unlocked for 7 days'); P.settings(); });
};
I.set = (v, el) => { const k = el.dataset.n; S()[k] = el.type === 'checkbox' ? el.checked : el.type === 'number' ? num(v) : v; save(); applyTheme(); if (['business', 'tagline', 'description', 'logoData', 'footer', 'accent', 'currency'].includes(k)) syncBranding(); if (current === 'invoice' && (k.startsWith('invoice') || k.startsWith('receipt') || k === 'phone2')) refreshInvoicePreview(); };
I.customerDisplay = v => { S().customerDisplay = !!v; save(); const button = $('[data-act="openCustomerDisplay"]'); if (button) button.disabled = !v; if (!window.posApi) return toast('Customer display is available in the desktop app', 'err'); if (v) { window.posApi.openCustomerDisplay(); syncBranding(); } else window.posApi.closeCustomerDisplay(); };
A.openCustomerDisplay = () => { if (S().customerDisplay && window.posApi) { window.posApi.openCustomerDisplay(); syncBranding(); } };
async function browserLogoData(file) {
  if (!file || !['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) throw new Error('Choose a PNG, JPG, or WebP image.');
  if (file.size > 12 * 1024 * 1024) throw new Error('Choose an image smaller than 12 MB.');
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('The selected image could not be opened.')); image.src = url; });
    const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/webp', 0.86);
  } finally { URL.revokeObjectURL(url); }
}

A.pickLogo = async () => {
  const api = window.posApi;
  if (typeof api?.pickLogo === 'function') {
    const logo = await api.pickLogo();
    if (!logo) return;
    S().logoData = logo;
  } else {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try { S().logoData = await browserLogoData(file); save(); syncBranding(); P.settings(); }
      catch (error) { toast(error.message || 'Could not load the selected logo.', 'err'); }
    };
    input.click();
    return;
  }
  save(); syncBranding(); P.settings();
};
A.removeLogo = () => { S().logoData = ''; save(); syncBranding(); P.settings(); };
A.pickSignature = async () => { const input = document.createElement('input'); input.type = 'file'; input.accept = 'image/png,image/jpeg,image/webp'; input.onchange = async () => { const file = input.files?.[0]; if (!file) return; try { S().documentSignatureData = await browserLogoData(file); save(); P.settings(); } catch (error) { toast(error.message || 'Could not load signature image.', 'err'); } }; input.click(); };
A.removeSignature = () => { S().documentSignatureData = ''; save(); P.settings(); };
// A.checkUpdate / A.installUpdate / A.applyUiUpdate live in js/updater-ui.js
A.pickDir = async () => { const d = await window.posApi.pickFolder(); if (d) $('#bkdir').value = d; };
A.saveBackupCfg = async () => { const keep = Number($('#bkkeep').value); if (!Number.isInteger(keep) || keep < 1) return toast('Keep backups must be at least 1 day', 'err'); Object.assign(S(), { backupDir: $('#bkdir').value.trim(), backupTime: $('#bktime').value || '02:00', backupFrequency: $('#bkfreq').value, backupWeekday: Number($('#bkday').value), backupKeep: keep, backupOn: $('#bkon').checked }); log('backup config', `${S().backupDir || 'default folder'} · ${S().backupFrequency} at ${S().backupTime}`); save(); await flush(); try { const d = await window.posApi.setBackup(cfgForMain()); toast('Backup settings saved. Folder: ' + d); } catch (e) { toast('Could not save backup settings: ' + e.message, 'err'); } };
const cfgForMain = () => ({ dir: S().backupDir, time: S().backupTime || '02:00', frequency: S().backupFrequency || 'daily', weekday: Number(S().backupWeekday ?? 1), keep: Number(S().backupKeep) || 30, on: S().backupOn !== false });
A.backupNow = async () => { await flush(); const r = await window.posApi.backupNow(); if (r.ok) toast('Backup verified: ' + r.file); else toast('Backup FAILED: ' + r.error, 'err'); P.settings(); };
A.restoreBk = async () => { if (!(await confirmDlg('Restoring REPLACES all current data with the backup. A safety copy of current data is saved first. Continue?', 'Restore'))) return; await flush(); const r = await window.posApi.restore(); if (r.cancelled) return; if (r.error) return toast(r.error, 'err'); log('restore', 'database restored'); await loadDB(); toast('Restore complete'); location.reload(); };
A.exportAll = () => download(`TheSmartPOS_${ymd()}.json`, JSON.stringify(db), 'application/json');
function requestResetPassword() {
  return new Promise(resolve => {
    const ov = modal('Confirm your password', '<p>Enter your current system password to reset shop data.</p><form id="resetPasswordForm"><label class="f"><span>System password</span><input id="resetSystemPassword" type="password" autocomplete="current-password" required></label><p id="resetPasswordError" class="mut sm" role="alert"></p></form>', '<button class="btn" data-act="closeModal">Cancel</button><button class="btn btn-p" id="verifyResetPassword">Verify password</button>');
    let settled = false;
    const finish = value => { if (settled) return; settled = true; ov.remove(); resolve(value); };
    ov.addEventListener('click', event => {
      if (event.target.closest('[data-act="closeModal"]')) { event.preventDefault(); event.stopPropagation(); finish(false); }
    }, true);
    const form = ov.querySelector('#resetPasswordForm'), input = ov.querySelector('#resetSystemPassword');
    const verifyPassword = async event => {
      event?.preventDefault();
      if (!form.reportValidity()) return;
      const button = ov.querySelector('#verifyResetPassword'), error = ov.querySelector('#resetPasswordError');
      button.disabled = true; error.textContent = '';
      try {
        let valid = false;
        if (LIVE_WEB) {
          const response = await fetch('/api/auth?mode=verify-password', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ password: input.value }) });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || 'Password could not be verified.');
          valid = result.ok === true;
        } else {
          const user = db.users.find(item => item.id === me?.id && item.active);
          valid = !!user && await hashPw(user.username, input.value) === user.hash;
        }
        if (!valid) { error.textContent = 'Password is incorrect. Try again.'; button.disabled = false; input.focus(); return; }
        finish(true);
      } catch (err) { error.textContent = err.message || 'Password could not be verified. Try again.'; button.disabled = false; input.focus(); }
    };
    form.addEventListener('submit', verifyPassword);
    ov.querySelector('#verifyResetPassword').addEventListener('click', verifyPassword);
  });
}
A.resetData = async () => {
  if (!(await requestResetPassword())) return;
  if (LIVE_WEB) {
    if (!navigator.onLine) return toast('Connect to the internet before resetting shared shop data.', 'err');
    await refreshCloudThenSync();
    if (cloudLastError) return toast(`Reset stopped: cloud data could not be checked (${cloudLastError}).`, 'err');
    for (let attempt = 0; attempt < 30 && (cloudSyncBusy || cloudMutationId); attempt++) {
      if (!cloudSyncBusy && cloudMutationId) await syncCloud();
      if (cloudMutationId || cloudSyncBusy) await new Promise(resolve => setTimeout(resolve, 300));
    }
    if (cloudSyncBusy || cloudMutationId) return toast('Reset stopped: pending cloud changes could not be safely synchronized. Try again when the connection is stable.', 'err');
  }
  const userCount = Array.isArray(db.users) ? db.users.length : 0;
  const confirmText = `This will permanently delete all products, stock, transactions, customers, suppliers, payroll, settings, and other shop records. ${userCount} user account${userCount === 1 ? '' : 's'} (including the username and password credentials) will be kept. This cannot be undone. Continue?`;
  if (!(await confirmDlg(confirmText, 'Continue to backup'))) return;

  try {
    const snapshot = JSON.stringify(db);
    if (!snapshot || !Array.isArray(JSON.parse(snapshot).users)) throw new Error('The current data could not be verified.');
    if (window.posApi) {
      await window.posApi.save(db);
      const backup = await window.posApi.backupNow();
      if (!backup?.ok) throw new Error(`Safety backup failed${backup?.error ? `: ${backup.error}` : '.'}`);
    } else {
      download(`TheSmartPOS_before_reset_${ymd()}.json`, JSON.stringify(JSON.parse(snapshot), null, 2), 'application/json');
      if (!(await confirmDlg('A verified safety backup was downloaded. Confirm that you saved it before clearing the shop data.', 'I saved the backup'))) return;
    }

    const users = JSON.parse(JSON.stringify(db.users || []));
    db = defaults();
    db.users = users;
    if (window.posApi) await window.posApi.save(db);
    else {
      localStorage.setItem(LS_KEY, JSON.stringify(db));
      if (LIVE_WEB) {
        cloudMutationId = uid();
        localStorage.setItem(LS_KEY + ':pending', JSON.stringify({ revision: cloudRevision, mutationId: cloudMutationId }));
        for (let attempt = 0; attempt < 30 && cloudMutationId; attempt++) {
          if (!cloudSyncBusy) await syncCloud();
          if (cloudMutationId) await new Promise(resolve => setTimeout(resolve, 300));
        }
      }
    }
    applyTheme(); syncBranding();
    if (typeof nav === 'function' && me) nav(current);
    toast(LIVE_WEB && cloudMutationId ? 'Shop data reset on this device. Cloud sync is pending; keep this app open while connected.' : 'Shop data reset to defaults. User accounts and passwords were kept.');
  } catch (error) { toast(`Reset stopped: ${error.message || 'could not save the reset.'}`, 'err'); }
};
A.importAll = () => pickFile('.json', async txt => { try { const d = JSON.parse(txt); if (!Array.isArray(d.products) || !d.settings) throw 0; if (!(await confirmDlg('Replace ALL current data with this file?'))) return; db = d; await flush(); location.reload(); } catch { toast('Not a valid backup file', 'err'); } });
A.demo = async () => {
  if (!(await confirmDlg('Add demo products, suppliers and customers (marked as demo, removable)?'))) return;
  const mk = (name, brand, cat, cost, price, stock, tr, model) => { const p = { id: uid(), name, brand, category: cat, model: model || '', cost, price, wholesale: Math.round(price * .95), min: 3, tracked: !!tr, devs: [], stock: 0, active: true, demo: true, warranty: tr ? 12 : 0, created: nowISO() }; db.counters.sku++; p.sku = 'SKU' + String(db.counters.sku).padStart(5, '0'); p.barcode = newBarcode();
    if (tr) { for (let i = 0; i < stock; i++) p.devs.push({ id: uid(), imei: genImei(), imei2: '', status: 'in', cost, at: nowISO() }); recount(p); } else p.stock = stock; move(p, stock, 'opening', '', 'Demo'); db.products.push(p); };
  mk('Samsung Galaxy A15 128GB', 'Samsung', 'Smartphones', 52000, 62900, 4, 1, '4GB/128GB'); mk('Xiaomi Redmi 13C 256GB', 'Xiaomi', 'Smartphones', 41000, 49900, 3, 1, '8GB/256GB'); mk('iPhone 13 128GB (Used)', 'Apple', 'Smartphones', 118000, 139000, 2, 1, '128GB');
  mk('Samsung 25W Fast Charger', 'Samsung', 'Chargers', 1700, 2900, 25, 0); mk('USB-C Cable 1m', 'Generic', 'Charging Cables', 250, 690, 60, 0); mk('Anker Power Bank 10000mAh', 'Anker', 'Power Banks', 6500, 9800, 10, 0); mk('Wired Earphones', 'Generic', 'Earphones', 350, 990, 40, 0);
  mk('Silicone Phone Case A15', 'Generic', 'Phone Cases', 300, 990, 30, 0); mk('Tempered Glass Protector', 'Generic', 'Screen Protectors', 120, 590, 80, 0); mk('Smart Watch T800', 'Generic', 'Smartwatches', 4200, 6900, 8, 0); mk('32GB Memory Card', 'Generic', 'Memory Cards', 900, 1800, 2, 0);
  db.suppliers.push({ id: uid(), name: 'Colombo Mobile Traders', phone: '0112345678', balance: 0, active: true, demo: true }, { id: uid(), name: 'Tech Imports Pvt Ltd', phone: '0117654321', balance: 0, active: true, demo: true });
  db.customers.push({ id: uid(), name: 'Nimal Perera', phone: '0771234567', type: 'Retail', balance: 0, demo: true }, { id: uid(), name: 'Ranna Mobile Shop (wholesale)', phone: '0719876543', type: 'Wholesale', balance: 0, limit: 200000, demo: true });
  log('demo data', 'loaded'); save(); toast('Demo data loaded'); P.settings();
};
A.rmDemo = async () => { if (!(await confirmDlg('Remove demo products, suppliers and customers? (Real data is untouched. Sales that used demo items stay in history.)'))) return; db.products = db.products.filter(p => !p.demo); db.suppliers = db.suppliers.filter(p => !p.demo); db.customers = db.customers.filter(p => !p.demo); save(); toast('Demo data removed'); };

/* The Invoice page (P.invoice) is defined in the "INVOICE: ONE BUSINESS INVOICE DESIGN" section at the end of this file. */

/* ================= QUOTATIONS & INVOICE DOCUMENTS ================= */
/* Editor (left) + live A4 preview (right), Print and Download PDF.
   Records stay in db.quotations. The record shape is additive, so older quotations and invoice documents open unchanged. */
let qf = { q: '', page: 0 };
const QUOTE_PAGE_SIZE = 150;
let qe = null;                         // open editor: { d: working copy, rec: saved record or null, isNew, drafts, dirty, busy }
const quoteTotal = q => r2((q.items || []).reduce((sum, i) => sum + num(i.qty) * num(i.price), 0));
const quoteOriginalTotal = q => r2((q.items || []).reduce((sum, i) => sum + num(i.qty) * num(i.regularPrice ?? i.price), 0));
const quoteDiscountTotal = q => r2(quoteOriginalTotal(q) - quoteTotal(q));

/* The gallery has 64 individually named layouts. Each one gets a unique
   masthead + party/meta arrangement + table treatment; the accent is an
   additional choice, not the only thing that changes between cards. */
const IV_HEADER_STYLES = [
  'Full-bleed color masthead', 'Editorial white masthead', 'Centered brand masthead', 'Left-rail letterhead',
  'Split-tone banner', 'Top-band title block', 'Double-rule formal header', 'Soft radial signature header'
];
const IV_INFO_STYLES = [
  'Three-column company, client and reference details', 'Side-by-side company and client panels with a reference strip',
  'Reference strip above the company and client panels', 'Reversed client-first panels with a full-width reference strip'
];
const IV_TABLE_STYLES = ['Solid color table grid', 'Open ledger table with ruled rows'];
const IV_TEMPLATE_PALETTES = [
  { id: 'terracotta', name: 'Terracotta', color: '#a9432e' }, { id: 'indigo', name: 'Indigo', color: '#344c8c' },
  { id: 'pine', name: 'Pine', color: '#28634c' }, { id: 'plum', name: 'Plum', color: '#704276' },
  { id: 'cobalt', name: 'Cobalt', color: '#176b9a' }, { id: 'marigold', name: 'Marigold', color: '#a76d12' },
  { id: 'wine', name: 'Wine', color: '#843b4e' }, { id: 'teal', name: 'Teal', color: '#16756e' },
  { id: 'graphite', name: 'Graphite', color: '#46515c' }, { id: 'brick', name: 'Brick', color: '#a34236' },
  { id: 'moss', name: 'Moss', color: '#68733b' }, { id: 'ocean', name: 'Ocean', color: '#28608c' },
  { id: 'copper', name: 'Copper', color: '#98603b' }, { id: 'berry', name: 'Berry', color: '#8a456d' },
  { id: 'evergreen', name: 'Evergreen', color: '#27604c' }, { id: 'midnight', name: 'Midnight', color: '#344158' }
];
const IV_TEMPLATE_NAME_A = ['Atlas', 'Meridian', 'Harbor', 'Summit', 'Keystone', 'Northstar', 'Foundry', 'Monogram'];
const IV_TEMPLATE_NAME_B = ['Ledger', 'Folio', 'Column', 'Contour', 'Signal', 'Frame', 'Crest', 'Index'];
const IV_TEMPLATES = Array.from({ length: 64 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0'), header = i % 8, info = Math.floor(i / 8) % 4, table = Math.floor(i / 32);
  const palette = IV_TEMPLATE_PALETTES[(i * 5) % IV_TEMPLATE_PALETTES.length];
  return {
    id: `folio-${n}`, layout: `folio-${n}`, header, info, table, total: (i * 3) % 4,
    palette: palette.id, paletteName: palette.name, color: palette.color,
    name: `${IV_TEMPLATE_NAME_A[Math.floor(i / 8)]} ${IV_TEMPLATE_NAME_B[i % 8]}`,
    description: `${IV_HEADER_STYLES[header]} · ${IV_INFO_STYLES[info]} · ${IV_TABLE_STYLES[table]} · ${palette.name}`
  };
});
/* Keep the former ids resolvable so saved documents and existing shops retain
   their exact layout when opened. These archived choices are not repeated in
   the new gallery. */
const IV_ARCHIVE_LAYOUTS = [
  { id: 'classic', name: 'Classic', description: 'Familiar angled header and balanced sections' },
  { id: 'minimal', name: 'Minimal', description: 'White space, clean rules and quiet headings' },
  { id: 'executive', name: 'Executive', description: 'Dark full-width header with a formal finish' },
  { id: 'editorial', name: 'Editorial', description: 'Simple masthead with strong document title' },
  { id: 'heritage', name: 'Heritage', description: 'Traditional lines and restrained details' },
  { id: 'boxed', name: 'Framed', description: 'Fine page frame and boxed information' },
  { id: 'striped', name: 'Ledger', description: 'Alternating item rows for easy scanning' },
  { id: 'luxe', name: 'Signature', description: 'Deep header, fine accents and premium totals' },
  { id: 'compact', name: 'Compact', description: 'Tighter spacing for dense item lists' },
  { id: 'soft', name: 'Soft', description: 'Rounded panels and gentle shaded sections' }
];
const IV_ARCHIVE_PALETTES = [
  { id: 'amber', name: 'Amber', color: '#e66b24' }, { id: 'ocean', name: 'Ocean', color: '#2563a6' },
  { id: 'forest', name: 'Forest', color: '#25805b' }, { id: 'plum', name: 'Plum', color: '#7651a5' },
  { id: 'ruby', name: 'Ruby', color: '#ad4055' }, { id: 'slate', name: 'Slate', color: '#46566b' }
];
const IV_ARCHIVE_TEMPLATES = IV_ARCHIVE_LAYOUTS.flatMap(layout => IV_ARCHIVE_PALETTES.map((palette, i) => ({
  id: `${layout.id}-${['amber', 'ocean', 'forest', 'plum', 'ruby', 'slate'][i]}`, layout: layout.id,
  layoutName: layout.name, palette: palette.id, paletteName: palette.name, color: palette.color,
  name: `${layout.name} · ${['Amber', 'Ocean', 'Forest', 'Plum', 'Ruby', 'Slate'][i]}`, description: layout.description
})));
const IV_LEGACY_TEMPLATE = { id: 'legacy-current', name: 'Current business colors', description: 'Keeps the existing layout and your POS accent color.', layout: 'classic', color: '' };
const ivTemplate = id => IV_TEMPLATES.find(t => t.id === id) || IV_ARCHIVE_TEMPLATES.find(t => t.id === id) || null;

const qm = n => Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const qdNl = v => esc(v).replace(/\n/g, '<br>');
const qdLines = v => String(v || '').split('\n').filter(x => x.trim());
const qdDate = v => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '')); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(v || ''); };
const qdPeekNo = type => (type === 'invoice' ? 'INV-' : 'QT-') + String((db.counters.quote || 0) + 1).padStart(6, '0');
const qdFileName = d => `${d.type === 'invoice' ? 'Invoice' : 'Quotation'}_${String(d.no || 'document').replace(/[^\w-]/g, '')}`;
const QE_COMPANY = ['companyName', 'companyTagline', 'companyAddress', 'companyPhone', 'companyEmail', 'companySub', 'companyFootTag', 'signName'];

/* ---- icons used inside the document ---- */
const QD_SVG = {
  pin: '<svg viewBox="0 0 26 26"><path fill="var(--qd-accent)" d="M13 1C8 1 4.5 4.700 4.500 9.500 4.500 15.500 13 25 13 25s8.500-9.500 8.500-15.500C21.500 4.700 18 1 13 1zm0 12a3.500 3.500 0 110-7 3.500 3.500 0 010 7z"/></svg>',
  tel: '<svg viewBox="0 0 26 26"><circle cx="13" cy="13" r="13" fill="var(--qd-accent)"/><path fill="#fff" d="M8 6.500l2.500-.5 1.500 3.500-1.700 1.300a9 9 0 004.400 4.400l1.300-1.700 3.500 1.500-.5 2.500c-.2.800-.9 1.200-1.700 1.100C10.500 18 8 13.500 6.900 8.200 6.800 7.400 7.200 6.700 8 6.500z"/></svg>',
  mail: '<svg viewBox="0 0 26 26"><circle cx="13" cy="13" r="13" fill="var(--qd-accent)"/><path fill="#fff" d="M6 8h14v10H6z"/><path fill="none" stroke="var(--qd-accent)" stroke-width="1.500" d="M6 8.500l7 5.500 7-5.500"/></svg>',
  ftpin: '<svg viewBox="0 0 26 26"><circle cx="13" cy="13" r="13" fill="var(--qd-accent)"/><path fill="#fff" d="M13 5.500c-3 0-5 2.100-5 5 0 3.700 5 9 5 9s5-5.300 5-9c0-2.900-2-5-5-5zm0 6.800a1.800 1.800 0 110-3.600 1.800 1.800 0 010 3.600z"/></svg>',
  ftel: '<svg viewBox="0 0 26 26"><circle cx="13" cy="13" r="13" fill="var(--qd-accent)"/><path fill="#fff" d="M8 6.500l2.500-.5 1.500 3.500-1.700 1.300a9 9 0 004.400 4.400l1.300-1.700 3.500 1.500-.5 2.500c-.2.800-.9 1.200-1.700 1.100C10.500 18 8 13.500 6.900 8.200 6.800 7.400 7.200 6.700 8 6.500z"/></svg>',
  fmail: '<svg viewBox="0 0 26 26"><circle cx="13" cy="13" r="13" fill="var(--qd-accent)"/><path fill="#fff" d="M6 8h14v10H6z"/><path fill="none" stroke="var(--qd-accent)" stroke-width="1.500" d="M6 8.500l7 5.500 7-5.500"/></svg>',
  doc: '<svg width="26" height="26" viewBox="0 0 26 26"><rect x="4" y="1" width="18" height="24" rx="3" fill="#fff" stroke="var(--qd-accent)" stroke-width="2"/><path stroke="var(--qd-accent)" stroke-width="2" d="M8 9h10M8 14h10M8 19h7"/></svg>',
  bank: '<svg width="26" height="26" viewBox="0 0 26 26"><path fill="var(--qd-accent)" d="M13 2l11 5v2H2V7zM4 11h3v9H4zm5 0h3v9H9zm5 0h3v9h-3zm5 0h3v9h-3zM2 21h22v3H2z"/></svg>'
};

/* ---- document design: A4 at 96 dpi = 794 x 1122 px. The same CSS is used by the preview, Print and PDF. ---- */
const QD_CSS = `
.qd{width:794px;height:1122px;background:#fff;position:relative;overflow:hidden;font-family:QDRoboto,Roboto,"Segoe UI",Arial,sans-serif;font-size:16px;font-weight:400;line-height:normal;letter-spacing:normal;text-transform:none;text-align:left;color:#12233f;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.qd *{box-sizing:border-box;margin:0;padding:0}
.qd table{min-width:0}
.qd th,.qd td{letter-spacing:normal;text-transform:none;position:static}
.qd .qd-hd{position:relative;height:173px;background:#fff;overflow:hidden}
.qd .qd-logo{position:absolute;left:22px;top:14px;width:246px;height:123px;object-fit:contain}
.qd .qd-logot{color:var(--qd-accent-dark)}
.qd .qd-logot{display:flex;align-items:center;font-size:30px;line-height:1.1;font-weight:700;color:var(--qd-accent-dark);overflow:hidden;word-break:break-word}
.qd .qd-bulb{position:absolute;right:0;top:0;height:141px}
.qd .qd-bf{position:absolute;right:0;top:0;width:124px;height:141px;background:linear-gradient(90deg,var(--qd-accent-dark) 0,transparent 75%),linear-gradient(0deg,var(--qd-accent-dark) 0,transparent 70%)}
.qd .qd-tag{position:absolute;left:434px;top:18px;font-family:QDScript,"Segoe Script","Brush Script MT",cursive;font-size:29px;line-height:24px;color:var(--qd-accent-light);transform:rotate(-3deg)}
.qd .qd-ttl{position:absolute;left:434px;top:84px;font-size:47px;font-weight:700;color:#fff;letter-spacing:1px;line-height:1}
.qd .qd-ttl:after{content:"";display:block;margin-top:14px;height:2px;width:336px;background:linear-gradient(90deg,var(--qd-accent-light),transparent)}
.qd .qd-sub{position:absolute;left:434px;top:149px;font-size:10.6px;color:#fff;letter-spacing:.2px;font-weight:500;white-space:nowrap}
.qd .qd-info{display:grid;grid-template-columns:262px 1fr 232px;padding:10px 26px 0 28px;height:146px}
.qd .qd-co{border-right:2px solid #c9d8ee;padding-right:8px;min-width:0}
.qd .qd-co h2{font-size:22px;color:var(--qd-accent-dark);margin-bottom:0;word-break:break-word}
.qd .qd-ln{display:flex;align-items:flex-start;gap:9px;font-size:13px;line-height:18px;margin-top:4px}
.qd .qd-ln svg{flex:0 0 26px;width:26px;height:26px}
.qd .qd-ln span{padding-top:3px;word-break:break-word}
.qd .qd-bt{padding-left:14px;min-width:0}
.qd .qd-bt h3{font-size:18px;color:var(--qd-accent);line-height:1}
.qd .qd-bt h4{font-size:21px;color:var(--qd-accent-dark);margin:4px 0 2px;word-break:break-word}
.qd .qd-bt .qd-ln{font-size:12.6px}
.qd .qd-meta{align-self:start;margin-top:0;border:1px solid #bcd3f2;width:232px}
.qd .qd-meta div{display:grid;grid-template-columns:80px 1fr;height:35px;border-bottom:2px solid #bcd3f2;background:#eef5fd;font-size:14.5px}
.qd .qd-meta div:last-child{border-bottom:0}
.qd .qd-meta b{background:var(--qd-accent);color:#fff;display:flex;align-items:center;justify-content:center;text-align:center;font-size:13.5px;letter-spacing:.3px;font-weight:700}
.qd .qd-meta span{display:flex;align-items:center;padding-left:14px;font-weight:500;min-width:0;overflow:hidden;white-space:nowrap}
.qd table.qd-it{width:calc(100% - 52px);margin:0 26px;border-collapse:collapse;table-layout:fixed;font-size:12.6px}
.qd .qd-it th{background:var(--qd-accent);color:#fff;height:40px;font-size:12px;line-height:1.25;border:0;border-right:1px solid var(--qd-accent-dark);font-weight:700;text-align:center;vertical-align:middle}
.qd .qd-it th:first-child{width:6.6%}
.qd .qd-it th.qd-d{text-align:left;padding-left:14px}
.qd .qd-it td{background:#f5f9fe;border:1px solid #cddff5;text-align:center;height:54px;font-weight:400;padding:2px 6px;vertical-align:middle;color:#12233f}
.qd .qd-it td.qd-d{text-align:left;padding-left:14px;line-height:1.3;font-size:12px;color:#1a2a44;word-break:break-word}
.qd .qd-it td.qd-d b{font-weight:700}
.qd .qd-it td.qd-n{text-align:right;padding-right:14px;font-weight:500}
.qd .qd-bottom{display:grid;gap:9px;padding:12px 26px 0;align-items:start}
.qd .qd-tc,.qd .qd-bk{background:var(--qd-accent-light);border-radius:8px;padding:10px 12px;font-size:11px;line-height:1.4;min-width:0}
.qd .qd-bk{border:1px solid var(--qd-accent-light);background:var(--qd-accent-light)}
.qd .qd-tc h5,.qd .qd-bk h5{font-size:16px;color:var(--qd-accent-dark);margin-bottom:6px;display:flex;align-items:center;gap:6px;font-weight:700}
.qd .qd-tc ul{padding-left:16px}
.qd .qd-tc li{margin-bottom:5px;color:#1e3a66}
.qd .qd-bk b{display:block;color:var(--qd-accent-dark);font-size:12.2px;line-height:1.35;font-weight:700}
.qd .qd-tot{border:1px solid #cddff5;background:#f2f7fe;font-size:12.5px}
.qd .qd-tot .qd-r{display:flex;justify-content:space-between;align-items:center;height:43px;padding:0 12px;font-weight:700;border-bottom:1px solid #cddff5}
.qd .qd-tot .qd-g{background:var(--qd-accent-dark);color:#fff;height:52px;border:0}
.qd .qd-tot .qd-g em{font-style:normal;font-size:19px}
.qd .qd-tot.qd-sale .qd-r{height:30px;font-size:12px}.qd .qd-tot.qd-sale .qd-g{height:44px}.qd .qd-tot.qd-sale .qd-g em{font-size:17px}
.qd .qd-sig{position:absolute;left:36px;bottom:76px;width:190px;font-size:14px;line-height:1.25}
.qd .qd-sig img{display:block;height:58px;margin-left:8px;object-fit:contain}
.qd .qd-sig hr{border:0;border-top:1.5px solid var(--qd-accent);margin:2px 0 4px}
.qd .qd-sig b{font-size:16px;display:block;font-weight:700}
.qd .qd-csig{position:absolute;left:265px;bottom:76px;width:190px;font-size:14px;line-height:1.25}
.qd .qd-cspace{height:58px}
.qd .qd-cname{height:20px}
.qd .qd-csig hr{border:0;border-top:1.5px solid var(--qd-accent);margin:2px 0 4px}
.qd .qd-ty{position:absolute;right:30px;bottom:74px;text-align:center;width:250px}
.qd .qd-ty i{display:block;font-family:QDScript,"Segoe Script","Brush Script MT",cursive;font-style:normal;font-size:52px;color:var(--qd-accent-dark);line-height:1;transform:rotate(-4deg)}
.qd .qd-ty span{display:block;font-size:12.5px;letter-spacing:4px;color:var(--qd-accent-dark);font-weight:500;margin-top:6px}
.qd .qd-ty:after{content:"";display:block;width:64px;height:2px;background:var(--qd-accent);margin:8px auto 0}
.qd .qd-ft{position:absolute;left:0;right:0;bottom:0;height:66px;background:linear-gradient(90deg,var(--qd-accent) 0,var(--qd-accent-dark) 12%,var(--qd-accent-dark));display:flex;align-items:center;gap:22px;padding:0 26px 0 56px;color:#fff;font-size:11.3px}
.qd .qd-ft .qd-i{display:flex;align-items:center;gap:8px;min-width:0}
.qd .qd-ft .qd-i svg{width:28px;height:28px;flex:0 0 28px}
.qd .qd-ft .qd-q{margin-left:auto;border-left:1px solid var(--qd-accent-light);padding-left:14px;font-size:9.5px;line-height:1.5;letter-spacing:.2px}
.qd .qd-ft .qd-brand{position:absolute;right:26px;bottom:4px;font-size:8px;line-height:1;color:#fff;letter-spacing:.2px;text-align:right}

/* Built-in invoice/quotation layout families. The classic layout intentionally
   leaves the original markup untouched for existing shops and saved documents. */
.qd[data-layout="minimal"] .qd-hd{background:linear-gradient(var(--qd-accent) 0 9px,#fff 9px)}
.qd[data-layout="minimal"] .qd-hd>svg{display:none}
.qd[data-layout="minimal"] .qd-ttl{left:auto;right:32px;top:65px;color:var(--qd-accent-dark);font-size:42px!important}
.qd[data-layout="minimal"] .qd-ttl:after{width:100%;background:var(--qd-accent)}
.qd[data-layout="minimal"] .qd-tag{left:auto;right:32px;color:var(--qd-accent)}
.qd[data-layout="minimal"] .qd-sub{left:auto;right:32px;top:128px;color:#526173}
.qd[data-layout="minimal"] .qd-it th{background:#fff;color:var(--qd-accent-dark);border-top:2px solid var(--qd-accent);border-bottom:2px solid var(--qd-accent)}
.qd[data-layout="minimal"] .qd-it td{background:#fff;border-left:0;border-right:0}
.qd[data-layout="executive"] .qd-hd{background:var(--qd-accent-dark)}
.qd[data-layout="executive"] .qd-hd>svg{display:none}
.qd[data-layout="executive"] .qd-ttl{left:auto;right:30px;top:76px}
.qd[data-layout="executive"] .qd-tag{left:auto;right:32px}
.qd[data-layout="executive"] .qd-sub{left:auto;right:32px}
.qd[data-layout="executive"] .qd-logot{color:#fff}
.qd[data-layout="executive"] .qd-it th{background:var(--qd-accent-dark)}
.qd[data-layout="executive"] .qd-co{border-right-color:var(--qd-accent)}
.qd[data-layout="editorial"] .qd-hd{background:linear-gradient(#fff 0 167px,var(--qd-accent) 167px 173px)}
.qd[data-layout="editorial"] .qd-hd>svg{display:none}
.qd[data-layout="editorial"] .qd-ttl{left:auto;right:30px;top:67px;color:var(--qd-accent-dark);font-size:43px!important}
.qd[data-layout="editorial"] .qd-ttl:after{width:100%;background:var(--qd-accent)}
.qd[data-layout="editorial"] .qd-tag{left:auto;right:32px;color:var(--qd-accent)}
.qd[data-layout="editorial"] .qd-sub{left:auto;right:32px;top:130px;color:#526173}
.qd[data-layout="editorial"] .qd-it th{background:#fff;color:var(--qd-accent-dark);border-top:2px solid var(--qd-accent);border-bottom:2px solid var(--qd-accent)}
.qd[data-layout="heritage"] .qd-hd{background:#f7f4ee;border-bottom:4px double var(--qd-accent)}
.qd[data-layout="heritage"] .qd-hd>svg{display:none}
.qd[data-layout="heritage"] .qd-ttl{left:auto;right:30px;top:75px;color:var(--qd-accent-dark);font-family:Georgia,serif;font-size:41px!important;letter-spacing:2px}
.qd[data-layout="heritage"] .qd-ttl:after{width:100%;background:var(--qd-accent)}
.qd[data-layout="heritage"] .qd-tag{left:auto;right:32px;color:var(--qd-accent-dark)}
.qd[data-layout="heritage"] .qd-sub{left:auto;right:32px;top:137px;color:#526173}
.qd[data-layout="heritage"] .qd-it th{background:#f7f4ee;color:var(--qd-accent-dark);border-top:1px solid var(--qd-accent);border-bottom:2px solid var(--qd-accent)}
.qd[data-layout="boxed"]{outline:2px solid var(--qd-accent);outline-offset:-14px}
.qd[data-layout="boxed"] .qd-co,.qd[data-layout="boxed"] .qd-bt,.qd[data-layout="boxed"] .qd-meta{border:1px solid #d7dce3;padding:8px}
.qd[data-layout="boxed"] .qd-meta{width:232px}
.qd[data-layout="boxed"] .qd-bottom{gap:12px}
.qd[data-layout="boxed"] .qd-tc,.qd[data-layout="boxed"] .qd-bk,.qd[data-layout="boxed"] .qd-tot{border-radius:0}
.qd[data-layout="striped"] .qd-it th{background:var(--qd-accent-dark)}
.qd[data-layout="striped"] .qd-it td{background:#fff;border-left:0;border-right:0}
.qd[data-layout="striped"] .qd-it tbody tr:nth-child(even) td{background:var(--qd-accent-light)}
.qd[data-layout="striped"] .qd-tot{border-top:3px solid var(--qd-accent)}
.qd[data-layout="luxe"] .qd-hd{background:linear-gradient(120deg,#172033,var(--qd-accent-dark))}
.qd[data-layout="luxe"] .qd-hd>svg{display:none}
.qd[data-layout="luxe"] .qd-ttl{left:auto;right:30px;top:76px;color:var(--qd-accent-light)}
.qd[data-layout="luxe"] .qd-ttl:after{width:100%;background:var(--qd-accent-light)}
.qd[data-layout="luxe"] .qd-tag{left:auto;right:32px;color:var(--qd-accent-light)}
.qd[data-layout="luxe"] .qd-sub{left:auto;right:32px}
.qd[data-layout="luxe"] .qd-it th{background:#172033;border-bottom:3px solid var(--qd-accent)}
.qd[data-layout="luxe"] .qd-tot .qd-g{background:#172033;border-left:5px solid var(--qd-accent)}
.qd[data-layout="luxe"] .qd-co{border-right:1px solid var(--qd-accent)}
.qd[data-layout="compact"] .qd-it th{height:32px;font-size:11px}
.qd[data-layout="compact"] .qd-it td{height:42px;padding:1px 4px;font-size:11px}
.qd[data-layout="compact"] .qd-it td.qd-d{font-size:10.5px}
.qd[data-layout="compact"] .qd-bottom{padding-top:8px;gap:6px}
.qd[data-layout="compact"] .qd-tc,.qd[data-layout="compact"] .qd-bk{padding:7px 9px;font-size:10px}
.qd[data-layout="compact"] .qd-tot .qd-r{height:36px}
.qd[data-layout="soft"] .qd-meta,.qd[data-layout="soft"] .qd-tc,.qd[data-layout="soft"] .qd-bk,.qd[data-layout="soft"] .qd-tot{border-radius:12px;overflow:hidden}
.qd[data-layout="soft"] .qd-it th{border-radius:7px 7px 0 0}
.qd[data-layout="soft"] .qd-it td{border-left:0;border-right:0}
.qd[data-layout="soft"] .qd-co{border-right:0;border-left:3px solid var(--qd-accent);padding-left:10px}
`;

/* Distinct layout system for the 64 new gallery designs. The three layout
   axes form 8 × 4 × 2 = 64 combinations; each preset also has its own accent,
   totals treatment and named identity. */
const IV_CATALOG_CSS = `
.qd[data-head] .qd-hd>svg{display:none!important}
.qd[data-head="0"] .qd-hd{background:var(--qd-accent-dark)}
.qd[data-head="0"] .qd-ttl{left:auto;right:32px;top:64px;color:#fff;font-size:43px!important}
.qd[data-head="0"] .qd-ttl:after{width:100%;background:var(--qd-accent-light)}
.qd[data-head="0"] .qd-tag{left:auto;right:34px;color:var(--qd-accent-light)}
.qd[data-head="0"] .qd-sub{left:auto;right:34px;color:#fff}
.qd[data-head="0"] .qd-logot{color:#fff}
.qd[data-head="1"] .qd-hd{background:linear-gradient(var(--qd-accent) 0 10px,#fff 10px)}
.qd[data-head="1"] .qd-ttl{left:auto;right:32px;top:65px;color:var(--qd-accent-dark);font-size:42px!important}
.qd[data-head="1"] .qd-ttl:after{width:100%;background:var(--qd-accent)}
.qd[data-head="1"] .qd-tag{left:auto;right:34px;color:var(--qd-accent)}
.qd[data-head="1"] .qd-sub{left:auto;right:34px;top:128px;color:#526173}
.qd[data-head="2"] .qd-hd{background:linear-gradient(#fff 0 166px,var(--qd-accent) 166px)}
.qd[data-head="2"] .qd-logo{left:202px!important;top:8px!important;width:390px!important;height:62px!important}
.qd[data-head="2"] .qd-ttl{left:0;right:0;top:91px;text-align:center;color:var(--qd-accent-dark);font-size:39px!important}
.qd[data-head="2"] .qd-ttl:after{width:240px;margin:8px auto 0;background:var(--qd-accent)}
.qd[data-head="2"] .qd-tag{left:0;right:0;top:70px;text-align:center;color:var(--qd-accent)}
.qd[data-head="2"] .qd-sub{left:0;right:0;top:150px;text-align:center;color:#526173}
.qd[data-head="3"] .qd-hd{background:linear-gradient(90deg,var(--qd-accent) 0 15px,#fff 15px)}
.qd[data-head="3"] .qd-logo{left:34px!important}
.qd[data-head="3"] .qd-ttl{left:auto;right:32px;top:65px;color:var(--qd-accent-dark);font-size:42px!important}
.qd[data-head="3"] .qd-ttl:after{width:100%;background:var(--qd-accent)}
.qd[data-head="3"] .qd-tag{left:auto;right:34px;color:var(--qd-accent)}
.qd[data-head="3"] .qd-sub{left:auto;right:34px;top:128px;color:#526173}
.qd[data-head="4"] .qd-hd{background:linear-gradient(90deg,#fff 0 52%,var(--qd-accent-dark) 52%)}
.qd[data-head="4"] .qd-ttl{left:auto;right:30px;top:65px;color:#fff;font-size:40px!important}
.qd[data-head="4"] .qd-ttl:after{width:100%;background:var(--qd-accent-light)}
.qd[data-head="4"] .qd-tag{left:auto;right:32px;color:var(--qd-accent-light)}
.qd[data-head="4"] .qd-sub{left:auto;right:32px;top:128px;color:#fff}
.qd[data-head="4"] .qd-logot{color:var(--qd-accent-dark)}
.qd[data-head="5"] .qd-hd{background:linear-gradient(var(--qd-accent-dark) 0 58px,#fff 58px)}
.qd[data-head="5"] .qd-logo{left:30px!important;top:70px!important;width:240px!important;height:83px!important}
.qd[data-head="5"] .qd-ttl{left:30px;right:auto;top:8px;color:#fff;font-size:36px!important}
.qd[data-head="5"] .qd-ttl:after{display:none}
.qd[data-head="5"] .qd-tag{left:auto;right:30px;top:72px;color:var(--qd-accent)}
.qd[data-head="5"] .qd-sub{left:auto;right:30px;top:132px;color:#526173}
.qd[data-head="6"] .qd-hd{background:#fff;border-top:4px double var(--qd-accent);border-bottom:4px double var(--qd-accent)}
.qd[data-head="6"] .qd-logo{left:30px!important;top:28px!important;width:215px!important;height:105px!important}
.qd[data-head="6"] .qd-ttl{left:auto;right:30px;top:67px;color:var(--qd-accent-dark);font-family:Georgia,serif;font-size:40px!important;letter-spacing:2px}
.qd[data-head="6"] .qd-ttl:after{width:100%;background:var(--qd-accent)}
.qd[data-head="6"] .qd-tag{left:auto;right:32px;top:30px;color:var(--qd-accent-dark)}
.qd[data-head="6"] .qd-sub{left:auto;right:32px;top:132px;color:#526173}
.qd[data-head="7"] .qd-hd{background:radial-gradient(ellipse at 86% 40%,var(--qd-accent-light) 0 19%,transparent 19.5%),linear-gradient(90deg,#fff 0 70%,#f7f8fa 70%)}
.qd[data-head="7"] .qd-hd:after{content:"";position:absolute;left:0;right:0;bottom:0;height:5px;background:var(--qd-accent)}
.qd[data-head="7"] .qd-ttl{left:auto;right:32px;top:67px;color:var(--qd-accent-dark);font-size:40px!important}
.qd[data-head="7"] .qd-ttl:after{width:100%;background:var(--qd-accent)}
.qd[data-head="7"] .qd-tag{left:auto;right:34px;color:var(--qd-accent)}
.qd[data-head="7"] .qd-sub{left:auto;right:34px;top:130px;color:#526173}

.qd[data-info="1"] .qd-info,.qd[data-info="3"] .qd-info{height:166px;padding:8px 26px 0;grid-template-columns:1fr 1fr;grid-template-rows:1fr 34px;gap:6px}
.qd[data-info="1"] .qd-info{grid-template-areas:"co bt" "meta meta"}
.qd[data-info="3"] .qd-info{grid-template-areas:"bt co" "meta meta"}
.qd[data-info="1"] .qd-co,.qd[data-info="1"] .qd-bt,.qd[data-info="3"] .qd-co,.qd[data-info="3"] .qd-bt{border:1px solid #d8dee7;padding:6px 8px}
.qd[data-info="1"] .qd-co,.qd[data-info="3"] .qd-co{grid-area:co}
.qd[data-info="1"] .qd-bt,.qd[data-info="3"] .qd-bt{grid-area:bt}
.qd[data-info="1"] .qd-meta,.qd[data-info="3"] .qd-meta{grid-area:meta}
.qd[data-info="2"] .qd-info{height:166px;padding:7px 26px 0;grid-template-columns:1fr 1fr;grid-template-rows:34px 1fr;grid-template-areas:"meta meta" "co bt";gap:6px}
.qd[data-info="2"] .qd-meta{grid-area:meta}
.qd[data-info="2"] .qd-co{grid-area:co;border:0;border-right:1px solid #d8dee7;padding:4px 10px 0 0}
.qd[data-info="2"] .qd-bt{grid-area:bt;padding:4px 0 0 10px}
.qd[data-info="1"] .qd-meta,.qd[data-info="2"] .qd-meta,.qd[data-info="3"] .qd-meta{display:flex;align-self:stretch;position:static;width:auto;margin:0;border:0;gap:5px}
.qd[data-info="1"] .qd-meta>div,.qd[data-info="2"] .qd-meta>div,.qd[data-info="3"] .qd-meta>div{display:grid;grid-template-columns:minmax(55px,40%) 1fr;flex:1;min-width:0;height:30px;border:1px solid #d8dee7;background:#f7f8fa;font-size:10px}
.qd[data-info="1"] .qd-meta b,.qd[data-info="2"] .qd-meta b,.qd[data-info="3"] .qd-meta b{font-size:9px;letter-spacing:0}
.qd[data-info="1"] .qd-meta span,.qd[data-info="2"] .qd-meta span,.qd[data-info="3"] .qd-meta span{padding:0 4px;font-size:10px}
.qd[data-info="3"] .qd-co{text-align:right;border:0;border-left:2px solid var(--qd-accent);padding:4px 10px 0 0}
.qd[data-info="3"] .qd-co .qd-ln{justify-content:flex-end}
.qd[data-info="3"] .qd-co .qd-ln svg{order:2}

.qd[data-table="0"] .qd-it th{background:var(--qd-accent-dark);border-right-color:var(--qd-accent)}
.qd[data-table="0"] .qd-it td{background:#fff;border-color:#dfe4eb;height:48px}
.qd[data-table="0"] .qd-it tbody tr:nth-child(even) td{background:var(--qd-accent-light)}
.qd[data-table="1"] .qd-it{border-top:2px solid var(--qd-accent);border-bottom:2px solid var(--qd-accent)}
.qd[data-table="1"] .qd-it th{background:#fff;color:var(--qd-accent-dark);height:38px;border:0;border-bottom:2px solid var(--qd-accent);text-align:left;padding-left:7px}
.qd[data-table="1"] .qd-it td{background:#fff;border:0;border-bottom:1px solid #d7dce4;height:47px;padding:2px 7px}
.qd[data-table="1"] .qd-it td.qd-d{padding-left:8px}
.qd[data-table="1"] .qd-it tbody tr:nth-child(even) td{background:#f8f9fb}
.qd[data-total="0"] .qd-tot{border:1px solid var(--qd-accent);background:#fff}
.qd[data-total="0"] .qd-tot .qd-g{background:var(--qd-accent-dark)}
.qd[data-total="1"] .qd-tot{border:0;border-top:3px solid var(--qd-accent);background:#f6f7f9}
.qd[data-total="1"] .qd-tot .qd-r{border-bottom:1px dotted #b7bec8}
.qd[data-total="1"] .qd-tot .qd-g{background:var(--qd-accent)}
.qd[data-total="2"] .qd-tot{border:1px solid #d8dee7;border-radius:0;background:#fff}
.qd[data-total="2"] .qd-tot .qd-r{height:38px;border-bottom:1px solid #e2e6ec}
.qd[data-total="2"] .qd-tot .qd-g{background:#202a39;border-left:5px solid var(--qd-accent)}
.qd[data-total="3"] .qd-tot{border:0;border-left:4px solid var(--qd-accent);background:var(--qd-accent-light)}
.qd[data-total="3"] .qd-tot .qd-r{border-bottom:1px solid #fff}
.qd[data-total="3"] .qd-tot .qd-g{background:var(--qd-accent-dark)}

/* Small page mockups use the same three design axes as the printed page. */
.iv-mini{--mini-accent:#46566b;--mini-dark:color-mix(in srgb,var(--mini-accent) 68%,#000);width:76px;height:90px;position:relative;background:#fff;color:#fff;overflow:hidden;box-shadow:0 2px 6px #0002;border:1px solid #d5d9df}
.iv-mini-head{height:22px;background:var(--mini-accent);position:relative}
.iv-mini-logo{position:absolute;left:5px;top:5px;width:25px;height:4px;background:#fff;opacity:.9;border-radius:1px}
.iv-mini-title{position:absolute;right:5px;top:8px;width:24px;height:3px;background:#fff;border-radius:1px}
.iv-mini-info{height:20px;margin:5px 5px 3px;display:grid;grid-template-columns:1fr 1fr 1fr;gap:2px}
.iv-mini-info i{display:block;background:#e9edf1;border-top:2px solid var(--mini-accent);height:14px}
.iv-mini-table{margin:0 5px;display:grid;grid-template-columns:1fr 1fr;grid-auto-rows:5px;gap:1px}
.iv-mini-table i{display:block;background:#e9edf1}
.iv-mini-table i:first-child,.iv-mini-table i:nth-child(2){background:var(--mini-accent)}
.iv-mini-bottom{position:absolute;left:5px;right:5px;bottom:5px;height:13px;display:flex;justify-content:space-between;align-items:end;gap:4px}
.iv-mini-bottom i:first-child{width:27px;height:8px;background:#eef0f3}.iv-mini-bottom i:last-child{width:26px;height:12px;background:var(--mini-dark)}
.iv-mini[data-head="0"] .iv-mini-head{height:30px;background:var(--mini-dark)}
.iv-mini[data-head="0"] .iv-mini-title{top:15px}
.iv-mini[data-head="1"] .iv-mini-head{height:22px;background:linear-gradient(var(--mini-accent) 0 4px,#fff 4px)}
.iv-mini[data-head="1"] .iv-mini-logo,.iv-mini[data-head="1"] .iv-mini-title{background:var(--mini-dark)}
.iv-mini[data-head="2"] .iv-mini-head{height:25px;background:linear-gradient(#fff 0 22px,var(--mini-accent) 22px)}
.iv-mini[data-head="2"] .iv-mini-logo{left:25px;top:3px;width:26px;background:#d9dde3}
.iv-mini[data-head="2"] .iv-mini-title{left:22px;right:auto;top:14px;width:32px;background:var(--mini-dark)}
.iv-mini[data-head="3"] .iv-mini-head{background:linear-gradient(90deg,var(--mini-accent) 0 6px,#fff 6px)}
.iv-mini[data-head="3"] .iv-mini-logo,.iv-mini[data-head="3"] .iv-mini-title{background:var(--mini-dark)}
.iv-mini[data-head="4"] .iv-mini-head{background:linear-gradient(90deg,#fff 0 52%,var(--mini-dark) 52%)}
.iv-mini[data-head="4"] .iv-mini-logo{background:var(--mini-dark)}
.iv-mini[data-head="5"] .iv-mini-head{height:25px;background:linear-gradient(var(--mini-dark) 0 9px,#fff 9px)}
.iv-mini[data-head="5"] .iv-mini-logo{top:15px;background:var(--mini-dark)}
.iv-mini[data-head="5"] .iv-mini-title{left:5px;right:auto;top:3px}
.iv-mini[data-head="6"] .iv-mini-head{height:27px;background:#fff;border-top:2px double var(--mini-accent);border-bottom:2px double var(--mini-accent)}
.iv-mini[data-head="6"] .iv-mini-logo,.iv-mini[data-head="6"] .iv-mini-title{background:var(--mini-dark)}
.iv-mini[data-head="7"] .iv-mini-head{background:radial-gradient(circle at 85% 45%,#dbe3ed 0 20%,transparent 21%),#fff;border-bottom:3px solid var(--mini-accent)}
.iv-mini[data-head="7"] .iv-mini-logo,.iv-mini[data-head="7"] .iv-mini-title{background:var(--mini-dark)}
.iv-mini[data-head="8"] .iv-mini-head{background:linear-gradient(120deg,#fff 0 42%,var(--mini-accent) 42%)}
.iv-mini[data-head="8"] .iv-mini-logo{background:var(--mini-dark)}
.iv-mini[data-head="8"] .iv-mini-title{background:#fff}
.iv-mini[data-info="1"] .iv-mini-info,.iv-mini[data-info="3"] .iv-mini-info{grid-template-columns:1fr 1fr;grid-template-rows:8px 8px;height:18px}
.iv-mini[data-info="1"] .iv-mini-info i:first-child,.iv-mini[data-info="3"] .iv-mini-info i:first-child{grid-column:1}
.iv-mini[data-info="1"] .iv-mini-info i:nth-child(2),.iv-mini[data-info="3"] .iv-mini-info i:nth-child(2){grid-column:2}
.iv-mini[data-info="1"] .iv-mini-info i:last-child,.iv-mini[data-info="3"] .iv-mini-info i:last-child{grid-column:1 / span 2}
.iv-mini[data-info="2"] .iv-mini-info{grid-template-columns:1fr 1fr;grid-template-rows:7px 10px;height:19px}
.iv-mini[data-info="2"] .iv-mini-info i:first-child{grid-column:1 / span 2;grid-row:1}
.iv-mini[data-info="2"] .iv-mini-info i:nth-child(2){grid-column:1;grid-row:2}
.iv-mini[data-info="2"] .iv-mini-info i:last-child{grid-column:2;grid-row:2}
.iv-mini[data-table="1"] .iv-mini-table{grid-template-columns:1fr;grid-auto-rows:4px;border-top:1px solid var(--mini-accent)}
.iv-mini[data-table="1"] .iv-mini-table i:first-child{display:none}
.iv-mini[data-table="1"] .iv-mini-table i:nth-child(2){background:#e9edf1}
.iv-mini[data-total="0"] .iv-mini-bottom i:last-child{background:var(--mini-accent)}
.iv-mini[data-total="1"] .iv-mini-bottom i:last-child{height:7px;border-top:2px solid var(--mini-accent);background:#f1f2f4}
.iv-mini[data-total="2"] .iv-mini-bottom i:last-child{background:#202a39;border-left:3px solid var(--mini-accent)}
.iv-mini[data-total="3"] .iv-mini-bottom i:last-child{background:var(--mini-dark);border-left:3px solid var(--mini-accent)}
`;
const qdFontCss = () => {
  const f = window.QFONTS; if (!f) return '';
  const ff = (name, w, data) => data ? `@font-face{font-family:${name};font-weight:${w};src:url(${data}) format("woff2")}` : '';
  return ff('QDRoboto', 400, f.r4) + ff('QDRoboto', 500, f.r5) + ff('QDRoboto', 700, f.r7) + ff('QDScript', 400, f.yt);
};
function qdEnsureStyle() {
  if (document.getElementById('qdStyle')) return;
  const s = document.createElement('style'); s.id = 'qdStyle'; s.textContent = qdFontCss() + QD_CSS + IV_CATALOG_CSS + IV_MULTI_PAGE_CSS; document.head.appendChild(s);
}

/* ---- document data ---- */
const qdCustomerPrice = (p, customer) => String(customer?.type || '').trim().toLowerCase() === 'wholesale' && num(p?.wholesale) > 0 ? num(p.wholesale) : num(p?.price);
const qdItem = (p, customer) => p
  ? { pid: p.id, name: [p.name, p.sku ? 'Product Code: ' + p.sku : '', num(p.warranty) > 0 ? p.warranty + (num(p.warranty) === 1 ? ' Month' : ' Months') + ' Warranty' : ''].filter(Boolean).join('\n'), sku: p.sku || '', unit: measureUnit(p), qty: 1, regularPrice: num(p.price), price: qdCustomerPrice(p, customer) }
  : { pid: '', name: '', sku: '', unit: 'each', qty: 1, regularPrice: 0, price: 0 };
function qdBlank(type) {
  const o = S(), inv = type === 'invoice', t = inv ? 'invoice' : 'quotation';
  const until = new Date(); until.setDate(until.getDate() + 15);
  const d = {
    id: '', type: t, no: qdPeekNo(t), date: ymd(), validUntil: inv ? '' : ymd(until), poNumber: '',
    dateLabel: 'DATE', m2Label: inv ? 'PO NO' : 'VALID UNTIL', numLabel: inv ? 'INV #' : 'QUOTE #',
    customerId: '', customerName: '', billName: '', billPhone: '', billAddress: '',
    companyName: o.business || '', companyTagline: o.tagline || '', companyAddress: o.address || '', companyPhone: o.phone || '', companyEmail: o.email || '',
    companySub: o.docSub || '', companyFootTag: o.docFootTag || '', signName: o.docSignName || '',
    terms: o.invoiceTerms || '', bankOn: false, accNo: '', accName: '', bank: '', branch: '',
    logoX: 22, logoY: 14, logoW: 246, logoH: 123,
    items: [qdItem()], status: 'draft', templateId: 'legacy-current'
  };
  const design = ivApply(d);         // new invoices and quotations share the selected business document design
  if (!inv) { design.m2Label = 'VALID UNTIL'; design.numLabel = 'QUOTE #'; }
  return design;
}
function qdFromRecord(rec) {
  const type = rec.type === 'invoice' ? 'invoice' : 'quotation', inv = type === 'invoice';
  const d = Object.assign(qdBlank(type), JSON.parse(JSON.stringify(rec)));
  d.type = type;
  // Older saved documents used the original fixed layout. Do not silently change their appearance
  // when the shop selects a new design for future invoices and quotations.
  d.templateId = rec.templateId || 'legacy-current';
  d.dateLabel = d.dateLabel || 'DATE'; d.m2Label = d.m2Label || (inv ? 'PO NO' : 'VALID UNTIL'); d.numLabel = d.numLabel || (inv ? 'INV #' : 'QUOTE #');
  d.billName = d.billName ?? (cust(d.customerId)?.name || d.customerName || '');
  d.items = (rec.items || []).map(i => {
    let name = String(i.name || ''); const sku = String(i.sku || '');
    if (sku && !name.includes(sku)) name += '\n' + sku;        // older records kept the item code in a separate field
    return { pid: i.pid || '', name, sku, unit: measureUnit({ unit: i.unit || 'each' }), qty: num(i.qty), regularPrice: num(i.regularPrice ?? i.price), price: num(i.price) };
  });
  return d;
}

/* ---- the A4 document (returns HTML; used by preview, print and PDF) ---- */
function qdHTML(d) {
  const q = d.type !== 'invoice', o = S();
  const template = ivTemplate(d.templateId);
  const designAttrs = template ? ` data-layout="${esc(template.layout)}"${Number.isInteger(template.header) ? ` data-head="${template.header}" data-info="${template.info}" data-table="${template.table}" data-total="${template.total}"` : ''}` : '';
  const accent = template?.color || (/^#[0-9a-f]{6}$/i.test(o.accent || '') ? o.accent : '#f97316');
  const accentDark = `color-mix(in srgb, ${accent} 68%, #000)`;
  const accentLight = `color-mix(in srgb, ${accent} 18%, #fff)`;
  const logo = o.docLogo || o.logoData || '', bulb = o.docBulb || '', sign = o.docSign || o.documentSignatureData || '';
  const logoX = ivClamp(d.logoX ?? 22, 0, 794), logoY = ivClamp(d.logoY ?? 14, 0, 173), logoW = ivClamp(d.logoW ?? 246, 20, 794), logoH = ivClamp(d.logoH ?? 123, 20, 173);
  let orig = 0, tot = 0;
  const items = d.items || [];
  items.forEach(i => { orig += num(i.qty) * num(i.regularPrice ?? i.price); tot += num(i.qty) * num(i.price); });
  const rows = items.map((i, n) => {
    const L = String(i.name || '').split('\n');
    const desc = q ? `<b>${esc(L[0])}</b><br>${qdNl(L.slice(1).join('\n'))}` : qdNl(i.name);
    const unit = measureSymbol(i.unit || 'each');
    return `<tr><td>${n + 1}</td><td class="qd-d">${desc}</td><td>${formatMeasureQty(num(i.qty))}${unit === 'ea' ? '' : ` ${esc(unit)}`}</td><td class="qd-n">${qm(num(i.regularPrice ?? i.price))}</td><td class="qd-n">${qm(i.price)}</td><td class="qd-n">${qm(num(i.qty) * num(i.price))}</td></tr>`;
  });
  while (q && rows.length < 5) rows.push('<tr><td></td><td class="qd-d"></td><td></td><td></td><td></td><td></td></tr>');
  const cur = esc(o.currency || '');
  const bank = d.bankOn ? `<div class="qd-bk"><h5>${QD_SVG.bank}BANK DETAILS</h5><b>Account Number:</b>${esc(d.accNo)}<b>Account Name:</b>${esc(d.accName)}<b>Bank:</b>${esc(d.bank)}<b>Branch:</b>${esc(d.branch)}</div>` : '';
  const cols = d.bankOn ? '34% 25% 1fr' : '1fr 42%';
  const line = (icon, html) => html ? `<div class="qd-ln">${icon}<span>${html}</span></div>` : '';
  const fline = (icon, html) => html ? `<div class="qd-i">${icon}<span>${html}</span></div>` : '';
  const m2 = q ? qdDate(d.validUntil) : d.poNumber;
  return `<div class="qd"${designAttrs} style="--qd-accent:${accent};--qd-accent-dark:${accentDark};--qd-accent-light:${accentLight}">
  <div class="qd-hd"><svg style="position:absolute;left:0;top:0" width="794" height="173" viewBox="0 0 794 173"><defs><linearGradient id="qdhg" x1="0" y1="0" x2="1" y2="0.35"><stop offset="0" stop-color="${accent}"/><stop offset="1" stop-color="${accentDark}"/></linearGradient></defs><polygon points="275,0 794,0 794,173 376,173" fill="${accent}"/><polygon points="291,0 794,0 794,173 399,173" fill="url(#qdhg)"/></svg>
    ${logo ? `<img class="qd-logo" style="left:${logoX}px;top:${logoY}px;width:${logoW}px;height:${logoH}px" src="${esc(logo)}" alt="">` : `<div class="qd-logo qd-logot" style="left:${logoX}px;top:${logoY}px;width:${logoW}px;height:${logoH}px">${esc(d.companyName)}</div>`}${bulb ? `<img class="qd-bulb" src="${esc(bulb)}" alt=""><div class="qd-bf"></div>` : ''}
    ${d.companyTagline ? `<div class="qd-tag">${qdNl(d.companyTagline)}</div>` : ''}<div class="qd-ttl" style="font-size:${q ? 39 : 47}px">${q ? 'QUOTATION' : 'INVOICE'}</div>${d.companySub ? `<div class="qd-sub">${esc(d.companySub).replace(/ {2}/g, ' &nbsp;')}</div>` : ''}</div>
  <div class="qd-info">
    <div class="qd-co"><h2>${esc(d.companyName)}</h2>${line(QD_SVG.pin, qdNl(d.companyAddress))}${line(QD_SVG.tel, esc([d.companyPhone, S().phone2].filter(Boolean).join(' / ')))}${line(QD_SVG.mail, esc(d.companyEmail))}</div>
    <div class="qd-bt"><h3>BILL TO:</h3><h4>${esc(d.billName)}</h4>${line(QD_SVG.pin, qdNl(d.billAddress))}${line(QD_SVG.tel, esc(d.billPhone))}</div>
    <div class="qd-meta"><div><b>${esc(d.dateLabel)}</b><span>${esc(qdDate(d.date))}</span></div><div><b>${esc(d.m2Label)}</b><span>${esc(m2)}</span></div><div><b>${esc(d.numLabel)}</b><span>${esc(d.no)}</span></div></div>
  </div>
  <table class="qd-it"><thead><tr><th>#</th><th class="qd-d">DESCRIPTION</th><th style="width:7.3%">QTY</th><th style="width:13.8%">NORMAL<br>PRICE (${cur})</th><th style="width:13.8%">DISCOUNT<br>PRICE (${cur})</th><th style="width:12.8%">TOTAL<br>(${cur})</th></tr></thead><tbody>${rows.join('')}</tbody></table>
  <div class="qd-bottom" style="grid-template-columns:${cols}">
    <div class="qd-tc"><h5>${QD_SVG.doc}${q ? 'Terms &amp; Conditions:' : 'TERMS &amp; CONDITIONS'}</h5><ul>${qdLines(d.terms).map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>
    ${bank}
    ${qdTotalsBox(d, cur, orig, tot)}
  </div>
  <div class="qd-sig">${sign ? `<img src="${esc(sign)}" alt="">` : '<div style="height:58px"></div>'}<hr>Authorized Signatory<b>${esc(d.signName || d.companyName)}</b></div>
  ${q ? '' : '<div class="qd-csig"><div class="qd-cspace"></div><hr>Customer Signature<div class="qd-cname"></div></div>'}
  <div class="qd-ty"><i>Thank You!</i><span>FOR YOUR BUSINESS!</span></div>
  <div class="qd-ft"><svg style="position:absolute;left:0;top:0" width="38" height="66" viewBox="0 0 38 66"><polygon points="0,0 23,0 0,66" fill="${accent}"/></svg>${fline(QD_SVG.ftpin, esc(String(d.companyAddress || '').replace(/\n/g, ' ')))}${fline(QD_SVG.ftel, esc([d.companyPhone, S().phone2].filter(Boolean).join(' / ')))}${fline(QD_SVG.fmail, esc(d.companyEmail))}${d.companyFootTag ? `<div class="qd-q">${qdNl(d.companyFootTag)}</div>` : ''}<div class="qd-brand">Developed by ZenStack360</div></div></div>`;
}
/* Totals box. Quotations show original total / discount / total. A sale invoice passes d.totals and gets the real
   sale figures (subtotal, discount, tax and charges, total, paid, change, balance) here instead of in the terms. */
function qdTotalsBox(d, cur, orig, tot) {
  const T = d.totals, row = (a, b, cls = '') => `<div class="qd-r ${cls}"><span>${a}</span><span>${b}</span></div>`;
  if (!T) return `<div class="qd-tot"><div class="qd-r"><span>ORIGINAL TOTAL (${cur})</span><span>${qm(orig)}</span></div><div class="qd-r"><span>DISCOUNT AMOUNT (${cur})</span><span>${qm(orig - tot)}</span></div><div class="qd-r qd-g"><span style="font-size:15px">TOTAL (${cur})</span><em>${cur} ${qm(tot)}/=</em></div></div>`;
  return `<div class="qd-tot qd-sale">${row(`SUBTOTAL (${cur})`, qm(T.subtotal))}${T.discount > 0.005 ? row(`DISCOUNT (${cur})`, '-' + qm(T.discount)) : ''}${(T.charges || []).map(x => row(`${esc(x.name)} (${cur})`, qm(x.amount))).join('')}<div class="qd-r qd-g"><span style="font-size:15px">TOTAL (${cur})</span><em>${cur} ${qm(T.total)}/=</em></div>${row(`PAID (${cur})`, qm(T.paid))}${T.change > 0.005 ? row(`CHANGE (${cur})`, qm(T.change)) : ''}${row(`BALANCE DUE (${cur})`, qm(T.balance))}</div>`;
}
function invoiceFromDocumentTemplate(sale, template) {
  const d = Object.assign(qdBlank('invoice'), JSON.parse(JSON.stringify(template)));
  const c = sale.customerId ? cust(sale.customerId) : null;
  const items = (sale.items || []).map(i => ({
    pid: i.pid || '', sku: i.sku || '', name: [i.name || '', i.unit && i.unit !== 'each' ? `Unit: ${i.unit}` : '', i.imei ? 'IMEI/SN: ' + i.imei : ''].filter(Boolean).join('\n'),
    qty: num(i.qty), unit: i.unit || 'each', regularPrice: num(i.price), price: r2(num(i.price) - num(i.disc) / Math.max(1, num(i.qty)))
  }));
  const totals = {
    subtotal: num(sale.itemsGross), discount: num(sale.lineDisc) + num(sale.billDisc),
    charges: (sale.chargeLines || (sale.tax ? [{ name: 'Tax', amount: sale.tax }] : [])).map(x => ({ name: x.name, amount: num(x.amount) })),
    total: num(sale.total), paid: num(sale.paid), change: num(sale.change), balance: Math.max(0, num(sale.total) - num(sale.paid))
  };
  Object.assign(d, {
    type: 'invoice', no: sale.no, date: (sale.day || '').slice(0, 10), poNumber: '', dateLabel: 'DATE', m2Label: 'PO NO', numLabel: 'INV #',
    billName: c?.name || 'Walk-in customer', billPhone: c?.phone || '', billAddress: c?.address || '', items, terms: template.terms ?? S().invoiceTerms ?? '', totals, bankOn: !!template.bankOn,
    signName: template.signName || S().docSignName || ''
  });
  return qdHTML(d);
}

/* ---- print and PDF ---- */
function qdPreviewHTML(d) { return qdHTML(d).replace('<div class="qd"', '<div class="qd qd-multipage"'); }
function qdPrint(d) { return printBizDoc(qdHTML(d), qdFileName(d), true); }
async function qdPdfBtn(el, d) {               // PDF creation runs through the OS/browser print service
  if (el.disabled) return;
  const t = el.textContent; el.disabled = true; el.textContent = 'Opening print dialog…';
  try { await new Promise(resolve => setTimeout(resolve, 20)); await qdPrint(d); }
  catch (err) { toast('Could not open the print dialog: ' + (err?.message || err), 'err'); }
  finally { if (el.isConnected) { el.disabled = false; el.textContent = t; } }
}

/* ---- preview scaling (the A4 page is scaled down to the width available) ---- */
function qdFit(stage, scaler, pad) {
  if (!stage || !scaler) return;
  const k = Math.min(1, Math.max(0.2, (stage.clientWidth - pad) / 794));
  const documentHeight = scaler.firstElementChild?.classList.contains('qd-multipage') ? Math.max(1122, scaler.firstElementChild.scrollHeight) : 1122;
  scaler.style.transform = `scale(${k})`; scaler.style.width = '794px'; scaler.style.height = Math.round(documentHeight * k) + 'px';
}
const qeFit = () => { qdFit($('#qeStage'), $('#qeScaler'), 30); document.querySelectorAll('[data-qfit]').forEach(st => qdFit(st, st.firstElementChild, 24)); };
window.addEventListener('resize', qeFit);
function qdOverflow(root) {                    // true when the content needs more than one A4 page
  const page = root?.classList.contains('qd-multipage') ? root : root?.querySelector('.qd-multipage');
  if (page) return page.scrollHeight > 1122;
  const b = root && root.querySelector('.qd-bottom'), s = root && root.querySelector('.qd-sig');
  return !!(b && s && b.getBoundingClientRect().bottom > s.getBoundingClientRect().top - 2);
}

/* ---- list of saved documents ---- */
P.quotations = () => {
  if (qe && qe.dirty) return qeMount();        // an unsaved draft is waiting: bring it back
  qe = null;
  view(`${hdr('Quotations', '<button class="btn" data-act="newInvoiceDoc">+ New invoice document</button><button class="btn" data-act="newQuoteTemplate">Quotation templates</button><button class="btn btn-p" data-act="newQuote">+ New quotation</button>')}<div class="filters"><input data-in="quoteSearch" placeholder="Search number or customer" value="${esc(qf.q)}"></div><div id="quoteList"></div>`);
  qeListBody();
};
function qeListBody() {
  const q = qf.q.toLowerCase();
  const rows = (db.quotations || []).filter(x => !q || (x.no + (x.billName || '') + (cust(x.customerId)?.name || x.customerName || '')).toLowerCase().includes(q)).slice().reverse();
  const el = $('#quoteList'); if (!el) return;
  const pages = Math.max(1, Math.ceil(rows.length / QUOTE_PAGE_SIZE)); qf.page = Math.min(Math.max(0, Number(qf.page) || 0), pages - 1);
  const start = qf.page * QUOTE_PAGE_SIZE, visible = rows.slice(start, start + QUOTE_PAGE_SIZE);
  const pager = rows.length > QUOTE_PAGE_SIZE ? `<div class="filters" aria-label="Quotation pages"><span class="mut">Rows ${start + 1}–${Math.min(start + QUOTE_PAGE_SIZE, rows.length)} of ${rows.length}</span><span class="sp"></span><button class="btn btn-s" data-act="quotePage" data-id="-1" ${qf.page === 0 ? 'disabled' : ''}>Previous</button><span class="mut">Page ${qf.page + 1} of ${pages}</span><button class="btn btn-s" data-act="quotePage" data-id="1" ${qf.page >= pages - 1 ? 'disabled' : ''}>Next</button></div>` : '';
  el.innerHTML = `<p class="mut">${rows.length} document${rows.length === 1 ? '' : 's'}</p>${pager}` + tbl(['Type / Number', 'Date', 'Valid until / PO', 'Customer', '>Total', 'Status', ''], visible.map(x => `<tr><td><b>${x.type === 'invoice' ? 'INVOICE' : 'QUOTE'} · ${esc(x.no)}</b></td><td>${esc(qdDate(x.date))}</td><td>${esc(x.type === 'invoice' ? (x.poNumber || '—') : (qdDate(x.validUntil) || '—'))}</td><td>${esc(x.billName || cust(x.customerId)?.name || x.customerName || 'Walk-in')}</td><td class="r">${money(quoteTotal(x))}</td><td><span class="badge ${x.status === 'converted' ? 'b-ok' : x.status === 'accepted' ? 'b-warn' : ''}">${esc(x.status || 'draft')}</span></td><td class="r" style="white-space:nowrap"><button class="btn btn-s" data-act="printQuote" data-id="${x.id}">Preview</button> <button class="btn btn-s" data-act="editQuote" data-id="${x.id}">Edit</button> ${x.type !== 'invoice' && x.status !== 'converted' ? `<button class="btn btn-s btn-p" data-act="convertQuote" data-id="${x.id}">Convert to sale</button>` : ''} <button class="btn btn-s btn-d" data-act="delQuote" data-id="${x.id}">Delete</button></td></tr>`), 'No quotations or invoice documents yet') + pager;
}
I.quoteSearch = v => { qf.q = v; qf.page = 0; qeListBody(); };
A.quotePage = direction => { qf.page = Math.max(0, (Number(qf.page) || 0) + Number(direction)); qeListBody(); };

A.newQuote = () => { qe = { d: qdBlank('quotation'), rec: null, isNew: true, drafts: {}, dirty: false }; qeMount(); };
A.newQuoteTemplate = () => {
  const templates = db.quotationTemplates || [];
  if (!templates.length) return toast('No quotation templates saved yet. Open a quotation and choose Save as template.', 'err');
  modal('Quotation templates', `<p class="mut">Choose a saved design to start a quotation. Customer and document dates will be blank.</p><div class="tbl-wrap"><table><thead><tr><th>Template</th><th>Items</th><th></th></tr></thead><tbody>${templates.map(t => `<tr><td><b>${esc(t.name)}</b></td><td>${(t.design.items || []).length}</td><td class="r"><button class="btn btn-s btn-p" data-act="useQuoteTemplate" data-id="${esc(t.id)}">Use</button> <button class="btn btn-s btn-d" data-act="delQuoteTemplate" data-id="${esc(t.id)}">Delete</button></td></tr>`).join('')}</tbody></table></div>`, '<button class="btn" data-act="closeModal">Close</button>');
};
A.useQuoteTemplate = id => {
  const t = (db.quotationTemplates || []).find(x => x.id === id); if (!t) return;
  const d = Object.assign(qdBlank('quotation'), JSON.parse(JSON.stringify(t.design)), { type: 'quotation', no: qdPeekNo('quotation'), date: ymd(), validUntil: '', customerId: '', billName: '', billPhone: '', billAddress: '' });
  qe = { d, rec: null, isNew: true, drafts: {}, dirty: true }; document.querySelector('.ov')?.remove(); qeMount();
};
A.qeSaveTemplate = () => {
  if (!qe || qe.d.type !== 'quotation') return;
  formModal('Save quotation template', [{ k: 'name', l: 'Template name', v: 'Quotation design', req: true }], ({ name: raw }) => {
    const name = String(raw || '').trim().slice(0, 80); if (!name) return 'Enter a template name';
    if (!db.quotationTemplates) db.quotationTemplates = [];
    const design = JSON.parse(JSON.stringify(qe.d));
    ['no','date','validUntil','customerId','billName','billPhone','billAddress'].forEach(k => delete design[k]);
    const prior = db.quotationTemplates.find(t => t.name.toLowerCase() === name.toLowerCase());
    const row = { id: prior?.id || uid(), name, design, updatedAt: nowISO() };
    if (prior) Object.assign(prior, row); else db.quotationTemplates.push(row);
    save(); toast('Quotation template saved for future use');
  });
};
A.delQuoteTemplate = async id => { const t = (db.quotationTemplates || []).find(x => x.id === id); if (!t || !(await confirmDlg(`Delete quotation template “${t.name}”?`))) return; db.quotationTemplates = db.quotationTemplates.filter(x => x.id !== id); save(); A.newQuoteTemplate(); };
A.newInvoiceDoc = () => { qe = { d: qdBlank('invoice'), rec: null, isNew: true, drafts: {}, dirty: false }; qeMount(); };
A.saveQuoteAsInvoiceTemplate = async () => {
  if (!qe || qe.d.type !== 'invoice') return toast('Open an invoice document design first', 'err');
  if (!(await confirmDlg('Use this design as the shared business document template? It is used for new sales invoices, reprints, invoice documents and quotations.', 'Save as template'))) return;
  await ivStore(qe.d); iv = null; toast('Business document template saved for sales invoices and new quotations.');
};
A.editQuote = (id, el) => { const rec = db.quotations.find(x => x.id === id); if (!rec) return; el?.closest('.ov')?.remove(); qe = { d: qdFromRecord(rec), rec, isNew: false, drafts: {}, dirty: false }; qeMount(); };
A.delQuote = async id => { const q = db.quotations.find(x => x.id === id); if (!q || !(await confirmDlg(`Delete ${q.type === 'invoice' ? 'invoice document' : 'quotation'} ${q.no}?`))) return; db.quotations = db.quotations.filter(x => x.id !== id); log('quotation deleted', q.no); save(); P.quotations(); };

/* ---- preview window for a saved document ---- */
A.printQuote = id => {
  const rec = db.quotations.find(x => x.id === id); if (!rec) return;
  qdEnsureStyle();
  const d = qdFromRecord(rec), sid = esc(id);
  const ov = modal('Preview — ' + d.no, `<div class="qe-pv" data-qfit="1"><div class="qe-scaler">${qdPreviewHTML(d)}</div></div>`,
    `<button class="btn" data-act="closeModal">Close</button><button class="btn" data-act="editQuote" data-id="${sid}">Edit</button><button class="btn" data-act="qePvPrint" data-id="${sid}">Print</button><button class="btn btn-p" data-act="qePvPdf" data-id="${sid}">Print / save PDF</button>`, true);
  qeFit();
  ov.querySelector('.qe-pv')?.scrollTo(0, 0);
};
A.qePvPrint = id => { const rec = db.quotations.find(x => x.id === id); if (rec) qdPrint(qdFromRecord(rec)); };
A.qePvPdf = (id, el) => { const rec = db.quotations.find(x => x.id === id); if (rec) qdPdfBtn(el, qdFromRecord(rec)); };

/* ---- editor ---- */
function qeMount() {
  qdEnsureStyle();
  const d = qe.d, q = d.type !== 'invoice';
  view(`${hdr(qe.isNew ? 'New ' + (q ? 'quotation' : 'invoice document') : 'Edit ' + esc(d.no), `<button class="btn" data-act="qeBack">← Back to list</button>${q ? '<button class="btn" data-act="qeSaveTemplate">Save as template</button>' : '<button class="btn" data-act="saveQuoteAsInvoiceTemplate">Save as invoice template</button>'}<button class="btn btn-p" data-act="qeSave">Save</button>`)}
<div class="qe"><aside class="qe-panel" id="qePanel"></aside><div class="qe-right"><div class="qe-warn" id="qeWarn" hidden>⚠ This document spans more than one page. All items are included, and printing or saving as PDF continues on additional pages.</div><main class="qe-stage" id="qeStage"><div class="qe-scaler" id="qeScaler"></div></main></div></div>`);
  qeForm(); qeRender();
}
const qeF = (label, key, o = {}) => {
  const v = qe.d[key] ?? '';
  return `<label class="qe-l">${label}${o.area ? `<textarea data-in="qe" data-k="${key}" rows="${o.rows || 2}">${esc(v)}</textarea>` : `<input data-in="qe" data-k="${key}" type="${o.type || 'text'}" value="${esc(v)}">`}</label>`;
};
function qeItemsHTML() {
  return qe.d.items.map((it, i) => `<div class="qe-item"><div class="qe-itop">Item ${i + 1}<button type="button" data-act="qeDel" data-id="${i}">Remove</button></div>
<textarea data-in="qei" data-n="${i}" data-f="name" rows="3" placeholder="Item description${qe.d.type === 'invoice' ? '' : ' (first line is shown in bold)'}">${esc(it.name)}</textarea>
<div class="qe-row3"><label class="qe-l">Qty (${esc(measureSymbol(it.unit || 'each'))})<input type="number" min="0" step="any" data-in="qei" data-n="${i}" data-f="qty" value="${esc(it.qty)}"></label><label class="qe-l">Retail price per ${esc(measureSymbol(it.unit || 'each'))}<input type="number" min="0" step="0.01" data-in="qei" data-n="${i}" data-f="regularPrice" value="${esc(it.regularPrice)}"></label><label class="qe-l">Quotation price per ${esc(measureSymbol(it.unit || 'each'))}<input type="number" min="0" step="0.01" data-in="qei" data-n="${i}" data-f="price" value="${esc(it.price)}"></label></div></div>`).join('') || '<div class="qe-note">No items yet. Add an item or choose a product below.</div>';
}
function qeForm() {
  const panel = $('#qePanel'); if (!panel || !qe) return;
  const st = panel.scrollTop, d = qe.d, q = d.type !== 'invoice', o = S();
  const custOpts = db.customers.map(c => `<option value="${esc(c.id)}" ${d.customerId === c.id ? 'selected' : ''}>${esc(c.name)}${c.phone ? ' · ' + esc(c.phone) : ''}</option>`).join('');
  const selectedCustomer = cust(d.customerId);
  const prodOpts = db.products.filter(p => p.active !== false).map(p => `<option value="${esc(p.id)}">${esc(p.name)} · ${money(qdCustomerPrice(p, selectedCustomer))}</option>`).join('');
  const imgBtn = (k, label) => o[k] ? `<button type="button" class="qe-x" data-act="qeImgClear" data-id="${k}">Remove ${label}</button>` : '';
  panel.innerHTML = `<div class="qe-tabs"><button type="button" class="qe-tab ${q ? 'on' : ''}" data-act="qeTab" data-id="quotation" ${!qe.isNew && !q ? 'disabled' : ''}>Quotation</button><button type="button" class="qe-tab ${q ? '' : 'on'}" data-act="qeTab" data-id="invoice" ${!qe.isNew && q ? 'disabled' : ''}>Invoice</button></div>
<fieldset class="qe-fs"><legend>Your company</legend>${qeF('Company name', 'companyName')}${qeF('Address', 'companyAddress', { area: 1 })}
  <div class="qe-row2">${qeF('Phone', 'companyPhone')}${qeF('Email', 'companyEmail')}</div>
  ${qeF('Header tagline', 'companyTagline', { area: 1 })}${qeF('Header subtitle', 'companySub')}${qeF('Footer text (right)', 'companyFootTag', { area: 1 })}${qeF('Signatory name', 'signName')}
  <div class="qe-row3 eq" style="margin-top:8px"><label class="qe-l">Logo<input type="file" accept="image/png,image/jpeg,image/webp" data-qimg="docLogo"></label><label class="qe-l">Header image<input type="file" accept="image/png,image/jpeg,image/webp" data-qimg="docBulb"></label><label class="qe-l">Signature<input type="file" accept="image/png,image/jpeg,image/webp" data-qimg="docSign"></label></div>
  <div class="qe-row2">${qeF('Logo left position (px)', 'logoX', { type: 'number' })}${qeF('Logo top position (px)', 'logoY', { type: 'number' })}</div>
  <div class="qe-row2">${qeF('Logo width (px)', 'logoW', { type: 'number' })}${qeF('Logo height (px)', 'logoH', { type: 'number' })}</div>
  <div class="qe-imgs">${imgBtn('docLogo', 'logo')}${imgBtn('docBulb', 'header image')}${imgBtn('docSign', 'signature')}</div>
  <p class="qe-note">Logo position and size are saved with this document. Images are reused on every document. With no logo chosen, the logo from Settings is used. Position and size are measured in A4 preview pixels.</p></fieldset>
<fieldset class="qe-fs"><legend>Customer</legend><label class="qe-l">Saved customer<select data-in="qeCust" data-commit="change"><option value="">Walk-in / type below</option>${custOpts}</select></label>${qeF('Bill to name', 'billName')}${qeF('Address', 'billAddress', { area: 1 })}${qeF('Phone', 'billPhone')}</fieldset>
<fieldset class="qe-fs"><legend>${q ? 'Quotation' : 'Invoice'} details</legend>
  <div class="qe-row2">${qeF('Date', 'date', { type: 'date' })}${qeF(q ? 'Quote #' : 'Invoice #', 'no')}</div>
  <div class="qe-row2">${q ? qeF('Valid until', 'validUntil', { type: 'date' }) : qeF('PO number', 'poNumber')}${qeF('Label of this field', 'm2Label')}</div></fieldset>
<fieldset class="qe-fs"><legend>Items</legend><div id="qeItems">${qeItemsHTML()}</div>
  <div class="qe-actions-row"><button type="button" class="btn" data-act="qeAddItem">+ Add item</button></div>
  <div class="qe-addprod"><select id="qeProd"><option value="">Add from products…</option>${prodOpts}</select><button type="button" class="btn" data-act="qeAddProduct">Add product</button></div></fieldset>
<fieldset class="qe-fs"><legend>Terms &amp; conditions (one per line)</legend>${qeF('', 'terms', { area: 1, rows: 5 })}</fieldset>
<fieldset class="qe-fs"><legend>Bank details</legend><label class="qe-l qe-ck"><input type="checkbox" data-in="qe" data-k="bankOn" ${d.bankOn ? 'checked' : ''}> Show bank details</label>${qeF('Account number', 'accNo')}${qeF('Account name', 'accName')}<div class="qe-row2">${qeF('Bank', 'bank')}${qeF('Branch', 'branch')}</div></fieldset>
<div class="qe-actions"><button type="button" class="btn btn-p" data-act="qePdf">Print / save PDF</button><button type="button" class="btn" data-act="qePrint">Print</button><button type="button" class="btn" data-act="qeReset">Reset</button></div>`;
  panel.scrollTop = st;
}
function qeRender() {
  const sc = $('#qeScaler'); if (!sc || !qe) return;
  sc.innerHTML = qdPreviewHTML(qe.d);
  qeFit();
  const w = $('#qeWarn'); if (w) w.hidden = !qdOverflow(sc);
}
I.qe = (v, el) => { if (!qe) return; qe.d[el.dataset.k] = v; qe.dirty = true; qeRender(); };
I.qei = (v, el) => { if (!qe) return; const it = qe.d.items[+el.dataset.n], f = el.dataset.f; if (!it) return; it[f] = f === 'name' ? v : num(v); qe.dirty = true; qeRender(); };
I.qeCust = v => {
  if (!qe) return; const c = cust(v); qe.d.customerId = v; qe.dirty = true;
  qe.d.items.forEach(item => {
    const p = item.pid && prod(item.pid);
    if (p) { item.regularPrice = num(p.price); item.price = qdCustomerPrice(p, c); }
  });
  if (c) { Object.assign(qe.d, { billName: c.name || '', billPhone: c.phone || '', billAddress: c.address || '' }); ['billName', 'billPhone', 'billAddress'].forEach(k => { const e = document.querySelector(`#qePanel [data-k="${k}"]`); if (e) e.value = qe.d[k]; }); }
  qeForm(); qeRender();
};
document.addEventListener('change', async e => {                 // company images (logo / header image / signature)
  const k = e.target?.dataset?.qimg, f = e.target?.files?.[0]; if (!k || !f) return;
  try { S()[k] = await browserLogoData(f); save(); qeForm(); qeRender(); toast('Image saved'); }
  catch (err) { toast(err.message || 'Could not load the image', 'err'); }
  e.target.value = '';
});
A.qeImgClear = id => { if (!['docLogo', 'docBulb', 'docSign'].includes(id)) return; S()[id] = ''; save(); qeForm(); qeRender(); };
A.qeTab = type => {
  if (!qe || !qe.isNew || type === qe.d.type || !['quotation', 'invoice'].includes(type)) return;
  const old = qe.d; qe.drafts[old.type] = old;
  const nd = qe.drafts[type] || qdBlank(type); QE_COMPANY.forEach(k => nd[k] = old[k]);   // company details are shared by both tabs
  qe.d = nd; qeMount();
};
A.qeAddItem = () => { qe.d.items.push(qdItem()); qe.dirty = true; $('#qeItems').innerHTML = qeItemsHTML(); qeRender(); const t = document.querySelectorAll('#qeItems textarea'); t[t.length - 1]?.focus(); };
A.qeAddProduct = () => {
  const sel = $('#qeProd'), p = prod(sel?.value); if (!p) return toast('Choose a product first', 'err');
  const customerSelect = $('#qePanel [data-in="qeCust"]');
  const customerId = customerSelect ? customerSelect.value : qe.d.customerId;
  qe.d.customerId = customerId;
  qe.d.items.push(qdItem(p, cust(customerId))); qe.dirty = true; sel.value = ''; $('#qeItems').innerHTML = qeItemsHTML(); qeRender();
};
A.qeDel = n => { qe.d.items.splice(+n, 1); qe.dirty = true; $('#qeItems').innerHTML = qeItemsHTML(); qeRender(); };
A.qePrint = () => qdPrint(qe.d);
A.qePdf = (id, el) => qdPdfBtn(el, qe.d);
A.qeReset = async () => {
  if (!(await confirmDlg(qe.rec ? 'Discard your changes and reload the saved document?' : 'Clear this document and start again?', 'Reset'))) return;
  qe.d = qe.rec ? qdFromRecord(qe.rec) : qdBlank(qe.d.type); qe.drafts = {}; qe.dirty = false; qeMount();
};
A.qeBack = async () => {
  if (qe?.dirty && !(await confirmDlg('Leave without saving your changes to this document?', 'Leave'))) return;
  qe = null; P.quotations();
};
A.qeSave = () => {
  if (!qe) return;
  const d = qe.d, ex = qe.rec, inv = d.type === 'invoice', no = String(d.no || '').trim();
  if (!no) return toast('Enter the document number', 'err');
  if (!d.date) return toast('Choose the document date', 'err');
  if (!d.items.length) return toast('Add at least one item', 'err');
  const items = d.items.map(i => ({ pid: i.pid || '', name: String(i.name || '').trim(), sku: String(i.sku || '').trim(), unit: measureUnit({ unit: i.unit || 'each' }), qty: num(i.qty), regularPrice: r2(i.regularPrice ?? i.price), price: r2(i.price) }));
  if (items.some(i => !i.name || i.qty <= 0 || i.price < 0 || i.regularPrice < 0)) return toast('Check item descriptions, quantities and prices', 'err');
  if (db.quotations.some(x => x.no === no && x.id !== (ex?.id || ''))) return toast('Document number already exists', 'err');
  const c = cust(d.customerId);
  const row = {
    ...(ex || {}), id: ex?.id || uid(), type: inv ? 'invoice' : 'quotation', no, date: d.date, validUntil: d.validUntil || '', poNumber: d.poNumber || '',
    dateLabel: d.dateLabel, m2Label: d.m2Label, numLabel: d.numLabel,
    customerId: d.customerId || '', customerName: String(d.billName || '').trim() || c?.name || '', billName: String(d.billName || '').trim(), billPhone: String(d.billPhone || '').trim(), billAddress: String(d.billAddress || '').trim(),
    companyName: String(d.companyName || '').trim(), companyTagline: String(d.companyTagline || '').trim(), companyAddress: String(d.companyAddress || '').trim(), companyPhone: String(d.companyPhone || '').trim(), companyEmail: String(d.companyEmail || '').trim(),
    companySub: String(d.companySub || '').trim(), companyFootTag: String(d.companyFootTag || '').trim(), signName: String(d.signName || '').trim(), templateId: d.templateId || 'legacy-current',
    logoX: ivClamp(d.logoX ?? 22, 0, 794), logoY: ivClamp(d.logoY ?? 14, 0, 173), logoW: ivClamp(d.logoW ?? 246, 20, 794), logoH: ivClamp(d.logoH ?? 123, 20, 173),
    terms: d.terms || '', bankOn: !!d.bankOn, accNo: d.accNo || '', accName: d.accName || '', bank: d.bank || '', branch: d.branch || '',
    items, status: ex?.status || 'draft', createdAt: ex?.createdAt || nowISO(), updatedAt: nowISO(), user: ex?.user || me.name
  };
  if (!ex && no === qdPeekNo(row.type)) db.counters.quote++;       // use up the suggested number
  if (ex) Object.assign(ex, row); else db.quotations.push(row);
  const o = S(); o.docSub = row.companySub; o.docFootTag = row.companyFootTag; o.docSignName = row.signName;   // remembered for the next document
  log(inv ? 'invoice document' : 'quotation', `${row.no} ${money(quoteTotal(row))}`); save();
  qe.rec = ex || row; qe.isNew = false; qe.drafts = {}; qe.dirty = false; qe.d = qdFromRecord(qe.rec);
  qeMount(); toast(inv ? 'Invoice document saved' : 'Quotation saved');
};

A.convertQuote = async id => { const q = db.quotations.find(x => x.id === id); if (!q || q.status === 'converted' || q.type === 'invoice') return; if (!(await confirmDlg(`Convert ${q.no} to a sale? Stock and payment will be handled in Point of Sale.`, 'Continue'))) return; if (cart.length) return toast('Finish or hold the current bill before loading a quotation', 'err'); const missing = q.items.filter(i => i.pid && !prod(i.pid)); if (missing.length) return toast('A quoted product is no longer in the product list', 'err'); for (const i of q.items) { if (!i.pid) return toast('Custom quotation items cannot be converted to a stock sale. Replace them with products first.', 'err'); const p = prod(i.pid); if (p.tracked || num(i.qty) > p.stock) return toast(`${p.name} is tracked by serial number or has insufficient stock`, 'err'); } cart = q.items.map(i => { const p = prod(i.pid), regular = num(p.price), quoted = num(i.price); return { pid:i.pid, name:p.name, qty:num(i.qty), price:regular, disc:r2(Math.max(regular - quoted, 0) * num(i.qty)), cost:averageCostOf(p) || 0, dev:null, imei:'', warrantyM:p.warranty || 0 }; }); ps.cust = q.customerId || ''; ps.customerReady = !!cust(ps.cust); ps.customerPhone = cust(ps.cust)?.phone || ''; ps.dVal = 0; q.status = 'accepted'; q.acceptedAt = nowISO(); save(); nav('pos'); toast('Quote loaded into Point of Sale. Review tax and complete payment to create the sale.'); };
/* ================= INVOICE: ONE BUSINESS INVOICE DESIGN + PRINTER & PAGE SETUP =================
   The "Business invoice" is the same A4 design that the Quotations section uses for its Invoice tab.
   It is edited on this page and saved once in settings.invoiceDesign (additive setting, read defensively).
   Every sale invoice, reprint and the Quotations → Invoice tab start from that one saved design.
   Older data: if settings.invoiceDesign does not exist yet, the template the shop had already selected
   (settings.invoiceDocumentTemplates / invoiceDocumentTemplateId) is used. The older fields are left untouched.

   Printing: the app uses the operating-system print dialog, so any installed printer works (with no printer a PDF is
   saved). The page setup below (paper, margins, scale, offsets, feed, text size) is applied to BOTH invoice types:
   - Business invoice (A4 design): scaled to fit the printable area of the chosen paper, or a manual scale.
   - Thermal receipt: fluid "Auto" width for any roll, fixed 58/80 mm, custom width, or an A4/Letter sheet. */
const IV_FIELDS = [...QE_COMPANY, 'dateLabel', 'm2Label', 'numLabel', 'terms', 'bankOn', 'accNo', 'accName', 'bank', 'branch', 'logoX', 'logoY', 'logoW', 'logoH', 'templateId'];
const IV_IMAGES = ['docLogo', 'docBulb', 'docSign'];
const IV_PAPERS = { A4: [210, 297], A5: [148, 210], Letter: [215.9, 279.4], Legal: [215.9, 355.6] };
const IV_SHEET_CSS = '.iv-sheet{position:relative;overflow:hidden;background:#fff;box-sizing:border-box}.iv-fit{position:absolute;width:794px;height:1122px;transform-origin:0 0}';
const IV_MULTI_PAGE_CSS = `.qd.qd-multipage{height:auto;min-height:0;overflow:visible;position:relative;zoom:var(--iv-zoom,1);left:var(--iv-offset-x,0);top:var(--iv-offset-y,0)}
.qd-multipage .qd-it thead{display:table-header-group}
.qd-multipage .qd-it tr{break-inside:avoid;page-break-inside:avoid}
.qd-multipage .qd-bottom{break-inside:avoid;page-break-inside:avoid}
.qd-multipage .qd-sig,.qd-multipage .qd-csig{position:static;display:inline-block;vertical-align:top;margin:28px 0 0 36px}
.qd-multipage .qd-ty{position:static;width:250px;margin:18px 30px 18px auto}
.qd-multipage .qd-ft{position:static;margin-top:14px;break-inside:avoid;page-break-inside:avoid}`;
const IV_PREVIEW_CSS = `.iv-preview-scroll{display:flex;justify-content:center;align-items:flex-start;width:100%;height:100%;min-height:0;overflow:auto;overscroll-behavior:contain;background:#edf0f5;border-radius:8px;padding:12px}
.iv-preview-fit{position:relative;flex:0 0 auto}
.iv-preview-scale{position:absolute;left:50%;top:0;width:794px;transform:translateX(-50%) scale(var(--iv-preview-scale,.65));transform-origin:top center}
.qd.qd-multipage.iv-preview-document{min-height:1122px;box-shadow:0 3px 14px #10182824}`;
const ivClamp = (v, lo, hi) => Math.min(hi, Math.max(lo, num(v)));
const ivIsBiz = () => S().invoiceStyle !== 'receipt';
let iv = null;                         // open design editor: { d: working copy, dirty }
let ivSig = '';                        // settings that change which fields the page shows

function ivSource() {                  // saved design, or the template an older version had selected, or null
  const o = S();
  if (o.invoiceDesign && typeof o.invoiceDesign === 'object') return o.invoiceDesign;
  return (o.invoiceDocumentTemplates || []).find(t => t && t.id && t.id === o.invoiceDocumentTemplateId) || null;
}
function ivApply(d) {                  // lays the saved design over a blank invoice document
  const src = ivSource();
  if (src) IV_FIELDS.forEach(k => { if (src[k] !== undefined && src[k] !== null) d[k] = src[k]; });
  return d;
}
const invoiceDesign = () => qdBlank('invoice');

/* Business invoice as shown on screen (sales window, reprint preview). It carries its own CSS. */
function businessInvoiceHTML(s) {
  const doc = invoiceFromDocumentTemplate(s, invoiceDesign()).replace('<div class="qd"', '<div class="qd qd-multipage iv-preview-document"');
  return `<style>${qdFontCss()}${QD_CSS}${IV_CATALOG_CSS}${IV_MULTI_PAGE_CSS}${IV_PREVIEW_CSS}</style><div class="iv-preview-scroll"><div class="iv-preview-fit"><div class="iv-preview-scale">${doc}</div></div></div>`;
}

function ivFitSalePreview(overlay) {
  const viewport = overlay?.querySelector('.iv-preview-scroll'), fit = viewport?.querySelector('.iv-preview-fit'), page = fit?.querySelector('.qd');
  const scaled = fit?.querySelector('.iv-preview-scale');
  if (!viewport || !fit || !page || !scaled) return;
  const modalBox = overlay.querySelector('.modal'), body = overlay.querySelector('.mb'), footer = overlay.querySelector('.mf');
  if (modalBox) { modalBox.style.display = 'flex'; modalBox.style.flexDirection = 'column'; modalBox.style.overflow = 'hidden'; }
  if (body) { body.style.display = 'flex'; body.style.flexDirection = 'column'; body.style.flex = '1 1 auto'; body.style.minHeight = '0'; body.style.overflow = 'hidden'; }
  if (footer) { footer.style.flex = '0 0 auto'; footer.style.position = 'sticky'; footer.style.bottom = '0'; }
  const resize = () => {
    const widthScale = (viewport.clientWidth - 24) / 794;
    const heightScale = (viewport.clientHeight - 24) / 1122;
    const scale = Math.max(0.25, Math.min(1, widthScale, heightScale));
    scaled.style.setProperty('--iv-preview-scale', scale.toFixed(3));
    fit.style.width = `${794 * scale}px`;
    fit.style.height = `${Math.max(1122, page.scrollHeight) * scale}px`;
  };
  resize();
  if (typeof ResizeObserver === 'function') new ResizeObserver(resize).observe(viewport);
  else window.addEventListener('resize', resize);
}

/* ---- printer & page setup: business invoice ---- */
function bizPrintCfg() {
  const o = S(), std = IV_PAPERS[o.invoicePaper] || null;
  const W = std ? std[0] : ivClamp(o.invoicePaperW || 210, 50, 1000), H = std ? std[1] : ivClamp(o.invoicePaperH || 297, 50, 1500);
  const mt = ivClamp(o.invoiceMarginT, 0, 60), mr = ivClamp(o.invoiceMarginR, 0, 60), mb = ivClamp(o.invoiceMarginB, 0, 60), ml = ivClamp(o.invoiceMarginL, 0, 60);
  const pw = Math.max(50, (W - ml - mr) * 96 / 25.4), ph = Math.max(50, (H - mt - mb) * 96 / 25.4);
  let k = o.invoiceFit === 'manual' ? ivClamp(o.invoiceScale || 100, 20, 200) / 100 : Math.min(1.5, pw / 794, ph / 1122);
  if (Math.abs(k - 1) < 0.005) k = 1;           // A4 on A4: exactly 100%, no rounding blur
  return { W, H, mt, mr, mb, ml, pw, ph, k: +k.toFixed(4), ox: num(o.invoiceOffsetX), oy: num(o.invoiceOffsetY), std: std ? o.invoicePaper : '' };
}
function bizSheetHTML(inner, preview) {      // the A4 design placed on the chosen paper (same markup for preview and print)
  const c = bizPrintCfg(), left = `calc(${(c.ml + c.ox).toFixed(2)}mm + ${((c.pw - 794 * c.k) / 2).toFixed(2)}px)`;
  return `<div class="iv-sheet" style="width:${c.W}mm;height:${preview ? c.H : (c.H - 0.4).toFixed(1)}mm${preview ? ';box-shadow:0 6px 30px rgba(10,40,100,.25)' : ''}"><div class="iv-fit" style="left:${left};top:${(c.mt + c.oy).toFixed(2)}mm;transform:scale(${c.k})">${inner}</div></div>`;
}
function printBizDoc(inner, title, multiPage = false) {
  const c = bizPrintCfg();
  if (multiPage) {
    const doc = inner.replace('<div class="qd"', '<div class="qd qd-multipage"');
    const css = qdFontCss() + QD_CSS + IV_CATALOG_CSS + IV_MULTI_PAGE_CSS +
      `@page{size:${c.W}mm ${c.H}mm;margin:${c.mt}mm ${c.mr}mm ${c.mb}mm ${c.ml}mm}` +
      `html,body{margin:0;padding:0;background:#fff;overflow:visible}` +
      `.qd-multipage{--iv-zoom:${c.k};--iv-offset-x:${c.ox}px;--iv-offset-y:${c.oy}px}`;
    return printHTML(doc, css, title || 'Invoice',
      c.std ? { paperSize: c.std } : { pageSizeMm: { width: c.W, height: c.H } });
  }
  return printHTML(bizSheetHTML(inner, false), qdFontCss() + QD_CSS + IV_CATALOG_CSS + IV_SHEET_CSS + `@page{size:${c.W}mm ${c.H}mm;margin:0}html,body{margin:0;padding:0;background:#fff;overflow:hidden}`, title || 'Invoice',
    c.std ? { paperSize: c.std } : { pageSizeMm: { width: c.W, height: c.H } });
}
/* Sale invoice / receipt print. Used by Sales & Returns and the sale-complete window. */
function printSaleDoc(s) {
  if (ivIsBiz()) return printBizDoc(invoiceFromDocumentTemplate(s, invoiceDesign()), s.no, true);
  const w = S().receiptSize;
  printHTML(receipt(s), '', s.no, w === 'A4' || w === 'Letter' ? { paperSize: w } : {});   // roll widths follow the printer; sheets pass the paper size
}

const ivSample = () => ({
  no: 'INV-000123', at: nowISO(), day: ymd(), status: 'done', customerId: '', user: me?.name || 'Cashier',
  items: [{ name: 'Sample product A', qty: 2, price: 1250, disc: 0, imei: '' }, { name: 'Sample product B', qty: 1, price: 4500, disc: 250, imei: '' }],
  itemsGross: 7000, lineDisc: 250, billDisc: 0, tax: 540, chargeLines: [{ name: 'VAT (8%)', amount: 540 }], total: 7290, paid: 5000, pays: [{ method: 'Cash', amount: 5000 }], change: 0
});
function ivStore(d) {                  // saves the working design as THE business invoice template
  const row = {}; IV_FIELDS.forEach(k => { row[k] = d[k]; });
  row.savedAt = nowISO(); row.savedBy = me?.name || '';
  const o = S(); o.invoiceDesign = row;
  o.docSub = row.companySub || ''; o.docFootTag = row.companyFootTag || ''; o.docSignName = row.signName || '';   // same memory the Quotations editor uses
  log('invoice template', 'saved'); return flush();
}

/* ---- the page ---- */
const ivSigNow = () => [S().invoiceStyle, S().invoicePaper, S().invoiceFit, S().receiptSize].join('|');
const ivSet = (key, label, step = 'any') => `<label class="qe-l">${label}<input type="number" step="${step}" data-in="set" data-n="${key}" value="${esc(S()[key] ?? '')}"></label>`;
const ivSel = (key, label, opts, cur) => `<label class="qe-l">${label}<select data-in="set" data-n="${key}">${opts.map(([v, t]) => `<option value="${v}" ${String(cur) === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`;
const ivTypeSel = () => ivSel('invoiceStyle', 'Invoice type', [['a4', 'Business invoice (A4)'], ['receipt', 'Compact thermal receipt']], ivIsBiz() ? 'a4' : 'receipt');

function ivBizSetupHTML() {
  const o = S(), cur = IV_PAPERS[o.invoicePaper] ? o.invoicePaper : (o.invoicePaper === 'custom' ? 'custom' : 'A4');
  return `<fieldset class="qe-fs"><legend>Printer &amp; page setup</legend>
  ${ivSel('invoicePaper', 'Paper size', [['A4', 'A4 (210 × 297 mm)'], ['A5', 'A5 (148 × 210 mm)'], ['Letter', 'Letter (8.5 × 11 in)'], ['Legal', 'Legal (8.5 × 14 in)'], ['custom', 'Custom size']], cur)}
  ${cur === 'custom' ? `<div class="qe-row2">${ivSet('invoicePaperW', 'Paper width (mm)')}${ivSet('invoicePaperH', 'Paper height (mm)')}</div>` : ''}
  <div class="qe-row2">${ivSet('invoiceMarginT', 'Margin top (mm)')}${ivSet('invoiceMarginB', 'Margin bottom (mm)')}</div>
  <div class="qe-row2">${ivSet('invoiceMarginL', 'Margin left (mm)')}${ivSet('invoiceMarginR', 'Margin right (mm)')}</div>
  ${ivSel('invoiceFit', 'Size on paper', [['auto', 'Auto-fit to the printable area (recommended)'], ['manual', 'Manual scale']], o.invoiceFit === 'manual' ? 'manual' : 'auto')}
  ${o.invoiceFit === 'manual' ? ivSet('invoiceScale', 'Scale (%)') : ''}
  <div class="qe-row2">${ivSet('invoiceOffsetX', 'Shift right (mm)')}${ivSet('invoiceOffsetY', 'Shift down (mm)')}</div>
  <p class="qe-note">Choose the printer in the print dialog. Pick the paper size that is loaded in it; the invoice is scaled to fit. Use margins and shifts to correct printers that cut off or move the edges (negative shifts move left / up). Press Test print to check.</p>
  <button type="button" class="btn" data-act="ivTestPrint" style="margin-top:8px">Test print</button></fieldset>`;
}
function ivReceiptSetupHTML() {
  const o = S(), size = o.receiptSize || '80';
  return `${ivSel('receiptSize', 'Paper / roll width', [['auto', 'Auto (fits any printer paper)'], ['80', '80 mm thermal'], ['58', '58 mm thermal'], ['custom', 'Custom roll width'], ['A4', 'A4 sheet'], ['Letter', 'Letter sheet']], size)}
  ${size === 'custom' ? ivSet('receiptCustomW', 'Roll width (mm)') : ''}
  <div class="qe-row2">${ivSet('receiptPadding', 'Padding / page margin (mm)')}${ivSet('receiptFontPct', 'Text size (%)')}</div>
  <div class="qe-row2">${ivSet('receiptOffsetX', 'Shift right (mm)')}${ivSet('receiptOffsetY', 'Shift down (mm)')}</div>
  <div class="qe-row2">${ivSet('receiptFeedTop', 'Extra space at top (mm)')}${ivSet('receiptFeedBottom', 'Extra space at bottom (mm)')}</div>
  <label class="qe-l qe-ck" style="margin-top:8px"><input type="checkbox" data-in="set" data-n="receiptAutoAlign" ${o.receiptAutoAlign !== false ? 'checked' : ''}> Auto-center on the paper</label>
  <p class="qe-note">“Auto” makes the receipt use the full width of whatever paper the selected printer has, so it works with 58 mm, 80 mm and other rolls. Choose the printer in the print dialog. Use the shifts to correct printers that cut off the edges, and extra space for tear-off room.</p>
  <button type="button" class="btn" data-act="ivTestPrint" style="margin-top:8px">Test print</button>`;
}

P.invoice = () => {
  qdEnsureStyle();
  if (!iv || !iv.dirty) iv = { d: qdBlank('invoice'), dirty: false };      // an unsaved draft is kept until saved or reset
  ivMount();
};
function ivMount() {
  ivSig = ivSigNow();
  if (!ivIsBiz()) {
    view(`${hdr('Invoice template')}<div class="grid2"><div class="card"><h3>Invoice type</h3>${ivTypeSel()}<h3 style="margin-top:14px">Printer &amp; page setup</h3>${ivReceiptSetupHTML()}</div><div class="card"><h3>Receipt preview</h3><p class="mut sm">Sample sale. The preview follows the paper width and text size above.</p><div style="overflow:auto"><div id="rcPrev"></div></div></div></div>`);
    return ivReceiptPreview();
  }
  view(`${hdr('Invoice template', `<button class="btn" data-act="ivBrowseTemplates">Browse ${IV_TEMPLATES.length} designs</button><button class="btn" data-act="ivDefault">Reset to default</button><button class="btn btn-p" data-act="ivSave">Save template</button>`)}
<div class="qe"><aside class="qe-panel" id="ivPanel"></aside><div class="qe-right"><div class="qe-warn" id="ivWarn" hidden>⚠ The content is longer than one A4 page. Shorten the terms or other text: anything below the page edge is cut off when printing.</div><main class="qe-stage" id="ivStage"><div class="qe-scaler" id="ivScaler"></div></main></div></div>`);
  ivForm(); ivRender();
}
function ivReceiptPreview() {
  const el = $('#rcPrev'); if (!el) return;
  const o = S(), size = o.receiptSize || '80', mm = size === 'auto' ? 80 : size === '58' ? 58 : size === '80' ? 80 : size === 'custom' ? ivClamp(o.receiptCustomW || 80, 30, 300) : size === 'A4' ? 210 : 215.9;
  el.style.cssText = `width:${Math.round(mm * 3.78)}px;max-width:100%;margin:8px auto;background:#fff;color:#000;border:1px solid var(--bd);box-shadow:0 4px 18px rgba(0,0,0,.15);padding:0 ${Math.round(num(o.receiptPadding || 0) * 3.78)}px`;
  el.innerHTML = receipt(ivSample());
}
const ivF = (label, key, o = {}) => {
  const v = iv.d[key] ?? '';
  return `<label class="qe-l">${label}${o.area ? `<textarea data-in="iv" data-k="${key}" rows="${o.rows || 2}">${esc(v)}</textarea>` : `<input data-in="iv" data-k="${key}" type="${o.type || 'text'}" value="${esc(v)}">`}</label>`;
};
function ivForm() {
  const panel = $('#ivPanel'); if (!panel || !iv) return;
  const st = panel.scrollTop, d = iv.d, o = S();
  const imgBtn = (k, label) => o[k] ? `<button type="button" class="qe-x" data-act="ivImgClear" data-id="${k}">Remove ${label}</button>` : '';
  const selectedTemplate = ivTemplate(d.templateId) || IV_LEGACY_TEMPLATE;
  panel.innerHTML = `<fieldset class="qe-fs"><legend>Invoice type</legend>${ivTypeSel()}
  <p class="qe-note">The selected A4 design is shared by new sale invoices, reprints, invoice documents and quotations. Current design: <b>${esc(selectedTemplate.name)}</b>. Choose from ${IV_TEMPLATES.length} built-in designs, then save to make the choice active.</p><button type="button" class="btn" data-act="ivBrowseTemplates">Browse designs</button></fieldset>
<fieldset class="qe-fs"><legend>Your company</legend>${ivF('Company name', 'companyName')}${ivF('Address', 'companyAddress', { area: 1 })}
  <div class="qe-row2">${ivF('Phone', 'companyPhone')}${ivF('Email', 'companyEmail')}</div>
  <label class="qe-l">Additional phone (optional)<input type="tel" data-in="set" data-n="phone2" value="${esc(o.phone2 || '')}"></label>
  <p class="qe-note">This additional business number appears beside the main number on invoices and receipts.</p>
  ${ivF('Header tagline', 'companyTagline', { area: 1 })}${ivF('Header subtitle', 'companySub')}${ivF('Footer text (right)', 'companyFootTag', { area: 1 })}${ivF('Signatory name', 'signName')}
  <div class="qe-row3 eq" style="margin-top:8px"><label class="qe-l">Logo<input type="file" accept="image/png,image/jpeg,image/webp" data-iimg="docLogo"></label><label class="qe-l">Header image<input type="file" accept="image/png,image/jpeg,image/webp" data-iimg="docBulb"></label><label class="qe-l">Signature<input type="file" accept="image/png,image/jpeg,image/webp" data-iimg="docSign"></label></div>
  <div class="qe-row2">${ivF('Logo position from left (px)', 'logoX', { type: 'number' })}${ivF('Logo position from top (px)', 'logoY', { type: 'number' })}</div>
  <div class="qe-row2">${ivF('Logo width (px)', 'logoW', { type: 'number' })}${ivF('Logo height (px)', 'logoH', { type: 'number' })}</div>
  <div class="qe-imgs">${imgBtn('docLogo', 'logo')}${imgBtn('docBulb', 'header image')}${imgBtn('docSign', 'signature')}</div>
  <p class="qe-note">Images are saved once and reused on every document. With no logo chosen, the logo from Settings is used.</p></fieldset>
<fieldset class="qe-fs"><legend>Field labels</legend><div class="qe-row3 eq">${ivF('Date', 'dateLabel')}${ivF('PO / reference', 'm2Label')}${ivF('Number', 'numLabel')}</div></fieldset>
<fieldset class="qe-fs"><legend>Terms &amp; conditions (one per line)</legend>${ivF('', 'terms', { area: 1, rows: 5 })}<p class="qe-note">Subtotal, discount, tax, total, paid and balance are shown in the totals box on sale invoices.</p></fieldset>
<fieldset class="qe-fs"><legend>Bank details</legend><label class="qe-l qe-ck"><input type="checkbox" data-in="iv" data-k="bankOn" ${d.bankOn ? 'checked' : ''}> Show bank details</label>${ivF('Account number', 'accNo')}${ivF('Account name', 'accName')}<div class="qe-row2">${ivF('Bank', 'bank')}${ivF('Branch', 'branch')}</div></fieldset>
${ivBizSetupHTML()}
<div class="qe-actions"><button type="button" class="btn btn-p" data-act="ivSave">Save template</button><button type="button" class="btn" data-act="ivReset">Discard changes</button></div>`;
  panel.scrollTop = st;
}

function ivTemplateCard(t, selectedId) {
  const color = t.color || (/^#[0-9a-f]{6}$/i.test(S().accent || '') ? S().accent : '#f97316');
  const dark = `color-mix(in srgb, ${color} 68%, #000)`;
  const header = t.id === IV_LEGACY_TEMPLATE.id ? 8 : Number.isInteger(t.header) ? t.header : 0;
  const info = Number.isInteger(t.info) ? t.info : 0;
  const table = Number.isInteger(t.table) ? t.table : 0, total = Number.isInteger(t.total) ? t.total : 0;
  const selected = selectedId === t.id;
  return `<article class="iv-tpl-option" data-search="${esc((t.name + ' ' + t.description + ' ' + (t.paletteName || '')).toLowerCase())}" style="border:1px solid ${selected ? color : 'var(--bd)'};border-radius:9px;background:var(--card);padding:9px;min-width:0">
    <div style="height:104px;background:#f2f4f7;border-radius:6px;display:grid;place-items:center;overflow:hidden"><div class="iv-mini" data-head="${header}" data-info="${info}" data-table="${table}" data-total="${total}" style="--mini-accent:${color};--mini-dark:${dark}">
      <div class="iv-mini-head"><i class="iv-mini-logo"></i><i class="iv-mini-title"></i></div>
      <div class="iv-mini-info"><i></i><i></i><i></i></div>
      <div class="iv-mini-table"><i></i><i></i><i></i><i></i><i></i><i></i></div>
      <div class="iv-mini-bottom"><i></i><i></i></div>
    </div></div>
    <b style="display:block;margin-top:7px;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(t.name)}</b>
    <small class="mut" style="display:block;min-height:43px;font-size:10px;line-height:1.3;margin-top:3px">${esc(t.description)}${t.paletteName ? `<br>Accent: ${esc(t.paletteName)}` : ''}</small>
    <button type="button" class="btn ${selected ? 'btn-p' : 'btn-s'}" data-act="ivChooseTemplate" data-id="${esc(t.id)}" aria-pressed="${selected}" style="width:100%;margin-top:6px">${selected ? 'Selected' : 'Use design'}</button>
  </article>`;
}
A.ivBrowseTemplates = () => {
  if (!iv || !ivIsBiz()) return toast('Choose Business invoice to use the A4 design gallery.', 'err');
  const selectedId = iv.d.templateId || 'legacy-current';
  const cards = [ivTemplateCard(IV_LEGACY_TEMPLATE, selectedId), ...IV_TEMPLATES.map(t => ivTemplateCard(t, selectedId))].join('');
  const saved = ivTemplate(selectedId), archived = saved && !IV_TEMPLATES.some(t => t.id === selectedId);
  const savedNote = archived && selectedId !== IV_LEGACY_TEMPLATE.id ? `<p class="qe-note">Current saved design: <b>${esc(saved.name)}</b> from the previous gallery. It remains active unless you choose and save one of the new layouts.</p>` : '';
  const ov = modal('Choose an invoice and quotation design', `<p class="mut">${IV_TEMPLATES.length} individually named designs with different mastheads, information arrangements and item tables, plus your current business-color design. Choose one to load its live invoice preview, then save to use it for new sales invoices and quotations.</p>${savedNote}<input type="search" data-in="ivTplSearch" placeholder="Search by name, layout or accent color" style="width:100%;margin:0 0 10px"><div id="ivTemplateGrid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(145px,1fr));gap:9px;max-height:58vh;overflow:auto;padding:2px">${cards}</div><p id="ivTemplateEmpty" class="empty" hidden>No matching designs.</p>`, '<button class="btn" data-act="closeModal">Close</button>');
  ov.classList.add('invoice-template-picker');
};
I.ivTplSearch = (value, el) => {
  const ov = el.closest('.invoice-template-picker'); if (!ov) return;
  const q = String(value || '').trim().toLowerCase(); let visible = 0;
  ov.querySelectorAll('.iv-tpl-option').forEach(card => { const show = !q || card.dataset.search.includes(q); card.hidden = !show; if (show) visible++; });
  const empty = ov.querySelector('#ivTemplateEmpty'); if (empty) empty.hidden = visible !== 0;
};
A.ivChooseTemplate = (id, el) => {
  if (!iv) return;
  const choice = id === IV_LEGACY_TEMPLATE.id ? IV_LEGACY_TEMPLATE : ivTemplate(id);
  if (!choice) return toast('That design is unavailable. Reopen the template gallery.', 'err');
  el?.closest('.ov')?.remove();
  iv.d.templateId = choice.id; iv.dirty = true; ivForm(); ivRender();
  toast(`“${choice.name}” selected. Save template to use it for new sale invoices and quotations.`);
};
function ivRender() {
  const sc = $('#ivScaler'); if (!sc || !iv) return;
  sc.innerHTML = bizSheetHTML(invoiceFromDocumentTemplate(ivSample(), iv.d), true);
  ivFit();
  const w = $('#ivWarn'); if (w) w.hidden = !qdOverflow(sc);
}
function ivFit() {                     // scales the paper preview down to the width available
  const st = $('#ivStage'), sc = $('#ivScaler'); if (!st || !sc) return;
  const c = bizPrintCfg(), pxW = c.W * 96 / 25.4, pxH = c.H * 96 / 25.4, k = Math.min(1, Math.max(0.2, (st.clientWidth - 54) / pxW));
  sc.style.transform = `scale(${k})`; sc.style.width = Math.round(pxW) + 'px'; sc.style.height = Math.round(pxH * k) + 'px';
}
window.addEventListener('resize', ivFit);

I.iv = (v, el) => { if (!iv) return; const k = el.dataset.k; if (!IV_FIELDS.includes(k)) return; iv.d[k] = k === 'bankOn' ? !!v : v; iv.dirty = true; ivRender(); };
document.addEventListener('change', async e => {                 // company images (logo / header image / signature)
  const k = e.target?.dataset?.iimg, f = e.target?.files?.[0]; if (!k || !f || !iv || !IV_IMAGES.includes(k)) return;
  try { S()[k] = await browserLogoData(f); save(); ivForm(); ivRender(); toast('Image saved'); }
  catch (err) { toast(err.message || 'Could not load the image', 'err'); }
  e.target.value = '';
});
A.ivImgClear = id => { if (!iv || !IV_IMAGES.includes(id)) return; S()[id] = ''; save(); ivForm(); ivRender(); };
A.ivSave = async () => {
  if (!iv) return; const d = iv.d;
  if (!String(d.companyName || '').trim()) return toast('Enter the company name', 'err');
  ['companyName', 'companyAddress', 'companyPhone', 'companyEmail', 'companyTagline', 'companySub', 'companyFootTag', 'signName'].forEach(k => { d[k] = String(d[k] || '').trim(); });
  await ivStore(d); iv.dirty = false;
  toast('Invoice template saved. New sales invoices, reprints, invoice documents and quotations will use it.');
};
A.ivReset = async () => {
  if (!iv) return;
  if (iv.dirty && !(await confirmDlg('Discard your changes and reload the saved invoice template?', 'Discard'))) return;
  iv = { d: qdBlank('invoice'), dirty: false }; ivMount();
};
A.ivDefault = async () => {
  if (!iv || !(await confirmDlg('Fill the form with the default invoice design from your Settings? Nothing changes until you press Save template.', 'Reset'))) return;
  const o = S(), keepDesign = o.invoiceDesign, keepId = o.invoiceDocumentTemplateId;
  o.invoiceDesign = null; o.invoiceDocumentTemplateId = '';
  const d = qdBlank('invoice');
  o.invoiceDesign = keepDesign; o.invoiceDocumentTemplateId = keepId;
  iv = { d, dirty: true }; ivMount();
};
A.ivTestPrint = () => {                // prints the sample with the current page setup (business: the unsaved draft too)
  if (ivIsBiz() && iv) return printBizDoc(invoiceFromDocumentTemplate(ivSample(), iv.d), 'Test invoice');
  printSaleDoc(ivSample());
};
/* Called by the generic settings handler (I.set) while this page is open. */
function refreshInvoicePreview() {
  if (current !== 'invoice') return;
  if (ivSigNow() !== ivSig) return P.invoice();      // type, paper or fit changed: show the matching fields
  if (ivIsBiz()) { if (iv) ivRender(); } else ivReceiptPreview();
}
