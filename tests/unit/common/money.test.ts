import { describe, expect, it } from 'vitest';
import {
  InvalidMoneyError,
  isPositive,
  negate,
  parseMoney,
} from '../../../src/common/money.js';

describe('parseMoney', () => {
  it.each([
    ['12', '12.00'],
    ['12.5', '12.50'],
    ['0.10', '0.10'],
    ['007.30', '7.30'],
    [' 1.23 ', '1.23'],
    [12.5, '12.50'],
    [0.1, '0.10'],
    ['-4.2', '-4.20'],
    ['-0', '0.00'],
    ['9999999999999999.99', '9999999999999999.99'],
  ])('normalizes %j to %s', (input, expected) => {
    expect(parseMoney(input)).toBe(expected);
  });

  it.each([
    ['1.234'],
    ['1e3'],
    ['abc'],
    [''],
    ['.5'],
    ['1.'],
    ['10000000000000000.00'],
    [0.1 + 0.2],
    [Number.NaN],
    [Infinity],
    [null],
    [{}],
  ])('rejects %j', (input) => {
    expect(() => parseMoney(input)).toThrow(InvalidMoneyError);
  });
});

describe('isPositive', () => {
  it('is true only above zero', () => {
    expect(isPositive('0.01')).toBe(true);
    expect(isPositive('0.00')).toBe(false);
    expect(isPositive('-1.00')).toBe(false);
  });
});

describe('negate', () => {
  it('flips the sign and keeps zero unsigned', () => {
    expect(negate('1.50')).toBe('-1.50');
    expect(negate('-1.50')).toBe('1.50');
    expect(negate('0.00')).toBe('0.00');
  });
});
