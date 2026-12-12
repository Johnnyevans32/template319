import { Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { negate } from '../common/money.js';
import {
  Account,
  MonthlyStat,
  Transaction,
  TransactionStatus,
  TransactionType,
} from './models/wallet.models.js';

/** Either the shared client or the client of an open interactive transaction. */
export type Db = PrismaService | Prisma.TransactionClient;

export interface BalanceRow {
  accountId: number;
  balance: string;
  available: string;
}

export interface LedgerRow {
  id: number;
  accountFromId: number | null;
  accountToId: number | null;
  amount: string;
  status: TransactionStatus;
  parentId: number | null;
  createdAt: Date;
}

export interface MonthlyStatRow extends MonthlyStat {
  userId: number;
}

/**
 * Read side of the ledger. Every method takes a batch of ids so the GraphQL
 * DataLoaders resolve a whole query level with one SQL statement, and every
 * sum is computed by PostgreSQL in NUMERIC.
 */
@Injectable()
export class WalletRepository {
  constructor(private readonly prisma: PrismaService) {}

  async findUserByName(
    name: string,
  ): Promise<{ id: number; name: string } | null> {
    return this.prisma.user.findUnique({
      where: { name },
      select: { id: true, name: true },
    });
  }

  async accountsByUserIds(userIds: readonly number[]): Promise<Account[]> {
    return this.prisma.account.findMany({
      where: { userId: { in: [...userIds] } },
      select: { id: true, userId: true, currency: true },
      orderBy: { id: 'asc' },
    });
  }

  /**
   * balance   = completed credits - completed debits.
   * available = balance - open outgoing holds, where a hold is open while it
   *             is HELD and nothing references it as parent (a COMPLETED child
   *             captures it, a FAILED child voids it).
   * Incoming holds count towards neither: the money has not arrived yet.
   */
  async balances(
    accountIds: readonly number[],
    db: Db = this.prisma,
  ): Promise<BalanceRow[]> {
    const ids = [...accountIds];
    return db.$queryRaw<BalanceRow[]>`
      WITH legs AS (
        SELECT t.account_to AS account_id, t.amount AS delta, t.status, FALSE AS open_hold
        FROM transactions t
        WHERE t.account_to = ANY(${ids}::int[])
        UNION ALL
        SELECT t.account_from, -t.amount, t.status,
               t.status = 'HELD' AND NOT EXISTS (
                 SELECT 1 FROM transactions c WHERE c.parent_id = t.id
               )
        FROM transactions t
        WHERE t.account_from = ANY(${ids}::int[])
      ),
      totals AS (
        SELECT a.id AS account_id,
               COALESCE(SUM(l.delta) FILTER (WHERE l.status = 'COMPLETED'), 0) AS balance,
               COALESCE(SUM(-l.delta) FILTER (WHERE l.open_hold), 0) AS held
        FROM unnest(${ids}::int[]) AS a(id)
        LEFT JOIN legs l ON l.account_id = a.id
        GROUP BY a.id
      )
      SELECT account_id AS "accountId",
             round(balance, 2)::text AS balance,
             round(balance - held, 2)::text AS available
      FROM totals`;
  }

  /** Latest `limit` transactions of each account, all statuses, newest first. */
  async transactionsByAccountIds(
    accountIds: readonly number[],
    limit: number,
  ): Promise<(LedgerRow & { accountId: number })[]> {
    const ids = [...accountIds];
    return this.prisma.$queryRaw<(LedgerRow & { accountId: number })[]>`
      SELECT a.id AS "accountId",
             t.id,
             t.account_from AS "accountFromId",
             t.account_to AS "accountToId",
             t.amount::text AS amount,
             t.status::text AS status,
             t.parent_id AS "parentId",
             t.created_at AS "createdAt"
      FROM unnest(${ids}::int[]) AS a(id)
      CROSS JOIN LATERAL (
        SELECT *
        FROM transactions x
        WHERE x.account_from = a.id OR x.account_to = a.id
        ORDER BY x.created_at DESC, x.id DESC
        LIMIT ${limit}
      ) t
      ORDER BY a.id, t.created_at DESC, t.id DESC`;
  }

  /**
   * Monthly income / expense per user, month (UTC) and currency.
   *
   * - Only COMPLETED transactions count.
   * - Transfers between two accounts of the same user are excluded.
   * - Each transaction is classified by the root of its parent chain: money
   *   that started as an outgoing payment (expense) and comes back as a refund
   *   reduces expense; a reversal of a refund increases it again. Symmetrically
   *   for income. A capture of a hold has the hold as root and counts as the
   *   payment itself.
   * - Currencies are never mixed: one row per currency.
   */
  async monthlyStatsByUserIds(
    userIds: readonly number[],
  ): Promise<MonthlyStatRow[]> {
    const ids = [...userIds];
    return this.prisma.$queryRaw<MonthlyStatRow[]>`
      WITH RECURSIVE
      owned AS (
        SELECT id, user_id, currency FROM accounts WHERE user_id = ANY(${ids}::int[])
      ),
      legs AS (
        SELECT o.user_id, o.currency, t.id, t.parent_id, t.amount, t.created_at,
               t.account_from = o.id AS outgoing
        FROM owned o
        JOIN transactions t ON t.account_from = o.id OR t.account_to = o.id
        WHERE t.status = 'COMPLETED'
          AND NOT EXISTS (
            SELECT 1 FROM accounts other
            WHERE other.user_id = o.user_id
              AND other.id <> o.id
              AND other.id = CASE WHEN t.account_from = o.id THEN t.account_to ELSE t.account_from END
          )
      ),
      chain AS (
        SELECT l.user_id, l.id AS leg_id, l.id AS node_id, l.parent_id, 0 AS depth
        FROM legs l
        UNION ALL
        SELECT c.user_id, c.leg_id, p.id, p.parent_id, c.depth + 1
        FROM chain c
        JOIN transactions p ON p.id = c.parent_id
        WHERE c.depth < 64
      ),
      roots AS (
        SELECT DISTINCT ON (user_id, leg_id) user_id, leg_id, node_id AS root_id
        FROM chain
        ORDER BY user_id, leg_id, depth DESC
      ),
      classified AS (
        SELECT l.user_id, l.currency, l.amount, l.created_at, l.outgoing,
               EXISTS (
                 SELECT 1 FROM accounts ra
                 WHERE ra.id = rt.account_from AND ra.user_id = l.user_id
               ) AS root_outgoing
        FROM legs l
        JOIN roots r ON r.user_id = l.user_id AND r.leg_id = l.id
        JOIN transactions rt ON rt.id = r.root_id
      )
      SELECT user_id AS "userId",
             to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM') AS month,
             currency,
             round(COALESCE(SUM(CASE WHEN outgoing THEN -amount ELSE amount END)
                            FILTER (WHERE NOT root_outgoing), 0), 2)::text AS income,
             round(COALESCE(SUM(CASE WHEN outgoing THEN amount ELSE -amount END)
                            FILTER (WHERE root_outgoing), 0), 2)::text AS expense,
             COUNT(*)::int AS "count"
      FROM classified
      GROUP BY user_id, to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM'), currency
      ORDER BY user_id, month, currency`;
  }
}

/** Projects a ledger row onto the account it is listed under. */
export function toAccountTransaction(
  row: LedgerRow,
  accountId: number,
): Transaction {
  const outgoing = row.accountFromId === accountId;
  let type: TransactionType;
  if (outgoing) {
    type =
      row.accountToId === null
        ? TransactionType.WITHDRAWAL
        : TransactionType.TRANSFER_OUT;
  } else {
    type =
      row.accountFromId === null
        ? TransactionType.DEPOSIT
        : TransactionType.TRANSFER_IN;
  }
  return {
    id: row.id,
    type,
    status: row.status,
    amount: outgoing ? negate(row.amount) : row.amount,
    createdAt: row.createdAt,
    counterpartyAccountId: outgoing ? row.accountToId : row.accountFromId,
    parentId: row.parentId,
  };
}
