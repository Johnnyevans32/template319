import DataLoader from 'dataloader';
import { Account, MonthlyStat } from './models/wallet.models.js';
import {
  BalanceRow,
  LedgerRow,
  WalletRepository,
} from './wallet.repository.js';

export interface TransactionsKey {
  accountId: number;
  limit: number;
}

/**
 * Per-request batching: each level of the `user` query costs one SQL statement
 * no matter how many accounts the user has, and nothing is cached across
 * requests (so there is no cache to keep coherent between replicas).
 */
export interface WalletLoaders {
  accountsByUser: DataLoader<number, Account[]>;
  balances: DataLoader<number, BalanceRow>;
  transactions: DataLoader<TransactionsKey, LedgerRow[], string>;
  monthlyStats: DataLoader<number, MonthlyStat[]>;
}

export interface GraphQLContext {
  loaders: WalletLoaders;
}

function groupBy<T, K>(rows: readonly T[], key: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const k = key(row);
    const group = groups.get(k);
    if (group) group.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

export function createWalletLoaders(repo: WalletRepository): WalletLoaders {
  return {
    accountsByUser: new DataLoader(async (userIds) => {
      const byUser = groupBy(
        await repo.accountsByUserIds(userIds),
        (a) => a.userId,
      );
      return userIds.map((id) => byUser.get(id) ?? []);
    }),

    balances: new DataLoader(async (accountIds) => {
      const rows = await repo.balances(accountIds);
      const byAccount = new Map(rows.map((r) => [r.accountId, r]));
      return accountIds.map(
        (id) => byAccount.get(id) ?? new Error(`No balance for account ${id}`),
      );
    }),

    transactions: new DataLoader(
      async (keys) => {
        // One statement per distinct limit; in practice there is one.
        const results = new Map<string, LedgerRow[]>();
        for (const [limit, group] of groupBy(keys, (k) => k.limit)) {
          const rows = await repo.transactionsByAccountIds(
            group.map((k) => k.accountId),
            limit,
          );
          const byAccount = groupBy(rows, (r) => r.accountId);
          for (const k of group) {
            results.set(
              `${k.accountId}:${limit}`,
              byAccount.get(k.accountId) ?? [],
            );
          }
        }
        return keys.map((k) => results.get(`${k.accountId}:${k.limit}`) ?? []);
      },
      { cacheKeyFn: (k) => `${k.accountId}:${k.limit}` },
    ),

    monthlyStats: new DataLoader(async (userIds) => {
      const byUser = groupBy(
        await repo.monthlyStatsByUserIds(userIds),
        (r) => r.userId,
      );
      return userIds.map((id) =>
        (byUser.get(id) ?? []).map(
          ({ month, currency, income, expense, count }) => ({
            month,
            currency,
            income,
            expense,
            count,
          }),
        ),
      );
    }),
  };
}
