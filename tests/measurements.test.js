'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const measurements = require('../renderer/js/measurements');

test('converts checkout quantities into the product base unit for accurate line cost and price', () => {
  const quantity = measurements.parseQuantity('50 cm', 'm', 'm');
  assert.equal(quantity, 0.5);
  assert.equal(quantity * 120, 60); // selling price is 120 per metre
  assert.equal(quantity * 80, 40);  // acquisition cost is 80 per metre
});

test('converts a purchase unit price without changing the invoice line total', () => {
  const baseQuantity = measurements.convert(100, 'cm', 'm');
  const baseCost = measurements.unitPriceToBase(0.2, 'cm', 'm');
  assert.equal(baseQuantity, 1);
  assert.equal(baseCost, 20);
  assert.equal(baseQuantity * baseCost, 20); // same as 100 cm × 0.20 per cm
});

test('supports common metric and imperial length, mass, liquid-volume, and area conversions', () => {
  assert.equal(measurements.convert(1, 'ft', 'm'), 0.3048);
  assert.equal(measurements.convert(1, 'mi', 'km'), 1.609344);
  assert.equal(measurements.convert(500, 'g', 'kg'), 0.5);
  assert.equal(measurements.convert(1, 'ton_us', 'kg'), 907.18474);
  assert.equal(measurements.convert(1, 'gal_us', 'L'), 3.785411784);
  assert.equal(measurements.convert(1, 'gal_uk', 'L'), 4.54609);
  assert.equal(measurements.convert(1, 'ft2', 'm2'), 0.09290304);
  assert.equal(measurements.convert(1, 'acre', 'm2'), 4046.8564224);
});

test('accepts common unit names and aliases but rejects incompatible dimensions', () => {
  assert.equal(measurements.parseQuantity('2 feet', 'm', 'cm'), 0.6096);
  assert.equal(measurements.resolve('litres').id, 'L');
  assert.ok(Number.isNaN(measurements.parseQuantity('1 kg', 'm', 'm')));
  assert.ok(Number.isNaN(measurements.convert(1, 'cm', 'kg')));
});

test('supports dozen checkout quantities while preserving whole-item stock', () => {
  assert.equal(measurements.parseQuantity('0.5 dozen', 'each', 'each'), 6);
  assert.equal(measurements.convert(24, 'each', 'dozen'), 2);
  assert.equal(measurements.parseQuantity('6 each', 'pair', 'pair'), 3);
  assert.equal(measurements.convert(1, 'gross', 'each'), 144);
});
