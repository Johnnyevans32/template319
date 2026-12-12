import { Field, InputType, Int } from '@nestjs/graphql';
import { MoneyScalar } from '../../common/money.scalar.js';

const IDEMPOTENCY_DESCRIPTION =
  'Optional client-generated key (e.g. a UUID). Retrying with the same key returns the original transaction instead of applying the operation twice.';

@InputType()
export class DepositInput {
  @Field(() => Int)
  accountId!: number;

  @Field(() => MoneyScalar, { description: 'Positive amount' })
  amount!: string;

  @Field(() => String, { nullable: true, description: IDEMPOTENCY_DESCRIPTION })
  idempotencyKey?: string | null;
}

@InputType()
export class WithdrawInput {
  @Field(() => Int)
  accountId!: number;

  @Field(() => MoneyScalar, { description: 'Positive amount' })
  amount!: string;

  @Field(() => String, { nullable: true, description: IDEMPOTENCY_DESCRIPTION })
  idempotencyKey?: string | null;
}

@InputType()
export class TransferInput {
  @Field(() => Int)
  fromAccountId!: number;

  @Field(() => Int)
  toAccountId!: number;

  @Field(() => MoneyScalar, { description: 'Positive amount' })
  amount!: string;

  @Field(() => String, { nullable: true, description: IDEMPOTENCY_DESCRIPTION })
  idempotencyKey?: string | null;
}
