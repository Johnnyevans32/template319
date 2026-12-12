import { Module } from '@nestjs/common';
import { AccountResolver } from './account.resolver.js';
import { LedgerResolver } from './ledger.resolver.js';
import { LedgerService } from './ledger.service.js';
import { UserResolver } from './user.resolver.js';
import { WalletRepository } from './wallet.repository.js';

@Module({
  providers: [
    WalletRepository,
    LedgerService,
    UserResolver,
    AccountResolver,
    LedgerResolver,
  ],
  exports: [WalletRepository],
})
export class WalletModule {}
