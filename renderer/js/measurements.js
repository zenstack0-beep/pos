'use strict';

/* Canonical POS measurement units and safe conversions for stock and sales. */
const POS_MEASUREMENTS = (() => {
  const groups = [
    { name: 'Count', units: [
      { id: 'each', name: 'Each', symbol: 'ea', family: 'count', factor: 1, aliases: ['ea', 'pc', 'pcs', 'piece', 'pieces', 'unit', 'units'] },
      { id: 'pair', name: 'Pair', symbol: 'pair', family: 'count', factor: 2, aliases: ['pr', 'pairs'] },
      { id: 'dozen', name: 'Dozen', symbol: 'doz', family: 'count', factor: 12, aliases: ['doz', 'dz', 'dozens'] },
      { id: 'gross', name: 'Gross', symbol: 'gross', family: 'count', factor: 144, aliases: ['gr', 'grosses'] }
    ] },
    { name: 'Length', units: [
      { id: 'mm', name: 'Millimetre', symbol: 'mm', family: 'length', factor: 0.001, aliases: ['millimeter', 'millimeters', 'millimetre', 'millimetres'] },
      { id: 'cm', name: 'Centimetre', symbol: 'cm', family: 'length', factor: 0.01, aliases: ['centimeter', 'centimeters', 'centimetre', 'centimetres'] },
      { id: 'm', name: 'Metre', symbol: 'm', family: 'length', factor: 1, aliases: ['meter', 'meters', 'metre', 'metres'] },
      { id: 'km', name: 'Kilometre', symbol: 'km', family: 'length', factor: 1000, aliases: ['kilometer', 'kilometers', 'kilometre', 'kilometres'] },
      { id: 'in', name: 'Inch', symbol: 'in', family: 'length', factor: 0.0254, aliases: ['inch', 'inches'] },
      { id: 'ft', name: 'Foot', symbol: 'ft', family: 'length', factor: 0.3048, aliases: ['foot', 'feet'] },
      { id: 'yd', name: 'Yard', symbol: 'yd', family: 'length', factor: 0.9144, aliases: ['yard', 'yards'] },
      { id: 'mi', name: 'Mile', symbol: 'mi', family: 'length', factor: 1609.344, aliases: ['mile', 'miles'] }
    ] },
    { name: 'Mass', units: [
      { id: 'mg', name: 'Milligram', symbol: 'mg', family: 'mass', factor: 0.000001, aliases: ['milligram', 'milligrams'] },
      { id: 'g', name: 'Gram', symbol: 'g', family: 'mass', factor: 0.001, aliases: ['gram', 'grams'] },
      { id: 'kg', name: 'Kilogram', symbol: 'kg', family: 'mass', factor: 1, aliases: ['kilogram', 'kilograms'] },
      { id: 'oz', name: 'Ounce', symbol: 'oz', family: 'mass', factor: 0.028349523125, aliases: ['ounce', 'ounces'] },
      { id: 'lb', name: 'Pound', symbol: 'lb', family: 'mass', factor: 0.45359237, aliases: ['lbs', 'pound', 'pounds'] },
      { id: 'st', name: 'Stone', symbol: 'st', family: 'mass', factor: 6.35029318, aliases: ['stone', 'stones'] },
      { id: 't', name: 'Metric tonne', symbol: 't', family: 'mass', factor: 1000, aliases: ['tonne', 'tonnes', 'metric ton', 'metric tons'] },
      { id: 'ton_us', name: 'US short ton', symbol: 'ton (US)', family: 'mass', factor: 907.18474, aliases: ['short ton', 'short tons', 'us ton'] }
    ] },
    { name: 'Volume', units: [
      { id: 'mL', name: 'Millilitre', symbol: 'mL', family: 'volume', factor: 0.001, aliases: ['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'] },
      { id: 'cL', name: 'Centilitre', symbol: 'cL', family: 'volume', factor: 0.01, aliases: ['cl', 'centiliter', 'centiliters', 'centilitre', 'centilitres'] },
      { id: 'L', name: 'Litre', symbol: 'L', family: 'volume', factor: 1, aliases: ['l', 'liter', 'liters', 'litre', 'litres'] },
      { id: 'cm3', name: 'Cubic centimetre', symbol: 'cm³', family: 'volume', factor: 0.001, aliases: ['cm3', 'cc', 'cubic centimetre', 'cubic centimeter'] },
      { id: 'm3', name: 'Cubic metre', symbol: 'm³', family: 'volume', factor: 1000, aliases: ['m3', 'cubic metre', 'cubic meter'] },
      { id: 'fl_oz_us', name: 'US fluid ounce', symbol: 'fl oz (US)', family: 'volume', factor: 0.0295735295625, aliases: ['fl oz', 'us fl oz', 'fluid ounce', 'fluid ounces'] },
      { id: 'cup_us', name: 'US cup', symbol: 'cup (US)', family: 'volume', factor: 0.2365882365, aliases: ['cup', 'cups', 'us cup'] },
      { id: 'pt_us', name: 'US pint', symbol: 'pt (US)', family: 'volume', factor: 0.473176473, aliases: ['pt', 'pint', 'pints', 'us pint'] },
      { id: 'qt_us', name: 'US quart', symbol: 'qt (US)', family: 'volume', factor: 0.946352946, aliases: ['qt', 'quart', 'quarts', 'us quart'] },
      { id: 'gal_us', name: 'US gallon', symbol: 'gal (US)', family: 'volume', factor: 3.785411784, aliases: ['gal', 'gallon', 'gallons', 'us gallon'] },
      { id: 'fl_oz_uk', name: 'Imperial fluid ounce', symbol: 'fl oz (UK)', family: 'volume', factor: 0.0284130625, aliases: ['imperial fluid ounce', 'imperial fluid ounces', 'uk fl oz'] },
      { id: 'pt_uk', name: 'Imperial pint', symbol: 'pt (UK)', family: 'volume', factor: 0.56826125, aliases: ['imperial pint', 'imperial pints', 'uk pint'] },
      { id: 'qt_uk', name: 'Imperial quart', symbol: 'qt (UK)', family: 'volume', factor: 1.1365225, aliases: ['imperial quart', 'imperial quarts', 'uk quart'] },
      { id: 'gal_uk', name: 'Imperial gallon', symbol: 'gal (UK)', family: 'volume', factor: 4.54609, aliases: ['imperial gallon', 'imperial gallons', 'uk gallon'] }
    ] },
    { name: 'Area', units: [
      { id: 'mm2', name: 'Square millimetre', symbol: 'mm²', family: 'area', factor: 0.000001, aliases: ['mm2', 'square millimeter', 'square millimeters', 'square millimetre', 'square millimetres'] },
      { id: 'cm2', name: 'Square centimetre', symbol: 'cm²', family: 'area', factor: 0.0001, aliases: ['cm2', 'square centimeter', 'square centimeters', 'square centimetre', 'square centimetres'] },
      { id: 'm2', name: 'Square metre', symbol: 'm²', family: 'area', factor: 1, aliases: ['m2', 'square meter', 'square meters', 'square metre', 'square metres'] },
      { id: 'in2', name: 'Square inch', symbol: 'in²', family: 'area', factor: 0.00064516, aliases: ['in2', 'sq in', 'square inch', 'square inches'] },
      { id: 'ft2', name: 'Square foot', symbol: 'ft²', family: 'area', factor: 0.09290304, aliases: ['ft2', 'sq ft', 'square feet', 'square foot'] },
      { id: 'yd2', name: 'Square yard', symbol: 'yd²', family: 'area', factor: 0.83612736, aliases: ['yd2', 'sq yd', 'square yard', 'square yards'] },
      { id: 'acre', name: 'Acre', symbol: 'acre', family: 'area', factor: 4046.8564224, aliases: ['acres'] },
      { id: 'ha', name: 'Hectare', symbol: 'ha', family: 'area', factor: 10000, aliases: ['hectare', 'hectares'] }
    ] }
  ];
  const byId = new Map(), byAlias = new Map();
  const normalize = value => String(value ?? '').toLowerCase().replace(/[²]/g, '2').replace(/[³]/g, '3').replace(/[._]/g, ' ').replace(/\s+/g, ' ').trim();
  for (const group of groups) for (const unit of group.units) {
    byId.set(unit.id, unit);
    byAlias.set(normalize(unit.id), unit);
    byAlias.set(normalize(unit.symbol), unit);
    for (const alias of unit.aliases) byAlias.set(normalize(alias), unit);
  }
  const resolve = value => byId.get(String(value ?? '')) || byAlias.get(normalize(value)) || null;
  const round = value => Math.round(Number(value) * 1e9) / 1e9;
  const convert = (quantity, from, to) => {
    const source = resolve(from), target = resolve(to), amount = Number(quantity);
    if (!source || !target || source.family !== target.family || !Number.isFinite(amount)) return NaN;
    return round(amount * source.factor / target.factor);
  };
  const unitPriceToBase = (price, enteredUnit, baseUnit) => {
    const perEnteredUnitInBase = convert(1, enteredUnit, baseUnit), amount = Number(price);
    if (!Number.isFinite(amount) || !Number.isFinite(perEnteredUnitInBase) || perEnteredUnitInBase <= 0) return NaN;
    return amount / perEnteredUnitInBase;
  };
  const optionsFor = unit => {
    const base = resolve(unit);
    if (!base) return [];
    const group = groups.find(item => item.units.some(candidate => candidate.id === base.id));
    return group.units.map(candidate => [candidate.id, `${candidate.name} (${candidate.symbol})`]);
  };
  const parseQuantity = (raw, baseUnit, selectedUnit = baseUnit) => {
    const base = resolve(baseUnit), text = String(raw ?? '').trim().replace(',', '.');
    const match = text.match(/^([0-9]*\.?[0-9]+)\s*(.*?)$/);
    if (!base || !match) return NaN;
    const amount = Number(match[1]), entered = resolve(match[2] || selectedUnit);
    if (!entered || entered.family !== base.family || !Number.isFinite(amount) || amount < 0) return NaN;
    return convert(amount, entered.id, base.id);
  };
  return Object.freeze({ groups, units: byId, resolve, convert, unitPriceToBase, optionsFor, parseQuantity, round });
})();

if (typeof window !== 'undefined') window.POS_MEASUREMENTS = POS_MEASUREMENTS;
if (typeof module !== 'undefined' && module.exports) module.exports = POS_MEASUREMENTS;
