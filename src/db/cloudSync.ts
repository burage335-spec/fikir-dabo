import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { eq, notInArray, sql } from 'drizzle-orm';
import {
  getDbConnectionDiagnostics,
  getPgDb,
  getPgPool,
  isPgConfigured,
} from './index.ts';
import {
  branches,
  employees,
  erpSnapshots,
  posTransactions,
  products,
  users,
} from './schema.ts';
import {
  DATA_DIR,
  db as sqliteDb,
  exportSnapshotBuffer,
  hadExistingLocalDb,
  importSnapshotBuffer,
} from '../../server/db.ts';

const VERSION_FILE = path.resolve(DATA_DIR, '.cloudsql_version');

let readyPromise: Promise<void> | null = null;
let cloudReady = false;
let schemaReady = false;
let lastDbError: { code: string; message: string } | null = null;
let currentVersion = (() => {
  try {
    if (fs.existsSync(VERSION_FILE)) {
      const n = Number(fs.readFileSync(VERSION_FILE, 'utf8').trim());
      return Number.isFinite(n) && n >= 0 ? n : 0;
    }
  } catch {
    // ignore
  }
  return 0;
})();
let lastChecksum = '';
let writeQueue: Promise<void> = Promise.resolve();

export function isCloudSqlConfigured(): boolean {
  return isPgConfigured();
}

export function isCloudSqlReady(): boolean {
  return cloudReady;
}

export function getLastDbError(): { code: string; message: string } | null {
  return lastDbError;
}

function saveLocalVersion(ver: number) {
  currentVersion = ver;
  try {
    fs.writeFileSync(VERSION_FILE, String(ver));
  } catch {
    // ignore
  }
}

function extractPgErrorCode(error: unknown): string {
  const err = error as any;
  return String(err?.code || err?.cause?.code || '');
}

function extractPgErrorMessage(error: unknown): string {
  const err = error as any;
  return String(err?.message || err?.cause?.message || '');
}

function isTransientPgError(error: unknown): boolean {
  const code = extractPgErrorCode(error);
  const msg = extractPgErrorMessage(error).toLowerCase();
  if (
    code === '57P03' || // cannot_connect_now (database starting up)
    code === '53300' || // too_many_connections
    code === '08000' ||
    code === '08003' ||
    code === '08006' ||
    code === 'ECONNRESET' ||
    code === 'ETIMEDOUT' ||
    code === 'EPIPE' ||
    code === 'ECONNREFUSED'
  ) {
    return true;
  }
  return (
    msg.includes('connection terminated') ||
    msg.includes('timeout expired') ||
    msg.includes('timeout') ||
    msg.includes('the database system is starting up') ||
    msg.includes('server closed the connection') ||
    msg.includes('socket hang up')
  );
}

function formatUserFacingDbError(error: unknown): { code: string; message: string } {
  const diag = getDbConnectionDiagnostics();
  const code = extractPgErrorCode(error) || 'DB_ERROR';
  const raw = extractPgErrorMessage(error).toLowerCase();

  if (diag.mode === 'unix-socket' && diag.socketPathExists === false) {
    return {
      code: 'UNIX_SOCKET_MISSING',
      message:
        'Database connection failed: SQL_HOST points to a Google Cloud SQL Unix socket that does not exist on this host. On Vercel, remove SQL_HOST and set POSTGRES_URL or DATABASE_URL to a public PostgreSQL URL.',
    };
  }
  if (code === 'ENOENT' && raw.includes('cloudsql')) {
    return {
      code: 'UNIX_SOCKET_MISSING',
      message:
        'Database connection failed: Cloud SQL Unix socket is unavailable here. Set POSTGRES_URL or DATABASE_URL to a public PostgreSQL connection string.',
    };
  }
  if (code === '28P01' || code === '28000' || raw.includes('password authentication failed')) {
    return {
      code: 'AUTH_FAILED',
      message: 'Database authentication failed. Verify the database username and password in environment variables.',
    };
  }
  if (code === '3D000' || (raw.includes('database') && raw.includes('does not exist'))) {
    return {
      code: 'DB_NOT_FOUND',
      message: 'Configured PostgreSQL database name does not exist. Check SQL_DB_NAME or DATABASE_URL.',
    };
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return {
      code: 'HOST_NOT_FOUND',
      message: 'Database host could not be resolved. Check your PostgreSQL host or connection URL.',
    };
  }
  if (code === 'ECONNREFUSED') {
    return {
      code: 'CONNECTION_REFUSED',
      message: 'Database refused the connection. Confirm PostgreSQL is running and allows external connections.',
    };
  }
  if (
    code === 'SELF_SIGNED_CERT_IN_CHAIN' ||
    code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' ||
    raw.includes('pg_hba.conf') ||
    raw.includes('ssl')
  ) {
    return {
      code: 'SSL_ERROR',
      message: 'Database SSL negotiation failed. Verify SSL settings on your PostgreSQL connection string.',
    };
  }
  if (code === '42501' || raw.includes('permission denied')) {
    return {
      code: 'PERMISSION_DENIED',
      message: 'Database user lacks required permissions for this schema or table.',
    };
  }
  if (isTransientPgError(error)) {
    return {
      code: code === 'DB_ERROR' ? 'DB_TIMEOUT' : code,
      message: 'Database is waking up or temporarily unreachable. Please retry in a few seconds.',
    };
  }

  return {
    code,
    message: 'Database connection failed. Please try again later.',
  };
}

