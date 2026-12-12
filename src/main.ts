import 'dotenv/config';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { hostname } from 'node:os';
import { AppModule } from './app.module.js';
import { loadConfig } from './config.js';

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.enableShutdownHooks();
  app.disable('x-powered-by');

  // Lets operators (and the README) see which replica served a request.
  const instance = hostname();
  app.use(
    (
      _req: unknown,
      res: { setHeader(name: string, value: string): void },
      next: () => void,
    ) => {
      res.setHeader('X-Served-By', instance);
      next();
    },
  );

  await app.listen(config.port, '0.0.0.0');
  new Logger('Bootstrap').log(
    `Listening on ${await app.getUrl()} (${instance})`,
  );
}

await bootstrap();
