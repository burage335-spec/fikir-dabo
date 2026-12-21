import fs from 'node:fs';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolConfig } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
  var _postgresPoolKey: string | undefined;
}

export function cleanEnvValue(value?: string): string {
  if (!value) return '';
  let trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    trimmed = trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export interface DbConnectionDiagnostics {
  configured: boolean;
  mode: 'connection-string' | 'unix-socket' | 'tcp-host' | 'local-sqlite';
  socketPathExists?: boolean;
  missingVars?: string[];
}

export function getDbConnectionDiagnostics(): DbConnectionDiagnostics {
  const connectionString =
    cleanEnvValue(process.env['POSTGRES_URL']) ||
    cleanEnvValue(process.env['DATABASE_URL']) ||
    cleanEnvValue(process.env['POSTGRES_PRISMA_URL']);

  if (connectionString) {
    return { configured: true, mode: 'connection-string' };
  }

  const host = cleanEnvValue(process.env['SQL_HOST']);
  const user = cleanEnvValue(process.env['SQL_USER']);
  const password = cleanEnvValue(process.env['SQL_PASSWORD']);
  const database = cleanEnvValue(process.env['SQL_DB_NAME']);

  if (host && user && password && database) {
    if (host.startsWith('/')) {
      return {
        configured: true,
        mode: 'unix-socket',
        socketPathExists: fs.existsSync(host),
      };
    }
    return { configured: true, mode: 'tcp-host' };
  }

  const partial = [
    ['SQL_HOST', host],
    ['SQL_USER', user],
    ['SQL_PASSWORD', password],
    ['SQL_DB_NAME', database],
  ].filter(([, v]) => !v);

  if (partial.length > 0 && partial.length < 4) {
    return {
      configured: false,
      mode: 'local-sqlite',
      missingVars: partial.map(([k]) => k),
    };
  }

  return { configured: false, mode: 'local-sqlite' };
}

export function isPgConfigured(): boolean {
  return getDbConnectionDiagnostics().configured;
}

function buildPoolConfig(): { config: PoolConfig; cacheKey: string } {
  const rawConnStr =
    cleanEnvValue(process.env['POSTGRES_URL']) ||
    cleanEnvValue(process.env['DATABASE_URL']) ||
    cleanEnvValue(process.env['POSTGRES_PRISMA_URL']);

  if (rawConnStr) {
    let connStr = rawConnStr;
    let isLocal = false;
    try {
      const parsed = new URL(rawConnStr);
      const h = parsed.hostname.toLowerCase();
      isLocal = h === 'localhost' || h === '127.0.0.1' || h === '::1';
      // Avoid pg sslmode=require conflicting with rejectUnauthorized:false on managed cloud providers
      if (!isLocal && parsed.searchParams.has('sslmode')) {
        const mode = (parsed.searchParams.get('sslmode') || '').toLowerCase();
        if (mode !== 'disable') {
          parsed.searchParams.delete('sslmode');
          connStr = parsed.toString();
        }
      }
    } catch {
      isLocal = rawConnStr.includes('localhost') || rawConnStr.includes('127.0.0.1');
    }

    const disableSsl = rawConnStr.toLowerCase().includes('sslmode=disable');
    return {
      cacheKey: `url:${rawConnStr.length}:${isLocal}:${disableSsl}`,
      config: {
        connectionString: connStr,
        ssl: isLocal || disableSsl ? undefined : { rejectUnauthorized: false },
        max: 10,
        keepAlive: true,
        idleTimeoutMillis: 30000,
        connectionTimeoutMillis: 20000,
      },
    };
  }

  const host = cleanEnvValue(process.env['SQL_HOST']);
  const user = cleanEnvValue(process.env['SQL_USER']);
  const password = cleanEnvValue(process.env['SQL_PASSWORD']);
  const database = cleanEnvValue(process.env['SQL_DB_NAME']);
  const portRaw = Number(cleanEnvValue(process.env['SQL_PORT']) || 5432);
  const port = Number.isFinite(portRaw) && portRaw > 0 ? portRaw : 5432;
  const isUnixSocket = host.startsWith('/');
  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const sslEnv = cleanEnvValue(process.env['SQL_SSL']).toLowerCase();
  const useSsl =
    !isUnixSocket &&
    !isLocalHost &&
    sslEnv !== 'false' &&
    sslEnv !== '0' &&
    sslEnv !== 'disable';

  return {
    cacheKey: `host:${host}:${port}:${database}:${useSsl}`,
    config: {
      host: host || undefined,
      port: isUnixSocket ? undefined : port,
      user: user || undefined,
      password: password || undefined,
      database: database || undefined,
      ssl: useSsl ? { rejectUnauthorized: false } : undefined,
      max: 10,
      keepAlive: true,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 20000,
    },
  };
}

export const createPool = () => {
  const { config, cacheKey } = buildPoolConfig();
  if (!global._postgresPool || global._postgresPoolKey !== cacheKey) {
    if (global._postgresPool) {
      global._postgresPool.end().catch(() => {});
    }
    global._postgresPool = new Pool(config);
    global._postgresPoolKey = cacheKey;
    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

export function getPgPool(): Pool {
  return createPool();
}

export function getPgDb() {
  return drizzle(createPool(), { schema });
}

export const pgDb = getPgDb();
