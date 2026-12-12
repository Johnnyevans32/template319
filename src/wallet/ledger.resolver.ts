import { Args, Context, Mutation, Resolver } from '@nestjs/graphql';
import {
  LedgerService,
  PostingRequest,
  PostingResult,
} from './ledger.service.js';
import {
  DepositInput,
  TransferInput,
  WithdrawInput,
} from './models/wallet.inputs.js';
import {
  AccountOperationPayload,
  TransferPayload,
} from './models/wallet.models.js';
import type { WalletLoaders } from './wallet.loaders.js';
import { toAccountTransaction } from './wallet.repository.js';

@Resolver()
export class LedgerResolver {
  constructor(private readonly ledger: LedgerService) {}

  @Mutation(() => AccountOperationPayload, {
    description: 'Credits money from outside the system to an account.',
  })
  async deposit(
    @Args('input', { type: () => DepositInput }) input: DepositInput,
    @Context('loaders') loaders: WalletLoaders,
  ): Promise<AccountOperationPayload> {
    const { transaction, accounts } = await this.post(loaders, {
      fromAccountId: null,
      toAccountId: input.accountId,
      amount: input.amount,
      idempotencyKey: input.idempotencyKey,
    });
    return {
      transaction: toAccountTransaction(transaction, input.accountId),
      account: accounts.get(input.accountId)!,
    };
  }

  @Mutation(() => AccountOperationPayload, {
    description:
      'Debits money out of the system. Fails with INSUFFICIENT_FUNDS if the amount exceeds `available`.',
  })
  async withdraw(
    @Args('input', { type: () => WithdrawInput }) input: WithdrawInput,
    @Context('loaders') loaders: WalletLoaders,
  ): Promise<AccountOperationPayload> {
    const { transaction, accounts } = await this.post(loaders, {
      fromAccountId: input.accountId,
      toAccountId: null,
      amount: input.amount,
      idempotencyKey: input.idempotencyKey,
    });
    return {
      transaction: toAccountTransaction(transaction, input.accountId),
      account: accounts.get(input.accountId)!,
    };
  }

  @Mutation(() => TransferPayload, {
    description:
      'Moves money between two accounts of the same currency (any owners). Fails with INSUFFICIENT_FUNDS if the amount exceeds `available` of the source.',
  })
  async transfer(
    @Args('input', { type: () => TransferInput }) input: TransferInput,
    @Context('loaders') loaders: WalletLoaders,
  ): Promise<TransferPayload> {
    const { transaction, accounts } = await this.post(loaders, {
      fromAccountId: input.fromAccountId,
      toAccountId: input.toAccountId,
      amount: input.amount,
      idempotencyKey: input.idempotencyKey,
    });
    return {
      transaction: toAccountTransaction(transaction, input.fromAccountId),
      from: accounts.get(input.fromAccountId)!,
      to: accounts.get(input.toAccountId)!,
    };
  }

  /**
   * Mutations in one document run one after another and share the request's
   * DataLoaders; drop what this posting made stale so a later field (or a
   * later mutation in the same document) reads the new state.
   */
  private async post(
    loaders: WalletLoaders,
    request: PostingRequest,
  ): Promise<PostingResult> {
    const result = await this.ledger.post(request);
    for (const id of result.accounts.keys()) {
      loaders.balances.clear(id);
    }
    loaders.transactions.clearAll();
    loaders.monthlyStats.clearAll();
    return result;
  }
}
