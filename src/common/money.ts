/**
 * Money is carried as a canonical decimal string with exactly two fraction
 * digits ("1234.50", "-0.10"). Arithmetic happens in PostgreSQL NUMERIC or in
 * Prisma's Decimal, never in JavaScript floats.
 */

/** NUMERIC(18, 2): at most 16 integer digits. */
const MONEY_PATTERN = /^(-)?(\d{1,16})(?:\.(\d{1,2}))?$/;

export class InvalidMoneyError extends Error {}

/**
 * Parses user input (a string such as "12.5", or a JSON number such as 12.5)
 * into the canonical form. Rejects exponents, more than two decimals and
 * values outside NUMERIC(18, 2).
 */
export function parseMoney(input: unknown): string {
  let text: string;
  if (typeof input === 'string') {
    text = input.trim();
  } else if (typeof input === 'number' && Number.isFinite(input)) {
    text = String(input);
  } else {
    throw new InvalidMoneyError(
      'Money must be a decimal string such as "12.50"',
    );
  }
  const match = MONEY_PATTERN.exec(text);
  if (!match) {
    throw new InvalidMoneyError(
      `Invalid money value "${text}": use up to 16 integer digits and at most 2 decimals`,
    );
  }
  const [, sign, integer, fraction = ''] = match;
  const normalizedInteger = integer.replace(/^0+(?=\d)/, '');
  const value = `${normalizedInteger}.${fraction.padEnd(2, '0')}`;
  return sign && !isZero(value) ? `-${value}` : value;
}

/** True when the canonical value is strictly greater than zero. */
export function isPositive(value: string): boolean {
  return !value.startsWith('-') && !isZero(value);
}

export function negate(value: string): string {
  if (isZero(value)) return value;
  return value.startsWith('-') ? value.slice(1) : `-${value}`;
}

function isZero(value: string): boolean {
  return /^-?0+(\.0+)?$/.test(value);
}
