import {
  Field,
  GraphQLISODateTime,
  Int,
  ObjectType,
  registerEnumType,
} from '@nestjs/graphql';
import { MoneyScalar } from '../../common/money.scalar.js';
import { TransactionStatus } from '../../generated/prisma/enums.js';

export { TransactionStatus };

registerEnumType(TransactionStatus, {
  name: 'TransactionStatus',
  description:
    'HELD: funds reserved, not yet settled. COMPLETED: settled, counts towards the balance. FAILED: no effect.',
});

export enum TransactionType {
  DEPOSIT = 'DEPOSIT',
  WITHDRAWAL = 'WITHDRAWAL',
  TRANSFER_IN = 'TRANSFER_IN',
  TRANSFER_OUT = 'TRANSFER_OUT',
}

registerEnumType(TransactionType, {
  name: 'TransactionType',
  description:
    'Direction of the transaction from the account the list belongs to.',
});

@ObjectType()
export class User {
  @Field(() => Int)
  id!: number;

  @Field(() => String)
  name!: string;
}

@ObjectType()
export class Account {
  @Field(() => Int)
  id!: number;

  /** Not exposed; used by resolvers. */
  userId!: number;

  @Field(() => String, { description: 'ISO 4217 currency code' })
  currency!: string;
}

@ObjectType({
  description: "A ledger entry seen from one account's point of view.",
})
export class Transaction {
  @Field(() => Int)
  id!: number;

  @Field(() => TransactionType)
  type!: TransactionType;

  @Field(() => TransactionStatus)
  status!: TransactionStatus;

  @Field(() => MoneyScalar, {
    description:
      'Signed amount: positive credits the account, negative debits it.',
  })
  amount!: string;

  @Field(() => GraphQLISODateTime)
  createdAt!: Date;

  @Field(() => Int, {
    nullable: true,
    description: 'The other account, or null for deposits and withdrawals.',
  })
  counterpartyAccountId!: number | null;

  @Field(() => Int, {
    nullable: true,
    description:
      'Transaction this one settles, voids, refunds or reverses (e.g. the capture of a hold).',
  })
  parentId!: number | null;
}

@ObjectType({
  description:
    'Income and expense of one user in one calendar month (UTC) and one currency.',
})
export class MonthlyStat {
  @Field(() => String, { description: 'Calendar month in UTC, "YYYY-MM"' })
  month!: string;

  @Field(() => String)
  currency!: string;

  @Field(() => MoneyScalar, {
    description:
      'Completed money received from other users, net of reversals of that money.',
  })
  income!: string;

  @Field(() => MoneyScalar, {
    description:
      'Completed money sent to other users or withdrawn, net of refunds of that money. Negative in a month that only contains refunds.',
  })
  expense!: string;

  @Field(() => Int, {
    description:
      'Number of completed transactions counted in income or expense.',
  })
  count!: number;
}

@ObjectType()
export class AccountOperationPayload {
  @Field(() => Transaction)
  transaction!: Transaction;

  @Field(() => Account)
  account!: Account;
}

@ObjectType()
export class TransferPayload {
  @Field(() => Transaction, {
    description: 'The transfer seen from the source account (negative amount).',
  })
  transaction!: Transaction;

  @Field(() => Account)
  from!: Account;

  @Field(() => Account)
  to!: Account;
}
