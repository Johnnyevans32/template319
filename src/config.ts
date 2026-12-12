export interface AppConfig {
  port: number;
  databaseUrl: string;
  dbPoolMax: number;
  /** Enables schema introspection and the Apollo landing page. */
  graphqlIntrospection: boolean;
}

function readInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`);
  }
  return value;
}

/** Reads and validates the environment once at startup; fails fast. */
export function loadConfig(): AppConfig {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error('DATABASE_URL is not set');
  }
  return {
    port: readInt('PORT', 3000),
    databaseUrl,
    dbPoolMax: readInt('DB_POOL_MAX', 10),
    graphqlIntrospection: process.env.GRAPHQL_INTROSPECTION === 'true',
  };
}
