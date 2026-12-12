import {
  Args,
  Context,
  Int,
  Parent,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { WalletError } from '../common/errors.js';
import { MoneyScalar } from '../common/money.scalar.js';
import { Account, Transaction } from './models/wallet.models.js';
import type { WalletLoaders } from './wallet.loaders.js';
import { toAccountTransaction } from './wallet.repository.js';

export const DEFAULT_TRANSACTIONS_LIMIT = 50;
export const MAX_TRANSACTIONS_LIMIT = 100;

@Resolver(() => Account)
export class AccountResolver {
  @ResolveField(() => MoneyScalar, {
    description: 'Sum of COMPLETED transactions.',
  })
  async balance(
    @Parent() account: Account,
    @Context('loaders') loaders: WalletLoaders,
  ): Promise<string> {
    return (await loaders.balances.load(account.id)).balance;
  }

  @ResolveField(() => MoneyScalar, {
    description:
      'Balance minus outgoing holds that are not yet captured or voided.',
  })
  async available(
    @Parent() account: Account,
    @Context('loaders') loaders: WalletLoaders,
  ): Promise<string> {
    return (await loaders.balances.load(account.id)).available;
  }

  @ResolveField(() => [Transaction], {
    description: 'Most recent transactions of any status, newest first.',
  })
  async transactions(
    @Parent() account: Account,
    @Context('loaders') loaders: WalletLoaders,
    @Args('limit', {
      type: () => Int,
      defaultValue: DEFAULT_TRANSACTIONS_LIMIT,
      description: `1 to ${MAX_TRANSACTIONS_LIMIT}`,
    })
    limit: number,
  ): Promise<Transaction[]> {
    if (limit < 1 || limit > MAX_TRANSACTIONS_LIMIT) {
      throw new WalletError(
        'BAD_USER_INPUT',
        `limit must be between 1 and ${MAX_TRANSACTIONS_LIMIT}`,
      );
    }
    const rows = await loaders.transactions.load({
      accountId: account.id,
      limit,
    });
    return rows.map((row) => toAccountTransaction(row, account.id));
  }
}
