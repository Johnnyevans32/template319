import { describe, expect, it } from 'vitest';
import { errorCode, gql } from './client.js';

interface UserData {
  user: {
    name: string;
    accounts: {
      id: number;
      currency: string;
      balance: string;
      available: string;
    }[];
    monthlyStats: {
      month: string;
      currency: string;
      income: string;
      expense: string;
      count: number;
    }[];
  } | null;
}

const USER_QUERY = `
  query ($name: String!) {
    user(name: $name) {
      name
      accounts { id currency balance available }
      monthlyStats { month currency income expense count }
    }
  }`;

describe('Query.user', () => {
  it('derives balance and available from the ledger (Alice USD 101)', async () => {
    const { data } = await gql<UserData>(USER_QUERY, { name: 'Alice' });
    const account = data?.user?.accounts.find((a) => a.id === 101);
    // Completed in 8276.14, completed out 2552.46; open outgoing hold #22
    // (300.00); holds #4, #23, #25 are settled by children; incoming hold
    // #27 is not counted.
    expect(account).toMatchObject({
      currency: 'USD',
      balance: '5723.68',
      available: '5423.68',
    });
  });

  it('cuts months in UTC, excludes own transfers and nets refunds', async () => {
    const { data } = await gql<UserData>(USER_QUERY, { name: 'Alice' });
    const jan = data?.user?.monthlyStats.find(
      (s) => s.month === '2026-01' && s.currency === 'USD',
    );
    // income 0.10 + 0.20 + 2500.10; expense 45.67 (capture of #4) + 199.99
    // + 20.00 (23:59:59.999Z is still January) - 50.00 refund. #6 is an own
    // transfer; #11 (23:30 -05:00) is February in UTC.
    expect(jan).toEqual({
      month: '2026-01',
      currency: 'USD',
      income: '2500.40',
      expense: '215.66',
      count: 7,
    });
  });

  it('matches names exactly and returns null for unknown users', async () => {
    const lower = await gql<UserData>(USER_QUERY, { name: 'alice' });
    expect(lower.data?.user?.name).toBe('alice');
    expect(lower.data?.user?.accounts.map((a) => a.id)).toEqual([401]);

    const missing = await gql<UserData>(USER_QUERY, { name: 'Nobody' });
    expect(missing.errors).toBeUndefined();
    expect(missing.data?.user).toBeNull();
  });

  it('rejects an out-of-range transactions limit', async () => {
    const result = await gql(
      `{ user(name: "Alice") { accounts { transactions(limit: 1000) { id } } } }`,
    );
    expect(errorCode(result)).toBe('BAD_USER_INPUT');
  });
});
