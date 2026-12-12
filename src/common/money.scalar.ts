import { GraphQLError, GraphQLScalarType, Kind } from 'graphql';
import { Prisma } from '../generated/prisma/client.js';
import { InvalidMoneyError, parseMoney } from './money.js';

function parseOrThrow(value: unknown): string {
  try {
    return parseMoney(value);
  } catch (error) {
    if (error instanceof InvalidMoneyError) {
      throw new GraphQLError(error.message, {
        extensions: { code: 'BAD_USER_INPUT' },
      });
    }
    throw error;
  }
}

/**
 * Exact decimal amount, serialized as a string with two decimals so that
 * clients never round-trip money through IEEE-754 doubles.
 */
export const MoneyScalar = new GraphQLScalarType<string, string>({
  name: 'Money',
  description:
    'Exact decimal amount with two fraction digits, serialized as a string (e.g. "1234.50"). Inputs accept a string or a number with at most two decimals.',
  serialize(value: unknown): string {
    if (value instanceof Prisma.Decimal) return value.toFixed(2);
    return parseMoney(value);
  },
  parseValue: parseOrThrow,
  parseLiteral(ast): string {
    if (
      ast.kind === Kind.STRING ||
      ast.kind === Kind.INT ||
      ast.kind === Kind.FLOAT
    ) {
      // Literal text, not Number(ast.value): avoids float conversion.
      return parseOrThrow(ast.value);
    }
    throw new GraphQLError('Money must be a string or number literal', {
      extensions: { code: 'BAD_USER_INPUT' },
    });
  },
});
