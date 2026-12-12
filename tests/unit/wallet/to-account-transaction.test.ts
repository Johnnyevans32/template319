import { describe, expect, it } from 'vitest';
import {
  TransactionStatus,
  TransactionType,
} from '../../../src/wallet/models/wallet.models.js';
import {
  LedgerRow,
  toAccountTransaction,
} from '../../../src/wallet/wallet.repository.js';

const base: LedgerRow = {
  id: 1,
  accountFromId: null,
  accountToId: null,
  amount: '45.67',
  status: TransactionStatus.COMPLETED,
  parentId: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
};

describe('toAccountTransaction', () => {
  it('maps a deposit as a positive credit without counterparty', () => {
    const tx = toAccountTransaction({ ...base, accountToId: 101 }, 101);
    expect(tx).toMatchObject({
      type: TransactionType.DEPOSIT,
      amount: '45.67',
      counterpartyAccountId: null,
    });
  });

  it('maps a withdrawal as a negative debit', () => {
    const tx = toAccountTransaction({ ...base, accountFromId: 101 }, 101);
    expect(tx).toMatchObject({
      type: TransactionType.WITHDRAWAL,
      amount: '-45.67',
    });
  });

  it('shows a transfer from both sides', () => {
    const row = { ...base, accountFromId: 101, accountToId: 801 };
    expect(toAccountTransaction(row, 101)).toMatchObject({
      type: TransactionType.TRANSFER_OUT,
      amount: '-45.67',
      counterpartyAccountId: 801,
    });
    expect(toAccountTransaction(row, 801)).toMatchObject({
      type: TransactionType.TRANSFER_IN,
      amount: '45.67',
      counterpartyAccountId: 101,
    });
  });
});
