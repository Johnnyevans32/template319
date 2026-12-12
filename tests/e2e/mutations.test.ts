import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { accountState, cents, errorCode, gql, money } from './client.js';

// Accounts used here belong to users that are not part of the README output:
// 1001 = "Alice Jr" (USD), 401 = "alice" (USD), 202 = Bob (EUR, read only).

const DEPOSIT = `
  mutation ($input: DepositInput!) {
    deposit(input: $input) {
      transaction { id type amount status counterpartyAccountId }
      account { id balance available }
    }
  }`;

const WITHDRAW = `
  mutation ($input: WithdrawInput!) {
    withdraw(input: $input) {
      transaction { id type amount status }
      account { id balance available }
    }
  }`;

const TRANSFER = `
  mutation ($input: TransferInput!) {
    transfer(input: $input) {
      transaction { id type amount counterpartyAccountId }
      from { id balance }
      to { id balance }
    }
  }`;

interface DepositData {
  deposit: {
    transaction: { id: number; type: string; amount: string; status: string };
    account: { id: number; balance: string; available: string };
  };
}

describe('deposit', () => {
  it('adds exact decimal amounts (0.10 + 0.20 = 0.30)', async () => {
    const before = await accountState(1001, 'Alice Jr');
    await gql(DEPOSIT, { input: { accountId: 1001, amount: '0.10' } });
    const { data } = await gql<DepositData>(DEPOSIT, {
      input: { accountId: 1001, amount: '0.20' },
    });
    expect(data?.deposit.transaction).toMatchObject({
      type: 'DEPOSIT',
      amount: '0.20',
      status: 'COMPLETED',
    });
    expect(data?.deposit.account.balance).toBe(
      money(cents(before.balance) + 30n),
    );
  });

  it.each([['0'], ['-5'], ['1.001'], ['abc']])(
    'rejects amount %s',
    async (amount) => {
      const result = await gql(DEPOSIT, { input: { accountId: 1001, amount } });
      expect(errorCode(result)).toBe('BAD_USER_INPUT');
    },
  );

  it('rejects an unknown account', async () => {
    const result = await gql(DEPOSIT, {
      input: { accountId: 999999, amount: '1' },
    });
    expect(errorCode(result)).toBe('ACCOUNT_NOT_FOUND');
  });

  it('applies a retried request once (idempotency key)', async () => {
    const key = randomUUID();
    const before = await accountState(1001, 'Alice Jr');
    const input = { accountId: 1001, amount: '5.00', idempotencyKey: key };

    const [first, second] = await Promise.all([
      gql<DepositData>(DEPOSIT, { input }),
      gql<DepositData>(DEPOSIT, { input }),
    ]);
    expect(first.errors).toBeUndefined();
    expect(second.errors).toBeUndefined();
    expect(second.data?.deposit.transaction.id).toBe(
      first.data?.deposit.transaction.id,
    );

    const after = await accountState(1001, 'Alice Jr');
    expect(cents(after.balance) - cents(before.balance)).toBe(500n);

    const reused = await gql(DEPOSIT, {
      input: { ...input, amount: '6.00' },
    });
    expect(errorCode(reused)).toBe('IDEMPOTENCY_KEY_REUSED');
  });
});

describe('several mutations in one document', () => {
  it('returns the fresh balance after each one', async () => {
    const before = cents((await accountState(1001, 'Alice Jr')).balance);
    const { data, errors } = await gql<{
      a: { account: { balance: string } };
      b: { account: { balance: string } };
    }>(`
      mutation {
        a: deposit(input: { accountId: 1001, amount: "1.00" }) { account { balance } }
        b: deposit(input: { accountId: 1001, amount: "2.00" }) { account { balance } }
      }`);
    expect(errors).toBeUndefined();
    expect(data?.a.account.balance).toBe(money(before + 100n));
    expect(data?.b.account.balance).toBe(money(before + 300n));
  });
});

describe('withdraw', () => {
  it('debits the account', async () => {
    const before = await accountState(1001, 'Alice Jr');
    const { data } = await gql<{
      withdraw: { transaction: { type: string; amount: string } };
    }>(WITHDRAW, { input: { accountId: 1001, amount: '1.11' } });
    expect(data?.withdraw.transaction).toMatchObject({
      type: 'WITHDRAWAL',
      amount: '-1.11',
    });
    const after = await accountState(1001, 'Alice Jr');
    expect(cents(before.balance) - cents(after.balance)).toBe(111n);
  });

  it('refuses to overdraw', async () => {
    const before = await accountState(1001, 'Alice Jr');
    const amount = money(cents(before.available) + 1n);
    const result = await gql(WITHDRAW, { input: { accountId: 1001, amount } });
    expect(errorCode(result)).toBe('INSUFFICIENT_FUNDS');
    expect(await accountState(1001, 'Alice Jr')).toEqual(before);
  });
});

describe('transfer', () => {
  it('moves money between users and returns both sides', async () => {
    const { data, errors } = await gql<{
      transfer: {
        transaction: { type: string; amount: string };
        from: { balance: string };
        to: { balance: string };
      };
    }>(TRANSFER, {
      input: { fromAccountId: 1001, toAccountId: 401, amount: '2.50' },
    });
    expect(errors).toBeUndefined();
    expect(data?.transfer.transaction).toMatchObject({
      type: 'TRANSFER_OUT',
      amount: '-2.50',
    });
  });

  it('rejects different currencies', async () => {
    const result = await gql(TRANSFER, {
      input: { fromAccountId: 1001, toAccountId: 202, amount: '1' },
    });
    expect(errorCode(result)).toBe('CURRENCY_MISMATCH');
  });

  it('rejects the same account on both sides', async () => {
    const result = await gql(TRANSFER, {
      input: { fromAccountId: 1001, toAccountId: 1001, amount: '1' },
    });
    expect(errorCode(result)).toBe('SAME_ACCOUNT');
  });

  it('refuses to spend more than available', async () => {
    const before = await accountState(401, 'alice');
    const amount = money(cents(before.available) + 1n);
    const result = await gql(TRANSFER, {
      input: { fromAccountId: 401, toAccountId: 1001, amount },
    });
    expect(errorCode(result)).toBe('INSUFFICIENT_FUNDS');
  });
});
