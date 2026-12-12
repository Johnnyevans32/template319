import { Injectable, Logger } from '@nestjs/common';
import { WalletError } from '../common/errors.js';
import { isPositive } from '../common/money.js';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { Account, TransactionStatus } from './models/wallet.models.js';
import { LedgerRow, WalletRepository } from './wallet.repository.js';

const MAX_IDEMPOTENCY_KEY_LENGTH = 128;

export interface PostingRequest {
  fromAccountId: number | null;
  toAccountId: number | null;
  amount: string;
  idempotencyKey?: string | null;
}

export interface PostingResult {
  transaction: LedgerRow;
  accounts: Map<number, Account>;
}

/**
 * Write side of the ledger. Deposit, withdrawal and transfer are all one
 * "posting": a COMPLETED row moving `amount` from one account (or outside the
 * system) to another (or outside).
 *
 * Concurrency: the posting runs in one database transaction that locks the
 * involved account rows with SELECT ... FOR UPDATE, in ascending id order so
 * two opposite transfers cannot deadlock, and checks the available balance
 * while holding the lock. The lock lives in PostgreSQL, so it serializes
 * writers across every replica, not only inside one Node process.
 */
@Injectable()
export class LedgerService {
  private readonly logger = new Logger(LedgerService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly repo: WalletRepository,
  ) {}

  async post(request: PostingRequest): Promise<PostingResult> {
    this.validate(request);
    const key = request.idempotencyKey ?? null;

    if (key !== null) {
      const replay = await this.replay(key, request);
      if (replay) return replay;
    }

    try {
      return await this.prisma.$transaction(
        async (tx) => {
          // Fail fast instead of queueing forever behind a stuck writer.
          await tx.$executeRaw`SET LOCAL lock_timeout = '5s'`;
          const accounts = await this.lockAccounts(tx, request);

          if (request.fromAccountId !== null) {
            const [{ available }] = await this.repo.balances(
              [request.fromAccountId],
              tx,
            );
            if (new Prisma.Decimal(available).lessThan(request.amount)) {
              throw new WalletError(
                'INSUFFICIENT_FUNDS',
                `Account ${request.fromAccountId} has ${available} available, ${request.amount} requested`,
                { accountId: request.fromAccountId, available },
              );
            }
          }

          const created = await tx.transaction.create({
            data: {
              accountFromId: request.fromAccountId,
              accountToId: request.toAccountId,
              amount: request.amount,
              status: TransactionStatus.COMPLETED,
              idempotencyKey: key,
            },
          });
          return { transaction: toLedgerRow(created), accounts };
        },
        { maxWait: 5_000, timeout: 15_000 },
      );
    } catch (error) {
      // Two concurrent requests with the same key: the loser hits the unique
      // index and answers with the winner's result.
      if (key !== null && isUniqueViolation(error)) {
        const replay = await this.replay(key, request);
        if (replay) return replay;
      }
      throw error;
    }
  }

  private validate(request: PostingRequest): void {
    if (!isPositive(request.amount)) {
      throw new WalletError('BAD_USER_INPUT', 'amount must be greater than 0');
    }
    if (
      request.fromAccountId !== null &&
      request.fromAccountId === request.toAccountId
    ) {
      throw new WalletError(
        'SAME_ACCOUNT',
        'Cannot transfer to the same account',
      );
    }
    const key = request.idempotencyKey;
    if (
      key != null &&
      (key.length === 0 || key.length > MAX_IDEMPOTENCY_KEY_LENGTH)
    ) {
      throw new WalletError(
        'BAD_USER_INPUT',
        `idempotencyKey must be between 1 and ${MAX_IDEMPOTENCY_KEY_LENGTH} characters`,
      );
    }
  }

  private async lockAccounts(
    tx: Prisma.TransactionClient,
    request: PostingRequest,
  ): Promise<Map<number, Account>> {
    const ids = [request.fromAccountId, request.toAccountId]
      .filter((id): id is number => id !== null)
      .sort((a, b) => a - b);

    const rows = await tx.$queryRaw<Account[]>`
      SELECT id, user_id AS "userId", currency
      FROM accounts
      WHERE id = ANY(${ids}::int[])
      ORDER BY id
      FOR UPDATE`;
    const accounts = new Map(rows.map((a) => [a.id, a]));

    for (const id of ids) {
      if (!accounts.has(id)) {
        throw new WalletError(
          'ACCOUNT_NOT_FOUND',
          `Account ${id} does not exist`,
          {
            accountId: id,
          },
        );
      }
    }
    if (request.fromAccountId !== null && request.toAccountId !== null) {
      const from = accounts.get(request.fromAccountId)!;
      const to = accounts.get(request.toAccountId)!;
      if (from.currency !== to.currency) {
        throw new WalletError(
          'CURRENCY_MISMATCH',
          `Cannot transfer ${from.currency} to a ${to.currency} account`,
        );
      }
    }
    return accounts;
  }

  /** Returns the earlier result for this key, or null if the key is new. */
  private async replay(
    key: string,
    request: PostingRequest,
  ): Promise<PostingResult | null> {
    const existing = await this.prisma.transaction.findUnique({
      where: { idempotencyKey: key },
    });
    if (!existing) return null;

    const sameRequest =
      existing.accountFromId === request.fromAccountId &&
      existing.accountToId === request.toAccountId &&
      existing.amount.equals(request.amount);
    if (!sameRequest) {
      throw new WalletError(
        'IDEMPOTENCY_KEY_REUSED',
        'idempotencyKey was already used for a different operation',
      );
    }
    this.logger.log(`Replayed transaction ${existing.id} for idempotency key`);

    const ids = [existing.accountFromId, existing.accountToId].filter(
      (id): id is number => id !== null,
    );
    const accounts = await this.prisma.account.findMany({
      where: { id: { in: ids } },
      select: { id: true, userId: true, currency: true },
    });
    return {
      transaction: toLedgerRow(existing),
      accounts: new Map(accounts.map((a) => [a.id, a])),
    };
  }
}

function toLedgerRow(row: {
  id: number;
  accountFromId: number | null;
  accountToId: number | null;
  amount: Prisma.Decimal;
  status: TransactionStatus;
  parentId: number | null;
  createdAt: Date;
}): LedgerRow {
  return {
    id: row.id,
    accountFromId: row.accountFromId,
    accountToId: row.accountToId,
    amount: row.amount.toFixed(2),
    status: row.status,
    parentId: row.parentId,
    createdAt: row.createdAt,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === 'P2002'
  );
}
