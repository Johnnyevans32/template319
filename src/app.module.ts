import { ApolloServerPluginLandingPageDisabled } from '@apollo/server/plugin/disabled';
import { ApolloServerPluginLandingPageLocalDefault } from '@apollo/server/plugin/landingPage/default';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { formatGraphQLError } from './common/errors.js';
import { loadConfig } from './config.js';
import { HealthController } from './health/health.controller.js';
import { PrismaModule } from './prisma/prisma.module.js';
import {
  createWalletLoaders,
  GraphQLContext,
} from './wallet/wallet.loaders.js';
import { WalletModule } from './wallet/wallet.module.js';
import { WalletRepository } from './wallet/wallet.repository.js';

@Module({
  imports: [
    PrismaModule,
    WalletModule,
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      imports: [WalletModule],
      inject: [WalletRepository],
      useFactory: (repo: WalletRepository): ApolloDriverConfig => {
        const { graphqlIntrospection } = loadConfig();
        return {
          autoSchemaFile: true,
          sortSchema: true,
          playground: false,
          introspection: graphqlIntrospection,
          plugins: [
            graphqlIntrospection
              ? ApolloServerPluginLandingPageLocalDefault()
              : ApolloServerPluginLandingPageDisabled(),
          ],
          context: (): GraphQLContext => ({
            loaders: createWalletLoaders(repo),
          }),
          formatError: formatGraphQLError,
        };
      },
    }),
  ],
  controllers: [HealthController],
})
export class AppModule {}
