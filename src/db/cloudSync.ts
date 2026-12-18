import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { eq, notInArray, sql } from 'drizzle-orm';
import { pgDb } from './index.ts';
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
  return Boolean(
    (process.env['SQL_HOST'] &&
      process.env['SQL_USER'] &&
      process.env['SQL_PASSWORD'] &&
      process.env['SQL_DB_NAME']) ||
      process.env['POSTGRES_URL'] ||
      process.env['DATABASE_URL']
  );
}

function saveLocalVersion(ver: number) {
  currentVersion = ver;
  try {
    fs.writeFileSync(VERSION_FILE, String(ver));
  } catch {
    // ignore
  }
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
    const cleanEmail = params.email.trim().toLowerCase();
    const res = await pgDb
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
    return res[0] || null;
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Database query failed. Please try again later.', { cause: error });
  }
}

async function syncRelationalMirrors(): Promise<void> {
  const userRows = sqliteDb
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.email, u.branch_id, u.is_active, r.slug as role_slug
       FROM users u JOIN roles r ON r.id = u.role_id`
    )
    .all() as any[];

  if (userRows.length > 0) {
    await pgDb
      .insert(users)
      .values(
        userRows.map((u) => ({
          uid: `erp:${u.username}`,
          username: String(u.username),
          fullName: String(u.full_name),
          email: String(u.email).trim().toLowerCase(),
          roleSlug: String(u.role_slug || 'pos_cashier'),
          branchId: Number(u.branch_id || 1),
          isActive: Boolean(u.is_active),
          updatedAt: new Date(),
        }))
      )
        .onConflictDoUpdate({
          target: users.email,
          set: {
            username: sql`excluded.username`,
            fullName: sql`excluded.full_name`,
            roleSlug: sql`excluded.role_slug`,
            branchId: sql`excluded.branch_id`,
            isActive: sql`excluded.is_active`,
            updatedAt: sql`excluded.updated_at`,
          },
        });
    const activeEmails = userRows.map((u) => String(u.email).trim().toLowerCase());
    await pgDb.delete(users).where(notInArray(users.email, activeEmails));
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
    await pgDb
      .insert(products)
      .values(
        productRows.map((p) => ({
          code: String(p.code),
          barcode: String(p.barcode),
          name: String(p.name),
          productType: String(p.product_type || 'Finished Good'),
          unit: String(p.unit || 'pcs'),
          costPrice: Number(p.cost_price || 0),
          sellingPrice: Number(p.selling_price || 0),
          isActive: Boolean(p.is_active),
        }))
      )
      .onConflictDoUpdate({
        target: products.code,
        set: {
          barcode: sql`excluded.barcode`,
          name: sql`excluded.name`,
          productType: sql`excluded.product_type`,
          unit: sql`excluded.unit`,
          costPrice: sql`excluded.cost_price`,
          sellingPrice: sql`excluded.selling_price`,
          isActive: sql`excluded.is_active`,
        },
      });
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

export async function pushErpSnapshotToCloudSql(
  actor = 'system',
  includeMirrors = false
): Promise<void> {
  if (!isCloudSqlConfigured()) return;

  const task = async () => {
    try {
      const gzipBuf = exportSnapshotBuffer();
      const b64 = gzipBuf.toString('base64');
      const checksum = crypto.createHash('sha256').update(gzipBuf).digest('hex');

      if (checksum !== lastChecksum || currentVersion === 0) {
        const nextVersion = currentVersion + 1;
        await pgDb
          .insert(erpSnapshots)
          .values({
            key: 'main',
            version: nextVersion,
            payloadGzipB64: b64,
            checksumSha256: checksum,
            updatedBy: actor,
            updatedAt: new Date(),
          })
          .onConflictDoUpdate({
            target: erpSnapshots.key,
            set: {
              version: nextVersion,
              payloadGzipB64: b64,
              checksumSha256: checksum,
              updatedBy: actor,
              updatedAt: new Date(),
            },
          });
        lastChecksum = checksum;
        saveLocalVersion(nextVersion);
      }

      if (includeMirrors) {
        await syncRelationalMirrors();
      }
    } catch (error) {
      console.error('Cloud SQL persistence sync failed:', error);
      throw new Error('Database persistence failed. Please try again later.', { cause: error });
    }
  };

  writeQueue = writeQueue.then(task, task);
  return writeQueue;
}

export async function ensureCloudSqlReady(): Promise<void> {
  if (!isCloudSqlConfigured() || cloudReady) return;
  if (!readyPromise) {
    readyPromise = (async () => {
      try {
        const existing = await pgDb
          .select()
          .from(erpSnapshots)
          .where(eq(erpSnapshots.key, 'main'))
          .limit(1);

        const remote = existing[0];
        if (remote && (!hadExistingLocalDb || remote.version > currentVersion)) {
          const gzipBuf = Buffer.from(remote.payloadGzipB64, 'base64');
          importSnapshotBuffer(gzipBuf);
          lastChecksum = remote.checksumSha256;
          saveLocalVersion(remote.version);
          await syncRelationalMirrors();
        } else if (!remote) {
          await pushErpSnapshotToCloudSql('initial-seed', true);
        } else {
          lastChecksum = remote.checksumSha256;
          await syncRelationalMirrors();
        }
        cloudReady = true;
      } catch (error) {
        readyPromise = null;
        console.error('Cloud SQL initialization failed:', error);
        throw new Error('Database connection failed. Please try again later.', { cause: error });
      }
    })();
  }
  return readyPromise;
}
