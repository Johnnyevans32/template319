import {
  Args,
  Context,
  Parent,
  Query,
  ResolveField,
  Resolver,
} from '@nestjs/graphql';
import { WalletError } from '../common/errors.js';
import { Account, MonthlyStat, User } from './models/wallet.models.js';
import type { WalletLoaders } from './wallet.loaders.js';
import { WalletRepository } from './wallet.repository.js';

const MAX_NAME_LENGTH = 200;

@Resolver(() => User)
export class UserResolver {
  constructor(private readonly repo: WalletRepository) {}

  @Query(() => User, {
    nullable: true,
    description:
      'Looks a user up by exact, case-sensitive name. Null if there is none.',
  })
  async user(
    @Args('name', { type: () => String }) name: string,
  ): Promise<User | null> {
    if (name.length === 0 || name.length > MAX_NAME_LENGTH) {
      throw new WalletError(
        'BAD_USER_INPUT',
        `name must be between 1 and ${MAX_NAME_LENGTH} characters`,
      );
    }
    return this.repo.findUserByName(name);
  }

  @ResolveField(() => [Account])
  accounts(
    @Parent() user: User,
    @Context('loaders') loaders: WalletLoaders,
  ): Promise<Account[]> {
    return loaders.accountsByUser.load(user.id);
  }

  @ResolveField(() => [MonthlyStat], {
    description: 'Ordered by month, then currency.',
  })
  monthlyStats(
    @Parent() user: User,
    @Context('loaders') loaders: WalletLoaders,
  ): Promise<MonthlyStat[]> {
    return loaders.monthlyStats.load(user.id);
  }
}
