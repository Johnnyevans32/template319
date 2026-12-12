import { describe, expect, it } from 'vitest';
import { accountState, cents, errorCode, gql, money } from './client.js';

// Requests go through nginx, which round-robins them over both replicas, so
// these tests exercise locking across processes, not only inside one.

const WITHDRAW = `
  mutation ($input: WithdrawInput!) {
    withdraw(input: $input) { transaction { id } }
  }`;

const TRANSFER = `
  mutation ($input: TransferInput!) {
    transfer(input: $input) { transaction { id } }
  }`;

describe('concurrency across replicas', () => {
  it('never overdraws under parallel withdrawals', async () => {
    // Charlotte's account 501.
    const before = await accountState(501, 'Charlotte');
    const available = cents(before.available);
    expect(available).toBeGreaterThan(500n);

    // Each withdrawal takes a bit over a fifth: exactly 4 can succeed.
    const amount = available / 5n + 1n;
    const attempts = 20;
    const results = await Promise.all(
      Array.from({ length: attempts }, () =>
        gql(WITHDRAW, { input: { accountId: 501, amount: money(amount) } }),
      ),
    );

    const succeeded = results.filter((r) => !r.errors).length;
    const rejected = results.filter(
      (r) => errorCode(r) === 'INSUFFICIENT_FUNDS',
    ).length;
    expect(succeeded).toBe(Number(available / amount));
    expect(succeeded + rejected).toBe(attempts);

    const after = await accountState(501, 'Charlotte');
    expect(cents(after.available)).toBe(available - BigInt(succeeded) * amount);
    expect(cents(after.available)).toBeGreaterThanOrEqual(0n);

    const replicas = new Set(results.map((r) => r.servedBy));
    expect(replicas.size).toBeGreaterThanOrEqual(2);
  });

  it('does not deadlock on opposite transfers and conserves money', async () => {
    const a = await accountState(401, 'alice');
    const b = await accountState(1001, 'Alice Jr');
    const total = cents(a.balance) + cents(b.balance);

    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        gql(TRANSFER, {
          input:
            i % 2 === 0
              ? { fromAccountId: 401, toAccountId: 1001, amount: '0.01' }
              : { fromAccountId: 1001, toAccountId: 401, amount: '0.01' },
        }),
      ),
    );
    expect(results.filter((r) => r.errors)).toEqual([]);

    const a2 = await accountState(401, 'alice');
    const b2 = await accountState(1001, 'Alice Jr');
    expect(cents(a2.balance) + cents(b2.balance)).toBe(total);
  });
});