async function withPgRetry<T>(fn: () => Promise<T>, maxAttempts = 3): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await fn();
    } catch (error) {
      lastErr = error;
      if (attempt >= maxAttempts || !isTransientPgError(error)) {
        throw error;
      }
      const delayMs = attempt === 1 ? 500 : 1500;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastErr;
}

async function ensurePgSchema(): Promise<void> {
  if (schemaReady) return;
  const pool = getPgPool();
  await withPgRetry(async () => {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id serial PRIMARY KEY,
        uid text NOT NULL UNIQUE,
        username text NOT NULL UNIQUE,
        full_name text NOT NULL,
        email text NOT NULL UNIQUE,
        role_slug text NOT NULL DEFAULT 'pos_cashier',
        branch_id integer NOT NULL DEFAULT 1,
        is_active boolean NOT NULL DEFAULT true,
        created_at timestamp DEFAULT now(),
        updated_at timestamp DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS branches (
        id serial PRIMARY KEY,
        code text NOT NULL UNIQUE,
        name text NOT NULL,
        address text NOT NULL,
        phone text NOT NULL,
        manager_name text NOT NULL,
        is_main boolean NOT NULL DEFAULT false,
        is_active boolean NOT NULL DEFAULT true,
        created_at timestamp DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS products (
        id serial PRIMARY KEY,
        code text NOT NULL UNIQUE,
        barcode text NOT NULL UNIQUE,
        name text NOT NULL,
        product_type text NOT NULL DEFAULT 'Finished Good',
        unit text NOT NULL DEFAULT 'pcs',
        cost_price double precision NOT NULL DEFAULT 0,
        selling_price double precision NOT NULL DEFAULT 0,
        is_active boolean NOT NULL DEFAULT true,
        created_at timestamp DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS employees (
        id serial PRIMARY KEY,
        emp_code text NOT NULL UNIQUE,
        full_name text NOT NULL,
        full_name_am text,
        position text NOT NULL,
        position_am text,
        branch_id integer NOT NULL DEFAULT 1,
        basic_salary double precision NOT NULL DEFAULT 0,
        status text NOT NULL DEFAULT 'Active'
      );

      CREATE TABLE IF NOT EXISTS pos_transactions (
        id serial PRIMARY KEY,
        receipt_no text NOT NULL UNIQUE,
        branch_id integer NOT NULL DEFAULT 1,
        total_amount double precision NOT NULL DEFAULT 0,
        payment_method text NOT NULL,
        status text NOT NULL DEFAULT 'Completed',
        created_at text NOT NULL
      );

      CREATE TABLE IF NOT EXISTS erp_snapshots (
        key text PRIMARY KEY,
        version integer NOT NULL DEFAULT 1,
        payload_gzip_b64 text NOT NULL,
        checksum_sha256 text NOT NULL,
        updated_by text NOT NULL DEFAULT 'system',
        updated_at timestamp DEFAULT now()
      );
    `);
  });
  schemaReady = true;
}

export async function upsertCloudUser(params: {
  uid: string;
  username: string;
  fullName: string;
  email: string;
  roleSlug: string;
  branchId: number;
  isActive: boolean;
}) {
  if (!isCloudSqlConfigured()) return null;
  try {
    const pgDb = getPgDb();
    const cleanEmail = params.email.trim().toLowerCase();
    const runUpsert = () =>
      pgDb
        .insert(users)
        .values({
          uid: params.uid,
          username: params.username,
          fullName: params.fullName,
          email: cleanEmail,
          roleSlug: params.roleSlug,
          branchId: params.branchId,
          isActive: params.isActive,
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: users.email,
          set: {
            uid: params.uid,
            username: params.username,
            fullName: params.fullName,
            roleSlug: params.roleSlug,
            branchId: params.branchId,
            isActive: params.isActive,
            updatedAt: new Date(),
          },
        })
        .returning();

    let res;
    try {
      res = await runUpsert();
    } catch (err) {
      if (extractPgErrorCode(err) === '42P01') {
        await ensurePgSchema();
        res = await runUpsert();
      } else {
        throw err;
      }
    }
    return res[0] || null;
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

async function syncRelationalMirrors(): Promise<void> {
  const pgDb = getPgDb();

  const userRows = sqliteDb
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.email, u.branch_id, u.is_active, r.slug as role_slug
       FROM users u JOIN roles r ON r.id = u.role_id`
    )
    .all() as any[];

  if (userRows.length > 0) {
    const activeEmails = userRows.map((u) => String(u.email).trim().toLowerCase());
    await pgDb.delete(users).where(notInArray(users.email, activeEmails));

    for (const u of userRows) {
      const email = String(u.email).trim().toLowerCase();
      const username = String(u.username);
      const uid = `erp:${username}`;

      // Clear any stale conflicting row holding the same username or uid under a different email
      await pgDb
        .delete(users)
        .where(
          sql`${users.email} <> ${email} AND (${users.username} = ${username} OR ${users.uid} = ${uid})`
        );

      await pgDb
        .insert(users)
        .values({
          uid,
          username,
          fullName: String(u.full_name),
          email,
          roleSlug: String(u.role_slug || 'pos_cashier'),
          branchId: Number(u.branch_id || 1),
          isActive: Boolean(u.is_active),
          updatedAt: new Date(),
        })
        .onConflictDoUpdate({
          target: users.email,
          set: {
            username,
            fullName: String(u.full_name),
            roleSlug: String(u.role_slug || 'pos_cashier'),
            branchId: Number(u.branch_id || 1),
            isActive: Boolean(u.is_active),
            updatedAt: new Date(),
          },
        });
    }
  }

  const branchRows = sqliteDb.prepare('SELECT * FROM branches').all() as any[];
  if (branchRows.length > 0) {
    await pgDb
      .insert(branches)
      .values(
        branchRows.map((b) => ({
          code: String(b.code),
          name: String(b.name),
          address: String(b.address || ''),
          phone: String(b.phone || ''),
          managerName: String(b.manager_name || ''),
          isMain: Boolean(b.is_main),
          isActive: Boolean(b.is_active),
        }))
      )
      .onConflictDoUpdate({
        target: branches.code,
        set: {
          name: sql`excluded.name`,
          address: sql`excluded.address`,
          phone: sql`excluded.phone`,
          managerName: sql`excluded.manager_name`,
          isMain: sql`excluded.is_main`,
          isActive: sql`excluded.is_active`,
        },
      });
  }

  const productRows = sqliteDb.prepare('SELECT * FROM products').all() as any[];
  if (productRows.length > 0) {
    for (const p of productRows) {
      const code = String(p.code);
      const barcode = String(p.barcode);
      await pgDb
        .delete(products)
        .where(sql`${products.code} <> ${code} AND ${products.barcode} = ${barcode}`);
      await pgDb
        .insert(products)
        .values({
          code,
          barcode,
          name: String(p.name),
          productType: String(p.product_type || 'Finished Good'),
          unit: String(p.unit || 'pcs'),
          costPrice: Number(p.cost_price || 0),
          sellingPrice: Number(p.selling_price || 0),
          isActive: Boolean(p.is_active),
        })
        .onConflictDoUpdate({
          target: products.code,
          set: {
            barcode,
            name: String(p.name),
            productType: String(p.product_type || 'Finished Good'),
            unit: String(p.unit || 'pcs'),
            costPrice: Number(p.cost_price || 0),
            sellingPrice: Number(p.selling_price || 0),
            isActive: Boolean(p.is_active),
          },
        });
    }
  }

  const empRows = sqliteDb.prepare('SELECT * FROM employees').all() as any[];
  if (empRows.length > 0) {
    await pgDb
      .insert(employees)
      .values(
        empRows.map((e) => ({
          empCode: String(e.emp_code),
          fullName: String(e.full_name),
          fullNameAm: e.full_name_am ? String(e.full_name_am) : null,
          position: String(e.position),
          positionAm: e.position_am ? String(e.position_am) : null,
          branchId: Number(e.branch_id || 1),
          basicSalary: Number(e.basic_salary || 0),
          status: String(e.status || 'Active'),
        }))
      )
      .onConflictDoUpdate({
        target: employees.empCode,
        set: {
          fullName: sql`excluded.full_name`,
          fullNameAm: sql`excluded.full_name_am`,
          position: sql`excluded.position`,
          positionAm: sql`excluded.position_am`,
          branchId: sql`excluded.branch_id`,
          basicSalary: sql`excluded.basic_salary`,
          status: sql`excluded.status`,
        },
      });
  }

  const txRows = sqliteDb
    .prepare('SELECT receipt_no, branch_id, total_amount, payment_method, status, created_at FROM pos_transactions')
    .all() as any[];
  if (txRows.length > 0) {
    await pgDb
      .insert(posTransactions)
      .values(
        txRows.map((t) => ({
          receiptNo: String(t.receipt_no),
          branchId: Number(t.branch_id || 1),
          totalAmount: Number(t.total_amount || 0),
          paymentMethod: String(t.payment_method),
          status: String(t.status || 'Completed'),
          createdAt: String(t.created_at),
        }))
      )
      .onConflictDoUpdate({
        target: posTransactions.receiptNo,
        set: {
          totalAmount: sql`excluded.total_amount`,
          status: sql`excluded.status`,
        },
      });
    const activeReceipts = txRows.map((t) => String(t.receipt_no));
    await pgDb.delete(posTransactions).where(notInArray(posTransactions.receiptNo, activeReceipts));
  } else {
    await pgDb.delete(posTransactions);
  }
}

let lastVersionCheckMs = 0;
const VERSION_CHECK_INTERVAL_MS = 5000;

export async function pushErpSnapshotToCloudSql(
  actor = 'system',
  includeMirrors = false
): Promise<void> {
  if (!isCloudSqlConfigured()) return;

  const task = async () => {
    try {
      const pgDb = getPgDb();
      const gzipBuf = exportSnapshotBuffer();
      const b64 = gzipBuf.toString('base64');
      const checksum = crypto.createHash('sha256').update(gzipBuf).digest('hex');

      if (checksum !== lastChecksum || currentVersion === 0) {
        const doUpsert = () =>
          pgDb
            .insert(erpSnapshots)
            .values({
              key: 'main',
              version: Math.max(1, currentVersion + 1),
              payloadGzipB64: b64,
              checksumSha256: checksum,
              updatedBy: actor,
              updatedAt: new Date(),
            })
            .onConflictDoUpdate({
              target: erpSnapshots.key,
              set: {
                // Atomic increment prevents two instances sharing one DB from colliding on version numbers
                version: sql`${erpSnapshots.version} + 1`,
                payloadGzipB64: b64,
                checksumSha256: checksum,
                updatedBy: actor,
                updatedAt: new Date(),
              },
            })
            .returning({ version: erpSnapshots.version });

        let rows;
        try {
          rows = await withPgRetry(doUpsert);
        } catch (err) {
          if (extractPgErrorCode(err) === '42P01') {
            await ensurePgSchema();
            rows = await withPgRetry(doUpsert);
          } else {
            throw err;
          }
        }
        const savedVersion = Number(rows?.[0]?.version || currentVersion + 1);
        lastChecksum = checksum;
        saveLocalVersion(savedVersion);
        lastVersionCheckMs = Date.now();
      }

      if (includeMirrors) {
        await withPgRetry(() => syncRelationalMirrors(), 2);
      }
      lastDbError = null;
    } catch (error) {
      const formatted = formatUserFacingDbError(error);
      lastDbError = formatted;
      console.error('Cloud SQL persistence sync failed:', error);
      throw new Error(formatted.message, { cause: error });
    }
  };

  writeQueue = writeQueue.then(task, task);
  return writeQueue;
}

async function refreshFromRemoteIfNewer(): Promise<void> {
  const pgDb = getPgDb();
  const verRows = await withPgRetry(() =>
    pgDb
      .select({ version: erpSnapshots.version, checksumSha256: erpSnapshots.checksumSha256 })
      .from(erpSnapshots)
      .where(eq(erpSnapshots.key, 'main'))
      .limit(1)
  );
  const remoteMeta = verRows[0];
  lastVersionCheckMs = Date.now();
  if (!remoteMeta) return;
  if (remoteMeta.version <= currentVersion || remoteMeta.checksumSha256 === lastChecksum) {
    return;
  }
  const fullRows = await withPgRetry(() =>
    pgDb
      .select()
      .from(erpSnapshots)
      .where(eq(erpSnapshots.key, 'main'))
      .limit(1)
  );
  const remote = fullRows[0];
  if (remote && remote.payloadGzipB64 && remote.version > currentVersion) {
    const gzipBuf = Buffer.from(remote.payloadGzipB64, 'base64');
    importSnapshotBuffer(gzipBuf);
    lastChecksum = remote.checksumSha256;
    saveLocalVersion(remote.version);
  }
}

export async function ensureCloudSqlReady(forceVersionCheck = false): Promise<void> {
  if (!isCloudSqlConfigured()) return;
  if (cloudReady) {
    if (!forceVersionCheck && Date.now() - lastVersionCheckMs < VERSION_CHECK_INTERVAL_MS) {
      return;
    }
    const checkTask = async () => {
      try {
        await refreshFromRemoteIfNewer();
        lastDbError = null;
      } catch (error) {
        // Non-fatal during routine refresh; keep serving existing local snapshot if transient error hits
        const formatted = formatUserFacingDbError(error);
        lastDbError = formatted;
        console.error('Cloud SQL version refresh warning:', error);
      }
    };
    writeQueue = writeQueue.then(checkTask, checkTask);
    return writeQueue;
  }
  if (!readyPromise) {
    readyPromise = (async () => {
      const diag = getDbConnectionDiagnostics();
      if (diag.mode === 'unix-socket' && diag.socketPathExists === false) {
        const formatted = formatUserFacingDbError(new Error('ENOENT cloudsql socket missing'));
        lastDbError = formatted;
        readyPromise = null;
        throw new Error(formatted.message);
      }

      try {
        const pgDb = getPgDb();
        const selectSnapshot = () =>
          pgDb
            .select()
            .from(erpSnapshots)
            .where(eq(erpSnapshots.key, 'main'))
            .limit(1);

        let existing;
        try {
          existing = await withPgRetry(selectSnapshot);
        } catch (err) {
          if (extractPgErrorCode(err) === '42P01') {
            await ensurePgSchema();
            existing = await withPgRetry(selectSnapshot);
          } else {
            throw err;
          }
        }

        const remote = existing[0];
        if (remote && remote.payloadGzipB64 && (!hadExistingLocalDb || remote.version > currentVersion)) {
          const gzipBuf = Buffer.from(remote.payloadGzipB64, 'base64');
          importSnapshotBuffer(gzipBuf);
          lastChecksum = remote.checksumSha256;
          saveLocalVersion(remote.version);
          // Best-effort relational mirror refresh; never block login if snapshot hydrated cleanly
          syncRelationalMirrors().catch((mirrorErr) => {
            console.error('Non-fatal mirror sync warning after hydration:', mirrorErr);
          });
        } else if (!remote) {
          await pushErpSnapshotToCloudSql('initial-seed', false);
          syncRelationalMirrors().catch((mirrorErr) => {
            console.error('Non-fatal initial mirror sync warning:', mirrorErr);
          });
        } else {
          lastChecksum = remote.checksumSha256;
          syncRelationalMirrors().catch((mirrorErr) => {
            console.error('Non-fatal mirror sync warning:', mirrorErr);
          });
        }
        cloudReady = true;
        lastVersionCheckMs = Date.now();
        lastDbError = null;
      } catch (error) {
        readyPromise = null;
        const formatted = formatUserFacingDbError(error);
        lastDbError = formatted;
        console.error('Cloud SQL initialization failed:', error);
        throw new Error(formatted.message, { cause: error });
      }
    })();
  }
  return readyPromise;
}
