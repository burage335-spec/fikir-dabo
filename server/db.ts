import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { evaluatePasswordPolicy } from '../src/passwordPolicy.ts';
import { computeNetToGrossPayrollItem, round2 } from '../src/utils/payrollCalc.ts';

export const IS_SERVERLESS = Boolean(
  process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.NETLIFY
);
export const DATA_DIR = IS_SERVERLESS
  ? path.join(os.tmpdir(), 'fikir_erp_data')
  : path.resolve(process.cwd(), 'data');
export const BACKUP_DIR = path.resolve(DATA_DIR, 'backups');
export const DB_PATH = path.resolve(DATA_DIR, 'fikir_erp.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

export const hadExistingLocalDb = fs.existsSync(DB_PATH) && fs.statSync(DB_PATH).size > 0;

let _db = new DatabaseSync(DB_PATH);
_db.exec('PRAGMA journal_mode = WAL;');
_db.exec('PRAGMA foreign_keys = ON;');

export const db: DatabaseSync = new Proxy({} as DatabaseSync, {
  get(_target, prop) {
    const val = (_db as any)[prop];
    return typeof val === 'function' ? val.bind(_db) : val;
  },
});

export function exportSnapshotBuffer(): Buffer {
  _db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  const raw = fs.readFileSync(DB_PATH);
  return zlib.gzipSync(raw);
}

export function importSnapshotBuffer(gzipBuf: Buffer): void {
  const raw = zlib.gunzipSync(gzipBuf);
  if (raw.length < 100 || raw.subarray(0, 15).toString('utf8') !== 'SQLite format 3') {
    throw new Error('Invalid database snapshot payload.');
  }
  const tmpPath = `${DB_PATH}.restore.tmp`;
  fs.writeFileSync(tmpPath, raw);
  _db.close();
  try {
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(DB_PATH + suffix)) {
        fs.unlinkSync(DB_PATH + suffix);
      }
    }
    fs.renameSync(tmpPath, DB_PATH);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    _db = new DatabaseSync(DB_PATH);
    _db.exec('PRAGMA journal_mode = WAL;');
    _db.exec('PRAGMA foreign_keys = ON;');
    throw err;
  }
  _db = new DatabaseSync(DB_PATH);
  _db.exec('PRAGMA journal_mode = WAL;');
  _db.exec('PRAGMA foreign_keys = ON;');
  initDatabase();
}

export function hashPassword(password: string, existingSalt?: string): string {
  const salt = existingSalt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, original] = parts;
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  const a = Buffer.from(original, 'hex');
  const b = Buffer.from(derived, 'hex');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

let _cachedCredentialKey: Buffer | null = null;

function getCredentialCipherKey(): Buffer {
  if (_cachedCredentialKey) return _cachedCredentialKey;
  const envSecret = process.env.CREDENTIAL_CIPHER_KEY || process.env.SESSION_SECRET;
  if (envSecret && envSecret.trim()) {
    _cachedCredentialKey = crypto.createHash('sha256').update(envSecret.trim()).digest();
    return _cachedCredentialKey;
  }
  const existing = db.prepare("SELECT value FROM system_settings WHERE key = 'credential_cipher_key'").get() as { value: string } | undefined;
  let hexKey = existing?.value?.trim();
  if (!hexKey || !/^[a-f0-9]{64}$/i.test(hexKey)) {
    hexKey = crypto.randomBytes(32).toString('hex');
    db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('credential_cipher_key', ?)").run(hexKey);
  }
  _cachedCredentialKey = Buffer.from(hexKey, 'hex');
  return _cachedCredentialKey;
}

export function encryptCredential(plainText: string): string {
  const key = getCredentialCipherKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptCredential(cipherText: string | null | undefined): string | null {
  if (!cipherText || typeof cipherText !== 'string') return null;
  const parts = cipherText.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const key = getCredentialCipherKey();
    const iv = Buffer.from(parts[1], 'hex');
    const tag = Buffer.from(parts[2], 'hex');
    const encrypted = Buffer.from(parts[3], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

const PASSWORD_UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
const PASSWORD_LOWER = 'abcdefghjkmnpqrstuvwxyz';
const PASSWORD_DIGITS = '23456789';
const PASSWORD_SPECIAL = '!@#$%&*-_?';
const PASSWORD_ALL = PASSWORD_UPPER + PASSWORD_LOWER + PASSWORD_DIGITS + PASSWORD_SPECIAL;

export function generateSystemPassword(length = 10): string {
  const targetLen = Math.max(8, length);
  const chars: string[] = [
    PASSWORD_UPPER[crypto.randomInt(0, PASSWORD_UPPER.length)],
    PASSWORD_UPPER[crypto.randomInt(0, PASSWORD_UPPER.length)],
    PASSWORD_LOWER[crypto.randomInt(0, PASSWORD_LOWER.length)],
    PASSWORD_LOWER[crypto.randomInt(0, PASSWORD_LOWER.length)],
    PASSWORD_LOWER[crypto.randomInt(0, PASSWORD_LOWER.length)],
    PASSWORD_DIGITS[crypto.randomInt(0, PASSWORD_DIGITS.length)],
    PASSWORD_DIGITS[crypto.randomInt(0, PASSWORD_DIGITS.length)],
    PASSWORD_SPECIAL[crypto.randomInt(0, PASSWORD_SPECIAL.length)],
  ];
  while (chars.length < targetLen) {
    chars.push(PASSWORD_ALL[crypto.randomInt(0, PASSWORD_ALL.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i];
    chars[i] = chars[j];
    chars[j] = tmp;
  }
  const candidate = chars.join('');
  return evaluatePasswordPolicy(candidate).valid ? candidate : generateSystemPassword(targetLen);
}

export function buildSystemUsername(fullName: string, excludeUserId?: number): string {
  const cleaned = String(fullName || '')
    .replace(/\([^)]*\)/g, ' ')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .trim();
  const parts = cleaned.split(/\s+/).filter(Boolean);
  const rawBase = parts.length >= 2 ? `${parts[0]}.${parts[1]}` : (parts[0] || 'staff');
  const base = rawBase.slice(0, 22) || 'staff';
  const existsStmt = excludeUserId
    ? db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ? LIMIT 1')
    : db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1');
  const checkTaken = (candidate: string) =>
    excludeUserId ? Boolean(existsStmt.get(candidate, excludeUserId)) : Boolean(existsStmt.get(candidate));

  if (!checkTaken(base)) return base;
  for (let i = 2; i <= 999; i++) {
    const candidate = `${base.slice(0, 18)}${i}`;
    if (!checkTaken(candidate)) return candidate;
  }
  return `${base.slice(0, 14)}.${crypto.randomBytes(2).toString('hex')}`;
}

export function buildInternalEmailForUsername(username: string): string {
  const clean = username.toLowerCase().replace(/[^a-z0-9._-]/g, '');
  const candidate = `${clean}@staff.fikirbakery.local`;
  const check = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1');
  if (!check.get(candidate)) return candidate;
  return `${clean}.${crypto.randomBytes(2).toString('hex')}@staff.fikirbakery.local`;
}

export function inferRoleIdForEmployee(
  position: string,
  departmentName: string,
  rolesBySlug: Map<string, number>,
  fallbackRoleId: number
): number {
  const text = `${position || ''} ${departmentName || ''}`.toLowerCase();
  const pick = (slug: string) => rolesBySlug.get(slug);
  if (text.includes('owner')) return pick('owner') ?? fallbackRoleId;
  if (text.includes('general manager') || text.includes('manager')) return pick('general_manager') ?? fallbackRoleId;
  if (text.includes('cashier') || text.includes('sales') || text.includes('counter')) return pick('pos_cashier') ?? fallbackRoleId;
  if (text.includes('store') || text.includes('inventory') || text.includes('warehouse')) return pick('inventory_manager') ?? fallbackRoleId;
  if (text.includes('purchas') || text.includes('procure')) return pick('purchasing_officer') ?? fallbackRoleId;
  if (text.includes('baker') || text.includes('injera') || text.includes('pastry') || text.includes('chef') || text.includes('dough') || text.includes('flour') || text.includes('mill')) {
    return pick('production_manager') ?? fallbackRoleId;
  }
  if (text.includes('hr') || text.includes('human')) return pick('hr_manager') ?? fallbackRoleId;
  if (text.includes('accountant') || text.includes('finance')) return pick('accountant') ?? fallbackRoleId;
  if (text.includes('expense') || text.includes('payroll')) return pick('expense_payroll_officer') ?? fallbackRoleId;
  if (text.includes('it ') || text.includes('system')) return pick('it_admin') ?? fallbackRoleId;
  if (text.includes('supervisor') || text.includes('head') || text.includes('lead')) return pick('supervisor') ?? fallbackRoleId;
  return pick('pos_cashier') ?? fallbackRoleId;
}

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS branches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      address TEXT NOT NULL,
      phone TEXT NOT NULL,
      manager_name TEXT NOT NULL,
      is_main INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS warehouses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'General',
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS departments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      name_am TEXT,
      supervisor_name TEXT
    );

    CREATE TABLE IF NOT EXISTS roles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      description TEXT NOT NULL,
      is_system INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS role_permissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_id INTEGER NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
      module TEXT NOT NULL,
      can_view INTEGER NOT NULL DEFAULT 0,
      can_create INTEGER NOT NULL DEFAULT 0,
      can_edit INTEGER NOT NULL DEFAULT 0,
      can_approve INTEGER NOT NULL DEFAULT 0,
      can_delete INTEGER NOT NULL DEFAULT 0,
      can_export INTEGER NOT NULL DEFAULT 0,
      UNIQUE(role_id, module)
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      credential_cipher TEXT,
      is_temp_password INTEGER NOT NULL DEFAULT 1,
      password_changed_at TEXT,
      role_id INTEGER NOT NULL REFERENCES roles(id),
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      department_id INTEGER REFERENCES departments(id),
      is_active INTEGER NOT NULL DEFAULT 1,
      last_login TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ip_address TEXT,
      user_agent TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS auth_handoffs (
      code TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS login_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      success INTEGER NOT NULL,
      ip_address TEXT,
      note TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      username TEXT NOT NULL,
      module TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT,
      entity_id TEXT,
      details TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      type TEXT NOT NULL DEFAULT 'Finished Good',
      description TEXT
    );

    CREATE TABLE IF NOT EXISTS products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      barcode TEXT NOT NULL UNIQUE,
      barcode_format TEXT NOT NULL DEFAULT 'EAN13',
      name TEXT NOT NULL,
      category_id INTEGER NOT NULL REFERENCES categories(id),
      product_type TEXT NOT NULL DEFAULT 'Finished Good',
      unit TEXT NOT NULL DEFAULT 'pcs',
      cost_price REAL NOT NULL DEFAULT 0,
      selling_price REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 15,
      tax_inclusive INTEGER NOT NULL DEFAULT 0,
      reorder_level REAL NOT NULL DEFAULT 10,
      is_weight_based INTEGER NOT NULL DEFAULT 0,
      track_expiry INTEGER NOT NULL DEFAULT 1,
      image_url TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS product_images (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      image_url TEXT NOT NULL,
      caption TEXT,
      is_primary INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS barcodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
      barcode_value TEXT NOT NULL UNIQUE,
      format TEXT NOT NULL DEFAULT 'CODE128',
      batch_number TEXT,
      expiry_date TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS inventory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      batch_number TEXT NOT NULL DEFAULT 'BATCH-001',
      expiry_date TEXT,
      qty_on_hand REAL NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL DEFAULT 0,
      received_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(warehouse_id, product_id, batch_number)
    );

    CREATE TABLE IF NOT EXISTS stock_movements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      batch_number TEXT,
      movement_type TEXT NOT NULL,
      qty_change REAL NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      reference_type TEXT,
      reference_id TEXT,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stock_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transfer_no TEXT NOT NULL UNIQUE,
      from_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      to_warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      batch_number TEXT NOT NULL,
      qty REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'In Transit',
      notes TEXT,
      requested_by INTEGER REFERENCES users(id),
      received_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      received_at TEXT
    );

    CREATE TABLE IF NOT EXISTS stock_adjustments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      adjustment_no TEXT NOT NULL UNIQUE,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      batch_number TEXT NOT NULL,
      reason TEXT NOT NULL,
      qty_change REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      notes TEXT,
      requested_by INTEGER REFERENCES users(id),
      approved_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stock_issue_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      issue_number TEXT NOT NULL UNIQUE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      department_name TEXT NOT NULL,
      recipient_name TEXT NOT NULL,
      issue_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending Approval',
      total_cost REAL NOT NULL DEFAULT 0,
      notes TEXT,
      requested_by INTEGER REFERENCES users(id),
      approved_by INTEGER REFERENCES users(id),
      issued_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS stock_issue_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      issue_id INTEGER NOT NULL REFERENCES stock_issue_orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      batch_number TEXT,
      qty REAL NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS store_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_no TEXT NOT NULL UNIQUE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      department_name TEXT NOT NULL,
      requested_by_name TEXT NOT NULL,
      request_date TEXT NOT NULL,
      needed_by_date TEXT,
      status TEXT NOT NULL DEFAULT 'Pending',
      total_est_cost REAL NOT NULL DEFAULT 0,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      approved_by INTEGER REFERENCES users(id),
      approved_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS store_request_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_id INTEGER NOT NULL REFERENCES store_requests(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      qty REAL NOT NULL,
      unit TEXT NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL DEFAULT 0,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS suppliers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      contact_person TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT,
      address TEXT,
      tin_number TEXT,
      payment_terms TEXT DEFAULT 'Net 30',
      balance REAL NOT NULL DEFAULT 0,
      rating REAL NOT NULL DEFAULT 4.8,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_number TEXT NOT NULL UNIQUE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      order_date TEXT NOT NULL,
      expected_date TEXT,
      status TEXT NOT NULL DEFAULT 'Pending Approval',
      subtotal REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      approved_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      po_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      qty_ordered REAL NOT NULL,
      qty_received REAL NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL,
      tax_rate REAL NOT NULL DEFAULT 15
    );

    CREATE TABLE IF NOT EXISTS goods_received_notes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      grn_number TEXT NOT NULL UNIQUE,
      po_id INTEGER NOT NULL REFERENCES purchase_orders(id),
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      received_date TEXT NOT NULL,
      total_value REAL NOT NULL,
      received_by INTEGER REFERENCES users(id),
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS supplier_invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT NOT NULL UNIQUE,
      supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
      grn_id INTEGER REFERENCES goods_received_notes(id),
      invoice_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      total_amount REAL NOT NULL,
      paid_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Unpaid'
    );

    CREATE TABLE IF NOT EXISTS recipes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      name TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      expected_yield REAL NOT NULL DEFAULT 1,
      yield_unit TEXT NOT NULL DEFAULT 'pcs',
      prep_time_min INTEGER NOT NULL DEFAULT 0,
      bake_time_min INTEGER NOT NULL DEFAULT 25,
      unit_weight_grams REAL NOT NULL DEFAULT 0,
      unit_weight_unit TEXT NOT NULL DEFAULT 'g',
      instructions TEXT NOT NULL DEFAULT '',
      total_ingredient_cost REAL NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS recipe_ingredients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
      ingredient_product_id INTEGER NOT NULL REFERENCES products(id),
      qty REAL NOT NULL,
      unit TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recipe_versions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recipe_id INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
      version INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      changed_by TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS production_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no TEXT NOT NULL UNIQUE,
      recipe_id INTEGER NOT NULL REFERENCES recipes(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      planned_qty REAL NOT NULL,
      actual_qty REAL NOT NULL DEFAULT 0,
      wastage_qty REAL NOT NULL DEFAULT 0,
      scheduled_date TEXT NOT NULL,
      assigned_staff TEXT,
      status TEXT NOT NULL DEFAULT 'Planned',
      total_cost REAL NOT NULL DEFAULT 0,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS daily_production_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      record_no TEXT NOT NULL UNIQUE,
      production_date TEXT NOT NULL,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      warehouse_id INTEGER REFERENCES warehouses(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      qty_produced REAL NOT NULL,
      wastage_qty REAL NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT 'pcs',
      unit_cost REAL NOT NULL DEFAULT 0,
      total_cost REAL NOT NULL DEFAULT 0,
      add_to_stock INTEGER NOT NULL DEFAULT 1,
      recorded_by_name TEXT NOT NULL,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS kitchen_consumptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      consumption_no TEXT NOT NULL UNIQUE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      consumption_date TEXT NOT NULL,
      kitchen_section TEXT NOT NULL DEFAULT 'Main Bakery Kitchen',
      recorded_by_name TEXT NOT NULL,
      total_cost REAL NOT NULL DEFAULT 0,
      deduct_stock INTEGER NOT NULL DEFAULT 1,
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS kitchen_consumption_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      consumption_id INTEGER NOT NULL REFERENCES kitchen_consumptions(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      qty REAL NOT NULL,
      unit TEXT NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL DEFAULT 0,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS inventory_counts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      count_no TEXT NOT NULL UNIQUE,
      count_type TEXT NOT NULL CHECK (count_type IN ('Daily', 'Weekly', 'Monthly')),
      warehouse_id INTEGER REFERENCES warehouses(id),
      product_type_filter TEXT NOT NULL DEFAULT 'all',
      count_date TEXT NOT NULL,
      period_start TEXT NOT NULL,
      period_end TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Applied')),
      total_system_qty REAL NOT NULL DEFAULT 0,
      total_counted_qty REAL NOT NULL DEFAULT 0,
      total_variance_qty REAL NOT NULL DEFAULT 0,
      total_variance_value REAL NOT NULL DEFAULT 0,
      notes TEXT,
      counted_by INTEGER REFERENCES users(id),
      applied_by INTEGER REFERENCES users(id),
      applied_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS inventory_count_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      count_id INTEGER NOT NULL REFERENCES inventory_counts(id) ON DELETE CASCADE,
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      product_id INTEGER NOT NULL REFERENCES products(id),
      period_in_qty REAL NOT NULL DEFAULT 0,
      period_out_qty REAL NOT NULL DEFAULT 0,
      system_qty REAL NOT NULL DEFAULT 0,
      counted_qty REAL NOT NULL DEFAULT 0,
      variance_qty REAL NOT NULL DEFAULT 0,
      unit_cost REAL NOT NULL DEFAULT 0,
      variance_value REAL NOT NULL DEFAULT 0,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS customers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      customer_type TEXT NOT NULL DEFAULT 'Retail',
      phone TEXT NOT NULL,
      email TEXT,
      address TEXT,
      credit_limit REAL NOT NULL DEFAULT 0,
      balance REAL NOT NULL DEFAULT 0,
      loyalty_points INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS pos_shifts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      shift_no TEXT NOT NULL UNIQUE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      cashier_id INTEGER NOT NULL REFERENCES users(id),
      cashier_employee_id INTEGER REFERENCES employees(id),
      opened_at TEXT NOT NULL DEFAULT (datetime('now')),
      closed_at TEXT,
      opening_cash REAL NOT NULL DEFAULT 0,
      expected_cash REAL NOT NULL DEFAULT 0,
      counted_cash REAL,
      variance REAL,
      status TEXT NOT NULL DEFAULT 'Open',
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS pos_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      receipt_no TEXT NOT NULL UNIQUE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
      shift_id INTEGER REFERENCES pos_shifts(id),
      cashier_id INTEGER NOT NULL REFERENCES users(id),
      cashier_employee_id INTEGER REFERENCES employees(id),
      customer_id INTEGER REFERENCES customers(id),
      subtotal REAL NOT NULL,
      discount_amount REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL,
      payment_method TEXT NOT NULL,
      payment_details TEXT,
      status TEXT NOT NULL DEFAULT 'Completed',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS pos_transaction_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      transaction_id INTEGER NOT NULL REFERENCES pos_transactions(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      qty REAL NOT NULL,
      unit_price REAL NOT NULL,
      unit_cost REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      account_type TEXT NOT NULL,
      normal_balance TEXT NOT NULL,
      balance REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS journal_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ref_no TEXT NOT NULL UNIQUE,
      entry_date TEXT NOT NULL,
      description TEXT NOT NULL,
      source_module TEXT NOT NULL,
      source_id TEXT,
      branch_id INTEGER REFERENCES branches(id),
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS journal_lines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      journal_id INTEGER NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
      account_id INTEGER NOT NULL REFERENCES accounts(id),
      debit REAL NOT NULL DEFAULT 0,
      credit REAL NOT NULL DEFAULT 0,
      memo TEXT
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      expense_no TEXT NOT NULL UNIQUE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      category TEXT NOT NULL,
      expense_type TEXT NOT NULL DEFAULT 'One-Off',
      description TEXT NOT NULL,
      amount REAL NOT NULL,
      payment_account_code TEXT NOT NULL DEFAULT '1000',
      expense_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      created_by INTEGER REFERENCES users(id),
      approved_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS permanent_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      default_amount REAL NOT NULL DEFAULT 0,
      frequency TEXT NOT NULL DEFAULT 'Monthly',
      payment_account_code TEXT NOT NULL DEFAULT '1000',
      due_day INTEGER NOT NULL DEFAULT 1,
      notes TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      last_posted_date TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS maintenance_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      maintenance_no TEXT NOT NULL UNIQUE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      category TEXT NOT NULL,
      asset_name TEXT NOT NULL,
      maintenance_type TEXT NOT NULL DEFAULT 'Repair',
      vendor_name TEXT,
      technician_phone TEXT,
      service_date TEXT NOT NULL,
      next_service_date TEXT,
      warranty_until TEXT,
      description TEXT NOT NULL,
      amount REAL NOT NULL DEFAULT 0,
      payment_account_code TEXT NOT NULL DEFAULT '1000',
      expense_id INTEGER REFERENCES expenses(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      approved_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS insurance_policies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      policy_no TEXT NOT NULL UNIQUE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      insurance_type TEXT NOT NULL,
      provider_name TEXT NOT NULL,
      title TEXT NOT NULL,
      insured_target TEXT NOT NULL,
      coverage_amount REAL NOT NULL DEFAULT 0,
      premium_amount REAL NOT NULL DEFAULT 0,
      payment_frequency TEXT NOT NULL DEFAULT 'Annual',
      payment_account_code TEXT NOT NULL DEFAULT '1010',
      start_date TEXT NOT NULL,
      expiry_date TEXT NOT NULL,
      last_paid_date TEXT,
      status TEXT NOT NULL DEFAULT 'Active',
      notes TEXT,
      created_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      emp_code TEXT NOT NULL UNIQUE,
      id_number TEXT,
      full_name TEXT NOT NULL,
      full_name_am TEXT,
      phone TEXT NOT NULL,
      email TEXT,
      address TEXT,
      emergency_contact TEXT,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      position TEXT NOT NULL,
      position_am TEXT,
      hire_date TEXT NOT NULL,
      contract_type TEXT NOT NULL DEFAULT 'Permanent',
      basic_salary REAL NOT NULL DEFAULT 0,
      housing_allowance REAL NOT NULL DEFAULT 0,
      transport_allowance REAL NOT NULL DEFAULT 0,
      bank_name TEXT,
      bank_account_number TEXT,
      leave_balance INTEGER NOT NULL DEFAULT 18,
      status TEXT NOT NULL DEFAULT 'Active',
      photo_url TEXT,
      cv_data_url TEXT,
      cv_filename TEXT
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      work_date TEXT NOT NULL,
      clock_in TEXT,
      clock_out TEXT,
      status TEXT NOT NULL DEFAULT 'Present',
      late_minutes INTEGER NOT NULL DEFAULT 0,
      overtime_hours REAL NOT NULL DEFAULT 0,
      shift_name TEXT NOT NULL DEFAULT 'Morning Shift',
      UNIQUE(employee_id, work_date)
    );

    CREATE TABLE IF NOT EXISTS leave_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      leave_type TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      days_count INTEGER NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Pending',
      approved_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payroll_runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payroll_no TEXT NOT NULL UNIQUE,
      period_month TEXT NOT NULL,
      branch_id INTEGER REFERENCES branches(id),
      total_gross REAL NOT NULL DEFAULT 0,
      total_tax REAL NOT NULL DEFAULT 0,
      total_employee_pension REAL NOT NULL DEFAULT 0,
      total_employer_pension REAL NOT NULL DEFAULT 0,
      total_deductions REAL NOT NULL DEFAULT 0,
      total_net REAL NOT NULL DEFAULT 0,
      total_company_cost REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Draft',
      created_by INTEGER REFERENCES users(id),
      approved_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payroll_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      payroll_id INTEGER NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      basic_salary REAL NOT NULL,
      gross_salary REAL NOT NULL DEFAULT 0,
      allowances REAL NOT NULL DEFAULT 0,
      overtime_pay REAL NOT NULL DEFAULT 0,
      bonuses REAL NOT NULL DEFAULT 0,
      tax_deduction REAL NOT NULL DEFAULT 0,
      pension_deduction REAL NOT NULL DEFAULT 0,
      employer_pension REAL NOT NULL DEFAULT 0,
      advances REAL NOT NULL DEFAULT 0,
      net_salary REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS hr_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      employee_id INTEGER NOT NULL REFERENCES employees(id),
      record_type TEXT NOT NULL,
      title TEXT NOT NULL,
      record_date TEXT NOT NULL,
      score_or_outcome TEXT,
      notes TEXT
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'Info',
      module TEXT NOT NULL,
      target_role TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS system_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS backups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_by TEXT NOT NULL,
      notes TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS pos_z_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      z_report_no TEXT NOT NULL UNIQUE,
      scope_type TEXT NOT NULL,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      shift_id INTEGER REFERENCES pos_shifts(id),
      cashier_id INTEGER REFERENCES users(id),
      cashier_employee_id INTEGER REFERENCES employees(id),
      report_date TEXT NOT NULL,
      opening_cash REAL NOT NULL DEFAULT 0,
      expected_cash REAL NOT NULL DEFAULT 0,
      counted_cash REAL NOT NULL DEFAULT 0,
      variance REAL NOT NULL DEFAULT 0,
      gross_sales REAL NOT NULL DEFAULT 0,
      discounts REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      net_sales REAL NOT NULL DEFAULT 0,
      returns_total REAL NOT NULL DEFAULT 0,
      transaction_count INTEGER NOT NULL DEFAULT 0,
      summary_json TEXT NOT NULL,
      notes TEXT,
      generated_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS client_portal_sessions (
      token TEXT PRIMARY KEY,
      customer_id INTEGER NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      ip_address TEXT,
      user_agent TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS credit_orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no TEXT NOT NULL UNIQUE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      branch_id INTEGER REFERENCES branches(id),
      delivery_date TEXT NOT NULL,
      total_amount REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      delivery_status TEXT NOT NULL DEFAULT 'Pending',
      payment_status TEXT NOT NULL DEFAULT 'Unpaid',
      notes TEXT,
      submitted_via TEXT NOT NULL DEFAULT 'Portal',
      created_by_user_id INTEGER REFERENCES users(id),
      delivered_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS credit_order_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES credit_orders(id) ON DELETE CASCADE,
      product_id INTEGER NOT NULL REFERENCES products(id),
      product_name TEXT NOT NULL,
      unit TEXT NOT NULL,
      qty REAL NOT NULL,
      unit_price REAL NOT NULL,
      line_total REAL NOT NULL
    );

    CREATE TABLE IF NOT EXISTS credit_order_payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER NOT NULL REFERENCES credit_orders(id) ON DELETE CASCADE,
      customer_id INTEGER NOT NULL REFERENCES customers(id),
      amount REAL NOT NULL,
      payment_method TEXT NOT NULL DEFAULT 'Bank Transfer',
      payment_account_code TEXT NOT NULL DEFAULT '1010',
      reference_no TEXT,
      notes TEXT,
      recorded_by_user_id INTEGER REFERENCES users(id),
      recorded_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_inv_prod ON inventory(product_id);
    CREATE INDEX IF NOT EXISTS idx_inv_exp ON inventory(expiry_date);
    CREATE INDEX IF NOT EXISTS idx_pos_date ON pos_transactions(created_at);
    CREATE INDEX IF NOT EXISTS idx_pos_z_date ON pos_z_reports(report_date, branch_id);
    CREATE INDEX IF NOT EXISTS idx_je_date ON journal_entries(entry_date);
    CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_credit_orders_date ON credit_orders(delivery_date, delivery_status);
    CREATE INDEX IF NOT EXISTS idx_credit_orders_cust ON credit_orders(customer_id);
  `);

  const userCols = (db.prepare('PRAGMA table_info(users)').all() as { name: string }[]).map((c) => c.name);
  if (!userCols.includes('credential_cipher')) db.exec('ALTER TABLE users ADD COLUMN credential_cipher TEXT');
  if (!userCols.includes('is_temp_password')) db.exec('ALTER TABLE users ADD COLUMN is_temp_password INTEGER NOT NULL DEFAULT 1');
  if (!userCols.includes('password_changed_at')) db.exec('ALTER TABLE users ADD COLUMN password_changed_at TEXT');

  const custCols = (db.prepare('PRAGMA table_info(customers)').all() as { name: string }[]).map((c) => c.name);
  if (!custCols.includes('tin_number')) db.exec('ALTER TABLE customers ADD COLUMN tin_number TEXT');
  if (!custCols.includes('contact_person')) db.exec('ALTER TABLE customers ADD COLUMN contact_person TEXT');
  if (!custCols.includes('portal_username')) db.exec('ALTER TABLE customers ADD COLUMN portal_username TEXT');
  if (!custCols.includes('portal_password_hash')) db.exec('ALTER TABLE customers ADD COLUMN portal_password_hash TEXT');
  if (!custCols.includes('portal_credential_cipher')) db.exec('ALTER TABLE customers ADD COLUMN portal_credential_cipher TEXT');
  if (!custCols.includes('portal_enabled')) db.exec('ALTER TABLE customers ADD COLUMN portal_enabled INTEGER NOT NULL DEFAULT 0');
  if (!custCols.includes('is_credit_client')) db.exec('ALTER TABLE customers ADD COLUMN is_credit_client INTEGER NOT NULL DEFAULT 0');
  if (!custCols.includes('profile_submitted_at')) db.exec('ALTER TABLE customers ADD COLUMN profile_submitted_at TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_portal_user ON customers(portal_username) WHERE portal_username IS NOT NULL');

  const notifCols = (db.prepare('PRAGMA table_info(notifications)').all() as { name: string }[]).map((c) => c.name);
  if (!notifCols.includes('target_role')) db.exec('ALTER TABLE notifications ADD COLUMN target_role TEXT');

  const posShiftCols = (db.prepare('PRAGMA table_info(pos_shifts)').all() as { name: string }[]).map((c) => c.name);
  if (!posShiftCols.includes('cashier_employee_id')) db.exec('ALTER TABLE pos_shifts ADD COLUMN cashier_employee_id INTEGER REFERENCES employees(id)');

  const posTxCols = (db.prepare('PRAGMA table_info(pos_transactions)').all() as { name: string }[]).map((c) => c.name);
  if (!posTxCols.includes('cashier_employee_id')) db.exec('ALTER TABLE pos_transactions ADD COLUMN cashier_employee_id INTEGER REFERENCES employees(id)');

  const posZCols = (db.prepare('PRAGMA table_info(pos_z_reports)').all() as { name: string }[]).map((c) => c.name);
  if (!posZCols.includes('cashier_employee_id')) db.exec('ALTER TABLE pos_z_reports ADD COLUMN cashier_employee_id INTEGER REFERENCES employees(id)');

  const productCols = (db.prepare('PRAGMA table_info(products)').all() as { name: string }[]).map((c) => c.name);
  if (!productCols.includes('tax_inclusive')) db.exec('ALTER TABLE products ADD COLUMN tax_inclusive INTEGER NOT NULL DEFAULT 0');

  const branchCount = (db.prepare('SELECT COUNT(*) as c FROM branches').get() as { c: number }).c;
  if (branchCount === 0) {
    seedInitialData();
  } else {
    db.prepare("UPDATE branches SET code = 'FBP-GOND', name = 'FBP Gonder Sefer', address = 'Gonder Sefer, Gambella' WHERE code IN ('BR-BOLE', 'BR-GOND') OR name IN ('Bole Flagship Bakery & Atelier', 'Gonder sefer')").run();
    db.prepare("UPDATE branches SET code = 'FBP-GILO', name = 'FBP Gilo Adebabay', address = 'Gilo Adebabay, Gambella' WHERE code IN ('BR-KAZ', 'BR-GILO') OR name IN ('Kazanchis Pastry Boutique', 'Gilo adebabay')").run();
    db.prepare("UPDATE branches SET code = 'BR-GAMB', name = 'Gambella', address = 'Main Road, Gambella' WHERE code = 'BR-SAR' OR name = 'Sarbet Artisan Bakehouse'").run();
    db.prepare("UPDATE warehouses SET name = 'FBP Gonder Sefer Central Finished & Retail Store' WHERE code = 'WH-BOLE-MAIN'").run();
    db.prepare("UPDATE warehouses SET name = 'FBP Gonder Sefer Cold Room & Dry Ingredients Store' WHERE code = 'WH-BOLE-RAW'").run();
    db.prepare("UPDATE warehouses SET name = 'FBP Gilo Adebabay Boutique Store' WHERE code = 'WH-KAZ-MAIN'").run();
    db.prepare("UPDATE warehouses SET name = 'Gambella Bakehouse Store' WHERE code = 'WH-SAR-MAIN'").run();
    db.prepare("UPDATE pos_shifts SET shift_no = 'FBP-GONDER-1210' WHERE shift_no = 'SHF-BOLE-1210'").run();
    db.prepare("UPDATE notifications SET message = 'FBP Gonder Sefer Morning Shift (FBP-GONDER-1210) is currently open.' WHERE title = 'Active POS Shift' AND message LIKE '%SHF-BOLE-1210%'").run();
  }

  const defaultCashierEmp = db.prepare("SELECT id FROM employees WHERE status = 'Active' AND LOWER(position) LIKE '%cashier%' ORDER BY id ASC LIMIT 1").get() as { id: number } | undefined;
  if (defaultCashierEmp) {
    db.prepare("UPDATE pos_shifts SET cashier_employee_id = ? WHERE shift_no = 'FBP-GONDER-1210' AND cashier_employee_id IS NULL").run(defaultCashierEmp.id);
    db.prepare("UPDATE pos_transactions SET cashier_employee_id = ? WHERE shift_id IN (SELECT id FROM pos_shifts WHERE shift_no = 'FBP-GONDER-1210') AND cashier_employee_id IS NULL").run(defaultCashierEmp.id);
  }

  // Idempotent upgrades for existing SQLite databases
  db.exec(`
    CREATE TABLE IF NOT EXISTS one_time_login_uses (
      user_id INTEGER NOT NULL,
      passcode_hash TEXT NOT NULL,
      used_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, passcode_hash)
    );

    CREATE TABLE IF NOT EXISTS staff_meal_ingredients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name_en TEXT NOT NULL,
      name_am TEXT NOT NULL,
      category_group TEXT NOT NULL DEFAULT 'General',
      default_unit TEXT NOT NULL DEFAULT 'kg',
      default_unit_cost REAL NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS staff_meal_consumptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      meal_no TEXT NOT NULL UNIQUE,
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      meal_date TEXT NOT NULL,
      meal_type TEXT NOT NULL DEFAULT 'Lunch',
      headcount INTEGER NOT NULL DEFAULT 1,
      total_amount REAL NOT NULL DEFAULT 0,
      payment_account_code TEXT NOT NULL DEFAULT '1000',
      expense_id INTEGER REFERENCES expenses(id) ON DELETE SET NULL,
      recorded_by_name TEXT,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'Pending',
      created_by INTEGER REFERENCES users(id),
      approved_by INTEGER REFERENCES users(id),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS staff_meal_consumption_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      consumption_id INTEGER NOT NULL REFERENCES staff_meal_consumptions(id) ON DELETE CASCADE,
      ingredient_id INTEGER REFERENCES staff_meal_ingredients(id) ON DELETE SET NULL,
      ingredient_name_en TEXT NOT NULL,
      ingredient_name_am TEXT NOT NULL DEFAULT '',
      qty REAL NOT NULL,
      unit TEXT NOT NULL DEFAULT 'kg',
      unit_cost REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL DEFAULT 0,
      notes TEXT
    );
  `);

  const staffMealSeedDone = (
    db.prepare("SELECT value FROM system_settings WHERE key = 'staff_meal_ingredients_v1'").get() as
      | { value: string }
      | undefined
  )?.value === '1';
  if (!staffMealSeedDone) {
    const insMealIng = db.prepare(`
      INSERT OR IGNORE INTO staff_meal_ingredients (code, name_en, name_am, category_group, default_unit, default_unit_cost, is_active, sort_order)
      VALUES (?, ?, ?, ?, ?, 0, 1, ?)
    `);
    const staffMealSeed: Array<[string, string, string, string, string]> = [
      ['SM-01', 'Lamb or mutton', 'የበግ ሥጋ', 'Protein & Meat', 'kg'],
      ['SM-02', 'Beef', 'የበሬ ሥጋ', 'Protein & Meat', 'kg'],
      ['SM-03', 'Shiro flour', 'የሽሮ ዱቄት', 'Grains, Legumes & Pasta', 'kg'],
      ['SM-04', 'Red split lentils', 'ምስር ክክ', 'Grains, Legumes & Pasta', 'kg'],
      ['SM-05', 'Yellow split peas', 'አተር ክክ', 'Grains, Legumes & Pasta', 'kg'],
      ['SM-06', 'Collard greens', 'ጎመን', 'Produce & Vegetables', 'kg'],
      ['SM-07', 'Injera', 'እንጀራ', 'Grains, Legumes & Pasta', 'pcs'],
      ['SM-08', 'Dried macaroni', 'ማካሮኒ', 'Grains, Legumes & Pasta', 'kg'],
      ['SM-09', 'Dried spaghetti', 'ስፓጌቲ', 'Grains, Legumes & Pasta', 'kg'],
      ['SM-10', 'Red onions', 'ቀይ ሽንኩርት', 'Produce & Vegetables', 'kg'],
      ['SM-11', 'Tomatoes', 'ቲማቲም', 'Produce & Vegetables', 'kg'],
      ['SM-12', 'Tomato paste', 'የቲማቲም ድልህ', 'Produce & Vegetables', 'pack'],
      ['SM-13', 'Garlic', 'ነጭ ሽንኩርት', 'Produce & Vegetables', 'kg'],
      ['SM-14', 'Fresh ginger', 'ዝንጅብል', 'Produce & Vegetables', 'kg'],
      ['SM-15', 'Green chilies', 'ቃሪያ', 'Produce & Vegetables', 'kg'],
      ['SM-16', 'Cooking oil', 'ዘይት', 'Oils & Fats', 'L'],
      ['SM-17', 'Niter kibbeh (spiced clarified butter)', 'ንጥር ቅቤ', 'Oils & Fats', 'kg'],
      ['SM-18', 'Berbere', 'በርበሬ', 'Spices & Seasonings', 'kg'],
      ['SM-19', 'Turmeric', 'እርድ', 'Spices & Seasonings', 'kg'],
      ['SM-20', 'Salt', 'ጨው', 'Spices & Seasonings', 'kg'],
      ['SM-21', 'Black pepper', 'ቁንዶ በርበሬ', 'Spices & Seasonings', 'kg'],
      ['SM-22', 'Mekelesha', 'መከለሻ', 'Spices & Seasonings', 'kg'],
      ['SM-23', 'Korerima (cardamom)', 'ኮረሪማ', 'Spices & Seasonings', 'kg'],
      ['SM-24', 'Black tea leaves or bags', 'ሻይ ቅጠል', 'Beverages & Sweeteners', 'pack'],
      ['SM-25', 'Coffee beans', 'ቡና', 'Beverages & Sweeteners', 'kg'],
      ['SM-26', 'Sugar', 'ስኳር', 'Beverages & Sweeteners', 'kg'],
      ['SM-27', 'Cinnamon sticks', 'ቀረፋ', 'Spices & Seasonings', 'kg'],
      ['SM-28', 'Cloves', 'ቅርንፉድ', 'Spices & Seasonings', 'kg'],
      ['SM-29', 'Water', 'ውሃ', 'Beverages & Sweeteners', 'L'],
    ];
    staffMealSeed.forEach(([code, nameEn, nameAm, group, unit], idx) => {
      insMealIng.run(code, nameEn, nameAm, group, unit, idx + 1);
    });
    db.prepare(
      "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('staff_meal_ingredients_v1', '1')"
    ).run();
  }

  // Dedicated isolated session table so Owner & Developer can sign in to the B2B Client Portal
  // using their exact same ERP username & password without altering customer foreign keys.
  db.exec(`
    CREATE TABLE IF NOT EXISTS client_portal_staff_sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ip_address TEXT,
      user_agent TEXT,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  // Idempotent seed for Bonga Point of Sale (POS) branch, paired retail store, and rent card
  const bongaSeeded = (
    db.prepare("SELECT value FROM system_settings WHERE key = 'pos_bonga_branch_v1'").get() as
      | { value: string }
      | undefined
  )?.value === '1';
  if (!bongaSeeded) {
    db.exec('BEGIN');
    try {
      let bongaBranch = db
        .prepare("SELECT id, name FROM branches WHERE UPPER(code) = 'POS-BONGA' OR LOWER(name) = LOWER('Bonga Point of Sale (POS)') LIMIT 1")
        .get() as { id: number; name: string } | undefined;
      let bongaBranchId = bongaBranch?.id;
      if (!bongaBranchId) {
        const r = db
          .prepare(
            "INSERT INTO branches (code, name, address, phone, manager_name, is_main, is_active) VALUES ('POS-BONGA', 'Bonga Point of Sale (POS)', 'Bonga, Ethiopia', '', '', 0, 1)"
          )
          .run();
        bongaBranchId = Number(r.lastInsertRowid);
      }

      const existingWh = db
        .prepare("SELECT id FROM warehouses WHERE UPPER(code) = 'WH-POS-BONGA' OR (branch_id = ? AND type LIKE '%Retail%') LIMIT 1")
        .get(bongaBranchId) as { id: number } | undefined;
      if (!existingWh) {
        db.prepare(
          "INSERT INTO warehouses (branch_id, code, name, type, is_active) VALUES (?, 'WH-POS-BONGA', 'Bonga POS Store', 'Retail & Finished', 1)"
        ).run(bongaBranchId);
      }

      const existingRent = db
        .prepare("SELECT id FROM permanent_expenses WHERE branch_id = ? AND category = 'House / Shop Rent' LIMIT 1")
        .get(bongaBranchId) as { id: number } | undefined;
      if (!existingRent) {
        db.prepare(
          "INSERT INTO permanent_expenses (branch_id, category, title, default_amount, frequency, payment_account_code, due_day, notes, is_active) VALUES (?, 'House / Shop Rent', 'Bonga Point of Sale (POS) — House & Shop Rent', 0, 'Monthly', '1010', 1, 'Monthly rent lease for Bonga Point of Sale (POS)', 1)"
        ).run(bongaBranchId);
      }

      db.prepare(
        "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('pos_bonga_branch_v1', '1')"
      ).run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent seed for Bonga Sells Point POS branch, paired retail store, and rent card
  const bongaSpSeeded = (
    db.prepare("SELECT value FROM system_settings WHERE key = 'pos_bonga_sells_point_v1'").get() as
      | { value: string }
      | undefined
  )?.value === '1';
  if (!bongaSpSeeded) {
    db.exec('BEGIN');
    try {
      let spBranch = db
        .prepare("SELECT id, name FROM branches WHERE UPPER(code) = 'POS-BONGA-SP' OR LOWER(name) = LOWER('Bonga Sells Point') LIMIT 1")
        .get() as { id: number; name: string } | undefined;
      let spBranchId = spBranch?.id;
      if (!spBranchId) {
        const r = db
          .prepare(
            "INSERT INTO branches (code, name, address, phone, manager_name, is_main, is_active) VALUES ('POS-BONGA-SP', 'Bonga Sells Point', 'Bonga, Ethiopia', '', '', 0, 1)"
          )
          .run();
        spBranchId = Number(r.lastInsertRowid);
      }

      const existingSpWh = db
        .prepare("SELECT id FROM warehouses WHERE UPPER(code) = 'WH-POS-BONGA-SP' OR (branch_id = ? AND type LIKE '%Retail%') LIMIT 1")
        .get(spBranchId) as { id: number } | undefined;
      if (!existingSpWh) {
        db.prepare(
          "INSERT INTO warehouses (branch_id, code, name, type, is_active) VALUES (?, 'WH-POS-BONGA-SP', 'Bonga Sells Point Store', 'Retail & Finished', 1)"
        ).run(spBranchId);
      }

      const existingSpRent = db
        .prepare("SELECT id FROM permanent_expenses WHERE branch_id = ? AND category = 'House / Shop Rent' LIMIT 1")
        .get(spBranchId) as { id: number } | undefined;
      if (!existingSpRent) {
        db.prepare(
          "INSERT INTO permanent_expenses (branch_id, category, title, default_amount, frequency, payment_account_code, due_day, notes, is_active) VALUES (?, 'House / Shop Rent', 'Bonga Sells Point — House & Shop Rent', 0, 'Monthly', '1010', 1, 'Monthly rent lease for Bonga Sells Point', 1)"
        ).run(spBranchId);
      }

      db.prepare(
        "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('pos_bonga_sells_point_v1', '1')"
      ).run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  db.prepare(`INSERT OR IGNORE INTO system_settings (key, value) VALUES
    ('company_phone', '+251 47 551 4210'),
    ('company_email', 'info@fikirbakery.com'),
    ('company_address', 'Gonder Sefer · Gilo Adebabay · Gambella, Ethiopia')
  `).run();

  const issuePermRoles = ['owner', 'general_manager', 'inventory_manager', 'production_manager', 'supervisor'];
  const chkPerm = db.prepare('SELECT id FROM role_permissions WHERE role_id = ? AND module = ?');
  const addPerm = db.prepare('INSERT INTO role_permissions (role_id, module, can_view, can_create, can_edit, can_approve, can_delete, can_export) VALUES (?, ?, 1, 1, 1, ?, ?, 1)');
  for (const slug of issuePermRoles) {
    const r = db.prepare('SELECT id FROM roles WHERE slug = ?').get(slug) as { id: number } | undefined;
    if (r && !chkPerm.get(r.id, 'stock_issuing')) {
      const canApprove = ['owner', 'general_manager', 'inventory_manager', 'production_manager'].includes(slug) ? 1 : 0;
      const canDelete = ['owner', 'general_manager'].includes(slug) ? 1 : 0;
      addPerm.run(r.id, 'stock_issuing', canApprove, canDelete);
    }
  }

  const trialZeroReset = (db.prepare("SELECT value FROM system_settings WHERE key = 'trial_zero_reset_v1'").get() as { value: string } | undefined)?.value === '1';

  const issueCount = (db.prepare('SELECT COUNT(*) as c FROM stock_issue_orders').get() as { c: number }).c;
  if (issueCount === 0 && !trialZeroReset) {
    const whRow = db.prepare('SELECT id, branch_id FROM warehouses ORDER BY id ASC LIMIT 2').all() as { id: number; branch_id: number }[];
    const whId = whRow[1]?.id || whRow[0]?.id || 1;
    const brId = whRow[1]?.branch_id || whRow[0]?.branch_id || 1;
    const flour = db.prepare("SELECT id, cost_price FROM products WHERE product_type = 'Raw Material' ORDER BY id ASC LIMIT 1").get() as { id: number; cost_price: number } | undefined;
    const box = db.prepare("SELECT id, cost_price FROM products WHERE product_type = 'Packaging' ORDER BY id ASC LIMIT 1").get() as { id: number; cost_price: number } | undefined;
    if (flour) {
      const r1 = db.prepare(`
        INSERT INTO stock_issue_orders (issue_number, branch_id, warehouse_id, department_name, recipient_name, issue_date, status, total_cost, notes, requested_by, approved_by, issued_at)
        VALUES ('ISS-2026-301', ?, ?, 'Artisan Bread Production', 'Samuel Girma (Head Baker)', '2026-12-12', 'Issued', ?, 'Morning sourdough & croissant dough batch issue', 4, 2, '2026-12-12 06:30:00')
      `).run(brId, whId, Number((flour.cost_price * 25).toFixed(2)));
      db.prepare('INSERT INTO stock_issue_items (issue_id, product_id, batch_number, qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?)').run(
        Number(r1.lastInsertRowid), flour.id, 'AUTO-FIFO', 25, flour.cost_price, Number((flour.cost_price * 25).toFixed(2))
      );

      const secondProd = box || flour;
      const r2 = db.prepare(`
        INSERT INTO stock_issue_orders (issue_number, branch_id, warehouse_id, department_name, recipient_name, issue_date, status, total_cost, notes, requested_by)
        VALUES ('ISS-2026-302', ?, ?, 'Patisserie & Celebration Cakes', 'Mekdes Tesfaye', '2026-12-13', 'Pending Approval', ?, 'Weekend celebration cake boxes & raw prep', 4)
      `).run(brId, whId, Number((secondProd.cost_price * 15).toFixed(2)));
      db.prepare('INSERT INTO stock_issue_items (issue_id, product_id, batch_number, qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?)').run(
        Number(r2.lastInsertRowid), secondProd.id, 'AUTO-FIFO', 15, secondProd.cost_price, Number((secondProd.cost_price * 15).toFixed(2))
      );
    }
  }

  db.prepare(`INSERT OR IGNORE INTO accounts (code, name, account_type, normal_balance, balance) VALUES
    ('5200', 'Daily Kitchen Consumption Expense', 'Expense', 'Debit', 0)
  `).run();

  const deptCols = (db.prepare('PRAGMA table_info(departments)').all() as { name: string }[]).map((c) => c.name);
  if (!deptCols.includes('name_am')) db.exec('ALTER TABLE departments ADD COLUMN name_am TEXT');

  const empCols = (db.prepare('PRAGMA table_info(employees)').all() as { name: string }[]).map((c) => c.name);
  if (!empCols.includes('full_name_am')) db.exec('ALTER TABLE employees ADD COLUMN full_name_am TEXT');
  if (!empCols.includes('position_am')) db.exec('ALTER TABLE employees ADD COLUMN position_am TEXT');
  if (!empCols.includes('photo_url')) db.exec('ALTER TABLE employees ADD COLUMN photo_url TEXT');
  if (!empCols.includes('cv_data_url')) db.exec('ALTER TABLE employees ADD COLUMN cv_data_url TEXT');
  if (!empCols.includes('cv_filename')) db.exec('ALTER TABLE employees ADD COLUMN cv_filename TEXT');
  if (!empCols.includes('id_number')) db.exec('ALTER TABLE employees ADD COLUMN id_number TEXT');
  if (!empCols.includes('bank_name')) db.exec('ALTER TABLE employees ADD COLUMN bank_name TEXT');
  if (!empCols.includes('bank_account_number')) db.exec('ALTER TABLE employees ADD COLUMN bank_account_number TEXT');

  const novPay = db.prepare("SELECT id FROM payroll_runs WHERE payroll_no = 'PAY-2026-11'").get() as { id: number } | undefined;
  if (novPay) {
    const novItemsCnt = (db.prepare('SELECT COUNT(*) as c FROM payroll_items WHERE payroll_id = ?').get(novPay.id) as { c: number }).c;
    if (novItemsCnt === 0) {
      const calcTax = (taxable: number): number => {
        if (taxable <= 2000) return 0;
        if (taxable <= 4000) return Math.max(0, taxable * 0.15 - 300);
        if (taxable <= 7000) return taxable * 0.2 - 500;
        if (taxable <= 10000) return taxable * 0.25 - 850;
        if (taxable <= 14000) return taxable * 0.3 - 1350;
        return taxable * 0.35 - 2050;
      };
      const allActive = db.prepare("SELECT id, basic_salary, housing_allowance, transport_allowance FROM employees WHERE status = 'Active' ORDER BY id ASC").all() as {
        id: number; basic_salary: number; housing_allowance: number; transport_allowance: number;
      }[];
      const insNovItem = db.prepare(`
        INSERT INTO payroll_items (payroll_id, employee_id, basic_salary, allowances, overtime_pay, bonuses, tax_deduction, pension_deduction, advances, net_salary)
        VALUES (?, ?, ?, ?, 0, 0, ?, ?, 0, ?)
      `);
      let gTot = 0; let dTot = 0; let nTot = 0;
      for (const se of allActive) {
        const allow = Number(se.housing_allowance || 0) + Number(se.transport_allowance || 0);
        const gross = Number(se.basic_salary) + allow;
        const tax = Number(calcTax(Number(se.basic_salary) + Number(se.housing_allowance || 0)).toFixed(2));
        const pension = Number((Number(se.basic_salary) * 0.07).toFixed(2));
        const net = Number((gross - tax - pension).toFixed(2));
        gTot += gross; dTot += tax + pension; nTot += net;
        insNovItem.run(novPay.id, se.id, se.basic_salary, allow, tax, pension, net);
      }
      db.prepare('UPDATE payroll_runs SET total_gross = ?, total_deductions = ?, total_net = ? WHERE id = ?').run(
        Number(gTot.toFixed(2)), Number(dTot.toFixed(2)), Number(nTot.toFixed(2)), novPay.id
      );
    }
  }

  const kitchenCount = (db.prepare('SELECT COUNT(*) as c FROM kitchen_consumptions').get() as { c: number }).c;
  if (kitchenCount === 0 && !trialZeroReset) {
    const whRow = db.prepare('SELECT id, branch_id FROM warehouses ORDER BY id ASC LIMIT 2').all() as { id: number; branch_id: number }[];
    const whId = whRow[1]?.id || whRow[0]?.id || 1;
    const brId = whRow[1]?.branch_id || whRow[0]?.branch_id || 1;
    const rawProds = db.prepare("SELECT id, unit, cost_price FROM products WHERE product_type != 'Finished Good' ORDER BY id ASC LIMIT 4").all() as { id: number; unit: string; cost_price: number }[];
    if (rawProds.length > 0) {
      const todayIso = new Date().toISOString().slice(0, 10);
      const yestIso = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

      const p1 = rawProds[0];
      const p2 = rawProds[1] || rawProds[0];
      const p3 = rawProds[2] || rawProds[0];
      const l1 = Number((20 * p1.cost_price).toFixed(2));
      const l2 = Number((6 * p2.cost_price).toFixed(2));
      const t1 = Number((l1 + l2).toFixed(2));

      const insHeader = db.prepare(`
        INSERT INTO kitchen_consumptions (consumption_no, branch_id, warehouse_id, consumption_date, kitchen_section, recorded_by_name, total_cost, deduct_stock, notes, created_by)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 6)
      `);
      const insItem = db.prepare(`
        INSERT INTO kitchen_consumption_items (consumption_id, product_id, qty, unit, unit_cost, line_total, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `);

      const rToday = insHeader.run('KTC-2026-101', brId, whId, todayIso, 'Bread & Viennoiserie Kitchen', 'Samuel Girma', t1, 'Daily flour, butter & morning dough prep consumption');
      insItem.run(Number(rToday.lastInsertRowid), p1.id, 20, p1.unit, p1.cost_price, l1, 'Morning loaves & croissant dough');
      insItem.run(Number(rToday.lastInsertRowid), p2.id, 6, p2.unit, p2.cost_price, l2, 'Lamination & glaze');

      const l3 = Number((12 * p3.cost_price).toFixed(2));
      const rYest = insHeader.run('KTC-2026-100', brId, whId, yestIso, 'Patisserie & Cake Station', 'Mekdes Tesfaye', l3, 'Yesterday pastry cream & cake prep materials');
      insItem.run(Number(rYest.lastInsertRowid), p3.id, 12, p3.unit, p3.cost_price, l3, 'Ganache & sponge prep');
    }
  }

  // Idempotent 11th RBAC Role Profile + Expense Accounts + Permanent Expenses
  const expCols = (db.prepare('PRAGMA table_info(expenses)').all() as { name: string }[]).map((c) => c.name);
  if (!expCols.includes('expense_type')) db.exec("ALTER TABLE expenses ADD COLUMN expense_type TEXT NOT NULL DEFAULT 'One-Off'");

  db.prepare(`INSERT OR IGNORE INTO accounts (code, name, account_type, normal_balance, balance) VALUES
    ('6210', 'Fuel, Firewood & Charcoal Expense', 'Expense', 'Debit', 0),
    ('6310', 'Staff Meal & Welfare Expense', 'Expense', 'Debit', 0)
  `).run();

  let role11 = db.prepare("SELECT id FROM roles WHERE slug = 'expense_payroll_officer'").get() as { id: number } | undefined;
  if (!role11) {
    const rRes = db.prepare(
      'INSERT INTO roles (slug, name, description, is_system) VALUES (?, ?, ?, 1)'
    ).run(
      'expense_payroll_officer',
      'Expense & Payroll Officer',
      'Permanent expenses (staff meal, fuel, utilities, firewood, charcoal, rent), disbursements, and payroll operations'
    );
    role11 = { id: Number(rRes.lastInsertRowid) };
  }
  const role11Mods = ['dashboard', 'expenses', 'payroll', 'employees', 'attendance', 'accounting', 'financial_reports', 'business_reports', 'production', 'notifications'];
  const chk11Perm = db.prepare('SELECT id FROM role_permissions WHERE role_id = ? AND module = ?');
  const add11Perm = db.prepare('INSERT INTO role_permissions (role_id, module, can_view, can_create, can_edit, can_approve, can_delete, can_export) VALUES (?, ?, 1, 1, 1, ?, 0, 1)');
  for (const mod of role11Mods) {
    if (!chk11Perm.get(role11.id, mod)) {
      add11Perm.run(role11.id, mod, mod === 'expenses' ? 1 : 0);
    }
  }
  const expUser = db.prepare("SELECT id FROM users WHERE username = 'expenses'").get();
  if (!expUser) {
    const defaultDeptId = (db.prepare("SELECT id FROM departments WHERE code = 'DEPT-BFM'").get() as { id: number } | undefined)?.id
      || (db.prepare('SELECT id FROM departments ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id
      || null;
    db.prepare(
      'INSERT INTO users (username, full_name, email, password_hash, role_id, branch_id, department_id) VALUES (?, ?, ?, ?, ?, 1, ?)'
    ).run(
      'expenses',
      'Birtukan Tadesse (Expense & Payroll)',
      'birtukan@fikirbakery.et',
      hashPassword('Fikir@2026'),
      role11.id,
      defaultDeptId
    );
  }

  const permExpCnt = (db.prepare('SELECT COUNT(*) as c FROM permanent_expenses').get() as { c: number }).c;
  if (permExpCnt === 0) {
    const firstBranch = (db.prepare('SELECT id FROM branches ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id || 1;
    const insPermExp = db.prepare(`
      INSERT INTO permanent_expenses (branch_id, category, title, default_amount, frequency, payment_account_code, due_day, notes, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)
    `);
    const seededPermanent: [string, string, number, string, string, number, string][] = [
      ['Staff Meal', 'Staff Daily Meal & Tea Allowance', 18000, 'Monthly', '1000', 1, 'Kitchen & counter staff daily meals and tea'],
      ['Fuel', 'Generator & Delivery Fuel', 14500, 'Monthly', '1000', 5, 'Standby diesel generator and bread delivery van fuel'],
      ['Electricity', 'Bakery Ovens & Cold Room Electricity', 12000, 'Monthly', '1010', 10, 'EEU 3-phase oven and cold storage power bill'],
      ['Water', 'Bakery Water Supply Utility', 2800, 'Monthly', '1010', 10, 'Municipal bakery & sanitation water bill'],
      ['Telecom & Internet', 'Ethio Telecom Fiber & POS Data', 3200, 'Monthly', '1030', 15, 'Branch POS fiber, mobile SIMs & receipt line'],
      ['Firewood', 'Oven Eucalyptus Firewood Supply', 9500, 'Monthly', '1000', 3, 'Traditional hearth oven firewood bundles'],
      ['Charcoal', 'Baking & Roasting Charcoal Supply', 4500, 'Monthly', '1000', 3, 'Charcoal stock for specialty roasting & tea station'],
      ['House / Shop Rent', 'Bakery House & Shop Monthly Rent', 52000, 'Monthly', '1010', 1, 'Standing monthly house & storefront lease'],
      ['Payroll', 'Monthly Staff Payroll Settlement', 156730, 'Monthly', '1010', 28, 'Monthly net salary & statutory deductions run'],
    ];
    for (const [cat, title, amt, freq, acc, day, notes] of seededPermanent) {
      insPermExp.run(firstBranch, cat, title, amt, freq, acc, day, notes);
    }
  }

  // Idempotent replacement of product catalog with the exact 39-item master list
  const catalogMigrated = db.prepare("SELECT value FROM system_settings WHERE key = 'product_catalog_v2_39'").get() as { value: string } | undefined;
  if (catalogMigrated?.value !== '1') {
    replaceProductCatalogWith39Items();
  }

  // Idempotent replacement of employee roster with the exact 77-employee bilingual list
  const empMigrated = db.prepare("SELECT value FROM system_settings WHERE key = 'employee_payroll_v2_77'").get() as { value: string } | undefined;
  if (empMigrated?.value !== '1') {
    replaceEmployeeListWith77();
  }

  // Idempotent seeding of the 6 categories and 30 sellable bakery & pastry products with sample images
  const sellableMigrated = db.prepare("SELECT value FROM system_settings WHERE key = 'sellable_catalog_v1_30'").get() as { value: string } | undefined;
  if (sellableMigrated?.value !== '1') {
    seedSellableCatalog30();
  }

  // Ensure Owner account displays Sisay Dejene
  db.prepare(
    "UPDATE users SET full_name = 'Sisay Dejene (Owner)', email = 'sisay@fikirbakery.et' WHERE username = 'owner' AND (full_name LIKE '%Fikirte%' OR email = 'fikirte@fikirbakery.et')"
  ).run();

  // Idempotent 12th RBAC Role Profile: Developer / Super Admin + burage335@gmail.com access
  const allModulesList = [
    'dashboard', 'pos', 'sales', 'products', 'categories', 'product_images', 'barcodes',
    'inventory', 'warehouses', 'stock_receiving', 'stock_issuing', 'stock_transfers', 'stock_adjustments',
    'purchasing', 'suppliers', 'production', 'recipes', 'production_planning', 'customers',
    'hr', 'employees', 'attendance', 'leave', 'payroll', 'accounting', 'expenses',
    'financial_reports', 'business_reports', 'branches', 'users', 'roles',
    'notifications', 'settings', 'it_admin', 'backup_restore', 'audit_logs',
  ];
  let devRole = db.prepare("SELECT id FROM roles WHERE slug = 'developer'").get() as { id: number } | undefined;
  if (!devRole) {
    const dRes = db.prepare(
      'INSERT INTO roles (slug, name, description, is_system) VALUES (?, ?, ?, 1)'
    ).run(
      'developer',
      'Developer / Super Admin',
      'Full developer, engineering, system configuration, IT administration, database backups, and all ERP module permissions'
    );
    devRole = { id: Number(dRes.lastInsertRowid) };
  }
  const chkDevPerm = db.prepare('SELECT id FROM role_permissions WHERE role_id = ? AND module = ?');
  const addDevPerm = db.prepare(
    'INSERT INTO role_permissions (role_id, module, can_view, can_create, can_edit, can_approve, can_delete, can_export) VALUES (?, ?, 1, 1, 1, 1, 1, 1)'
  );
  for (const mod of allModulesList) {
    if (!chkDevPerm.get(devRole.id, mod)) {
      addDevPerm.run(devRole.id, mod);
    }
  }
  const devByEmail = db.prepare("SELECT id FROM users WHERE LOWER(email) = 'burage335@gmail.com'").get() as { id: number } | undefined;
  const devByUser = db.prepare("SELECT id FROM users WHERE username = 'developer'").get() as { id: number } | undefined;
  if (devByEmail) {
    db.prepare('UPDATE users SET role_id = ?, is_active = 1 WHERE id = ?').run(devRole.id, devByEmail.id);
  } else if (devByUser) {
    db.prepare("UPDATE users SET email = 'burage335@gmail.com', role_id = ?, is_active = 1 WHERE id = ?").run(devRole.id, devByUser.id);
  } else {
    const defaultDeptId = (db.prepare("SELECT id FROM departments WHERE code = 'DEPT-BFM'").get() as { id: number } | undefined)?.id
      || (db.prepare('SELECT id FROM departments ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id
      || null;
    db.prepare(
      'INSERT INTO users (username, full_name, email, password_hash, role_id, branch_id, department_id, is_active) VALUES (?, ?, ?, ?, ?, 1, ?, 1)'
    ).run(
      'developer',
      'Developer (burage335)',
      'burage335@gmail.com',
      hashPassword('Fikir@2026'),
      devRole.id,
      defaultDeptId
    );
  }

  // Ensure demo quick-login is permanently disabled so all users authenticate via email
  db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('demo_mode_enabled', '0')").run();

  // Idempotent GL accounts + initial Maintenance Logs & Insurance Expense Records
  db.prepare(`INSERT OR IGNORE INTO accounts (code, name, account_type, normal_balance, balance) VALUES
    ('6220', 'Vehicle, Generator, Machinery, IT & Building Maintenance', 'Expense', 'Debit', 0),
    ('6320', 'Insurance Expense (Health, Fire, Company & Motor)', 'Expense', 'Debit', 0)
  `).run();

  const maintSeeded = db.prepare("SELECT value FROM system_settings WHERE key = 'maintenance_v1_seeded'").get() as { value: string } | undefined;
  if (maintSeeded?.value !== '1') {
    const cnt = (db.prepare('SELECT COUNT(*) as c FROM maintenance_expenses').get() as { c: number }).c;
    if (cnt === 0) {
      const firstBranch = (db.prepare('SELECT id FROM branches ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id || 1;
      const secondBranch = (db.prepare('SELECT id FROM branches ORDER BY id ASC LIMIT 1 OFFSET 1').get() as { id: number } | undefined)?.id || firstBranch;
      const insMaint = db.prepare(`
        INSERT INTO maintenance_expenses (
          maintenance_no, branch_id, category, asset_name, maintenance_type, vendor_name, technician_phone,
          service_date, next_service_date, warranty_until, description, amount, payment_account_code, status, notes, created_by, approved_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)
      `);
      insMaint.run(
        'MNT-2026-101', firstBranch, 'Car / Vehicle Maintenance', 'Delivery Van (Plate AA-3-44812)',
        'Preventive Service', 'Gambella Auto Garage', '+251 91 220 4410',
        '2026-12-02', '2027-03-02', '2027-01-15',
        'Engine oil, oil filter, brake pad replacement, and front wheel alignment', 11500, '1000', 'Approved', 'Bread delivery van 5,000 km service'
      );
      insMaint.run(
        'MNT-2026-102', firstBranch, 'Generator Maintenance', 'Standby Diesel Generator (60 kVA)',
        'Preventive Service', 'Abyssinia Power Engineering', '+251 91 180 7721',
        '2026-12-05', '2027-02-05', '2027-03-05',
        'AVR voltage regulator tuning, fuel separator filter, and 15W40 diesel oil change', 14200, '1010', 'Approved', 'Critical backup power for deck ovens'
      );
      insMaint.run(
        'MNT-2026-103', firstBranch, 'Baking & Kitchen Machinery', '3-Deck Commercial Oven, Spiral Mixer & Display Fridge',
        'Repair', 'Ethio Bakery Tech Services', '+251 91 315 8900',
        '2026-12-08', '2027-03-08', '2027-06-08',
        'Deck oven thermostat calibration, spiral dough mixer V-belt tensioning, display fridge gas recharge, and deep freezer door gasket replacement',
        18600, '1010', 'Approved', 'Includes spare thermostat and R404A refrigerant'
      );
      insMaint.run(
        'MNT-2026-104', secondBranch, 'IT & POS Systems', 'CCTV DVR, POS Computers, Networking & Wi-Fi Routers',
        'Upgrade', 'Gilo Net & Security Systems', '+251 91 445 6120',
        '2026-12-11', '2027-06-11', '2027-12-11',
        'Dual-band Wi-Fi router upgrade, Cat6 network cabling, 2TB CCTV NVR drive, and POS terminal SSD upgrade',
        16400, '1030', 'Approved', 'Upgraded Gilo Adebabay counter Wi-Fi & camera retention'
      );
      insMaint.run(
        'MNT-2026-105', firstBranch, 'Building & House Restoration', 'Gonder Sefer Bakery Front Facade & Production Wall',
        'Restoration', 'Abay Building & Painting Crew', '+251 91 552 3318',
        '2026-12-14', null, null,
        'Interior food-grade washable wall repainting, exterior storefront fascia restoration, and floor tile grouting',
        28500, '1010', 'Pending', 'Awaiting management sign-off for final labor payment'
      );
    }
    db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('maintenance_v1_seeded', '1')").run();
  }

  const insSeeded = db.prepare("SELECT value FROM system_settings WHERE key = 'insurance_v1_seeded'").get() as { value: string } | undefined;
  if (insSeeded?.value !== '1') {
    const cnt = (db.prepare('SELECT COUNT(*) as c FROM insurance_policies').get() as { c: number }).c;
    if (cnt === 0) {
      const firstBranch = (db.prepare('SELECT id FROM branches ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id || 1;
      const insPol = db.prepare(`
        INSERT INTO insurance_policies (
          policy_no, branch_id, insurance_type, provider_name, title, insured_target,
          coverage_amount, premium_amount, payment_frequency, payment_account_code,
          start_date, expiry_date, last_paid_date, status, notes, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
      `);
      insPol.run(
        'POL-HLTH-2026-01', firstBranch, 'Health Insurance', 'Ethiopian Insurance Corporation',
        'Staff Group Health & Medical Policy', 'All 77 Bakery & Injera Production Staff',
        2500000, 96000, 'Annual', '1010',
        '2026-01-15', '2027-01-14', '2026-01-15', 'Expiring Soon', 'Annual outpatient & hospitalization medical coverage'
      );
      insPol.run(
        'POL-FIRE-2026-02', firstBranch, 'Fire & Property Insurance', 'Awash Insurance S.C.',
        'Bakery Building, Ovens & Stock Fire Insurance', 'Gonder Sefer Main Bakery, Ovens, Mixers & Raw Inventory',
        8500000, 64500, 'Annual', '1010',
        '2026-03-01', '2027-02-28', '2026-03-01', 'Active', 'Covers fire, electrical surge, and oven hazard'
      );
      insPol.run(
        'POL-COMP-2026-03', firstBranch, 'Company Liability Insurance', 'Nyala Insurance S.C.',
        'FIKIR Bakery & Pastry Commercial Liability', 'Customer Premises, Product & Third-Party Company Liability',
        4000000, 38000, 'Annual', '1010',
        '2026-05-01', '2027-04-30', '2026-05-01', 'Active', 'Covers all 3 Gambella branches'
      );
      insPol.run(
        'POL-MTR-2026-04', firstBranch, 'Vehicle / Motor Insurance', 'Oromia Insurance S.C.',
        'Delivery Vans Comprehensive Motor Cover', '2 Bakery Distribution Vans & Standby Mobile Fleet',
        3200000, 42000, 'Annual', '1010',
        '2026-07-01', '2027-06-30', '2026-07-01', 'Active', 'Comprehensive & third-party road coverage'
      );
    }
    db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('insurance_v1_seeded', '1')").run();
  }

  // Ensure temporary encrypted credentials exist for seeded accounts (without bulk-creating 77 employee logins)
  const tempCredsSeeded = db.prepare("SELECT value FROM system_settings WHERE key = 'temp_credentials_v1_seeded'").get() as { value: string } | undefined;
  if (tempCredsSeeded?.value !== '1') {
    db.exec('BEGIN');
    try {
      const existingUsers = db.prepare('SELECT id, username, password_hash, credential_cipher FROM users ORDER BY id ASC').all() as any[];
      const updExistingStmt = db.prepare('UPDATE users SET password_hash = ?, credential_cipher = ?, is_temp_password = 1 WHERE id = ?');
      const updCipherOnlyStmt = db.prepare('UPDATE users SET credential_cipher = ?, is_temp_password = 1 WHERE id = ?');

      for (const u of existingUsers) {
        if (u.credential_cipher) continue;
        const isAnchor = u.username === 'owner' || u.username === 'developer';
        if (isAnchor && verifyPassword('Fikir@2026', u.password_hash)) {
          updCipherOnlyStmt.run(encryptCredential('Fikir@2026'), u.id);
        } else if (!isAnchor) {
          const tempPw = generateSystemPassword();
          updExistingStmt.run(hashPassword(tempPw), encryptCredential(tempPw), u.id);
        }
      }

      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('temp_credentials_v1_seeded', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Curate user directory to the exact 16 requested accounts (remove auto-provisioned @staff.fikirbakery.local accounts)
  const curatedDone = db.prepare("SELECT value FROM system_settings WHERE key = 'curated_users_16_v1'").get() as { value: string } | undefined;
  if (curatedDone?.value !== '1') {
    const rolesList = db.prepare('SELECT id, slug FROM roles ORDER BY id ASC').all() as Array<{ id: number; slug: string }>;
    const rolesBySlug = new Map<string, number>();
    for (const r of rolesList) rolesBySlug.set(r.slug, r.id);
    const cashierRoleId = rolesBySlug.get('pos_cashier') || rolesList[0]?.id || 1;
    const mainBranchId = (db.prepare("SELECT id FROM branches WHERE is_main = 1 ORDER BY id ASC LIMIT 1").get() as { id: number } | undefined)?.id
      || (db.prepare('SELECT id FROM branches ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id
      || 1;
    const defaultDeptId = (db.prepare("SELECT id FROM departments WHERE code = 'DEPT-BFM'").get() as { id: number } | undefined)?.id || null;

    db.exec('BEGIN');
    try {
      // Remove bulk auto-generated employee accounts while keeping all core & named user accounts
      db.prepare("DELETE FROM users WHERE email LIKE '%@staff.fikirbakery.local'").run();

      const namedAccounts: Array<{
        username: string;
        fullName: string;
        email: string;
        isActive: number;
      }> = [
        { username: 'birhanuja', fullName: 'Birhanu Ageze', email: 'birhanuja@gmail.com', isActive: 0 },
        { username: 'wwwhtg38', fullName: 'hailemikal tilahun', email: 'www.htg38@gmail.com', isActive: 1 },
        { username: 'abebeasradew841', fullName: 'Abebe Asradew', email: 'abebeasradew841@gmail.com', isActive: 1 },
        { username: 'abebeasradew69', fullName: 'Abebe Asradew', email: 'abebeasradew69@gmail.com', isActive: 1 },
      ];

      const findByUserOrEmail = db.prepare('SELECT id, credential_cipher FROM users WHERE LOWER(username) = LOWER(?) OR LOWER(email) = LOWER(?) LIMIT 1');
      const insUser = db.prepare(`
        INSERT INTO users (username, full_name, email, password_hash, credential_cipher, is_temp_password, role_id, branch_id, department_id, is_active)
        VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?)
      `);
      const updStatus = db.prepare('UPDATE users SET is_active = ?, full_name = ? WHERE id = ?');

      for (const acc of namedAccounts) {
        const existing = findByUserOrEmail.get(acc.username, acc.email) as { id: number; credential_cipher: string | null } | undefined;
        if (!existing) {
          const tempPw = generateSystemPassword();
          insUser.run(
            acc.username,
            acc.fullName,
            acc.email,
            hashPassword(tempPw),
            encryptCredential(tempPw),
            cashierRoleId,
            mainBranchId,
            defaultDeptId,
            acc.isActive
          );
        } else {
          updStatus.run(acc.isActive, acc.fullName, existing.id);
          if (!existing.credential_cipher) {
            const tempPw = generateSystemPassword();
            db.prepare('UPDATE users SET password_hash = ?, credential_cipher = ?, is_temp_password = 1 WHERE id = ?').run(
              hashPassword(tempPw),
              encryptCredential(tempPw),
              existing.id
            );
          }
        }
      }

      // Ensure every remaining user has a visible encrypted credential
      const allRemaining = db.prepare('SELECT id, username, password_hash, credential_cipher FROM users').all() as any[];
      for (const u of allRemaining) {
        if (u.credential_cipher) continue;
        if ((u.username === 'owner' || u.username === 'developer') && verifyPassword('Fikir@2026', u.password_hash)) {
          db.prepare('UPDATE users SET credential_cipher = ?, is_temp_password = 1 WHERE id = ?').run(encryptCredential('Fikir@2026'), u.id);
        } else {
          const tempPw = generateSystemPassword();
          db.prepare('UPDATE users SET password_hash = ?, credential_cipher = ?, is_temp_password = 1 WHERE id = ?').run(
            hashPassword(tempPw),
            encryptCredential(tempPw),
            u.id
          );
        }
      }

      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('curated_users_16_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Enforce strong 8+ character password policy (uppercase, lowercase, numeric, special) and regenerate non-compliant / staff passwords
  const policyMigrated = db.prepare("SELECT value FROM system_settings WHERE key = 'password_policy_v2_8char'").get() as { value: string } | undefined;
  if (policyMigrated?.value !== '1') {
    db.exec('BEGIN');
    try {
      const allUsers = db.prepare('SELECT id, username, credential_cipher FROM users ORDER BY id ASC').all() as Array<{
        id: number;
        username: string;
        credential_cipher: string | null;
      }>;
      const updStmt = db.prepare(
        'UPDATE users SET password_hash = ?, credential_cipher = ?, is_temp_password = 1, password_changed_at = NULL WHERE id = ?'
      );
      for (const u of allUsers) {
        const currentPlain = decryptCredential(u.credential_cipher);
        const passes = currentPlain ? evaluatePasswordPolicy(currentPlain).valid : false;
        const isAnchor = u.username === 'owner' || u.username === 'developer';
        if (!passes || !isAnchor) {
          const freshPw = generateSystemPassword();
          updStmt.run(hashPassword(freshPw), encryptCredential(freshPw), u.id);
        }
      }
      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('password_policy_v2_8char', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent seed of the 6 requested Point of Sale (POS) stations and paired retail warehouses
  const posStationsSeeded = db.prepare("SELECT value FROM system_settings WHERE key = 'pos_stations_6_v1'").get() as { value: string } | undefined;
  if (posStationsSeeded?.value !== '1') {
    const stations: Array<{ code: string; name: string; address: string; whCode: string; whName: string }> = [
      {
        code: 'POS-GILO',
        name: 'Gilo Adebabay Point of Sale (POS)',
        address: 'Gilo Adebabay, Gambella',
        whCode: 'WH-POS-GILO',
        whName: 'Gilo Adebabay POS Store',
      },
      {
        code: 'POS-GOND',
        name: 'Gonder Sefer Point of Sale (POS)',
        address: 'Gonder Sefer, Gambella',
        whCode: 'WH-POS-GOND',
        whName: 'Gonder Sefer POS Store',
      },
      {
        code: 'POS-NEWL',
        name: 'Newland Point of Sale (POS)',
        address: 'Newland, Gambella',
        whCode: 'WH-POS-NEWL',
        whName: 'Newland POS Store',
      },
      {
        code: 'POS-METU',
        name: 'Metu Adebabay Point of Sale (POS)',
        address: 'Metu Adebabay, Gambella',
        whCode: 'WH-POS-METU',
        whName: 'Metu Adebabay POS Store',
      },
      {
        code: 'POS-AYER',
        name: 'Ayer Tena Point of Sale (POS)',
        address: 'Ayer Tena, Gambella',
        whCode: 'WH-POS-AYER',
        whName: 'Ayer Tena POS Store',
      },
      {
        code: 'POS-RRS',
        name: 'RRS Point of Sale (POS)',
        address: 'RRS, Gambella',
        whCode: 'WH-POS-RRS',
        whName: 'RRS POS Store',
      },
    ];

    db.exec('BEGIN');
    try {
      const findBranch = db.prepare('SELECT id FROM branches WHERE UPPER(code) = UPPER(?) OR LOWER(name) = LOWER(?) LIMIT 1');
      const insBranch = db.prepare('INSERT INTO branches (code, name, address, phone, manager_name, is_main, is_active) VALUES (?, ?, ?, ?, ?, 0, 1)');
      const findWh = db.prepare('SELECT id FROM warehouses WHERE UPPER(code) = UPPER(?) OR (branch_id = ? AND type LIKE ?) LIMIT 1');
      const insWh = db.prepare('INSERT INTO warehouses (branch_id, code, name, type, is_active) VALUES (?, ?, ?, ?, 1)');

      for (const s of stations) {
        let br = findBranch.get(s.code, s.name) as { id: number } | undefined;
        let branchId = br?.id;
        if (!branchId) {
          const r = insBranch.run(s.code, s.name, s.address, '', '');
          branchId = Number(r.lastInsertRowid);
        }
        const existingWh = findWh.get(s.whCode, branchId, '%Retail%') as { id: number } | undefined;
        if (!existingWh) {
          insWh.run(branchId, s.whCode, s.whName, 'Retail & Finished');
        }
      }

      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('pos_stations_6_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent seed of the 22 B2B Credit Clients with isolated client portal logins
  const creditClientsSeeded = db.prepare("SELECT value FROM system_settings WHERE key = 'credit_clients_22_v1'").get() as { value: string } | undefined;
  if (creditClientsSeeded?.value !== '1') {
    const creditClients: Array<{ code: string; name: string; username: string }> = [
      { code: 'CRED-001', name: 'Gambella University', username: 'gambella.univ' },
      { code: 'CRED-002', name: 'Abnet Hotel', username: 'abnet.hotel' },
      { code: 'CRED-003', name: 'Jinina Hotel', username: 'jinina.hotel' },
      { code: 'CRED-004', name: 'Ejigayehu Hotel', username: 'ejigayehu.hotel' },
      { code: 'CRED-005', name: 'Captain Hotel', username: 'captain.hotel' },
      { code: 'CRED-006', name: 'Hana Cafe', username: 'hana.cafe' },
      { code: 'CRED-007', name: 'Ghiwa Hotel', username: 'ghiwa.hotel' },
      { code: 'CRED-008', name: 'Awili Cafe', username: 'awili.cafe' },
      { code: 'CRED-009', name: 'Rosa Hotel', username: 'rosa.hotel' },
      { code: 'CRED-010', name: 'Gebremedihin Cafe', username: 'gebremedihin.cafe' },
      { code: 'CRED-011', name: 'Sami Hotel', username: 'sami.hotel' },
      { code: 'CRED-012', name: 'Genet Cafe', username: 'genet.cafe' },
      { code: 'CRED-013', name: 'Amada Hotel', username: 'amada.hotel' },
      { code: 'CRED-014', name: 'Ergoye Hotel', username: 'ergoye.hotel' },
      { code: 'CRED-015', name: 'Ayu Special Tibs Hotel', username: 'ayu.hotel' },
      { code: 'CRED-016', name: 'Mantegbosh Hotel', username: 'mantegbosh.hotel' },
      { code: 'CRED-017', name: 'Ehtimamachoch Hotel', username: 'ehtimamachoch.hotel' },
      { code: 'CRED-018', name: 'Delina Hotel', username: 'delina.hotel' },
      { code: 'CRED-019', name: 'Mekebo Hotel', username: 'mekebo.hotel' },
      { code: 'CRED-020', name: 'Sami Restaurant / Tenaw', username: 'sami.tenaw' },
      { code: 'CRED-021', name: 'Metadel Hotel', username: 'metadel.hotel' },
      { code: 'CRED-022', name: 'Grand Hotel', username: 'grand.hotel' },
    ];

    db.exec('BEGIN');
    try {
      const findCust = db.prepare('SELECT id, portal_username, portal_credential_cipher FROM customers WHERE UPPER(code) = UPPER(?) OR LOWER(name) = LOWER(?) LIMIT 1');
      const insCust = db.prepare(`
        INSERT INTO customers (
          code, name, customer_type, phone, email, address, credit_limit, balance, loyalty_points,
          is_active, is_credit_client, portal_enabled, portal_username, portal_password_hash, portal_credential_cipher
        ) VALUES (?, ?, 'Credit Client', '', NULL, 'Gambella', 50000, 0, 0, 1, 1, 1, ?, ?, ?)
      `);
      const updCust = db.prepare(`
        UPDATE customers
        SET customer_type = 'Credit Client',
            is_credit_client = 1,
            portal_enabled = 1,
            portal_username = COALESCE(portal_username, ?),
            portal_password_hash = COALESCE(portal_password_hash, ?),
            portal_credential_cipher = COALESCE(portal_credential_cipher, ?)
        WHERE id = ?
      `);

      for (const c of creditClients) {
        const existing = findCust.get(c.code, c.name) as { id: number; portal_username: string | null; portal_credential_cipher: string | null } | undefined;
        const tempPw = generateSystemPassword();
        if (!existing) {
          insCust.run(c.code, c.name, c.username, hashPassword(tempPw), encryptCredential(tempPw));
        } else {
          updCust.run(c.username, hashPassword(tempPw), encryptCredential(tempPw), existing.id);
        }
      }

      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('credit_clients_22_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent Head of Sales RBAC role & credit_orders permissions
  const hosSeeded = db.prepare("SELECT value FROM system_settings WHERE key = 'head_of_sales_v1'").get() as { value: string } | undefined;
  if (hosSeeded?.value !== '1') {
    db.exec('BEGIN');
    try {
      let hosRole = db.prepare("SELECT id FROM roles WHERE slug = 'head_of_sales'").get() as { id: number } | undefined;
      if (!hosRole) {
        const r = db.prepare('INSERT INTO roles (slug, name, description, is_system) VALUES (?, ?, ?, 1)').run(
          'head_of_sales',
          'Head of Sales',
          'Manages B2B credit clients, client profiles, credit orders, delivery status, payment status, and submitting collected payments'
        );
        hosRole = { id: Number(r.lastInsertRowid) };
      }

      const chkPerm = db.prepare('SELECT id FROM role_permissions WHERE role_id = ? AND module = ?');
      const upsertPerm = db.prepare(`
        INSERT INTO role_permissions (role_id, module, can_view, can_create, can_edit, can_approve, can_delete, can_export)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const setPerm = (roleId: number, mod: string, v: number, c: number, e: number, a: number, d: number, x: number) => {
        if (chkPerm.get(roleId, mod)) {
          db.prepare('UPDATE role_permissions SET can_view = ?, can_create = ?, can_edit = ?, can_approve = ?, can_delete = ?, can_export = ? WHERE role_id = ? AND module = ?').run(
            v, c, e, a, d, x, roleId, mod
          );
        } else {
          upsertPerm.run(roleId, mod, v, c, e, a, d, x);
        }
      };

      // Head of Sales permissions
      setPerm(hosRole.id, 'dashboard', 1, 0, 0, 0, 0, 1);
      setPerm(hosRole.id, 'pos', 1, 1, 0, 0, 0, 1);
      setPerm(hosRole.id, 'sales', 1, 1, 1, 0, 0, 1);
      setPerm(hosRole.id, 'customers', 1, 1, 1, 1, 0, 1);
      setPerm(hosRole.id, 'credit_orders', 1, 1, 1, 1, 0, 1);
      setPerm(hosRole.id, 'production', 1, 0, 0, 0, 0, 0);
      setPerm(hosRole.id, 'business_reports', 1, 0, 0, 0, 0, 1);
      setPerm(hosRole.id, 'notifications', 1, 0, 0, 0, 0, 0);

      // Grant credit_orders permissions to existing roles
      const roleRows = db.prepare('SELECT id, slug FROM roles').all() as Array<{ id: number; slug: string }>;
      for (const rr of roleRows) {
        if (rr.slug === 'owner' || rr.slug === 'developer') setPerm(rr.id, 'credit_orders', 1, 1, 1, 1, 1, 1);
        else if (rr.slug === 'general_manager') setPerm(rr.id, 'credit_orders', 1, 1, 1, 1, 0, 1);
        else if (rr.slug === 'accountant') setPerm(rr.id, 'credit_orders', 1, 0, 1, 1, 0, 1);
        else if (rr.slug === 'production_manager') setPerm(rr.id, 'credit_orders', 1, 0, 0, 0, 0, 1);
        else if (rr.slug === 'supervisor') setPerm(rr.id, 'credit_orders', 1, 0, 1, 0, 0, 0);
      }

      // Assign Abebe Asradew (abebeasradew841) as Head of Sales
      const abebeUser = db.prepare("SELECT id FROM users WHERE LOWER(username) = 'abebeasradew841' LIMIT 1").get() as { id: number } | undefined;
      if (abebeUser) {
        db.prepare('UPDATE users SET role_id = ?, is_active = 1 WHERE id = ?').run(hosRole.id, abebeUser.id);
      }

      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('head_of_sales_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent migration: remove non-employee user access (keeping owner & developer admin anchors)
  // and generate login accounts for managing positions from the real employee list with one shared password
  const managersOnlyDone = db.prepare("SELECT value FROM system_settings WHERE key = 'managers_only_users_v1'").get() as { value: string } | undefined;
  if (managersOnlyDone?.value !== '1') {
    const SHARED_MANAGER_PASSWORD = process.env['DEFAULT_MANAGER_PASSWORD']?.trim() || 'Fikir@2026';
    const targetManagers: Array<{
      empCode: string;
      username: string;
      email: string;
      roleSlug: string;
    }> = [
      { empCode: 'EMP-001', username: 'dese.goshu', email: 'dese.goshu@fikirbakery.et', roleSlug: 'general_manager' },
      { empCode: 'EMP-035', username: 'mitiku.shume', email: 'mitiku.shume@fikirbakery.et', roleSlug: 'general_manager' },
      { empCode: 'EMP-002', username: 'desta.tareqegn', email: 'desta.tareqegn@fikirbakery.et', roleSlug: 'supervisor' },
      { empCode: 'EMP-036', username: 'zemene.fentaw', email: 'zemene.fentaw@fikirbakery.et', roleSlug: 'supervisor' },
      { empCode: 'EMP-039', username: 'samuel.tadesse', email: 'samuel.tadesse@fikirbakery.et', roleSlug: 'supervisor' },
      { empCode: 'EMP-037', username: 'abebe.asrade', email: 'abebe.asrade@fikirbakery.et', roleSlug: 'accountant' },
      { empCode: 'EMP-038', username: 'eyerusalem.dereje', email: 'eyerusalem.dereje@fikirbakery.et', roleSlug: 'accountant' },
    ];

    db.exec('BEGIN');
    try {
      const keepUsernames = new Set<string>([
        'owner',
        'developer',
        ...targetManagers.map((m) => m.username.toLowerCase()),
      ]);

      // Ensure accountant role can also create credit orders (for Abebe Asrade / EMP-037)
      const accRole = db.prepare("SELECT id FROM roles WHERE slug = 'accountant'").get() as { id: number } | undefined;
      if (accRole) {
        const existingPerm = db.prepare("SELECT id FROM role_permissions WHERE role_id = ? AND module = 'credit_orders'").get(accRole.id) as { id: number } | undefined;
        if (existingPerm) {
          db.prepare("UPDATE role_permissions SET can_view = 1, can_create = 1, can_edit = 1, can_approve = 1, can_export = 1 WHERE id = ?").run(existingPerm.id);
        } else {
          db.prepare("INSERT INTO role_permissions (role_id, module, can_view, can_create, can_edit, can_approve, can_delete, can_export) VALUES (?, 'credit_orders', 1, 1, 1, 1, 0, 1)").run(accRole.id);
        }
      }

      // Remove or revoke access for every user not on the employee list (except owner/developer Super Admin anchors)
      const existingUsers = db.prepare('SELECT id, username, email FROM users').all() as Array<{ id: number; username: string; email: string }>;
      const refTables: Array<[string, string]> = [
        ['audit_logs', 'user_id'],
        ['login_history', 'user_id'],
        ['stock_movements', 'created_by'],
        ['stock_transfers', 'created_by'],
        ['stock_adjustments', 'created_by'],
        ['stock_issue_orders', 'requested_by'],
        ['stock_issue_orders', 'approved_by'],
        ['purchase_orders', 'created_by'],
        ['purchase_orders', 'approved_by'],
        ['goods_received_notes', 'received_by'],
        ['production_orders', 'created_by'],
        ['kitchen_consumptions', 'created_by'],
        ['pos_shifts', 'cashier_id'],
        ['pos_transactions', 'cashier_id'],
        ['journal_entries', 'created_by'],
        ['expenses', 'created_by'],
        ['expenses', 'approved_by'],
        ['leave_requests', 'approved_by'],
        ['payroll_runs', 'created_by'],
        ['payroll_runs', 'approved_by'],
        ['pos_z_reports', 'generated_by'],
        ['maintenance_expenses', 'created_by'],
        ['insurance_policies', 'created_by'],
        ['credit_orders', 'created_by_user_id'],
        ['credit_order_payments', 'recorded_by_user_id'],
      ];

      for (const u of existingUsers) {
        const isAnchor = u.username.toLowerCase() === 'owner'
          || u.username.toLowerCase() === 'developer'
          || u.email.toLowerCase() === 'burage335@gmail.com';
        if (isAnchor || keepUsernames.has(u.username.toLowerCase())) continue;

        db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
        db.prepare('DELETE FROM auth_handoffs WHERE user_id = ?').run(u.id);

        let isReferenced = false;
        for (const [tbl, col] of refTables) {
          try {
            const hit = db.prepare(`SELECT 1 as ok FROM ${tbl} WHERE ${col} = ? LIMIT 1`).get(u.id);
            if (hit) {
              isReferenced = true;
              break;
            }
          } catch {
            // ignore missing table/column
          }
        }

        if (!isReferenced) {
          db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
        } else {
          const lockPw = generateSystemPassword();
          db.prepare('UPDATE users SET is_active = 0, password_hash = ?, credential_cipher = NULL WHERE id = ?').run(hashPassword(lockPw), u.id);
        }
      }

      // Create / update logins for the managing-position employees with the same shared password
      const findRole = db.prepare('SELECT id FROM roles WHERE slug = ? LIMIT 1');
      const findEmp = db.prepare('SELECT id, full_name, email, branch_id, department_id FROM employees WHERE emp_code = ? LIMIT 1');
      const findUser = db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1');
      const sharedHash = hashPassword(SHARED_MANAGER_PASSWORD);
      const sharedCipher = encryptCredential(SHARED_MANAGER_PASSWORD);
      const fallbackBranch = (db.prepare('SELECT id FROM branches ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id || 1;

      for (const m of targetManagers) {
        const emp = findEmp.get(m.empCode) as { id: number; full_name: string; email: string | null; branch_id: number; department_id: number | null } | undefined;
        const role = findRole.get(m.roleSlug) as { id: number } | undefined;
        if (!emp || !role) continue;

        const existingUser = findUser.get(m.username) as { id: number } | undefined;
        const finalEmail = emp.email && emp.email.trim() ? emp.email.trim().toLowerCase() : m.email;
        if (existingUser) {
          db.prepare(`
            UPDATE users
            SET full_name = ?, email = ?, password_hash = ?, credential_cipher = ?,
                is_temp_password = 1, password_changed_at = NULL, role_id = ?,
                branch_id = ?, department_id = ?, is_active = 1
            WHERE id = ?
          `).run(
            emp.full_name,
            finalEmail,
            sharedHash,
            sharedCipher,
            role.id,
            emp.branch_id || fallbackBranch,
            emp.department_id,
            existingUser.id
          );
        } else {
          db.prepare(`
            INSERT INTO users (username, full_name, email, password_hash, credential_cipher, is_temp_password, role_id, branch_id, department_id, is_active)
            VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 1)
          `).run(
            m.username,
            emp.full_name,
            finalEmail,
            sharedHash,
            sharedCipher,
            role.id,
            emp.branch_id || fallbackBranch,
            emp.department_id
          );
        }
      }

      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('managers_only_users_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent migration: create POS / Cashier login access for cashier & salesperson employees across POS locations
  // and ensure all 22 credit clients have active portal credentials
  const cashierLoginsDone = db.prepare("SELECT value FROM system_settings WHERE key = 'cashier_pos_logins_v1'").get() as { value: string } | undefined;
  if (cashierLoginsDone?.value !== '1') {
    const SHARED_CASHIER_PASSWORD = process.env['DEFAULT_CASHIER_PASSWORD']?.trim() || 'Fikir@2026';
    const cashierAssignments: Array<{
      empCode: string;
      username: string;
      email: string;
      branchCode: string;
    }> = [
      { empCode: 'EMP-040', username: 'rahmet.kedir', email: 'rahmet.kedir@fikirbakery.et', branchCode: 'POS-GILO' },
      { empCode: 'EMP-041', username: 'rahel.wale', email: 'rahel.wale@fikirbakery.et', branchCode: 'POS-GOND' },
      { empCode: 'EMP-042', username: 'burte.dereje', email: 'burte.dereje@fikirbakery.et', branchCode: 'POS-NEWL' },
      { empCode: 'EMP-043', username: 'eyerus.dilnesa', email: 'eyerus.dilnesa@fikirbakery.et', branchCode: 'POS-METU' },
      { empCode: 'EMP-044', username: 'zinet.ahmed', email: 'zinet.ahmed@fikirbakery.et', branchCode: 'POS-AYER' },
      { empCode: 'EMP-045', username: 'emebet.tadesse', email: 'emebet.tadesse@fikirbakery.et', branchCode: 'POS-RRS' },
      { empCode: 'EMP-046', username: 'jemila.abdurahman', email: 'jemila.abdurahman@fikirbakery.et', branchCode: 'FBP-GOND' },
      { empCode: 'EMP-047', username: 'hana.abiye', email: 'hana.abiye@fikirbakery.et', branchCode: 'FBP-GILO' },
      { empCode: 'EMP-048', username: 'sofia.jemal', email: 'sofia.jemal@fikirbakery.et', branchCode: 'BR-GAMB' },
      { empCode: 'EMP-049', username: 'fenet.tolera', email: 'fenet.tolera@fikirbakery.et', branchCode: 'POS-GILO' },
    ];

    db.exec('BEGIN');
    try {
      const cashierRole = db.prepare("SELECT id FROM roles WHERE slug = 'pos_cashier' LIMIT 1").get() as { id: number } | undefined;
      const findEmp = db.prepare('SELECT id, full_name, email, branch_id, department_id FROM employees WHERE emp_code = ? LIMIT 1');
      const findBranch = db.prepare('SELECT id FROM branches WHERE UPPER(code) = UPPER(?) LIMIT 1');
      const findUser = db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1');
      const fallbackBranch = (db.prepare('SELECT id FROM branches ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id || 1;
      const sharedHash = hashPassword(SHARED_CASHIER_PASSWORD);
      const sharedCipher = encryptCredential(SHARED_CASHIER_PASSWORD);

      if (cashierRole) {
        for (const c of cashierAssignments) {
          const emp = findEmp.get(c.empCode) as { id: number; full_name: string; email: string | null; branch_id: number; department_id: number | null } | undefined;
          if (!emp) continue;
          const br = findBranch.get(c.branchCode) as { id: number } | undefined;
          const targetBranchId = br?.id || emp.branch_id || fallbackBranch;
          const finalEmail = emp.email && emp.email.trim() ? emp.email.trim().toLowerCase() : c.email;
          const existing = findUser.get(c.username) as { id: number } | undefined;
          if (existing) {
            db.prepare(`
              UPDATE users
              SET full_name = ?, email = ?, password_hash = ?, credential_cipher = ?,
                  is_temp_password = 1, password_changed_at = NULL, role_id = ?,
                  branch_id = ?, department_id = ?, is_active = 1
              WHERE id = ?
            `).run(emp.full_name, finalEmail, sharedHash, sharedCipher, cashierRole.id, targetBranchId, emp.department_id, existing.id);
          } else {
            db.prepare(`
              INSERT INTO users (username, full_name, email, password_hash, credential_cipher, is_temp_password, role_id, branch_id, department_id, is_active)
              VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, 1)
            `).run(c.username, emp.full_name, finalEmail, sharedHash, sharedCipher, cashierRole.id, targetBranchId, emp.department_id);
          }
        }
      }

      // Ensure every credit client has portal_enabled = 1 and valid encrypted password
      const creditRows = db.prepare('SELECT id, name, portal_username, portal_password_hash, portal_credential_cipher FROM customers WHERE is_credit_client = 1').all() as Array<{
        id: number;
        name: string;
        portal_username: string | null;
        portal_password_hash: string | null;
        portal_credential_cipher: string | null;
      }>;
      for (const cl of creditRows) {
        let uName = cl.portal_username ? cl.portal_username.trim().toLowerCase() : '';
        if (!uName) {
          uName = cl.name.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').trim().split(/\s+/).slice(0, 2).join('.').slice(0, 22) || `client.${cl.id}`;
        }
        if (!cl.portal_password_hash || !cl.portal_credential_cipher) {
          const freshPw = generateSystemPassword();
          db.prepare('UPDATE customers SET portal_enabled = 1, portal_username = ?, portal_password_hash = ?, portal_credential_cipher = ? WHERE id = ?').run(
            uName, hashPassword(freshPw), encryptCredential(freshPw), cl.id
          );
        } else {
          db.prepare('UPDATE customers SET portal_enabled = 1, portal_username = ? WHERE id = ?').run(uName, cl.id);
        }
      }

      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('cashier_pos_logins_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent migration: add Wondimu Befkadu as General Manager (employee record + login access)
  const wondimuSeeded = db.prepare("SELECT value FROM system_settings WHERE key = 'wondimu_gm_v1'").get() as { value: string } | undefined;
  if (wondimuSeeded?.value !== '1') {
    const tempPassword = process.env['DEFAULT_MANAGER_PASSWORD']?.trim() || 'Fikir@2026';
    db.exec('BEGIN');
    try {
      const gmRole = db.prepare("SELECT id FROM roles WHERE slug = 'general_manager' LIMIT 1").get() as { id: number } | undefined;
      const defaultBranch = (db.prepare('SELECT id FROM branches ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id || 1;
      const defaultDept = (db.prepare("SELECT id FROM departments WHERE code = 'DEPT-BFM' LIMIT 1").get() as { id: number } | undefined)?.id
        || (db.prepare('SELECT id FROM departments ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id
        || 1;

      const existingEmp = db.prepare("SELECT id, branch_id, department_id FROM employees WHERE LOWER(full_name) = 'wondimu befkadu' OR emp_code = 'EMP-078' LIMIT 1").get() as { id: number; branch_id: number; department_id: number } | undefined;
      const branchId = existingEmp?.branch_id || defaultBranch;
      const deptId = existingEmp?.department_id || defaultDept;

      if (!existingEmp) {
        db.prepare(`
          INSERT INTO employees (
            emp_code, full_name, phone, email, department_id, branch_id,
            position, hire_date, contract_type, basic_salary, leave_balance, status
          ) VALUES ('EMP-078', 'Wondimu Befkadu', '', 'wondimu.befkadu@fikirbakery.et', ?, ?, 'General Manager', ?, 'Permanent', 0, 18, 'Active')
        `).run(deptId, branchId, new Date().toISOString().slice(0, 10));
      }

      if (gmRole) {
        const existingUser = db.prepare("SELECT id FROM users WHERE LOWER(username) = 'wondimu.befkadu' OR LOWER(email) = 'wondimu.befkadu@fikirbakery.et' LIMIT 1").get() as { id: number } | undefined;
        const pwHash = hashPassword(tempPassword);
        const pwCipher = encryptCredential(tempPassword);
        if (existingUser) {
          db.prepare(`
            UPDATE users
            SET full_name = 'Wondimu Befkadu', role_id = ?, branch_id = ?, department_id = ?,
                password_hash = ?, credential_cipher = ?, is_temp_password = 1, is_active = 1
            WHERE id = ?
          `).run(gmRole.id, branchId, deptId, pwHash, pwCipher, existingUser.id);
        } else {
          db.prepare(`
            INSERT INTO users (username, full_name, email, password_hash, credential_cipher, is_temp_password, role_id, branch_id, department_id, is_active)
            VALUES ('wondimu.befkadu', 'Wondimu Befkadu', 'wondimu.befkadu@fikirbakery.et', ?, ?, 1, ?, ?, ?, 1)
          `).run(pwHash, pwCipher, gmRole.id, branchId, deptId);
        }
      }

      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('wondimu_gm_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent migration: create Chef role for tarekegn.getachew (POS, Products, Inventory, Recipes & related ops)
  // and grant full Owner access to abebe.asrade and wondimu.befkadu (without overwriting existing passwords).
  const roleAccessUpdatesDone = db.prepare("SELECT value FROM system_settings WHERE key = 'role_access_updates_v1'").get() as { value: string } | undefined;
  if (roleAccessUpdatesDone?.value !== '1') {
    db.exec('BEGIN');
    try {
      const ownerRole = db.prepare("SELECT id FROM roles WHERE slug = 'owner' LIMIT 1").get() as { id: number } | undefined;

      // Ensure dedicated Chef role exists
      let chefRole = db.prepare("SELECT id FROM roles WHERE slug = 'chef' LIMIT 1").get() as { id: number } | undefined;
      if (!chefRole) {
        const res = db.prepare(`
          INSERT INTO roles (slug, name, description, is_system)
          VALUES (
            'chef',
            'Chef (Production, Inventory & POS)',
            'Full access to POS, products, categories, images, barcodes, inventory, stock operations, recipes, production, planning, and related operational reports',
            1
          )
        `).run();
        chefRole = { id: Number(res.lastInsertRowid) };
      }

      // Grant POS, Products, Inventory, Recipes, Production, and related operational permissions to Chef role
      const chefModules: Array<[string, number, number, number, number, number, number]> = [
        ['dashboard', 1, 0, 0, 0, 0, 1],
        ['pos', 1, 1, 1, 0, 0, 1],
        ['sales', 1, 0, 0, 0, 0, 1],
        ['credit_orders', 1, 0, 0, 0, 0, 1],
        ['products', 1, 1, 1, 0, 0, 1],
        ['categories', 1, 1, 1, 0, 0, 1],
        ['product_images', 1, 1, 1, 0, 0, 1],
        ['barcodes', 1, 1, 1, 0, 0, 1],
        ['inventory', 1, 1, 1, 1, 0, 1],
        ['warehouses', 1, 0, 0, 0, 0, 1],
        ['stock_receiving', 1, 1, 1, 0, 0, 1],
        ['stock_issuing', 1, 1, 1, 1, 0, 1],
        ['stock_transfers', 1, 1, 1, 1, 0, 1],
        ['stock_adjustments', 1, 1, 1, 0, 0, 1],
        ['production', 1, 1, 1, 1, 0, 1],
        ['recipes', 1, 1, 1, 1, 0, 1],
        ['production_planning', 1, 1, 1, 1, 0, 1],
        ['notifications', 1, 1, 1, 0, 0, 1],
        ['business_reports', 1, 0, 0, 0, 0, 1],
      ];
      const chkChefPerm = db.prepare('SELECT id FROM role_permissions WHERE role_id = ? AND module = ?');
      const insChefPerm = db.prepare(`
        INSERT INTO role_permissions (role_id, module, can_view, can_create, can_edit, can_approve, can_delete, can_export)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const updChefPerm = db.prepare(`
        UPDATE role_permissions
        SET can_view = ?, can_create = ?, can_edit = ?, can_approve = ?, can_delete = ?, can_export = ?
        WHERE id = ?
      `);
      for (const [mod, v, c, e, a, d, ex] of chefModules) {
        const existing = chkChefPerm.get(chefRole.id, mod) as { id: number } | undefined;
        if (existing) {
          updChefPerm.run(v, c, e, a, d, ex, existing.id);
        } else {
          insChefPerm.run(chefRole.id, mod, v, c, e, a, d, ex);
        }
      }

      // Assign or create tarekegn.getachew on the Chef role (never overwrite an existing user's password)
      const existingTarekegn = db
        .prepare("SELECT id FROM users WHERE LOWER(username) = 'tarekegn.getachew' OR LOWER(email) = 'tarekegn.getachew@fikirbakery.et' LIMIT 1")
        .get() as { id: number } | undefined;
      if (existingTarekegn) {
        db.prepare('UPDATE users SET role_id = ?, is_active = 1 WHERE id = ?').run(chefRole.id, existingTarekegn.id);
      } else {
        const defaultBranch = (db.prepare('SELECT id FROM branches ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id || 1;
        const defaultDept = (db.prepare("SELECT id FROM departments WHERE code = 'DEPT-BFM' LIMIT 1").get() as { id: number } | undefined)?.id
          || (db.prepare('SELECT id FROM departments ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id
          || 1;
        const existingChefEmp = db
          .prepare("SELECT id, branch_id, department_id FROM employees WHERE LOWER(full_name) = 'tarekegn getachew' OR emp_code = 'EMP-079' LIMIT 1")
          .get() as { id: number; branch_id: number; department_id: number } | undefined;
        const chefBranchId = existingChefEmp?.branch_id || defaultBranch;
        const chefDeptId = existingChefEmp?.department_id || defaultDept;
        if (!existingChefEmp) {
          db.prepare(`
            INSERT INTO employees (
              emp_code, full_name, phone, email, department_id, branch_id,
              position, hire_date, contract_type, basic_salary, leave_balance, status
            ) VALUES ('EMP-079', 'Tarekegn Getachew', '', 'tarekegn.getachew@fikirbakery.et', ?, ?, 'Head Chef', ?, 'Permanent', 0, 18, 'Active')
          `).run(chefDeptId, chefBranchId, new Date().toISOString().slice(0, 10));
        }
        const tempPassword = process.env['DEFAULT_MANAGER_PASSWORD']?.trim() || 'Fikir@2026';
        db.prepare(`
          INSERT INTO users (username, full_name, email, password_hash, credential_cipher, is_temp_password, role_id, branch_id, department_id, is_active)
          VALUES ('tarekegn.getachew', 'Tarekegn Getachew', 'tarekegn.getachew@fikirbakery.et', ?, ?, 1, ?, ?, ?, 1)
        `).run(hashPassword(tempPassword), encryptCredential(tempPassword), chefRole.id, chefBranchId, chefDeptId);
      }

      // Grant full Owner access to abebe.asrade and wondimu.befkadu (preserving their existing passwords)
      if (ownerRole) {
        db.prepare("UPDATE users SET role_id = ?, is_active = 1 WHERE LOWER(username) = 'abebe.asrade'").run(ownerRole.id);
        db.prepare("UPDATE users SET role_id = ?, is_active = 1 WHERE LOWER(username) = 'wondimu.befkadu'").run(ownerRole.id);
      }

      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('role_access_updates_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent migration: add 17 finished bread handover items (VAT-inclusive POS prices)
  const breadHandoverSeeded = db.prepare("SELECT value FROM system_settings WHERE key = 'bread_handover_pos_items_v1'").get() as { value: string } | undefined;
  if (breadHandoverSeeded?.value !== '1') {
    db.exec('BEGIN');
    try {
      db.prepare(`
        INSERT INTO categories (name, type, description)
        VALUES ('Bread Products', 'Finished Good', 'White bread, brown bread, whole wheat bread, French baguette, burger & hot dog buns')
        ON CONFLICT(name) DO UPDATE SET type = 'Finished Good'
      `).run();
      const breadCat = db.prepare("SELECT id FROM categories WHERE name = 'Bread Products' LIMIT 1").get() as { id: number } | undefined;
      const breadCatId = breadCat?.id || (db.prepare("SELECT id FROM categories WHERE type = 'Finished Good' ORDER BY id ASC LIMIT 1").get() as { id: number } | undefined)?.id || 1;

      const findProd = db.prepare('SELECT id FROM products WHERE code = ? OR name = ? LIMIT 1');
      const insProd = db.prepare(`
        INSERT INTO products (
          code, barcode, barcode_format, name, category_id, product_type, unit,
          cost_price, selling_price, tax_rate, tax_inclusive, reorder_level,
          is_weight_based, track_expiry, image_url, is_active
        ) VALUES (?, ?, 'EAN13', ?, ?, 'Finished Good', ?, 0, ?, 0, 0, ?, 0, 1, ?, 1)
      `);
      const updProd = db.prepare(`
        UPDATE products
        SET category_id = ?, product_type = 'Finished Good', unit = ?,
            selling_price = ?, tax_rate = 0, tax_inclusive = 0,
            image_url = COALESCE(image_url, ?), is_active = 1
        WHERE id = ?
      `);
      const chkBarcode = db.prepare('SELECT id FROM barcodes WHERE barcode_value = ?');
      const insBarcode = db.prepare('INSERT INTO barcodes (product_id, barcode_value, format, batch_number) VALUES (?, ?, ?, ?)');
      const chkImg = db.prepare('SELECT id FROM product_images WHERE product_id = ? LIMIT 1');
      const insImg = db.prepare('INSERT INTO product_images (product_id, image_url, caption, is_primary) VALUES (?, ?, ?, 1)');

      for (const item of BREAD_HANDOVER_ITEMS_17) {
        const existing = findProd.get(item.code, item.name) as { id: number } | undefined;
        let prodId: number;
        if (existing) {
          prodId = existing.id;
          updProd.run(breadCatId, item.unit, item.sellingPrice, item.imageUrl, prodId);
        } else {
          const res = insProd.run(
            item.code,
            item.barcode,
            item.name,
            breadCatId,
            item.unit,
            item.sellingPrice,
            item.reorderLevel,
            item.imageUrl
          );
          prodId = Number(res.lastInsertRowid);
        }
        if (!chkBarcode.get(item.barcode)) {
          insBarcode.run(prodId, item.barcode, 'EAN13', 'HANDOVER-2026');
        }
        if (!chkImg.get(prodId)) {
          insImg.run(prodId, item.imageUrl, `${item.name} (${item.amharic})`);
        }
      }

      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('bread_handover_pos_items_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent migration: mark 17 bread handover items as VAT-exempt (0%) and add 21 cake handover items (+15% VAT on top)
  const cakesSeeded = db.prepare("SELECT value FROM system_settings WHERE key = 'bread_exempt_and_cakes_v1'").get() as { value: string } | undefined;
  if (cakesSeeded?.value !== '1') {
    db.exec('BEGIN');
    try {
      // Ensure previous 17 bread handover items are free of VAT
      db.prepare("UPDATE products SET tax_rate = 0, tax_inclusive = 0 WHERE code LIKE 'BRD-%'").run();

      // Ensure finished-good categories exist
      const ensureCat = db.prepare(`
        INSERT INTO categories (name, type, description)
        VALUES (?, 'Finished Good', ?)
        ON CONFLICT(name) DO UPDATE SET type = 'Finished Good'
      `);
      ensureCat.run('Cakes', 'Vanilla cake, chocolate cake, Black Forest cake, cheesecake, Swiss roll, cupcakes & muffins');
      ensureCat.run('Pastries', 'Croissants, chocolate croissants, doughnuts, cream rolls, baklava, cinnamon rolls & Danish pastry');
      ensureCat.run('Cookies & Biscuits', 'Assorted cookies, piped butter cookies & crisp shortbread biscuits');
      ensureCat.run('Fast Food & Snacks', 'Meat pie, vegetable pie, chicken sandwich, freshly baked pizza & crispy samosa');

      const catMap = new Map<string, number>();
      const allCats = db.prepare('SELECT id, name FROM categories').all() as { id: number; name: string }[];
      for (const c of allCats) catMap.set(c.name, c.id);
      const fallbackCatId = catMap.get('Cakes') || allCats[0]?.id || 1;

      const findProd = db.prepare('SELECT id FROM products WHERE code = ? OR name = ? LIMIT 1');
      const insProd = db.prepare(`
        INSERT INTO products (
          code, barcode, barcode_format, name, category_id, product_type, unit,
          cost_price, selling_price, tax_rate, tax_inclusive, reorder_level,
          is_weight_based, track_expiry, image_url, is_active
        ) VALUES (?, ?, 'EAN13', ?, ?, 'Finished Good', ?, 0, ?, 15, 0, ?, 0, 1, ?, 1)
      `);
      const updProd = db.prepare(`
        UPDATE products
        SET category_id = ?, product_type = 'Finished Good', unit = ?,
            selling_price = ?, tax_rate = 15, tax_inclusive = 0,
            image_url = COALESCE(image_url, ?), is_active = 1
        WHERE id = ?
      `);
      const chkBarcode = db.prepare('SELECT id FROM barcodes WHERE barcode_value = ?');
      const insBarcode = db.prepare('INSERT INTO barcodes (product_id, barcode_value, format, batch_number) VALUES (?, ?, ?, ?)');
      const chkImg = db.prepare('SELECT id FROM product_images WHERE product_id = ? LIMIT 1');
      const insImg = db.prepare('INSERT INTO product_images (product_id, image_url, caption, is_primary) VALUES (?, ?, ?, 1)');

      for (const item of CAKE_HANDOVER_ITEMS_21) {
        const catId = catMap.get(item.categoryKey) || fallbackCatId;
        const existing = findProd.get(item.code, item.name) as { id: number } | undefined;
        let prodId: number;
        if (existing) {
          prodId = existing.id;
          updProd.run(catId, item.unit, item.sellingPrice, item.imageUrl, prodId);
        } else {
          const res = insProd.run(
            item.code,
            item.barcode,
            item.name,
            catId,
            item.unit,
            item.sellingPrice,
            item.reorderLevel,
            item.imageUrl
          );
          prodId = Number(res.lastInsertRowid);
        }
        if (!chkBarcode.get(item.barcode)) {
          insBarcode.run(prodId, item.barcode, 'EAN13', 'CAKE-HANDOVER-2026');
        }
        if (!chkImg.get(prodId)) {
          insImg.run(prodId, item.imageUrl, `${item.name} (${item.amharic})`);
        }
      }

      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('bread_exempt_and_cakes_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent migration: remove placeholder Finished Goods and keep only the user-provided BRD-* and CAK-* lists active
  const cleanedFg = db.prepare("SELECT value FROM system_settings WHERE key = 'remove_placeholder_fg_v1'").get() as { value: string } | undefined;
  if (cleanedFg?.value !== '1') {
    db.exec('BEGIN');
    try {
      const others = db.prepare(`
        SELECT id FROM products
        WHERE product_type = 'Finished Good'
          AND code NOT LIKE 'BRD-%'
          AND code NOT LIKE 'CAK-%'
      `).all() as { id: number }[];

      const countRefs = (id: number) =>
        (db.prepare('SELECT COUNT(*) as c FROM inventory WHERE product_id = ?').get(id) as { c: number }).c +
        (db.prepare('SELECT COUNT(*) as c FROM stock_movements WHERE product_id = ?').get(id) as { c: number }).c +
        (db.prepare('SELECT COUNT(*) as c FROM stock_transfers WHERE product_id = ?').get(id) as { c: number }).c +
        (db.prepare('SELECT COUNT(*) as c FROM stock_adjustments WHERE product_id = ?').get(id) as { c: number }).c +
        (db.prepare('SELECT COUNT(*) as c FROM stock_issue_items WHERE product_id = ?').get(id) as { c: number }).c +
        (db.prepare('SELECT COUNT(*) as c FROM purchase_order_items WHERE product_id = ?').get(id) as { c: number }).c +
        (db.prepare('SELECT COUNT(*) as c FROM recipes WHERE product_id = ?').get(id) as { c: number }).c +
        (db.prepare('SELECT COUNT(*) as c FROM recipe_ingredients WHERE ingredient_product_id = ?').get(id) as { c: number }).c +
        (db.prepare('SELECT COUNT(*) as c FROM production_orders WHERE product_id = ?').get(id) as { c: number }).c +
        (db.prepare('SELECT COUNT(*) as c FROM kitchen_consumption_items WHERE product_id = ?').get(id) as { c: number }).c +
        (db.prepare('SELECT COUNT(*) as c FROM pos_transaction_items WHERE product_id = ?').get(id) as { c: number }).c +
        (db.prepare('SELECT COUNT(*) as c FROM credit_order_items WHERE product_id = ?').get(id) as { c: number }).c;

      const delProd = db.prepare('DELETE FROM products WHERE id = ?');
      const archProd = db.prepare('UPDATE products SET is_active = 0 WHERE id = ?');

      for (const p of others) {
        if (countRefs(p.id) > 0) {
          archProd.run(p.id);
        } else {
          delProd.run(p.id);
        }
      }

      // Remove empty Finished Good categories left behind
      db.prepare(`
        DELETE FROM categories
        WHERE type = 'Finished Good'
          AND id NOT IN (SELECT DISTINCT category_id FROM products)
      `).run();

      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('remove_placeholder_fg_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent migration: restore/add Injera (እንጀራ) at 30 ETB VAT-free
  const injeraRestored = db.prepare("SELECT value FROM system_settings WHERE key = 'restore_injera_vat_free_v1'").get() as { value: string } | undefined;
  if (injeraRestored?.value !== '1') {
    db.exec('BEGIN');
    try {
      db.prepare(`
        INSERT INTO categories (name, type, description)
        VALUES ('Bread Products', 'Finished Good', 'White bread, brown bread, whole wheat bread, French baguette, burger & hot dog buns')
        ON CONFLICT(name) DO UPDATE SET type = 'Finished Good'
      `).run();
      const breadCatId = (db.prepare("SELECT id FROM categories WHERE name = 'Bread Products' LIMIT 1").get() as { id: number } | undefined)?.id
        || (db.prepare("SELECT id FROM categories WHERE type = 'Finished Good' ORDER BY id ASC LIMIT 1").get() as { id: number } | undefined)?.id
        || 1;

      const existing = db.prepare("SELECT id, barcode FROM products WHERE code IN ('FPB 0001', 'INJ-001') OR LOWER(name) = 'injera' LIMIT 1").get() as { id: number; barcode: string | null } | undefined;
      const injeraBarcode = existing?.barcode || makeEan13('200100000401');
      let prodId: number;
      if (existing) {
        prodId = existing.id;
        db.prepare(`
          UPDATE products
          SET name = 'Injera', category_id = ?, product_type = 'Finished Good', unit = 'pcs',
              selling_price = 30, tax_rate = 0, tax_inclusive = 0, is_active = 1,
              barcode = COALESCE(barcode, ?)
          WHERE id = ?
        `).run(breadCatId, injeraBarcode, prodId);
      } else {
        const res = db.prepare(`
          INSERT INTO products (
            code, barcode, barcode_format, name, category_id, product_type, unit,
            cost_price, selling_price, tax_rate, tax_inclusive, reorder_level,
            is_weight_based, track_expiry, image_url, is_active
          ) VALUES ('INJ-001', ?, 'EAN13', 'Injera', ?, 'Finished Good', 'pcs', 0, 30, 0, 0, 20, 0, 1, NULL, 1)
        `).run(injeraBarcode, breadCatId);
        prodId = Number(res.lastInsertRowid);
      }

      if (!db.prepare('SELECT id FROM barcodes WHERE barcode_value = ?').get(injeraBarcode)) {
        db.prepare("INSERT INTO barcodes (product_id, barcode_value, format, batch_number) VALUES (?, ?, 'EAN13', 'INJERA-2026')").run(prodId, injeraBarcode);
      }

      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('restore_injera_vat_free_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent migration: set credit limit to 500,000 ETB for all credit clients and No Limit (0) for Gambella University
  const limitsUpdated = db.prepare("SELECT value FROM system_settings WHERE key = 'credit_limits_500k_gambella_unlimited_v1'").get() as { value: string } | undefined;
  if (limitsUpdated?.value !== '1') {
    db.exec('BEGIN');
    try {
      db.prepare(`
        UPDATE customers
        SET credit_limit = 500000
        WHERE is_credit_client = 1
          AND code != 'CRED-001'
          AND LOWER(TRIM(name)) != 'gambella university'
      `).run();
      db.prepare(`
        UPDATE customers
        SET credit_limit = 0
        WHERE code = 'CRED-001' OR LOWER(TRIM(name)) = 'gambella university'
      `).run();
      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('credit_limits_500k_gambella_unlimited_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent migration: reset all product inventory quantities to zero to start fresh as beginning stock
  const qtyResetDone = db.prepare("SELECT value FROM system_settings WHERE key = 'reset_all_product_qty_zero_v1'").get() as { value: string } | undefined;
  if (qtyResetDone?.value !== '1') {
    db.exec('BEGIN');
    try {
      const nonZeroRows = db.prepare(`
        SELECT id, warehouse_id, product_id, batch_number, qty_on_hand, unit_cost
        FROM inventory
        WHERE qty_on_hand != 0
      `).all() as Array<{
        id: number;
        warehouse_id: number;
        product_id: number;
        batch_number: string;
        qty_on_hand: number;
        unit_cost: number;
      }>;

      const insMove = db.prepare(`
        INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes)
        VALUES (?, ?, ?, 'Beginning Stock Reset', ?, ?, 'System Reset', 'ZERO-RESET-V1', 'Reset all product quantities to zero for beginning stock')
      `);

      for (const row of nonZeroRows) {
        insMove.run(
          row.warehouse_id,
          row.product_id,
          row.batch_number,
          -Number(row.qty_on_hand),
          Number(row.unit_cost || 0)
        );
      }

      db.prepare('UPDATE inventory SET qty_on_hand = 0 WHERE qty_on_hand != 0').run();
      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('reset_all_product_qty_zero_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent migration: remove the 5 requested employees from the active directory
  // (soft-marked as 'Removed' to preserve historical approved payroll run totals)
  const removeFiveDone = db.prepare("SELECT value FROM system_settings WHERE key = 'remove_five_employees_v1'").get() as { value: string } | undefined;
  if (removeFiveDone?.value !== '1') {
    db.exec('BEGIN');
    try {
      const targetCodes = ['EMP-028', 'EMP-030', 'EMP-032', 'EMP-033', 'EMP-065'];
      const placeholders = targetCodes.map(() => '?').join(',');
      db.prepare(`
        UPDATE employees
        SET status = 'Removed'
        WHERE emp_code IN (${placeholders})
           OR LOWER(TRIM(full_name)) IN (
             'wondimu tedla', 'wendimu tedla',
             'tesmamach ebisa', 'tesmamach abiso',
             'hana teshome',
             'elsa',
             'demelash deresso', 'demelash dersso'
           )
      `).run(...targetCodes);
      db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('remove_five_employees_v1', '1')").run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent column migration: add unit_weight_grams / unit_weight_unit to recipes table
  const recipeCols = db.prepare('PRAGMA table_info(recipes)').all() as Array<{ name: string }>;
  const recipeColNames = new Set(recipeCols.map((c) => c.name));
  if (!recipeColNames.has('unit_weight_grams')) {
    db.exec('ALTER TABLE recipes ADD COLUMN unit_weight_grams REAL NOT NULL DEFAULT 0');
  }
  if (!recipeColNames.has('unit_weight_unit')) {
    db.exec("ALTER TABLE recipes ADD COLUMN unit_weight_unit TEXT NOT NULL DEFAULT 'g'");
  }

  // Idempotent column migration: Net-to-Gross payroll & 7% / 11% pension tracking
  const prCols = new Set(
    (db.prepare('PRAGMA table_info(payroll_runs)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!prCols.has('total_tax')) {
    db.exec('ALTER TABLE payroll_runs ADD COLUMN total_tax REAL NOT NULL DEFAULT 0');
  }
  if (!prCols.has('total_employee_pension')) {
    db.exec('ALTER TABLE payroll_runs ADD COLUMN total_employee_pension REAL NOT NULL DEFAULT 0');
  }
  if (!prCols.has('total_employer_pension')) {
    db.exec('ALTER TABLE payroll_runs ADD COLUMN total_employer_pension REAL NOT NULL DEFAULT 0');
  }
  if (!prCols.has('total_company_cost')) {
    db.exec('ALTER TABLE payroll_runs ADD COLUMN total_company_cost REAL NOT NULL DEFAULT 0');
  }

  const piCols = new Set(
    (db.prepare('PRAGMA table_info(payroll_items)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!piCols.has('gross_salary')) {
    db.exec('ALTER TABLE payroll_items ADD COLUMN gross_salary REAL NOT NULL DEFAULT 0');
  }
  if (!piCols.has('employer_pension')) {
    db.exec('ALTER TABLE payroll_items ADD COLUMN employer_pension REAL NOT NULL DEFAULT 0');
  }

  // One-time idempotent recalculation of existing DRAFT payroll runs under Net-to-Gross
  const payrollGrossUpDone = db
    .prepare("SELECT value FROM system_settings WHERE key = 'recalc_draft_payroll_net_to_gross_v1'")
    .get() as { value: string } | undefined;
  if (payrollGrossUpDone?.value !== '1') {
    db.exec('BEGIN');
    try {
      const draftRuns = db
        .prepare("SELECT id FROM payroll_runs WHERE status = 'Draft'")
        .all() as Array<{ id: number }>;
      const getItems = db.prepare(`
        SELECT pi.*, e.housing_allowance, e.transport_allowance
        FROM payroll_items pi
        JOIN employees e ON e.id = pi.employee_id
        WHERE pi.payroll_id = ?
      `);
      const updItem = db.prepare(`
        UPDATE payroll_items
        SET gross_salary = ?, tax_deduction = ?, pension_deduction = ?, employer_pension = ?, net_salary = ?
        WHERE id = ?
      `);
      const updRun = db.prepare(`
        UPDATE payroll_runs
        SET total_gross = ?, total_tax = ?, total_employee_pension = ?, total_employer_pension = ?, total_deductions = ?, total_net = ?, total_company_cost = ?
        WHERE id = ?
      `);

      for (const run of draftRuns) {
        const items = getItems.all(run.id) as any[];
        let totalGross = 0;
        let totalTax = 0;
        let totalEmpPen = 0;
        let totalErPen = 0;
        let totalDed = 0;
        let totalNet = 0;
        let totalCost = 0;

        for (const it of items) {
          const calc = computeNetToGrossPayrollItem({
            basicSalary: Number(it.basic_salary || 0),
            housingAllowance: Number(it.housing_allowance || 0),
            transportAllowance: Number(it.transport_allowance || 0),
            overtimePay: Number(it.overtime_pay || 0),
            bonuses: Number(it.bonuses || 0),
            advances: Number(it.advances || 0),
          });
          updItem.run(
            calc.grossTotal,
            calc.incomeTax,
            calc.employeePension,
            calc.employerPension,
            calc.netSalary,
            it.id
          );
          totalGross += calc.grossTotal;
          totalTax += calc.incomeTax;
          totalEmpPen += calc.employeePension;
          totalErPen += calc.employerPension;
          totalDed += calc.totalDeductions;
          totalNet += calc.netSalary;
          totalCost += calc.totalCompanyCost;
        }

        updRun.run(
          round2(totalGross),
          round2(totalTax),
          round2(totalEmpPen),
          round2(totalErPen),
          round2(totalDed),
          round2(totalNet),
          round2(totalCost),
          run.id
        );
      }

      db.prepare(
        "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('recalc_draft_payroll_net_to_gross_v1', '1')"
      ).run();
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  // Ensure Salaries & Wages Expense (6000) is always classified as a Debit Expense (never Revenue/Profit)
  db.prepare("UPDATE accounts SET account_type = 'Expense', normal_balance = 'Debit' WHERE code = '6000'").run();
  const syncPermPayrollDone = db
    .prepare("SELECT value FROM system_settings WHERE key = 'sync_payroll_perm_expense_v1'")
    .get() as { value: string } | undefined;
  if (syncPermPayrollDone?.value !== '1') {
    const latestRun = db
      .prepare('SELECT total_company_cost, total_gross, total_employer_pension FROM payroll_runs ORDER BY id DESC LIMIT 1')
      .get() as { total_company_cost?: number; total_gross?: number; total_employer_pension?: number } | undefined;
    if (latestRun) {
      const payrollExpenseAmt = round2(
        Number(latestRun.total_company_cost || 0) > 0
          ? Number(latestRun.total_company_cost)
          : Number(latestRun.total_gross || 0) + Number(latestRun.total_employer_pension || 0)
      );
      if (payrollExpenseAmt > 0) {
        db.prepare("UPDATE permanent_expenses SET default_amount = ? WHERE category = 'Payroll'").run(payrollExpenseAmt);
      }
    }
    db.prepare(
      "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('sync_payroll_perm_expense_v1', '1')"
    ).run();
  }

  // Ensure Flour Mill Branch & Warehouse exist (for wheat & flour processing / inventory)
  const flourMillDone = db
    .prepare("SELECT value FROM system_settings WHERE key = 'add_flour_mill_branch_v1'")
    .get() as { value: string } | undefined;
  if (flourMillDone?.value !== '1') {
    const existingMill = db
      .prepare("SELECT id FROM branches WHERE UPPER(code) = 'BR-MILL' OR LOWER(name) LIKE '%flour mill%' LIMIT 1")
      .get() as { id: number } | undefined;
    let millBranchId = existingMill?.id;
    if (!millBranchId) {
      const r = db.prepare(`
        INSERT INTO branches (code, name, address, phone, manager_name, is_main, is_active)
        VALUES ('BR-MILL', 'Flour Mill Branch', 'Gambella Industrial Zone, Gambella', '', '', 0, 1)
      `).run();
      millBranchId = Number(r.lastInsertRowid);
    }
    const existingMillWh = db
      .prepare("SELECT id FROM warehouses WHERE UPPER(code) = 'WH-MILL-MAIN' OR (branch_id = ? AND LOWER(name) LIKE '%mill%') LIMIT 1")
      .get(millBranchId) as { id: number } | undefined;
    if (!existingMillWh) {
      db.prepare(`
        INSERT INTO warehouses (branch_id, code, name, type, is_active)
        VALUES (?, 'WH-MILL-MAIN', 'Flour Mill Wheat & Flour Warehouse', 'Raw Materials & Processing', 1)
      `).run(millBranchId);
    }
    db.prepare(
      "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('add_flour_mill_branch_v1', '1')"
    ).run();
  }

  // Ensure every active branch has its own House / Shop Rent permanent expense record
  const branchRentDone = db
    .prepare("SELECT value FROM system_settings WHERE key = 'branch_house_rent_cards_v1'")
    .get() as { value: string } | undefined;
  if (branchRentDone?.value !== '1') {
    const activeBranches = db
      .prepare('SELECT id, name FROM branches WHERE is_active = 1 ORDER BY id ASC')
      .all() as Array<{ id: number; name: string }>;
    const findRent = db.prepare(
      "SELECT id FROM permanent_expenses WHERE branch_id = ? AND category = 'House / Shop Rent' LIMIT 1"
    );
    const insRent = db.prepare(`
      INSERT INTO permanent_expenses (branch_id, category, title, default_amount, frequency, payment_account_code, due_day, notes, is_active)
      VALUES (?, 'House / Shop Rent', ?, 0, 'Monthly', '1010', 1, ?, 1)
    `);
    for (const br of activeBranches) {
      const existing = findRent.get(br.id) as { id: number } | undefined;
      if (!existing) {
        insRent.run(br.id, `${br.name} — House & Shop Rent`, `Monthly rent lease for ${br.name}`);
      }
    }
    db.prepare(
      "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('branch_house_rent_cards_v1', '1')"
    ).run();
  }

  // Delivery & Receiving workflow table for every POS station and B2B credit client
  db.exec(`
    CREATE TABLE IF NOT EXISTS dispatch_records (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      dispatch_no TEXT UNIQUE NOT NULL,
      target_type TEXT NOT NULL CHECK(target_type IN ('POS', 'CREDIT_CLIENT')),
      branch_id INTEGER REFERENCES branches(id),
      customer_id INTEGER REFERENCES customers(id),
      credit_order_id INTEGER REFERENCES credit_orders(id),
      dispatch_date TEXT NOT NULL,
      item_summary TEXT NOT NULL DEFAULT '',
      total_qty REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Pending' CHECK(status IN ('Pending', 'Dispatched', 'Delivered', 'Received', 'Discrepancy', 'Cancelled')),
      driver_name TEXT DEFAULT '',
      vehicle_no TEXT DEFAULT '',
      dispatched_by_id INTEGER REFERENCES users(id),
      dispatched_by_name TEXT DEFAULT '',
      dispatched_at TEXT,
      received_by_name TEXT DEFAULT '',
      received_at TEXT,
      notes TEXT DEFAULT '',
      created_by INTEGER REFERENCES users(id),
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_dispatch_target_status ON dispatch_records(target_type, status);
    CREATE INDEX IF NOT EXISTS idx_dispatch_branch ON dispatch_records(branch_id);
    CREATE INDEX IF NOT EXISTS idx_dispatch_customer ON dispatch_records(customer_id);
  `);

  const dispatchCols = (db.prepare('PRAGMA table_info(dispatch_records)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!dispatchCols.includes('items_json')) {
    db.exec("ALTER TABLE dispatch_records ADD COLUMN items_json TEXT NOT NULL DEFAULT '[]'");
  }

  const creditOrderCols = (db.prepare('PRAGMA table_info(credit_orders)').all() as Array<{ name: string }>).map((c) => c.name);
  if (!creditOrderCols.includes('dispatched_by_name')) {
    db.exec("ALTER TABLE credit_orders ADD COLUMN dispatched_by_name TEXT DEFAULT ''");
  }
  if (!creditOrderCols.includes('dispatched_at')) {
    db.exec('ALTER TABLE credit_orders ADD COLUMN dispatched_at TEXT');
  }
  if (!creditOrderCols.includes('received_by_name')) {
    db.exec("ALTER TABLE credit_orders ADD COLUMN received_by_name TEXT DEFAULT ''");
  }
  if (!creditOrderCols.includes('received_at')) {
    db.exec('ALTER TABLE credit_orders ADD COLUMN received_at TEXT');
  }

  // Generated PDF & Printable Document Archive (auto-saved history for reprint & search)
  db.exec(`
    CREATE TABLE IF NOT EXISTS generated_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      doc_no TEXT UNIQUE NOT NULL,
      doc_type TEXT NOT NULL DEFAULT 'Report',
      module TEXT NOT NULL DEFAULT 'Reports',
      title TEXT NOT NULL,
      ref_no TEXT DEFAULT '',
      doc_date TEXT NOT NULL,
      department TEXT DEFAULT 'All Departments',
      status TEXT NOT NULL DEFAULT 'Generated',
      generated_by_id INTEGER REFERENCES users(id),
      generated_by_name TEXT DEFAULT '',
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_gen_docs_date ON generated_documents(doc_date DESC);
    CREATE INDEX IF NOT EXISTS idx_gen_docs_type ON generated_documents(doc_type, module);
  `);

  // Manageable bilingual Dropdown Options connected to the database
  db.exec(`
    CREATE TABLE IF NOT EXISTS dropdown_options (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      list_key TEXT NOT NULL,
      value TEXT NOT NULL,
      label_en TEXT NOT NULL,
      label_am TEXT NOT NULL DEFAULT '',
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT DEFAULT (datetime('now')),
      UNIQUE(list_key, value)
    );
    CREATE INDEX IF NOT EXISTS idx_dropdown_list_key ON dropdown_options(list_key, is_active, sort_order);
  `);

  const dropdownSeeded = db.prepare("SELECT value FROM system_settings WHERE key = 'dropdown_options_v1_seeded'").get() as { value: string } | undefined;
  if (dropdownSeeded?.value !== '1') {
    const insOpt = db.prepare(`
      INSERT OR IGNORE INTO dropdown_options (list_key, value, label_en, label_am, sort_order, is_active)
      VALUES (?, ?, ?, ?, ?, 1)
    `);
    const defaultOptions: Array<[string, string, string, string, number]> = [
      // Departments
      ['department', 'Production & Bakery', 'Production & Bakery', 'ምርትና ዳቦ ቤት', 1],
      ['department', 'Pastry & Cake', 'Pastry & Cake', 'ኬክና ፓስትሪ', 2],
      ['department', 'Store & Inventory', 'Store & Inventory', 'መጋዘንና ክምችት', 3],
      ['department', 'Purchasing', 'Purchasing', 'ግዢ', 4],
      ['department', 'Sales & POS', 'Sales & POS', 'ሽያጭና ፒኦኤስ', 5],
      ['department', 'B2B & Dispatch', 'B2B & Dispatch', 'ቢቱቢ እና ስርጭት', 6],
      ['department', 'Finance & Accounting', 'Finance & Accounting', 'ፋይናንስና ሂሳብ', 7],
      ['department', 'HR & Administration', 'HR & Administration', 'የሰው ኃይልና አስተዳደር', 8],
      // Kitchen sections
      ['kitchen_section', 'Bread & Viennoiserie Kitchen', 'Bread & Viennoiserie Kitchen', 'የዳቦ እና ቪየኑዋዝሪ ክፍል', 1],
      ['kitchen_section', 'Patisserie & Cake Station', 'Patisserie & Cake Station', 'የፓስትሪና ኬክ ክፍል', 2],
      ['kitchen_section', 'Injera & Traditional Kitchen', 'Injera & Traditional Kitchen', 'የእንጀራ እና ባህላዊ ምግብ ክፍል', 3],
      ['kitchen_section', 'Hot Beverage & Tea Station', 'Hot Beverage & Tea Station', 'የቡና እና ሻይ ክፍል', 4],
      ['kitchen_section', 'Staff Meal Kitchen', 'Staff Meal Kitchen', 'የሠራተኞች ምግብ ቤት', 5],
      // Payment methods
      ['payment_method', 'Cash', 'Cash', 'በጥሬ ገንዘብ', 1],
      ['payment_method', 'Telebirr', 'Telebirr', 'ቴሌብር', 2],
      ['payment_method', 'CBE Birr / Bank Transfer', 'CBE Birr / Bank Transfer', 'ሲቢኢ ብር / የባንክ ዝውውር', 3],
      ['payment_method', 'Dashen / Amole', 'Dashen / Amole', 'ዳሽን / አሞሌ', 4],
      ['payment_method', 'Credit', 'Credit (Receivable)', 'ዱቤ (ተቀባይ ሂሳብ)', 5],
      ['payment_method', 'Check', 'Check', 'ቼክ', 6],
      // Stock adjustment reasons
      ['adjustment_reason', 'Physical Count Variance', 'Physical Count Variance', 'የቆጠራ ልዩነት', 1],
      ['adjustment_reason', 'Damaged / Broken', 'Damaged / Broken', 'የተበላሸ / የተሰበረ', 2],
      ['adjustment_reason', 'Expired / Spoiled', 'Expired / Spoiled', 'ጊዜው ያለፈበት / የበከተ', 3],
      ['adjustment_reason', 'Internal Sample / Tasting', 'Internal Sample / Tasting', 'የውስጥ ናሙና / ቅምሻ', 4],
      ['adjustment_reason', 'Opening Balance Correction', 'Opening Balance Correction', 'የመነሻ ቀሪ ማስተካከያ', 5],
      // Request priorities
      ['request_priority', 'Low', 'Low', 'ዝቅተኛ', 1],
      ['request_priority', 'Normal', 'Normal', 'መደበኛ', 2],
      ['request_priority', 'Urgent', 'Urgent', 'አስቸኳይ', 3],
      ['request_priority', 'Critical', 'Critical', 'እጅግ አስቸኳይ', 4],
      // Expense categories
      ['expense_category', 'Staff Meal', 'Staff Meal', 'የሠራተኞች ምግብ', 1],
      ['expense_category', 'Fuel', 'Fuel', 'ነዳጅ', 2],
      ['expense_category', 'Electricity', 'Electricity', 'ኤሌክትሪክ', 3],
      ['expense_category', 'Water', 'Water', 'ውሃ', 4],
      ['expense_category', 'Telecom & Internet', 'Telecom & Internet', 'ቴሌኮምና ኢንተርኔት', 5],
      ['expense_category', 'Firewood', 'Firewood', 'የማገዶ እንጨት', 6],
      ['expense_category', 'Charcoal', 'Charcoal', 'ከሰል', 7],
      ['expense_category', 'House / Shop Rent', 'House / Shop Rent', 'የቤት / የሱቅ ኪራይ', 8],
      ['expense_category', 'Equipment Maintenance', 'Equipment Maintenance', 'የማሽን ጥገና', 9],
      ['expense_category', 'Packaging & Supplies', 'Packaging & Supplies', 'ማሸጊያና ዕቃዎች', 10],
      // Dispatch statuses
      ['dispatch_status', 'Pending', 'Pending', 'በመጠባበቅ ላይ', 1],
      ['dispatch_status', 'Dispatched', 'Dispatched', 'ተልኳል', 2],
      ['dispatch_status', 'Delivered', 'Delivered', 'ደርሷል', 3],
      ['dispatch_status', 'Received', 'Received', 'ተቀብሏል', 4],
      ['dispatch_status', 'Discrepancy', 'Discrepancy', 'ልዩነት አለ', 5],
      ['dispatch_status', 'Cancelled', 'Cancelled', 'ተሰርዟል', 6],
      // Document types
      ['document_type', 'Report', 'Operational Report', 'የሥራ ሪፖርት', 1],
      ['document_type', 'Delivery Handover', 'Delivery & Receiving Sign-Off', 'የርክክብና መቀበያ ሰነድ', 2],
      ['document_type', 'Store Request', 'Material / Store Request', 'የመጋዘንና ዕቃ መጠየቂያ', 3],
      ['document_type', 'Purchase Order', 'Purchase Order', 'የግዢ ትዕዛዝ', 4],
      ['document_type', 'Goods Received Note', 'Goods Received Note (GRN)', 'የዕቃ መቀበያ ሰነድ', 5],
      ['document_type', 'Inventory Sheet', 'Inventory Count Sheet', 'የክምችት ቆጠራ ሉክ', 6],
      ['document_type', 'Production Record', 'Production Record', 'የምርት መዝገብ', 7],
      ['document_type', 'Receivable / Payment', 'Receivable & Payment Receipt', 'የዱቤ እና ክፍያ ደረሰኝ', 8],
      ['document_type', 'Payroll', 'Payroll Statement', 'የደመወዝ መዝገብ', 9],
      ['document_type', 'Approval', 'Approval & Authorization', 'ማጽደቂያና ፈቃድ ሰነድ', 10],
      // Units of measure
      ['unit_of_measure', 'pcs', 'Pieces (pcs)', 'ፍሬ', 1],
      ['unit_of_measure', 'kg', 'Kilogram (kg)', 'ኪሎ ግራም', 2],
      ['unit_of_measure', 'g', 'Gram (g)', 'ግራም', 3],
      ['unit_of_measure', 'liter', 'Liter (L)', 'ሊትር', 4],
      ['unit_of_measure', 'ml', 'Milliliter (ml)', 'ሚሊ ሊትር', 5],
      ['unit_of_measure', 'pack', 'Pack / Tray', 'ጥቅል / ትሪ', 6],
      ['unit_of_measure', 'bag', 'Bag / Sack', 'ጆንያ / ከረጢት', 7],
      ['unit_of_measure', 'box', 'Box / Carton', 'ካርቶን', 8],
      // Generic statuses
      ['request_status', 'Pending', 'Pending', 'በመጠባበቅ ላይ', 1],
      ['request_status', 'Approved', 'Approved', 'ጸድቋል', 2],
      ['request_status', 'Rejected', 'Rejected', 'ተቀባይነት አላገኘም', 3],
      ['request_status', 'Issued', 'Issued', 'ተሰጥቷል', 4],
      ['request_status', 'Completed', 'Completed', 'ተጠናቅቋል', 5],
      ['request_status', 'Cancelled', 'Cancelled', 'ተሰርዟል', 6],
    ];
    for (const [k, v, en, am, ord] of defaultOptions) {
      insOpt.run(k, v, en, am, ord);
    }
    db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('dropdown_options_v1_seeded', '1')").run();
  }

  // Scoped Trial Data Reset: zero out ONLY yesterday's (2026-12-31) production kitchen consumption records.
  // STRICT: Never modify, delete, or adjust inventory stock levels.
  const resetYesterdayDone = db
    .prepare("SELECT value FROM system_settings WHERE key = 'reset_yesterday_consumption_v1'")
    .get() as { value: string } | undefined;
  if (resetYesterdayDone?.value !== '1') {
    const yesterdayDate = '2026-12-31';
    const ownTx = !(_db as any).isTransaction;
    if (ownTx) db.exec('BEGIN');
    try {
      const targetRows = db
        .prepare('SELECT id, consumption_no FROM kitchen_consumptions WHERE consumption_date = ?')
        .all(yesterdayDate) as Array<{ id: number; consumption_no: string }>;
      if (targetRows.length > 0) {
        const zeroItemsStmt = db.prepare(
          'UPDATE kitchen_consumption_items SET qty = 0, line_total = 0 WHERE consumption_id = ?'
        );
        const zeroHeaderStmt = db.prepare(
          `UPDATE kitchen_consumptions
           SET total_cost = 0,
               notes = CASE
                 WHEN COALESCE(notes, '') LIKE '%[Trial reset%' THEN notes
                 ELSE TRIM(COALESCE(notes, '') || ' [Trial reset: yesterday consumption cleared to 0; inventory untouched]')
               END
           WHERE id = ?`
        );
        for (const r of targetRows) {
          zeroItemsStmt.run(r.id);
          zeroHeaderStmt.run(r.id);
        }
        db.prepare(
          `INSERT INTO audit_logs (user_id, username, module, action, entity_type, entity_id, details)
           VALUES (1, 'system', 'Production', 'Scoped Trial Reset (Consumption Zeroed)', 'KitchenConsumption', ?, ?)`
        ).run(
          targetRows.map((r) => r.consumption_no).join(', '),
          `Cleared ${targetRows.length} consumption record(s) from ${yesterdayDate} to 0. Inventory stock levels untouched.`
        );
      }
      db.prepare(
        "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('reset_yesterday_consumption_v1', '1')"
      ).run();
      if (ownTx) db.exec('COMMIT');
    } catch (err) {
      if (ownTx) db.exec('ROLLBACK');
      throw err;
    }
  }

  // Rotate EVERY database-issued password (all staff users + all B2B credit clients) once.
  // Existing session tokens stay alive so the active operator is not locked out during preview.
  // Plaintext passwords are NEVER written to logs or repo files; authorized admins view/export via API.
  const rotateCredsDone = db
    .prepare("SELECT value FROM system_settings WHERE key = 'rotate_all_credentials_v1'")
    .get() as { value: string } | undefined;
  if (rotateCredsDone?.value !== '1') {
    const ownTx = !(_db as any).isTransaction;
    if (ownTx) db.exec('BEGIN');
    try {
      const allUsers = db.prepare('SELECT id FROM users ORDER BY id ASC').all() as Array<{ id: number }>;
      const updUser = db.prepare(
        'UPDATE users SET password_hash = ?, credential_cipher = ?, is_temp_password = 1, password_changed_at = NULL WHERE id = ?'
      );
      for (const u of allUsers) {
        const freshPw = generateSystemPassword(12);
        updUser.run(hashPassword(freshPw), encryptCredential(freshPw), u.id);
      }

      const creditCusts = db
        .prepare('SELECT id, name, portal_username FROM customers WHERE is_credit_client = 1 OR portal_enabled = 1 ORDER BY id ASC')
        .all() as Array<{ id: number; name: string; portal_username: string | null }>;
      const updCust = db.prepare(
        'UPDATE customers SET portal_username = ?, portal_password_hash = ?, portal_credential_cipher = ? WHERE id = ?'
      );
      for (const c of creditCusts) {
        const username =
          (c.portal_username && c.portal_username.trim()) ||
          String(c.name || `client.${c.id}`)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '.')
            .replace(/^\.+|\.+$/g, '')
            .slice(0, 22) ||
          `client.${c.id}`;
        const freshPw = generateSystemPassword(12);
        updCust.run(username, hashPassword(freshPw), encryptCredential(freshPw), c.id);
      }

      db.prepare(
        `INSERT INTO audit_logs (user_id, username, module, action, entity_type, entity_id, details)
         VALUES (1, 'system', 'Security', 'Full Credential Rotation', 'Credentials', ?, ?)`
      ).run(
        `${allUsers.length + creditCusts.length}`,
        `Rotated passwords for ${allUsers.length} ERP staff accounts and ${creditCusts.length} B2B credit client portal accounts.`
      );
      db.prepare(
        "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('rotate_all_credentials_v1', '1')"
      ).run();
      if (ownTx) db.exec('COMMIT');
    } catch (err) {
      if (ownTx) db.exec('ROLLBACK');
      throw err;
    }
  }

  // Clear all placeholder and pre-2027-01-01 transactional data across:
  // - Finished goods / production / stock issues / transfers / adjustments
  // - Purchase orders / GRNs / supplier invoices
  // - Kitchen consumption (including KTC-2026-100 / KTC-2026-101 placeholders)
  // - B2B client orders, payments, dispatches, and stale placeholder balances (client profiles & logins preserved)
  // - POS branch transactions, shifts, and Z-reports (branches preserved)
  // STRICTLY PRESERVES: recipes, products, categories, warehouses, inventory, stock_movements, branches,
  // customers (profiles/credentials), suppliers, users, roles, employees, and staff_meal_ingredients.
  const clearCutoffDate = '2027-01-01';
  const clearPlaceholderDone = db
    .prepare("SELECT value FROM system_settings WHERE key = 'clear_placeholder_txns_20270101_v1'")
    .get() as { value: string } | undefined;
  if (clearPlaceholderDone?.value !== '1') {
    const ownTx = !(_db as any).isTransaction;
    if (ownTx) db.exec('BEGIN');
    try {
      // 1. Kitchen consumption (pre-today + seeded KTC-2026-* placeholders)
      db.prepare(
        `DELETE FROM kitchen_consumption_items
         WHERE consumption_id IN (
           SELECT id FROM kitchen_consumptions
           WHERE substr(COALESCE(consumption_date, created_at), 1, 10) < ?
              OR consumption_no LIKE 'KTC-2026-%'
         )`
      ).run(clearCutoffDate);
      const delKc = db
        .prepare(
          `DELETE FROM kitchen_consumptions
           WHERE substr(COALESCE(consumption_date, created_at), 1, 10) < ?
              OR consumption_no LIKE 'KTC-2026-%'`
        )
        .run(clearCutoffDate).changes;

      // 2. Finished goods / production / stock issues / requests / transfers / adjustments
      db.prepare(
        `DELETE FROM stock_issue_items
         WHERE issue_id IN (
           SELECT id FROM stock_issue_orders
           WHERE substr(COALESCE(issue_date, created_at), 1, 10) < ?
              OR issue_number LIKE 'ISS-2026-%'
         )`
      ).run(clearCutoffDate);
      const delIssues = db
        .prepare(
          `DELETE FROM stock_issue_orders
           WHERE substr(COALESCE(issue_date, created_at), 1, 10) < ?
              OR issue_number LIKE 'ISS-2026-%'`
        )
        .run(clearCutoffDate).changes;

      const delDailyProd = db
        .prepare("DELETE FROM daily_production_records WHERE substr(COALESCE(production_date, created_at), 1, 10) < ?")
        .run(clearCutoffDate).changes;
      const delProdOrders = db
        .prepare("DELETE FROM production_orders WHERE substr(COALESCE(scheduled_date, created_at), 1, 10) < ?")
        .run(clearCutoffDate).changes;
      db.prepare(
        "DELETE FROM store_request_items WHERE request_id IN (SELECT id FROM store_requests WHERE substr(COALESCE(request_date, created_at), 1, 10) < ?)"
      ).run(clearCutoffDate);
      db.prepare("DELETE FROM store_requests WHERE substr(COALESCE(request_date, created_at), 1, 10) < ?").run(clearCutoffDate);
      db.prepare("DELETE FROM stock_transfers WHERE substr(created_at, 1, 10) < ?").run(clearCutoffDate);
      db.prepare("DELETE FROM stock_adjustments WHERE substr(created_at, 1, 10) < ?").run(clearCutoffDate);

      // 3. Purchase orders, GRNs, and supplier invoices
      const delSuppInv = db
        .prepare("DELETE FROM supplier_invoices WHERE substr(COALESCE(invoice_date, ''), 1, 10) < ?")
        .run(clearCutoffDate).changes;
      const delGrn = db
        .prepare("DELETE FROM goods_received_notes WHERE substr(COALESCE(received_date, created_at), 1, 10) < ?")
        .run(clearCutoffDate).changes;
      db.prepare(
        `DELETE FROM purchase_order_items
         WHERE po_id IN (
           SELECT id FROM purchase_orders
           WHERE substr(COALESCE(order_date, created_at), 1, 10) < ?
              OR po_number LIKE 'PO-2026-%'
         )
         AND product_id NOT IN (
           SELECT id FROM products
           WHERE LOWER(name) LIKE '%egg%' OR LOWER(name) LIKE '%እንቁላል%'
         )`
      ).run(clearCutoffDate);
      const delPo = db
        .prepare(
          `DELETE FROM purchase_orders
           WHERE (substr(COALESCE(order_date, created_at), 1, 10) < ?
                  OR po_number LIKE 'PO-2026-%')
             AND NOT EXISTS (
               SELECT 1 FROM purchase_order_items WHERE purchase_order_items.po_id = purchase_orders.id
             )`
        )
        .run(clearCutoffDate).changes;

      // 4. B2B client dispatches, orders, payments & placeholder balances (keep all client profiles/logins)
      const delDisp = db
        .prepare(
          `DELETE FROM dispatch_records
           WHERE substr(COALESCE(dispatch_date, created_at), 1, 10) < ?
              OR credit_order_id IN (
                SELECT id FROM credit_orders
                WHERE substr(COALESCE(delivery_date, created_at), 1, 10) < ?
              )`
        )
        .run(clearCutoffDate, clearCutoffDate).changes;
      db.prepare(
        `DELETE FROM credit_order_payments
         WHERE substr(created_at, 1, 10) < ?
            OR order_id IN (
              SELECT id FROM credit_orders
              WHERE substr(COALESCE(delivery_date, created_at), 1, 10) < ?
            )`
      ).run(clearCutoffDate, clearCutoffDate);
      db.prepare(
        `DELETE FROM credit_order_items
         WHERE order_id IN (
           SELECT id FROM credit_orders
           WHERE substr(COALESCE(delivery_date, created_at), 1, 10) < ?
         )`
      ).run(clearCutoffDate);
      const delCreditOrd = db
        .prepare("DELETE FROM credit_orders WHERE substr(COALESCE(delivery_date, created_at), 1, 10) < ?")
        .run(clearCutoffDate).changes;
      // Recompute customer balances strictly from remaining delivered credit orders (zeroes placeholder balances)
      db.exec(`
        UPDATE customers
        SET balance = COALESCE((
          SELECT ROUND(SUM(MAX(0, total_amount - paid_amount)), 2)
          FROM credit_orders
          WHERE credit_orders.customer_id = customers.id
            AND delivery_status = 'Delivered'
        ), 0)
      `);

      // 5. POS branch transactions, Z-reports, and shifts (keep all branches)
      db.prepare(
        `DELETE FROM pos_z_reports
         WHERE substr(COALESCE(report_date, created_at), 1, 10) < ?
            OR shift_id IN (
              SELECT id FROM pos_shifts
              WHERE substr(COALESCE(opened_at, ''), 1, 10) < ?
                 OR shift_no = 'FBP-GONDER-1210'
            )`
      ).run(clearCutoffDate, clearCutoffDate);
      db.prepare(
        `DELETE FROM pos_transaction_items
         WHERE transaction_id IN (
           SELECT id FROM pos_transactions
           WHERE substr(created_at, 1, 10) < ?
              OR shift_id IN (
                SELECT id FROM pos_shifts
                WHERE substr(COALESCE(opened_at, ''), 1, 10) < ?
                   OR shift_no = 'FBP-GONDER-1210'
              )
         )`
      ).run(clearCutoffDate, clearCutoffDate);
      const delPosTx = db
        .prepare(
          `DELETE FROM pos_transactions
           WHERE substr(created_at, 1, 10) < ?
              OR shift_id IN (
                SELECT id FROM pos_shifts
                WHERE substr(COALESCE(opened_at, ''), 1, 10) < ?
                   OR shift_no = 'FBP-GONDER-1210'
              )`
        )
        .run(clearCutoffDate, clearCutoffDate).changes;
      const delPosShifts = db
        .prepare(
          `DELETE FROM pos_shifts
           WHERE substr(COALESCE(opened_at, ''), 1, 10) < ?
              OR shift_no = 'FBP-GONDER-1210'`
        )
        .run(clearCutoffDate).changes;

      // Clear stale placeholder notifications linked to removed POs/shifts
      db.prepare(
        "DELETE FROM notifications WHERE message LIKE '%PO-2026-201%' OR message LIKE '%PO-2026-202%' OR message LIKE '%FBP-GONDER-1210%'"
      ).run();

      db.prepare(
        `INSERT INTO audit_logs (user_id, username, module, action, entity_type, entity_id, details)
         VALUES (1, 'system', 'System', 'Cleared Placeholder & Pre-Today Data', 'TransactionalData', ?, ?)`
      ).run(
        clearCutoffDate,
        `Cleared before ${clearCutoffDate}: kitchen_consumptions=${delKc}, stock_issue_orders=${delIssues}, daily_prod=${delDailyProd}, prod_orders=${delProdOrders}, po=${delPo}, grn=${delGrn}, supplier_invoices=${delSuppInv}, dispatches=${delDisp}, credit_orders=${delCreditOrd}, pos_tx=${delPosTx}, pos_shifts=${delPosShifts}. Preserved recipes, products (including egg), inventory, branches, and B2B client profiles.`
      );

      db.prepare(
        "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('clear_placeholder_txns_20270101_v1', '1')"
      ).run();
      db.prepare(
        "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('trial_zero_reset_v1', '1')"
      ).run();
      if (ownTx) db.exec('COMMIT');
    } catch (err) {
      if (ownTx) db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent follow-up cleanup requested by user:
  // Include B2B records (credit orders, payments, dispatches) inserted by the `developer` user
  // in the cleanup, while strictly keeping the new `egg` product (and all products/inventory/recipes).
  const clearDevB2bDone = db
    .prepare("SELECT value FROM system_settings WHERE key = 'clear_dev_b2b_keep_egg_v2'")
    .get() as { value: string } | undefined;
  if (clearDevB2bDone?.value !== '1') {
    const ownTx = !(_db as any).isTransaction;
    if (ownTx) db.exec('BEGIN');
    try {
      const devUsers = db
        .prepare("SELECT id FROM users WHERE LOWER(username) = 'developer'")
        .all() as Array<{ id: number }>;
      const devIds = devUsers.map((u) => Number(u.id)).filter((n) => Number.isFinite(n) && n > 0);

      let delDevDispatches = 0;
      let delDevPayments = 0;
      let delDevCreditOrders = 0;

      if (devIds.length > 0) {
        const placeholders = devIds.map(() => '?').join(', ');

        // Remove B2B credit dispatches created/dispatched by developer or tied to developer credit orders
        delDevDispatches = Number(
          db
            .prepare(
              `DELETE FROM dispatch_records
               WHERE target_type = 'CREDIT_CLIENT'
                 AND (
                   created_by IN (${placeholders})
                   OR dispatched_by_id IN (${placeholders})
                   OR credit_order_id IN (
                     SELECT id FROM credit_orders
                     WHERE created_by_user_id IN (${placeholders})
                        OR LOWER(COALESCE(submitted_via, '')) LIKE '%developer%'
                   )
                 )`
            )
            .run(...devIds, ...devIds, ...devIds).changes
        );

        // Remove payments recorded by developer or belonging to developer-inserted B2B credit orders
        delDevPayments = Number(
          db
            .prepare(
              `DELETE FROM credit_order_payments
               WHERE recorded_by_user_id IN (${placeholders})
                  OR order_id IN (
                    SELECT id FROM credit_orders
                    WHERE created_by_user_id IN (${placeholders})
                       OR LOWER(COALESCE(submitted_via, '')) LIKE '%developer%'
                  )`
            )
            .run(...devIds, ...devIds).changes
        );

        // Remove items and headers for developer-inserted B2B credit orders
        db.prepare(
          `DELETE FROM credit_order_items
           WHERE order_id IN (
             SELECT id FROM credit_orders
             WHERE created_by_user_id IN (${placeholders})
                OR LOWER(COALESCE(submitted_via, '')) LIKE '%developer%'
           )`
        ).run(...devIds);

        delDevCreditOrders = Number(
          db
            .prepare(
              `DELETE FROM credit_orders
               WHERE created_by_user_id IN (${placeholders})
                  OR LOWER(COALESCE(submitted_via, '')) LIKE '%developer%'`
            )
            .run(...devIds).changes
        );
      }

      // Recompute customer balances from remaining delivered credit orders
      db.exec(`
        UPDATE customers
        SET balance = COALESCE((
          SELECT ROUND(SUM(MAX(0, total_amount - paid_amount)), 2)
          FROM credit_orders
          WHERE credit_orders.customer_id = customers.id
            AND delivery_status = 'Delivered'
        ), 0)
      `);

      db.prepare(
        `INSERT INTO audit_logs (user_id, username, module, action, entity_type, entity_id, details)
         VALUES (1, 'system', 'System', 'Cleared Developer B2B Test Records (Egg Kept)', 'B2BData', 'developer', ?)`
      ).run(
        `Removed developer B2B records: credit_orders=${delDevCreditOrders}, payments=${delDevPayments}, dispatches=${delDevDispatches}. Strictly preserved new product 'egg', all products, inventory, recipes, branches, and B2B client profiles.`
      );

      db.prepare(
        "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('clear_dev_b2b_keep_egg_v2', '1')"
      ).run();
      if (ownTx) db.exec('COMMIT');
    } catch (err) {
      if (ownTx) db.exec('ROLLBACK');
      throw err;
    }
  }

  // Idempotent comprehensive pre-2027 cleanup explicitly confirmed by administrator:
  // Removes ALL submitted/operational records dated before 2027-01-01 INCLUDING payroll runs,
  // staff meal consumptions, expenses, maintenance, insurance, journal entries, attendance, HR,
  // leave requests, stock movements, pre-2027 inventory batches, notifications, audit logs, and login history.
  // Strictly preserves all master data (products, recipes, categories, barcodes, branches, warehouses,
  // customers, suppliers, users, roles, employees, staff_meal_ingredients, dropdown_options, settings)
  // AND preserves every operational record dated >= 2027-01-01.
  const clearAllPre2027Done = db
    .prepare("SELECT value FROM system_settings WHERE key = 'clear_all_pre_2027_incl_payroll_v1'")
    .get() as { value: string } | undefined;
  if (clearAllPre2027Done?.value !== '1') {
    const cutoff = '2027-01-01';
    const cutoffMonth = '2027-01';
    const ownTx = !(_db as any).isTransaction;
    if (ownTx) db.exec('BEGIN');
    try {
      const safeDel = (sqlText: string, ...args: any[]): number => {
        try {
          return Number(db.prepare(sqlText).run(...args).changes || 0);
        } catch {
          return 0;
        }
      };

      // Payroll runs & items before 2027-01
      const delPayrollItems = safeDel(
        `DELETE FROM payroll_items
         WHERE payroll_id IN (
           SELECT id FROM payroll_runs
           WHERE COALESCE(period_month, '') < ?
              OR substr(COALESCE(created_at, ''), 1, 10) < ?
         )`,
        cutoffMonth,
        cutoff
      );
      const delPayrollRuns = safeDel(
        `DELETE FROM payroll_runs
         WHERE COALESCE(period_month, '') < ?
            OR substr(COALESCE(created_at, ''), 1, 10) < ?`,
        cutoffMonth,
        cutoff
      );

      // Kitchen consumption
      safeDel(
        `DELETE FROM kitchen_consumption_items
         WHERE consumption_id IN (
           SELECT id FROM kitchen_consumptions
           WHERE substr(COALESCE(consumption_date, created_at), 1, 10) < ?
         )`,
        cutoff
      );
      const delKc = safeDel(
        "DELETE FROM kitchen_consumptions WHERE substr(COALESCE(consumption_date, created_at), 1, 10) < ?",
        cutoff
      );

      // Staff meal consumption
      safeDel(
        `DELETE FROM staff_meal_consumption_items
         WHERE consumption_id IN (
           SELECT id FROM staff_meal_consumptions
           WHERE substr(COALESCE(consumption_date, created_at), 1, 10) < ?
         )`,
        cutoff
      );
      const delStaffMeal = safeDel(
        "DELETE FROM staff_meal_consumptions WHERE substr(COALESCE(consumption_date, created_at), 1, 10) < ?",
        cutoff
      );

      // Production, store requests, issues, transfers, adjustments, stock movements & pre-2027 inventory batches
      const delDailyProd = safeDel(
        "DELETE FROM daily_production_records WHERE substr(COALESCE(production_date, created_at), 1, 10) < ?",
        cutoff
      );
      const delProdOrders = safeDel(
        "DELETE FROM production_orders WHERE substr(COALESCE(scheduled_date, created_at), 1, 10) < ?",
        cutoff
      );
      safeDel(
        `DELETE FROM store_request_items
         WHERE request_id IN (
           SELECT id FROM store_requests
           WHERE substr(COALESCE(request_date, created_at), 1, 10) < ?
         )`,
        cutoff
      );
      const delStoreReq = safeDel(
        "DELETE FROM store_requests WHERE substr(COALESCE(request_date, created_at), 1, 10) < ?",
        cutoff
      );
      safeDel(
        `DELETE FROM stock_issue_items
         WHERE issue_id IN (
           SELECT id FROM stock_issue_orders
           WHERE substr(COALESCE(issue_date, created_at), 1, 10) < ?
         )`,
        cutoff
      );
      const delStockIssues = safeDel(
        "DELETE FROM stock_issue_orders WHERE substr(COALESCE(issue_date, created_at), 1, 10) < ?",
        cutoff
      );
      const delTransfers = safeDel("DELETE FROM stock_transfers WHERE substr(created_at, 1, 10) < ?", cutoff);
      const delAdjustments = safeDel("DELETE FROM stock_adjustments WHERE substr(created_at, 1, 10) < ?", cutoff);
      const delMovements = safeDel("DELETE FROM stock_movements WHERE substr(created_at, 1, 10) < ?", cutoff);
      const delPreInv = safeDel(
        "DELETE FROM inventory WHERE substr(COALESCE(received_at, ''), 1, 10) < ?",
        cutoff
      );

      // Purchasing & GRN
      safeDel("UPDATE supplier_invoices SET grn_id = NULL WHERE substr(COALESCE(invoice_date, ''), 1, 10) < ?", cutoff);
      const delSuppInv = safeDel("DELETE FROM supplier_invoices WHERE substr(COALESCE(invoice_date, ''), 1, 10) < ?", cutoff);
      const delGrn = safeDel("DELETE FROM goods_received_notes WHERE substr(COALESCE(received_date, created_at), 1, 10) < ?", cutoff);
      safeDel(
        `DELETE FROM purchase_order_items
         WHERE po_id IN (
           SELECT id FROM purchase_orders
           WHERE substr(COALESCE(order_date, created_at), 1, 10) < ?
         )`,
        cutoff
      );
      const delPo = safeDel("DELETE FROM purchase_orders WHERE substr(COALESCE(order_date, created_at), 1, 10) < ?", cutoff);

      // POS sales, shifts, Z-reports
      safeDel("DELETE FROM pos_z_reports WHERE substr(COALESCE(report_date, created_at), 1, 10) < ?", cutoff);
      safeDel(
        `DELETE FROM pos_transaction_items
         WHERE transaction_id IN (
           SELECT id FROM pos_transactions WHERE substr(created_at, 1, 10) < ?
         )`,
        cutoff
      );
      const delPosTx = safeDel("DELETE FROM pos_transactions WHERE substr(created_at, 1, 10) < ?", cutoff);
      const delPosShifts = safeDel("DELETE FROM pos_shifts WHERE substr(COALESCE(opened_at, ''), 1, 10) < ?", cutoff);

      // B2B credit orders, payments & dispatches
      const delDispatches = safeDel(
        "DELETE FROM dispatch_records WHERE substr(COALESCE(dispatch_date, created_at), 1, 10) < ?",
        cutoff
      );
      safeDel("DELETE FROM credit_order_payments WHERE substr(created_at, 1, 10) < ?", cutoff);
      safeDel(
        `DELETE FROM credit_order_items
         WHERE order_id IN (
           SELECT id FROM credit_orders WHERE substr(COALESCE(delivery_date, created_at), 1, 10) < ?
         )`,
        cutoff
      );
      const delCreditOrders = safeDel(
        "DELETE FROM credit_orders WHERE substr(COALESCE(delivery_date, created_at), 1, 10) < ?",
        cutoff
      );

      // Expenses, Maintenance, Insurance & Journal Entries
      const delMaint = safeDel("DELETE FROM maintenance_expenses WHERE substr(COALESCE(service_date, created_at), 1, 10) < ?", cutoff);
      const delIns = safeDel("DELETE FROM insurance_policies WHERE substr(COALESCE(start_date, created_at), 1, 10) < ?", cutoff);
      const delExp = safeDel("DELETE FROM expenses WHERE substr(COALESCE(expense_date, created_at), 1, 10) < ?", cutoff);
      safeDel(
        `DELETE FROM journal_lines
         WHERE journal_id IN (
           SELECT id FROM journal_entries WHERE substr(COALESCE(entry_date, created_at), 1, 10) < ?
         )`,
        cutoff
      );
      const delJe = safeDel("DELETE FROM journal_entries WHERE substr(COALESCE(entry_date, created_at), 1, 10) < ?", cutoff);

      // HR, Attendance & Leave
      const delAtt = safeDel("DELETE FROM attendance WHERE substr(COALESCE(work_date, ''), 1, 10) < ?", cutoff);
      const delLeave = safeDel("DELETE FROM leave_requests WHERE substr(COALESCE(start_date, created_at), 1, 10) < ?", cutoff);
      const delHrRec = safeDel("DELETE FROM hr_records WHERE substr(COALESCE(record_date, created_at), 1, 10) < ?", cutoff);

      // Notifications, Audit logs & Login history before 2027-01-01
      const delNotif = safeDel("DELETE FROM notifications WHERE substr(created_at, 1, 10) < ?", cutoff);
      const delAudit = safeDel("DELETE FROM audit_logs WHERE substr(created_at, 1, 10) < ?", cutoff);
      const delLoginHist = safeDel("DELETE FROM login_history WHERE substr(created_at, 1, 10) < ?", cutoff);

      // Recompute customer/supplier/account balances strictly from remaining >= 2027-01-01 records
      db.exec(`
        UPDATE customers
        SET balance = COALESCE((
          SELECT ROUND(SUM(MAX(0, total_amount - paid_amount)), 2)
          FROM credit_orders
          WHERE credit_orders.customer_id = customers.id
            AND delivery_status = 'Delivered'
        ), 0);
        UPDATE suppliers
        SET balance = COALESCE((
          SELECT ROUND(SUM(MAX(0, total_amount - paid_amount)), 2)
          FROM supplier_invoices
          WHERE supplier_invoices.supplier_id = suppliers.id
        ), 0);
        UPDATE permanent_expenses SET last_posted_date = NULL WHERE last_posted_date < '2027-01-01';
      `);
      const jeRem = Number((db.prepare('SELECT COUNT(*) as c FROM journal_entries').get() as { c: number }).c || 0);
      if (jeRem === 0) {
        db.exec('UPDATE accounts SET balance = 0;');
      }

      db.prepare(
        `INSERT INTO audit_logs (user_id, username, module, action, entity_type, entity_id, details)
         VALUES (1, 'system', 'System', 'Full Pre-2027 Cleanup (Incl. Payroll)', 'Database', '2027-01-01', ?)`
      ).run(
        `Removed < 2027-01-01: payroll_runs=${delPayrollRuns} (items=${delPayrollItems}), kitchen=${delKc}, staff_meal=${delStaffMeal}, daily_prod=${delDailyProd}, prod_orders=${delProdOrders}, store_req=${delStoreReq}, issues=${delStockIssues}, transfers=${delTransfers}, adjustments=${delAdjustments}, stock_movements=${delMovements}, pre2027_inventory_rows=${delPreInv}, po=${delPo}, grn=${delGrn}, supp_inv=${delSuppInv}, pos_tx=${delPosTx}, pos_shifts=${delPosShifts}, dispatches=${delDispatches}, credit_orders=${delCreditOrders}, expenses=${delExp}, maintenance=${delMaint}, insurance=${delIns}, journal_entries=${delJe}, attendance=${delAtt}, leave=${delLeave}, hr_records=${delHrRec}, notifications=${delNotif}, audit_logs=${delAudit}, login_history=${delLoginHist}. All master data and >= 2027-01-01 records preserved.`
      );

      db.prepare(
        "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('clear_all_pre_2027_incl_payroll_v1', '1')"
      ).run();
      if (ownTx) db.exec('COMMIT');
    } catch (err) {
      if (ownTx) db.exec('ROLLBACK');
      throw err;
    }
  }

  const hasRemotePg = Boolean(
    (process.env['SQL_HOST']?.trim() &&
      process.env['SQL_USER']?.trim() &&
      process.env['SQL_PASSWORD']?.trim() &&
      process.env['SQL_DB_NAME']?.trim()) ||
    process.env['POSTGRES_URL']?.trim() ||
    process.env['DATABASE_URL']?.trim() ||
    process.env['POSTGRES_PRISMA_URL']?.trim()
  );
  const zeroDone = db.prepare("SELECT value FROM system_settings WHERE key = 'trial_zero_reset_v1'").get() as { value: string } | undefined;
  if (IS_SERVERLESS && !hasRemotePg && zeroDone?.value !== '1') {
    resetOperationalDataToZero({ keepSessions: false });
  }
}

export function resetOperationalDataToZero(options?: { keepSessions?: boolean }) {
  const keepSessions = options?.keepSessions ?? true;
  const ownTx = !(_db as any).isTransaction;
  if (ownTx) db.exec('BEGIN');
  try {
    db.exec(`
      UPDATE supplier_invoices SET grn_id = NULL;
      DELETE FROM kitchen_consumption_items;
      DELETE FROM kitchen_consumptions;
      DELETE FROM stock_issue_items;
      DELETE FROM stock_issue_orders;
      DELETE FROM stock_adjustments;
      DELETE FROM stock_transfers;
      DELETE FROM stock_movements;
      DELETE FROM inventory;
      DELETE FROM credit_order_payments;
      DELETE FROM credit_order_items;
      DELETE FROM credit_orders;
      DELETE FROM client_portal_sessions;
      DELETE FROM pos_transaction_items;
      DELETE FROM pos_transactions;
      DELETE FROM pos_z_reports;
      DELETE FROM pos_shifts;
      DELETE FROM purchase_order_items;
      DELETE FROM goods_received_notes;
      DELETE FROM supplier_invoices;
      DELETE FROM purchase_orders;
      DELETE FROM production_orders;
      DELETE FROM journal_lines;
      DELETE FROM journal_entries;
      DELETE FROM maintenance_expenses;
      DELETE FROM expenses;
      DELETE FROM insurance_policies;
      DELETE FROM attendance;
      DELETE FROM leave_requests;
      DELETE FROM hr_records;
      DELETE FROM payroll_items;
      DELETE FROM payroll_runs;
      DELETE FROM notifications;
      DELETE FROM login_history;
      DELETE FROM audit_logs;
      DELETE FROM auth_handoffs;
      ${keepSessions ? '' : 'DELETE FROM sessions;'}

      UPDATE accounts SET balance = 0;
      UPDATE customers SET balance = 0, loyalty_points = 0;
      UPDATE suppliers SET balance = 0;
      UPDATE permanent_expenses SET last_posted_date = NULL;
      UPDATE employees SET leave_balance = 18;
      UPDATE barcodes SET batch_number = NULL, expiry_date = NULL;
      UPDATE users SET last_login = NULL;
    `);

    const fiscalYear = `${new Date().getFullYear()}/${new Date().getFullYear() + 1}`;
    db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('trial_zero_reset_v1', '1')").run();
    db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('maintenance_v1_seeded', '1')").run();
    db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('insurance_v1_seeded', '1')").run();
    db.prepare("INSERT OR REPLACE INTO system_settings (key, value) VALUES ('fiscal_year', ?)").run(fiscalYear);

    if (ownTx) db.exec('COMMIT');
  } catch (err) {
    if (ownTx) db.exec('ROLLBACK');
    throw err;
  }
}

export const MASTER_CATALOG_ITEMS_39: Array<{
  code: string;
  barcode: string;
  name: string;
  categoryKey: string;
  productType: 'Raw Material' | 'Packaging' | 'Consumables';
  unit: string;
  costPrice: number;
  reorderLevel: number;
  initialQty: number;
}> = [
  { code: 'ITM-001', barcode: '8901000001015', name: 'Flour', categoryKey: 'Raw Baking Ingredients', productType: 'Raw Material', unit: 'kg', costPrice: 82, reorderLevel: 200, initialQty: 850 },
  { code: 'ITM-002', barcode: '8901000001022', name: 'Diesel', categoryKey: 'Fuel & Bakery Consumables', productType: 'Consumables', unit: 'L', costPrice: 98, reorderLevel: 100, initialQty: 320 },
  { code: 'ITM-003', barcode: '8901000001039', name: 'Magimix', categoryKey: 'Raw Baking Ingredients', productType: 'Raw Material', unit: 'kg', costPrice: 460, reorderLevel: 15, initialQty: 45 },
  { code: 'ITM-004', barcode: '8901000001046', name: 'Yeast', categoryKey: 'Raw Baking Ingredients', productType: 'Raw Material', unit: 'kg', costPrice: 520, reorderLevel: 20, initialQty: 60 },
  { code: 'ITM-005', barcode: '8901000001053', name: 'Baking Powder', categoryKey: 'Raw Baking Ingredients', productType: 'Raw Material', unit: 'kg', costPrice: 380, reorderLevel: 12, initialQty: 36 },
  { code: 'ITM-006', barcode: '8901000001060', name: 'Caramel Gel', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'kg', costPrice: 640, reorderLevel: 8, initialQty: 24 },
  { code: 'ITM-007', barcode: '8901000001077', name: 'Strong Gel', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'kg', costPrice: 590, reorderLevel: 8, initialQty: 22 },
  { code: 'ITM-008', barcode: '8901000001084', name: 'Chocolate Gel', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'kg', costPrice: 680, reorderLevel: 10, initialQty: 28 },
  { code: 'ITM-009', barcode: '8901000001091', name: 'Donut Chocolate', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'kg', costPrice: 920, reorderLevel: 12, initialQty: 34 },
  { code: 'ITM-010', barcode: '8901000001107', name: 'Marmalade', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'kg', costPrice: 490, reorderLevel: 10, initialQty: 25 },
  { code: 'ITM-011', barcode: '8901000001114', name: 'Cooking Oil', categoryKey: 'Raw Baking Ingredients', productType: 'Raw Material', unit: 'L', costPrice: 240, reorderLevel: 60, initialQty: 180 },
  { code: 'ITM-012', barcode: '8901000001121', name: 'Butter', categoryKey: 'Raw Baking Ingredients', productType: 'Raw Material', unit: 'kg', costPrice: 620, reorderLevel: 40, initialQty: 30 },
  { code: 'ITM-013', barcode: '8901000001138', name: 'Black Fistal', categoryKey: 'Packaging & Boxes', productType: 'Packaging', unit: 'pack', costPrice: 65, reorderLevel: 40, initialQty: 140 },
  { code: 'ITM-014', barcode: '8901000001145', name: 'Small Fistal', categoryKey: 'Packaging & Boxes', productType: 'Packaging', unit: 'pack', costPrice: 45, reorderLevel: 50, initialQty: 180 },
  { code: 'ITM-015', barcode: '8901000001152', name: 'Large Yellow Fistal', categoryKey: 'Packaging & Boxes', productType: 'Packaging', unit: 'pack', costPrice: 85, reorderLevel: 30, initialQty: 110 },
  { code: 'ITM-016', barcode: '8901000001169', name: 'Cake Spoons', categoryKey: 'Packaging & Boxes', productType: 'Packaging', unit: 'pack', costPrice: 120, reorderLevel: 25, initialQty: 75 },
  { code: 'ITM-017', barcode: '8901000001176', name: 'Nuts', categoryKey: 'Raw Baking Ingredients', productType: 'Raw Material', unit: 'kg', costPrice: 890, reorderLevel: 15, initialQty: 42 },
  { code: 'ITM-018', barcode: '8901000001183', name: 'Cake Cups', categoryKey: 'Packaging & Boxes', productType: 'Packaging', unit: 'pack', costPrice: 180, reorderLevel: 30, initialQty: 95 },
  { code: 'ITM-019', barcode: '8901000001190', name: 'Sugar', categoryKey: 'Raw Baking Ingredients', productType: 'Raw Material', unit: 'kg', costPrice: 115, reorderLevel: 100, initialQty: 420 },
  { code: 'ITM-020', barcode: '8901000001206', name: 'Salt', categoryKey: 'Raw Baking Ingredients', productType: 'Raw Material', unit: 'kg', costPrice: 45, reorderLevel: 25, initialQty: 90 },
  { code: 'ITM-021', barcode: '8901000001213', name: 'Shanti', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'kg', costPrice: 740, reorderLevel: 15, initialQty: 40 },
  { code: 'ITM-022', barcode: '8901000001220', name: 'Large Plastic Bags', categoryKey: 'Packaging & Boxes', productType: 'Packaging', unit: 'pack', costPrice: 140, reorderLevel: 30, initialQty: 120 },
  { code: 'ITM-023', barcode: '8901000001237', name: 'Small Plastic Bags', categoryKey: 'Packaging & Boxes', productType: 'Packaging', unit: 'pack', costPrice: 95, reorderLevel: 40, initialQty: 160 },
  { code: 'ITM-024', barcode: '8901000001244', name: 'Powder Food Colour', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'pcs', costPrice: 160, reorderLevel: 10, initialQty: 32 },
  { code: 'ITM-025', barcode: '8901000001251', name: 'Liquid Food Colour', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'pcs', costPrice: 190, reorderLevel: 10, initialQty: 28 },
  { code: 'ITM-026', barcode: '8901000001268', name: 'Claser', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'pcs', costPrice: 310, reorderLevel: 8, initialQty: 24 },
  { code: 'ITM-027', barcode: '8901000001275', name: 'Super Gato', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'pcs', costPrice: 280, reorderLevel: 10, initialQty: 30 },
  { code: 'ITM-028', barcode: '8901000001282', name: 'Kermila', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'kg', costPrice: 540, reorderLevel: 12, initialQty: 35 },
  { code: 'ITM-029', barcode: '8901000001299', name: 'Vaselico', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'pcs', costPrice: 260, reorderLevel: 8, initialQty: 20 },
  { code: 'ITM-030', barcode: '8901000001305', name: 'Ribbon', categoryKey: 'Packaging & Boxes', productType: 'Packaging', unit: 'roll', costPrice: 110, reorderLevel: 20, initialQty: 65 },
  { code: 'ITM-031', barcode: '8901000001312', name: 'Plastic Kura', categoryKey: 'Packaging & Boxes', productType: 'Packaging', unit: 'pcs', costPrice: 35, reorderLevel: 80, initialQty: 240 },
  { code: 'ITM-032', barcode: '8901000001329', name: 'Carton Kura', categoryKey: 'Packaging & Boxes', productType: 'Packaging', unit: 'pcs', costPrice: 48, reorderLevel: 80, initialQty: 260 },
  { code: 'ITM-033', barcode: '8901000001336', name: 'Cookie Kura', categoryKey: 'Packaging & Boxes', productType: 'Packaging', unit: 'pcs', costPrice: 40, reorderLevel: 60, initialQty: 200 },
  { code: 'ITM-034', barcode: '8901000001343', name: 'Temper', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'pcs', costPrice: 320, reorderLevel: 8, initialQty: 18 },
  { code: 'ITM-035', barcode: '8901000001350', name: 'Castrol', categoryKey: 'Fuel & Bakery Consumables', productType: 'Consumables', unit: 'L', costPrice: 450, reorderLevel: 10, initialQty: 24 },
  { code: 'ITM-036', barcode: '8901000001367', name: 'Sticker', categoryKey: 'Packaging & Boxes', productType: 'Packaging', unit: 'roll', costPrice: 150, reorderLevel: 15, initialQty: 45 },
  { code: 'ITM-037', barcode: '8901000001374', name: 'Cake Belt', categoryKey: 'Packaging & Boxes', productType: 'Packaging', unit: 'roll', costPrice: 210, reorderLevel: 10, initialQty: 30 },
  { code: 'ITM-038', barcode: '8901000001381', name: 'Strawberry', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'kg', costPrice: 480, reorderLevel: 10, initialQty: 8 },
  { code: 'ITM-039', barcode: '8901000001398', name: 'Stracho', categoryKey: 'Gels, Chocolate & Flavors', productType: 'Raw Material', unit: 'pcs', costPrice: 290, reorderLevel: 8, initialQty: 20 },
];

function seedMasterCatalog39(rawWarehouseId: number, firstBranchId: number) {
  const catDefs: Array<[string, string, string]> = [
    ['Raw Baking Ingredients', 'Raw Material', 'Flour, yeast, baking powder, butter, oil, sugar, salt, magimix, and nuts'],
    ['Gels, Chocolate & Flavors', 'Raw Material', 'Caramel/strong/chocolate gels, donut chocolate, marmalade, shanti, food colours, and pastry flavors'],
    ['Packaging & Boxes', 'Packaging', 'Fistal bags, plastic bags, cake spoons, cake cups, ribbons, kuras, stickers, and cake belts'],
    ['Fuel & Bakery Consumables', 'Consumables', 'Diesel fuel, Castrol lubricants, and oven operating supplies'],
    ['Finished Goods & Pastries', 'Finished Good', 'Finished baked breads, pastries, and celebration cakes for POS'],
  ];
  const upsertCat = db.prepare(`
    INSERT INTO categories (name, type, description) VALUES (?, ?, ?)
    ON CONFLICT(name) DO UPDATE SET type = excluded.type, description = excluded.description
  `);
  for (const c of catDefs) upsertCat.run(...c);

  const catIdByName = new Map<string, number>();
  const cats = db.prepare('SELECT id, name FROM categories').all() as { id: number; name: string }[];
  for (const c of cats) catIdByName.set(c.name, c.id);

  const insProd = db.prepare(`
    INSERT INTO products (code, barcode, barcode_format, name, category_id, product_type, unit, cost_price, selling_price, tax_rate, reorder_level, is_weight_based, track_expiry, image_url)
    VALUES (?, ?, 'CODE128', ?, ?, ?, ?, ?, 0, 15, ?, ?, 1, NULL)
  `);
  const insBarcode = db.prepare('INSERT INTO barcodes (product_id, barcode_value, format, batch_number) VALUES (?, ?, ?, ?)');
  const insInv = db.prepare('INSERT INTO inventory (warehouse_id, product_id, batch_number, expiry_date, qty_on_hand, unit_cost) VALUES (?, ?, ?, ?, ?, ?)');

  const idByName = new Map<string, number>();
  for (const item of MASTER_CATALOG_ITEMS_39) {
    const catId = catIdByName.get(item.categoryKey) || cats[0]?.id || 1;
    const isWeight = item.unit === 'kg' || item.unit === 'L' ? 1 : 0;
    const r = insProd.run(
      item.code, item.barcode, item.name, catId, item.productType,
      item.unit, item.costPrice, item.reorderLevel, isWeight
    );
    const prodId = Number(r.lastInsertRowid);
    idByName.set(item.name, prodId);
    insBarcode.run(prodId, item.barcode, 'CODE128', 'BATCH-2026-01');
    const expDate = item.productType === 'Packaging' ? null : (item.name === 'Strawberry' ? '2026-12-20' : '2027-06-30');
    insInv.run(rawWarehouseId, prodId, `${item.code}-01`, expDate, item.initialQty, item.costPrice);
  }

  // Re-seed sample stock issue, purchase orders, and daily kitchen consumption using the new 39-item IDs
  const flourId = idByName.get('Flour') || 1;
  const butterId = idByName.get('Butter') || flourId;
  const sugarId = idByName.get('Sugar') || flourId;
  const oilId = idByName.get('Cooking Oil') || flourId;
  const chocId = idByName.get('Donut Chocolate') || flourId;
  const kuraId = idByName.get('Carton Kura') || flourId;

  const r1 = db.prepare(`
    INSERT INTO stock_issue_orders (issue_number, branch_id, warehouse_id, department_name, recipient_name, issue_date, status, total_cost, notes, requested_by, approved_by, issued_at)
    VALUES ('ISS-2026-301', ?, ?, 'Artisan Bread Production', 'Samuel Girma (Head Baker)', '2026-12-12', 'Issued', ?, 'Morning Flour, Yeast & Butter production issue', 4, 2, '2026-12-12 06:30:00')
  `).run(firstBranchId, rawWarehouseId, Number((25 * 82).toFixed(2)));
  db.prepare('INSERT INTO stock_issue_items (issue_id, product_id, batch_number, qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?)').run(
    Number(r1.lastInsertRowid), flourId, 'AUTO-FIFO', 25, 82, 2050
  );

  const r2 = db.prepare(`
    INSERT INTO stock_issue_orders (issue_number, branch_id, warehouse_id, department_name, recipient_name, issue_date, status, total_cost, notes, requested_by)
    VALUES ('ISS-2026-302', ?, ?, 'Patisserie & Celebration Cakes', 'Mekdes Tesfaye', '2026-12-13', 'Pending Approval', ?, 'Carton Kura & Donut Chocolate counter prep', 4)
  `).run(firstBranchId, rawWarehouseId, Number((30 * 48).toFixed(2)));
  db.prepare('INSERT INTO stock_issue_items (issue_id, product_id, batch_number, qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?)').run(
    Number(r2.lastInsertRowid), kuraId, 'AUTO-FIFO', 30, 48, 1440
  );

  const todayIso = new Date().toISOString().slice(0, 10);
  const yestIso = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  const kc1 = db.prepare(`
    INSERT INTO kitchen_consumptions (consumption_no, branch_id, warehouse_id, consumption_date, kitchen_section, recorded_by_name, total_cost, deduct_stock, notes, created_by)
    VALUES ('KTC-2026-101', ?, ?, ?, 'Bread & Viennoiserie Kitchen', 'Samuel Girma', ?, 0, 'Daily Flour & Butter dough prep', 6)
  `).run(firstBranchId, rawWarehouseId, todayIso, Number((20 * 82 + 6 * 620).toFixed(2)));
  db.prepare('INSERT INTO kitchen_consumption_items (consumption_id, product_id, qty, unit, unit_cost, line_total, notes) VALUES (?, ?, 20, ?, 82, ?, ?)').run(
    Number(kc1.lastInsertRowid), flourId, 'kg', 1640, 'Morning bread & pastry dough'
  );
  db.prepare('INSERT INTO kitchen_consumption_items (consumption_id, product_id, qty, unit, unit_cost, line_total, notes) VALUES (?, ?, 6, ?, 620, ?, ?)').run(
    Number(kc1.lastInsertRowid), butterId, 'kg', 3720, 'Lamination & batter butter'
  );

  const kc2 = db.prepare(`
    INSERT INTO kitchen_consumptions (consumption_no, branch_id, warehouse_id, consumption_date, kitchen_section, recorded_by_name, total_cost, deduct_stock, notes, created_by)
    VALUES ('KTC-2026-100', ?, ?, ?, 'Patisserie & Cake Station', 'Mekdes Tesfaye', ?, 0, 'Sugar, Cooking Oil & Donut Chocolate prep', 6)
  `).run(firstBranchId, rawWarehouseId, yestIso, Number((12 * 115 + 8 * 240 + 4 * 920).toFixed(2)));
  db.prepare('INSERT INTO kitchen_consumption_items (consumption_id, product_id, qty, unit, unit_cost, line_total, notes) VALUES (?, ?, 12, ?, 115, ?, ?)').run(
    Number(kc2.lastInsertRowid), sugarId, 'kg', 1380, 'Sponge & syrup prep'
  );
  db.prepare('INSERT INTO kitchen_consumption_items (consumption_id, product_id, qty, unit, unit_cost, line_total, notes) VALUES (?, ?, 8, ?, 240, ?, ?)').run(
    Number(kc2.lastInsertRowid), oilId, 'L', 1920, 'Donut & pastry frying oil'
  );
  db.prepare('INSERT INTO kitchen_consumption_items (consumption_id, product_id, qty, unit, unit_cost, line_total, notes) VALUES (?, ?, 4, ?, 920, ?, ?)').run(
    Number(kc2.lastInsertRowid), chocId, 'kg', 3680, 'Donut glaze coating'
  );

  // Sample Purchase Orders linked to valid suppliers
  const sups = db.prepare('SELECT id FROM suppliers ORDER BY id ASC').all() as { id: number }[];
  if (sups.length > 0) {
    const s1 = sups[0].id;
    const s2 = sups[1]?.id || s1;
    const po1 = db.prepare(`
      INSERT INTO purchase_orders (po_number, supplier_id, branch_id, warehouse_id, order_date, expected_date, status, subtotal, tax_amount, total_amount, notes, created_by, approved_by)
      VALUES ('PO-2026-201', ?, ?, ?, '2026-12-09', '2026-12-12', 'Approved', 24800, 3720, 28520, 'Butter & Sugar stock replenishment', 5, 2)
    `).run(s2, firstBranchId, rawWarehouseId);
    db.prepare('INSERT INTO purchase_order_items (po_id, product_id, qty_ordered, qty_received, unit_cost, tax_rate) VALUES (?, ?, 25, 0, 620, 15)').run(Number(po1.lastInsertRowid), butterId);
    db.prepare('INSERT INTO purchase_order_items (po_id, product_id, qty_ordered, qty_received, unit_cost, tax_rate) VALUES (?, ?, 80, 0, 115, 15)').run(Number(po1.lastInsertRowid), sugarId);

    const po2 = db.prepare(`
      INSERT INTO purchase_orders (po_number, supplier_id, branch_id, warehouse_id, order_date, expected_date, status, subtotal, tax_amount, total_amount, notes, created_by)
      VALUES ('PO-2026-202', ?, ?, ?, '2026-12-10', '2026-12-14', 'Pending Approval', 41000, 0, 41000, '500 kg Flour monthly order', 5)
    `).run(s1, firstBranchId, rawWarehouseId);
    db.prepare('INSERT INTO purchase_order_items (po_id, product_id, qty_ordered, qty_received, unit_cost, tax_rate) VALUES (?, ?, 500, 0, 82, 0)').run(Number(po2.lastInsertRowid), flourId);
  }
}

function replaceProductCatalogWith39Items(useTransaction = true) {
  const ownTx = useTransaction && !(_db as any).isTransaction;
  if (ownTx) db.exec('BEGIN');
  try {
    db.exec(`
      UPDATE supplier_invoices SET grn_id = NULL;
      DELETE FROM kitchen_consumption_items;
      DELETE FROM kitchen_consumptions;
      DELETE FROM stock_issue_items;
      DELETE FROM stock_issue_orders;
      DELETE FROM stock_adjustments;
      DELETE FROM stock_transfers;
      DELETE FROM stock_movements;
      DELETE FROM pos_transaction_items;
      DELETE FROM production_orders;
      DELETE FROM recipe_ingredients;
      DELETE FROM recipe_versions;
      DELETE FROM recipes;
      DELETE FROM purchase_order_items;
      DELETE FROM goods_received_notes;
      DELETE FROM purchase_orders;
      DELETE FROM inventory;
      DELETE FROM barcodes;
      DELETE FROM product_images;
      DELETE FROM products;
      DELETE FROM categories;
    `);

    const whRow = db.prepare("SELECT id, branch_id FROM warehouses WHERE type LIKE '%Raw%' ORDER BY id ASC LIMIT 1").get() as { id: number; branch_id: number } | undefined;
    const fallbackWh = db.prepare('SELECT id, branch_id FROM warehouses ORDER BY id ASC LIMIT 1').get() as { id: number; branch_id: number } | undefined;
    const rawWhId = whRow?.id || fallbackWh?.id || 1;
    const firstBranchId = whRow?.branch_id || fallbackWh?.branch_id || 1;

    seedMasterCatalog39(rawWhId, firstBranchId);

    db.prepare("DELETE FROM notifications WHERE module IN ('Inventory', 'Purchasing')").run();
    db.prepare(`INSERT INTO notifications (title, message, severity, module) VALUES
      ('Low Stock Warning', 'Butter is at 30 kg (below 40 kg reorder point). PO-2026-201 is approved for receiving.', 'Warning', 'Inventory'),
      ('Expiring Ingredient Alert', 'Strawberry stock (8 kg) expires on 2026-12-20.', 'Critical', 'Inventory'),
      ('Pending Purchase Approval', 'PO-2026-202 (500 kg Flour, 41,000 ETB) awaits management approval.', 'Warning', 'Purchasing')
    `).run();

    db.prepare("INSERT INTO system_settings (key, value) VALUES ('product_catalog_v2_39', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run();
    if (ownTx) db.exec('COMMIT');
  } catch (err) {
    if (ownTx) db.exec('ROLLBACK');
    throw err;
  }
}

function makeEan13(base12: string): string {
  const digits = base12.slice(0, 12).split('').map((d) => Number(d));
  const sum = digits.reduce((acc, d, idx) => acc + (idx % 2 === 0 ? d : d * 3), 0);
  const check = (10 - (sum % 10)) % 10;
  return `${base12.slice(0, 12)}${check}`;
}

export const SELLABLE_CATEGORIES_6: Array<{ name: string; description: string }> = [
  { name: 'Bread Products', description: 'White bread, brown bread, whole wheat bread, French baguette, burger & hot dog buns' },
  { name: 'Cakes', description: 'Vanilla cake, chocolate cake, Black Forest cake, cheesecake, Swiss roll, cupcakes & muffins' },
  { name: 'Pastries', description: 'Croissants, chocolate croissants, doughnuts, cream rolls, baklava, cinnamon rolls & Danish pastry' },
  { name: 'Cookies & Biscuits', description: 'Assorted cookies, piped butter cookies & crisp shortbread biscuits' },
  { name: 'Fast Food & Snacks', description: 'Meat pie, vegetable pie, chicken sandwich, freshly baked pizza & crispy samosa' },
  { name: 'Special Orders', description: 'Custom birthday cakes & celebration orders' },
];

export const SELLABLE_PRODUCTS_30: Array<{
  code: string;
  barcode: string;
  name: string;
  amharic: string;
  categoryKey: string;
  unit: string;
  costPrice: number;
  sellingPrice: number;
  reorderLevel: number;
  initialQty: number;
  imageUrl: string;
}> = [
  { code: 'FBP-001', barcode: makeEan13('200100000101'), name: 'White Bread', amharic: 'ነጭ ዳቦ', categoryKey: 'Bread Products', unit: 'loaf', costPrice: 22, sellingPrice: 40, reorderLevel: 25, initialQty: 90, imageUrl: '/src/assets/images/product_white_bread_1797407981712.jpg' },
  { code: 'FBP-002', barcode: makeEan13('200100000102'), name: 'Brown Bread', amharic: 'ቡናማ ዳቦ', categoryKey: 'Bread Products', unit: 'loaf', costPrice: 25, sellingPrice: 45, reorderLevel: 20, initialQty: 75, imageUrl: '/src/assets/product-images/brown_bread.svg' },
  { code: 'FBP-003', barcode: makeEan13('200100000103'), name: 'Whole Wheat Bread', amharic: 'የስንዴ ዳቦ', categoryKey: 'Bread Products', unit: 'loaf', costPrice: 30, sellingPrice: 55, reorderLevel: 15, initialQty: 60, imageUrl: '/src/assets/images/product_sourdough_1796897329530.jpg' },
  { code: 'FBP-004', barcode: makeEan13('200100000104'), name: 'French Baguette', amharic: 'ፈረንሳይ ዳቦ', categoryKey: 'Bread Products', unit: 'pcs', costPrice: 28, sellingPrice: 50, reorderLevel: 15, initialQty: 50, imageUrl: '/src/assets/product-images/french_baguette.svg' },
  { code: 'FBP-005', barcode: makeEan13('200100000105'), name: 'Burger Bun', amharic: 'የበርገር ዳቦ', categoryKey: 'Bread Products', unit: 'pcs', costPrice: 12, sellingPrice: 25, reorderLevel: 30, initialQty: 120, imageUrl: '/src/assets/product-images/burger_bun.svg' },
  { code: 'FBP-006', barcode: makeEan13('200100000106'), name: 'Hot Dog Bun', amharic: 'የሆትዶግ ዳቦ', categoryKey: 'Bread Products', unit: 'pcs', costPrice: 12, sellingPrice: 25, reorderLevel: 25, initialQty: 100, imageUrl: '/src/assets/product-images/hot_dog_bun.svg' },
  { code: 'FBP-007', barcode: makeEan13('200100000107'), name: 'Croissant', amharic: 'ክሮሳን', categoryKey: 'Pastries', unit: 'pcs', costPrice: 40, sellingPrice: 75, reorderLevel: 15, initialQty: 48, imageUrl: '/src/assets/images/product_croissant_1796897329804.jpg' },
  { code: 'FBP-008', barcode: makeEan13('200100000108'), name: 'Chocolate Croissant', amharic: 'ቸኮሌት ክሮሳን', categoryKey: 'Pastries', unit: 'pcs', costPrice: 48, sellingPrice: 90, reorderLevel: 15, initialQty: 40, imageUrl: '/src/assets/product-images/chocolate_croissant.svg' },
  { code: 'FBP-009', barcode: makeEan13('200100000109'), name: 'Doughnut', amharic: 'ዶናት', categoryKey: 'Pastries', unit: 'pcs', costPrice: 25, sellingPrice: 50, reorderLevel: 20, initialQty: 60, imageUrl: '/src/assets/product-images/doughnut.svg' },
  { code: 'FBP-010', barcode: makeEan13('200100000110'), name: 'Chocolate Doughnut', amharic: 'ቸኮሌት ዶናት', categoryKey: 'Pastries', unit: 'pcs', costPrice: 32, sellingPrice: 65, reorderLevel: 20, initialQty: 55, imageUrl: '/src/assets/images/product_chocolate_doughnut_1797407982738.jpg' },
  { code: 'FBP-011', barcode: makeEan13('200100000111'), name: 'Muffin', amharic: 'ማፊን', categoryKey: 'Cakes', unit: 'pcs', costPrice: 35, sellingPrice: 65, reorderLevel: 15, initialQty: 45, imageUrl: '/src/assets/product-images/muffin.svg' },
  { code: 'FBP-012', barcode: makeEan13('200100000112'), name: 'Cupcake', amharic: 'ኩባያ ኬክ', categoryKey: 'Cakes', unit: 'pcs', costPrice: 38, sellingPrice: 75, reorderLevel: 15, initialQty: 50, imageUrl: '/src/assets/product-images/cupcake.svg' },
  { code: 'FBP-013', barcode: makeEan13('200100000113'), name: 'Vanilla Cake', amharic: 'ቫኒላ ኬክ', categoryKey: 'Cakes', unit: 'slice', costPrice: 65, sellingPrice: 120, reorderLevel: 10, initialQty: 32, imageUrl: '/src/assets/product-images/vanilla_cake.svg' },
  { code: 'FBP-014', barcode: makeEan13('200100000114'), name: 'Chocolate Cake', amharic: 'ቸኮሌት ኬክ', categoryKey: 'Cakes', unit: 'slice', costPrice: 75, sellingPrice: 140, reorderLevel: 10, initialQty: 36, imageUrl: '/src/assets/images/product_chocolate_cake_1796897332219.jpg' },
  { code: 'FBP-015', barcode: makeEan13('200100000115'), name: 'Black Forest Cake', amharic: 'ብላክ ፎሬስት ኬክ', categoryKey: 'Cakes', unit: 'slice', costPrice: 90, sellingPrice: 165, reorderLevel: 8, initialQty: 28, imageUrl: '/src/assets/product-images/black_forest_cake.svg' },
  { code: 'FBP-016', barcode: makeEan13('200100000116'), name: 'Birthday Cake', amharic: 'የልደት ኬክ', categoryKey: 'Special Orders', unit: 'cake', costPrice: 1150, sellingPrice: 2200, reorderLevel: 3, initialQty: 8, imageUrl: '/src/assets/images/product_birthday_cake_1797407983168.jpg' },
  { code: 'FBP-017', barcode: makeEan13('200100000117'), name: 'Cheesecake', amharic: 'ቺዝ ኬክ', categoryKey: 'Cakes', unit: 'slice', costPrice: 95, sellingPrice: 180, reorderLevel: 8, initialQty: 24, imageUrl: '/src/assets/product-images/cheesecake.svg' },
  { code: 'FBP-018', barcode: makeEan13('200100000118'), name: 'Swiss Roll', amharic: 'ስዊስ ሮል', categoryKey: 'Cakes', unit: 'pcs', costPrice: 55, sellingPrice: 100, reorderLevel: 10, initialQty: 30, imageUrl: '/src/assets/product-images/swiss_roll.svg' },
  { code: 'FBP-019', barcode: makeEan13('200100000119'), name: 'Cream Roll', amharic: 'ክሬም ሮል', categoryKey: 'Pastries', unit: 'pcs', costPrice: 45, sellingPrice: 85, reorderLevel: 12, initialQty: 36, imageUrl: '/src/assets/product-images/cream_roll.svg' },
  { code: 'FBP-020', barcode: makeEan13('200100000120'), name: 'Cookies', amharic: 'ኩኪስ', categoryKey: 'Cookies & Biscuits', unit: 'pack', costPrice: 65, sellingPrice: 120, reorderLevel: 15, initialQty: 45, imageUrl: '/src/assets/product-images/cookies.svg' },
  { code: 'FBP-021', barcode: makeEan13('200100000121'), name: 'Butter Cookies', amharic: 'የቅቤ ኩኪስ', categoryKey: 'Cookies & Biscuits', unit: 'pack', costPrice: 80, sellingPrice: 150, reorderLevel: 15, initialQty: 40, imageUrl: '/src/assets/images/product_butter_cookies_1797407982528.jpg' },
  { code: 'FBP-022', barcode: makeEan13('200100000122'), name: 'Shortbread', amharic: 'ሾርትብሬድ', categoryKey: 'Cookies & Biscuits', unit: 'pack', costPrice: 75, sellingPrice: 140, reorderLevel: 12, initialQty: 35, imageUrl: '/src/assets/product-images/shortbread.svg' },
  { code: 'FBP-023', barcode: makeEan13('200100000123'), name: 'Meat Pie', amharic: 'የስጋ ፓይ', categoryKey: 'Fast Food & Snacks', unit: 'pcs', costPrice: 60, sellingPrice: 115, reorderLevel: 12, initialQty: 38, imageUrl: '/src/assets/product-images/meat_pie.svg' },
  { code: 'FBP-024', barcode: makeEan13('200100000124'), name: 'Vegetable Pie', amharic: 'የአትክልት ፓይ', categoryKey: 'Fast Food & Snacks', unit: 'pcs', costPrice: 48, sellingPrice: 90, reorderLevel: 12, initialQty: 36, imageUrl: '/src/assets/product-images/vegetable_pie.svg' },
  { code: 'FBP-025', barcode: makeEan13('200100000125'), name: 'Chicken Sandwich', amharic: 'የዶሮ ሳንድዊች', categoryKey: 'Fast Food & Snacks', unit: 'pcs', costPrice: 110, sellingPrice: 210, reorderLevel: 10, initialQty: 26, imageUrl: '/src/assets/product-images/chicken_sandwich.svg' },
  { code: 'FBP-026', barcode: makeEan13('200100000126'), name: 'Pizza', amharic: 'ፒዛ', categoryKey: 'Fast Food & Snacks', unit: 'pcs', costPrice: 220, sellingPrice: 420, reorderLevel: 8, initialQty: 20, imageUrl: '/src/assets/images/product_bakery_pizza_1797407981696.jpg' },
  { code: 'FBP-027', barcode: makeEan13('200100000127'), name: 'Samosa', amharic: 'ሳምቡሳ', categoryKey: 'Fast Food & Snacks', unit: 'pcs', costPrice: 18, sellingPrice: 35, reorderLevel: 30, initialQty: 110, imageUrl: '/src/assets/images/product_crispy_samosa_1797407982579.jpg' },
  { code: 'FBP-028', barcode: makeEan13('200100000128'), name: 'Baklava', amharic: 'ባክላቫ', categoryKey: 'Pastries', unit: 'pcs', costPrice: 70, sellingPrice: 130, reorderLevel: 10, initialQty: 32, imageUrl: '/src/assets/product-images/baklava.svg' },
  { code: 'FBP-029', barcode: makeEan13('200100000129'), name: 'Cinnamon Roll', amharic: 'ሲናሞን ሮል', categoryKey: 'Pastries', unit: 'pcs', costPrice: 45, sellingPrice: 85, reorderLevel: 12, initialQty: 42, imageUrl: '/src/assets/images/product_cinnamon_roll_1796897330375.jpg' },
  { code: 'FBP-030', barcode: makeEan13('200100000130'), name: 'Danish Pastry', amharic: 'ዴኒሽ ፓስትሪ', categoryKey: 'Pastries', unit: 'pcs', costPrice: 48, sellingPrice: 90, reorderLevel: 12, initialQty: 38, imageUrl: '/src/assets/images/product_fruit_tart_1796897332541.jpg' },
];

export const BREAD_HANDOVER_ITEMS_17: Array<{
  code: string;
  barcode: string;
  name: string;
  amharic: string;
  unit: string;
  sellingPrice: number;
  reorderLevel: number;
  imageUrl: string;
}> = [
  { code: 'BRD-001', barcode: makeEan13('200100000201'), name: 'Bread (20 Birr)', amharic: 'ዳቦ ባለ 20', unit: 'pcs', sellingPrice: 20, reorderLevel: 20, imageUrl: '/src/assets/images/product_white_bread_1797407981712.jpg' },
  { code: 'BRD-002', barcode: makeEan13('200100000202'), name: 'Bread (25 Birr)', amharic: 'ዳቦ ባለ 25', unit: 'pcs', sellingPrice: 25, reorderLevel: 20, imageUrl: '/src/assets/images/product_white_bread_1797407981712.jpg' },
  { code: 'BRD-003', barcode: makeEan13('200100000203'), name: 'Bread (50 Birr)', amharic: 'ዳቦ ባለ 50', unit: 'pcs', sellingPrice: 50, reorderLevel: 20, imageUrl: '/src/assets/images/product_white_bread_1797407981712.jpg' },
  { code: 'BRD-004', barcode: makeEan13('200100000204'), name: 'Barley Bread (50 Birr)', amharic: 'ዳቦ ባለ 50 የገበስ', unit: 'pcs', sellingPrice: 50, reorderLevel: 15, imageUrl: '/src/assets/images/product_sourdough_1796897329530.jpg' },
  { code: 'BRD-005', barcode: makeEan13('200100000205'), name: 'Sweet Bread (80 Birr)', amharic: 'ዳቦ ባለ 80 ጣፋጭ', unit: 'pcs', sellingPrice: 80, reorderLevel: 15, imageUrl: '/src/assets/product-images/brown_bread.svg' },
  { code: 'BRD-006', barcode: makeEan13('200100000206'), name: 'Sweet Bread (100 Birr)', amharic: 'ዳቦ ባለ 100 ጣፋጭ', unit: 'pcs', sellingPrice: 100, reorderLevel: 15, imageUrl: '/src/assets/product-images/brown_bread.svg' },
  { code: 'BRD-007', barcode: makeEan13('200100000207'), name: 'Bread (100 Birr)', amharic: 'ዳቦ ባለ 100', unit: 'pcs', sellingPrice: 100, reorderLevel: 15, imageUrl: '/src/assets/images/product_white_bread_1797407981712.jpg' },
  { code: 'BRD-008', barcode: makeEan13('200100000208'), name: 'Bread (80 Birr)', amharic: 'ዳቦ ባለ 80', unit: 'pcs', sellingPrice: 80, reorderLevel: 15, imageUrl: '/src/assets/images/product_white_bread_1797407981712.jpg' },
  { code: 'BRD-009', barcode: makeEan13('200100000209'), name: 'Traditional Thick Bread / Difo (500 Birr)', amharic: 'ዳቦ ባለ 500 ድፎ', unit: 'pcs', sellingPrice: 500, reorderLevel: 5, imageUrl: '/src/assets/images/product_sourdough_1796897329530.jpg' },
  { code: 'BRD-010', barcode: makeEan13('200100000210'), name: 'Traditional Thick Bread / Difo (600 Birr)', amharic: 'ዳቦ ባለ 600 ድፎ', unit: 'pcs', sellingPrice: 600, reorderLevel: 5, imageUrl: '/src/assets/images/product_sourdough_1796897329530.jpg' },
  { code: 'BRD-011', barcode: makeEan13('200100000211'), name: 'Sweet Bread (800 Birr)', amharic: 'ዳቦ ባለ 800 ጣፋጭ', unit: 'pcs', sellingPrice: 800, reorderLevel: 5, imageUrl: '/src/assets/product-images/brown_bread.svg' },
  { code: 'BRD-012', barcode: makeEan13('200100000212'), name: 'Dabo Kolo / Crunchy Dough Bites (50 Birr)', amharic: 'ዳቦ ቆሎ ባለ 50', unit: 'pack', sellingPrice: 50, reorderLevel: 20, imageUrl: '/src/assets/images/product_butter_cookies_1797407982528.jpg' },
  { code: 'BRD-013', barcode: makeEan13('200100000213'), name: 'Grilled Bread (50 Birr)', amharic: 'ዳቦ ግሪላ ባለ 50', unit: 'pcs', sellingPrice: 50, reorderLevel: 15, imageUrl: '/src/assets/product-images/french_baguette.svg' },
  { code: 'BRD-014', barcode: makeEan13('200100000214'), name: 'Sweet Bread (70 Birr)', amharic: 'ዳቦ ባለ 70 ጣፋጭ', unit: 'pcs', sellingPrice: 70, reorderLevel: 15, imageUrl: '/src/assets/product-images/brown_bread.svg' },
  { code: 'BRD-015', barcode: makeEan13('200100000215'), name: 'Cribs / Crispy Bread (50 Birr)', amharic: 'ዳቦ ባለ 50 ክሪብስ', unit: 'pack', sellingPrice: 50, reorderLevel: 15, imageUrl: '/src/assets/product-images/shortbread.svg' },
  { code: 'BRD-016', barcode: makeEan13('200100000216'), name: 'Barley Bread (150 Birr)', amharic: 'ዳቦ ባለ 150 የገበስ', unit: 'pcs', sellingPrice: 150, reorderLevel: 10, imageUrl: '/src/assets/images/product_sourdough_1796897329530.jpg' },
  { code: 'BRD-017', barcode: makeEan13('200100000217'), name: 'Sliced Bread (100 Birr)', amharic: 'ዳቦ ባለ 100 ስላይስ', unit: 'loaf', sellingPrice: 100, reorderLevel: 15, imageUrl: '/src/assets/images/product_white_bread_1797407981712.jpg' },
];

export const CAKE_HANDOVER_ITEMS_21: Array<{
  code: string;
  barcode: string;
  name: string;
  amharic: string;
  categoryKey: string;
  unit: string;
  sellingPrice: number;
  reorderLevel: number;
  imageUrl: string;
}> = [
  { code: 'CAK-001', barcode: makeEan13('200100000301'), name: 'Biscuit (30 Birr)', amharic: 'ባለ 30 ብስኩት', categoryKey: 'Cookies & Biscuits', unit: 'pack', sellingPrice: 30, reorderLevel: 20, imageUrl: '/src/assets/product-images/shortbread.svg' },
  { code: 'CAK-002', barcode: makeEan13('200100000302'), name: 'Bombolini (50 Birr)', amharic: 'ባለ 50 ቦንቦሊኒ', categoryKey: 'Pastries', unit: 'pcs', sellingPrice: 50, reorderLevel: 20, imageUrl: '/src/assets/product-images/doughnut.svg' },
  { code: 'CAK-003', barcode: makeEan13('200100000303'), name: 'Donut (60 Birr)', amharic: 'ባለ 60 ዶናት', categoryKey: 'Pastries', unit: 'pcs', sellingPrice: 60, reorderLevel: 20, imageUrl: '/src/assets/images/product_chocolate_doughnut_1797407982738.jpg' },
  { code: 'CAK-004', barcode: makeEan13('200100000304'), name: 'Soft Cake (80 Birr)', amharic: 'ባለ 80 ሶፍት', categoryKey: 'Cakes', unit: 'slice', sellingPrice: 80, reorderLevel: 15, imageUrl: '/src/assets/product-images/vanilla_cake.svg' },
  { code: 'CAK-005', barcode: makeEan13('200100000305'), name: 'Dry Cake (70 Birr)', amharic: 'ባለ 70 ደረቅ', categoryKey: 'Cakes', unit: 'slice', sellingPrice: 70, reorderLevel: 15, imageUrl: '/src/assets/product-images/muffin.svg' },
  { code: 'CAK-006', barcode: makeEan13('200100000306'), name: 'White Cake (100 Birr)', amharic: 'ባለ 100 ነጭ', categoryKey: 'Cakes', unit: 'slice', sellingPrice: 100, reorderLevel: 15, imageUrl: '/src/assets/product-images/vanilla_cake.svg' },
  { code: 'CAK-007', barcode: makeEan13('200100000307'), name: 'Cream Cake (100 Birr)', amharic: 'ባለ 100 ክሬም', categoryKey: 'Cakes', unit: 'slice', sellingPrice: 100, reorderLevel: 15, imageUrl: '/src/assets/product-images/cream_roll.svg' },
  { code: 'CAK-008', barcode: makeEan13('200100000308'), name: 'Mini Donut (100 Birr)', amharic: 'ባለ 100 ሚኒ ዶናት', categoryKey: 'Pastries', unit: 'pack', sellingPrice: 100, reorderLevel: 15, imageUrl: '/src/assets/product-images/doughnut.svg' },
  { code: 'CAK-009', barcode: makeEan13('200100000309'), name: 'Torta / Layer Cake (1000 Birr)', amharic: 'ባለ 1000 ቶርታ', categoryKey: 'Cakes', unit: 'cake', sellingPrice: 1000, reorderLevel: 3, imageUrl: '/src/assets/images/product_birthday_cake_1797407983168.jpg' },
  { code: 'CAK-010', barcode: makeEan13('200100000310'), name: 'Torta / Layer Cake (1500 Birr)', amharic: 'ባለ 1500 ቶርታ', categoryKey: 'Cakes', unit: 'cake', sellingPrice: 1500, reorderLevel: 3, imageUrl: '/src/assets/images/product_birthday_cake_1797407983168.jpg' },
  { code: 'CAK-011', barcode: makeEan13('200100000311'), name: 'Torta / Layer Cake (2000 Birr)', amharic: 'ባለ 2000 ቶርታ', categoryKey: 'Cakes', unit: 'cake', sellingPrice: 2000, reorderLevel: 3, imageUrl: '/src/assets/images/product_birthday_cake_1797407983168.jpg' },
  { code: 'CAK-012', barcode: makeEan13('200100000312'), name: 'Torta / Layer Cake (2500 Birr)', amharic: 'ባለ 2500 ቶርታ', categoryKey: 'Cakes', unit: 'cake', sellingPrice: 2500, reorderLevel: 2, imageUrl: '/src/assets/images/product_birthday_cake_1797407983168.jpg' },
  { code: 'CAK-013', barcode: makeEan13('200100000313'), name: 'Torta / Layer Cake (3000 Birr)', amharic: 'ባለ 3000 ቶርታ', categoryKey: 'Cakes', unit: 'cake', sellingPrice: 3000, reorderLevel: 2, imageUrl: '/src/assets/images/product_birthday_cake_1797407983168.jpg' },
  { code: 'CAK-014', barcode: makeEan13('200100000314'), name: 'Torta / Layer Cake (4000 Birr)', amharic: 'ባለ 4000 ቶርታ', categoryKey: 'Cakes', unit: 'cake', sellingPrice: 4000, reorderLevel: 2, imageUrl: '/src/assets/images/product_birthday_cake_1797407983168.jpg' },
  { code: 'CAK-015', barcode: makeEan13('200100000315'), name: 'Torta / Layer Cake (4500 Birr)', amharic: 'ባለ 4500 ቶርታ', categoryKey: 'Cakes', unit: 'cake', sellingPrice: 4500, reorderLevel: 2, imageUrl: '/src/assets/images/product_birthday_cake_1797407983168.jpg' },
  { code: 'CAK-016', barcode: makeEan13('200100000316'), name: 'Torta / Layer Cake (5000 Birr)', amharic: 'ባለ 5000 ቶርታ', categoryKey: 'Cakes', unit: 'cake', sellingPrice: 5000, reorderLevel: 2, imageUrl: '/src/assets/images/product_birthday_cake_1797407983168.jpg' },
  { code: 'CAK-017', barcode: makeEan13('200100000317'), name: 'Torta / Layer Cake (6000 Birr)', amharic: 'ባለ 6000 ቶርታ', categoryKey: 'Cakes', unit: 'cake', sellingPrice: 6000, reorderLevel: 2, imageUrl: '/src/assets/images/product_birthday_cake_1797407983168.jpg' },
  { code: 'CAK-018', barcode: makeEan13('200100000318'), name: 'Cookies (600 Birr)', amharic: 'ባለ 600 ኩኪስ', categoryKey: 'Cookies & Biscuits', unit: 'pack', sellingPrice: 600, reorderLevel: 10, imageUrl: '/src/assets/images/product_butter_cookies_1797407982528.jpg' },
  { code: 'CAK-019', barcode: makeEan13('200100000319'), name: 'Sambusa (50 Birr)', amharic: 'ባለ 50 ሳንቡሳ', categoryKey: 'Fast Food & Snacks', unit: 'pcs', sellingPrice: 50, reorderLevel: 20, imageUrl: '/src/assets/images/product_crispy_samosa_1797407982579.jpg' },
  { code: 'CAK-020', barcode: makeEan13('200100000320'), name: 'Gemat / Small Pastry (10 Birr)', amharic: 'ባለ 10 ጊማት', categoryKey: 'Pastries', unit: 'pcs', sellingPrice: 10, reorderLevel: 30, imageUrl: '/src/assets/product-images/baklava.svg' },
  { code: 'CAK-021', barcode: makeEan13('200100000321'), name: 'Holiday Pastry (150 Birr)', amharic: 'ባለ 150 ፋሲካ', categoryKey: 'Pastries', unit: 'pcs', sellingPrice: 150, reorderLevel: 10, imageUrl: '/src/assets/images/product_fruit_tart_1796897332541.jpg' },
];

function seedSellableCatalog30(useTransaction = true) {
  const ownTx = useTransaction && !(_db as any).isTransaction;
  if (ownTx) db.exec('BEGIN');
  try {
    const upsertCat = db.prepare(`
      INSERT INTO categories (name, type, description) VALUES (?, 'Finished Good', ?)
      ON CONFLICT(name) DO UPDATE SET type = 'Finished Good', description = excluded.description
    `);
    for (const c of SELLABLE_CATEGORIES_6) {
      upsertCat.run(c.name, c.description);
    }

    // Remove legacy empty Finished Goods placeholder category if unused
    const legacyEmpty = db.prepare("SELECT id FROM categories WHERE name = 'Finished Goods & Pastries'").get() as { id: number } | undefined;
    if (legacyEmpty) {
      const usedCount = (db.prepare('SELECT COUNT(*) as c FROM products WHERE category_id = ?').get(legacyEmpty.id) as { c: number }).c;
      if (usedCount === 0) {
        db.prepare('DELETE FROM categories WHERE id = ?').run(legacyEmpty.id);
      }
    }

    const catMap = new Map<string, number>();
    const cats = db.prepare('SELECT id, name FROM categories').all() as { id: number; name: string }[];
    for (const c of cats) catMap.set(c.name, c.id);

    const retailWarehouses = db.prepare("SELECT id, branch_id FROM warehouses WHERE type LIKE '%Retail%' ORDER BY id ASC").all() as { id: number; branch_id: number }[];
    const fallbackWh = db.prepare('SELECT id, branch_id FROM warehouses ORDER BY id ASC LIMIT 1').get() as { id: number; branch_id: number } | undefined;
    const whTargets = retailWarehouses.length > 0 ? retailWarehouses : (fallbackWh ? [fallbackWh] : []);

    const findProd = db.prepare('SELECT id, image_url FROM products WHERE code = ? OR name = ? LIMIT 1');
    const insProd = db.prepare(`
      INSERT INTO products (code, barcode, barcode_format, name, category_id, product_type, unit, cost_price, selling_price, tax_rate, reorder_level, is_weight_based, track_expiry, image_url, is_active)
      VALUES (?, ?, 'EAN13', ?, ?, 'Finished Good', ?, ?, ?, 15, ?, 0, 1, ?, 1)
    `);
    const updProd = db.prepare(`
      UPDATE products
      SET category_id = ?, product_type = 'Finished Good', unit = ?, cost_price = ?, selling_price = ?, reorder_level = ?, barcode_format = 'EAN13', image_url = COALESCE(image_url, ?), is_active = 1
      WHERE id = ?
    `);
    const chkBarcode = db.prepare('SELECT id FROM barcodes WHERE barcode_value = ?');
    const insBarcode = db.prepare('INSERT INTO barcodes (product_id, barcode_value, format, batch_number, expiry_date) VALUES (?, ?, ?, ?, ?)');
    const chkImg = db.prepare('SELECT id FROM product_images WHERE product_id = ? LIMIT 1');
    const insImg = db.prepare('INSERT INTO product_images (product_id, image_url, caption, is_primary) VALUES (?, ?, ?, 1)');
    const chkInv = db.prepare('SELECT id FROM inventory WHERE warehouse_id = ? AND product_id = ? LIMIT 1');
    const insInv = db.prepare('INSERT INTO inventory (warehouse_id, product_id, batch_number, expiry_date, qty_on_hand, unit_cost) VALUES (?, ?, ?, ?, ?, ?)');

    const expDate = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);

    for (const item of SELLABLE_PRODUCTS_30) {
      const catId = catMap.get(item.categoryKey) || cats[0]?.id || 1;
      const existing = findProd.get(item.code, item.name) as { id: number; image_url: string | null } | undefined;
      let prodId: number;
      if (existing) {
        prodId = existing.id;
        updProd.run(catId, item.unit, item.costPrice, item.sellingPrice, item.reorderLevel, item.imageUrl, prodId);
      } else {
        const res = insProd.run(
          item.code,
          item.barcode,
          item.name,
          catId,
          item.unit,
          item.costPrice,
          item.sellingPrice,
          item.reorderLevel,
          item.imageUrl
        );
        prodId = Number(res.lastInsertRowid);
      }

      if (!chkBarcode.get(item.barcode)) {
        insBarcode.run(prodId, item.barcode, 'EAN13', 'FRESH-2026', expDate);
      }
      if (!chkImg.get(prodId)) {
        insImg.run(prodId, item.imageUrl, `${item.name} (${item.amharic})`, );
      }
      whTargets.forEach((wh, idx) => {
        if (!chkInv.get(wh.id, prodId)) {
          const qty = idx === 0 ? item.initialQty : Math.max(4, Math.round(item.initialQty * 0.65));
          insInv.run(wh.id, prodId, `${item.code}-BR${wh.branch_id}`, expDate, qty, item.costPrice);
        }
      });
    }

    db.prepare("INSERT INTO system_settings (key, value) VALUES ('sellable_catalog_v1_30', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run();
    if (ownTx) db.exec('COMMIT');
  } catch (err) {
    if (ownTx) db.exec('ROLLBACK');
    throw err;
  }
}

export const MASTER_EMPLOYEES_77: Array<{
  deptCode: 'DEPT-INJ' | 'DEPT-BFM';
  fullName: string;
  fullNameAm: string;
  position: string;
  positionAm: string;
  salary: number;
}> = [
  // Department 1: Injera Production Department (34 employees)
  { deptCode: 'DEPT-INJ', fullName: 'Dese Goshu', fullNameAm: 'ደሴ ጎሹ', position: 'General Manager', positionAm: 'ሥራ አስኪያጅ', salary: 20000 },
  { deptCode: 'DEPT-INJ', fullName: 'Desta Tareqegn', fullNameAm: 'ደስታው ታረቀኝ', position: 'Supervisor', positionAm: 'ተቆጣጣሪ', salary: 15000 },
  { deptCode: 'DEPT-INJ', fullName: 'Zemach Workneh', fullNameAm: 'ዘማች ወርቅነህ', position: 'Injera Cutter', positionAm: 'እንጨጥ ፈላጭ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Job Gatbel', fullNameAm: 'ጆብ ጋትቤል', position: 'Injera Cutter', positionAm: 'እንጨጥ ፈላጭ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Tesfaye Ensene', fullNameAm: 'ተስፋዬ እንሰኔ', position: 'Injera Counter', positionAm: 'እንጀራ ቆጣሪ', salary: 7000 },
  { deptCode: 'DEPT-INJ', fullName: 'Melese Bekele', fullNameAm: 'መለሰ በቀለ', position: 'Multipurpose Worker', positionAm: 'ሁለገብ', salary: 8000 },
  { deptCode: 'DEPT-INJ', fullName: 'Birhanu Dejene', fullNameAm: 'ብርሃኑ ደጀኔ', position: 'Multipurpose Worker', positionAm: 'ሁለገብ', salary: 6500 },
  { deptCode: 'DEPT-INJ', fullName: 'Ukud Gatbel', fullNameAm: 'ኡኩድ ጋትቤል', position: 'Messenger', positionAm: 'ተላላኪ', salary: 3500 },
  { deptCode: 'DEPT-INJ', fullName: 'Semegn Tsegaye', fullNameAm: 'ስመኝ ፀጋዬ', position: 'Buko Abuki', positionAm: 'ቡኮ አቡኪ', salary: 6000 },
  { deptCode: 'DEPT-INJ', fullName: 'Tamirat Aynalem', fullNameAm: 'ታምራት አይናለም', position: 'Messenger', positionAm: 'ተላላኪ', salary: 3500 },
  { deptCode: 'DEPT-INJ', fullName: 'Etenesh Mengesha', fullNameAm: 'እቴነሽ መንግሻ', position: 'Buko Abuki', positionAm: 'ቡኮ አብኪ', salary: 6000 },
  { deptCode: 'DEPT-INJ', fullName: 'Afiza Suleiman', fullNameAm: 'አፊዛ ሱሊማን', position: 'Absit Maker', positionAm: 'አብሲት ሰሪ', salary: 6000 },
  { deptCode: 'DEPT-INJ', fullName: 'Tiruye Assefa', fullNameAm: 'ጥሩዬ አሰፋ', position: 'Kitchen Worker', positionAm: 'ወጥ ቤት', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Zinash Semegn', fullNameAm: 'ዝናሽ ስመኝ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Tsehaye Dibaba', fullNameAm: 'ፀሐይ ዲባባ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Alemnesh Ayalew', fullNameAm: 'አለምነሽ አያሌው', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Misrak Kebede', fullNameAm: 'ምስራቅ ከበደ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Mina Ahmed', fullNameAm: 'ሚና አህመድ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Desta Birhanu', fullNameAm: 'ደስታ ብርሃኑ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'India Kemal', fullNameAm: 'ኢንዲያ ከማል', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Girmay Tiruneh', fullNameAm: 'ግርማይ ጥሩነህ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Aster Mamo', fullNameAm: 'አስቴር ማሞ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Alemitu Abera', fullNameAm: 'አለሚቱ አበራ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Mitike Getachew', fullNameAm: 'ምትኬ ጌታቸው', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Tujibi Mamo', fullNameAm: 'ቱጂቢ ማሞ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Yenenesh Birhanu', fullNameAm: 'የኔነሽ ብርሃኑ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Tesfanesh Abebe', fullNameAm: 'ተስፋነሽ አበበ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Tesmamach Abiso', fullNameAm: 'ተስማማች አቢሶ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Tagesetch Bogale', fullNameAm: 'ታገሰች ቦግአለ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7700 },
  { deptCode: 'DEPT-INJ', fullName: 'Hana Teshome', fullNameAm: 'ሃና ተሾመ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },
  { deptCode: 'DEPT-INJ', fullName: 'Haimanot Tadesse', fullNameAm: 'ሃይማኖት ታደሰ', position: 'Kitchen Worker', positionAm: 'ወጥ ቤት', salary: 6000 },
  { deptCode: 'DEPT-INJ', fullName: 'Elsa', fullNameAm: 'ኤልሳ', position: 'Absit Worker', positionAm: 'አብሲት', salary: 6000 },
  { deptCode: 'DEPT-INJ', fullName: 'Demelash Dersso', fullNameAm: 'ደመላሽ ደርሶ', position: 'Multipurpose Worker', positionAm: 'ሁለገብ', salary: 6500 },
  { deptCode: 'DEPT-INJ', fullName: 'Tsige Kitaw', fullNameAm: 'ፅጌ ቅጣው', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 7500 },

  // Department 2: Bakery and Flour Mill Department (43 employees)
  { deptCode: 'DEPT-BFM', fullName: 'Mitiku Shume', fullNameAm: 'ምትኩ ሹሜ', position: 'General Manager', positionAm: 'ሥራ አስኪያጅ', salary: 25000 },
  { deptCode: 'DEPT-BFM', fullName: 'Zemene Fentaw', fullNameAm: 'ዘመነ ፈንታው', position: 'Supervisor', positionAm: 'ተቆጣጣሪ', salary: 19000 },
  { deptCode: 'DEPT-BFM', fullName: 'Abebe Asrade', fullNameAm: 'አበበ አስራደው', position: 'Accountant', positionAm: 'ሂሳብ ሹም', salary: 20000 },
  { deptCode: 'DEPT-BFM', fullName: 'Eyerusalem Dereje', fullNameAm: 'እየሩሳሌም ደረጄ', position: 'Auditor', positionAm: 'ኦዲተር', salary: 5000 },
  { deptCode: 'DEPT-BFM', fullName: 'Samuel Tadesse', fullNameAm: 'ሳሙኤል ታደሰ', position: 'Supervisor', positionAm: 'ተቆጣጣሪ', salary: 17000 },
  { deptCode: 'DEPT-BFM', fullName: 'Rahmet Kedir', fullNameAm: 'ራህመት ከድር', position: 'Cashier', positionAm: 'ካሸር', salary: 8000 },
  { deptCode: 'DEPT-BFM', fullName: 'Rahel Wale', fullNameAm: 'ራሄል ዋለ', position: 'Salesperson', positionAm: 'ሽያጭ', salary: 8000 },
  { deptCode: 'DEPT-BFM', fullName: 'Burte Dereje', fullNameAm: 'ቡርቴ ደረጀ', position: 'Salesperson', positionAm: 'ሽያጭ', salary: 6000 },
  { deptCode: 'DEPT-BFM', fullName: 'Eyerus Dilnesa', fullNameAm: 'እየሩስ ድልነሳ', position: 'Salesperson', positionAm: 'ሽያጭ', salary: 8000 },
  { deptCode: 'DEPT-BFM', fullName: 'Zinet Ahmed', fullNameAm: 'ዚነት አህመድ', position: 'Salesperson', positionAm: 'ሽያጭ', salary: 9000 },
  { deptCode: 'DEPT-BFM', fullName: 'Emebet Tadesse', fullNameAm: 'እመቤት ታደሰ', position: 'Salesperson', positionAm: 'ሽያጭ', salary: 7000 },
  { deptCode: 'DEPT-BFM', fullName: 'Jemila Abdurahman', fullNameAm: 'ጀሚላ አብዱራሃማን', position: 'Salesperson', positionAm: 'ሽያጭ', salary: 6000 },
  { deptCode: 'DEPT-BFM', fullName: 'Hana Abiye', fullNameAm: 'ሃና አብዬ', position: 'Salesperson', positionAm: 'ሽያጭ', salary: 7000 },
  { deptCode: 'DEPT-BFM', fullName: 'Sofia Jemal', fullNameAm: 'ሶፍያ ጀማል', position: 'Salesperson', positionAm: 'ሽያጭ', salary: 6000 },
  { deptCode: 'DEPT-BFM', fullName: 'Fenet Tolera', fullNameAm: 'ፌኔት ቶሌራ', position: 'Salesperson', positionAm: 'ሽያጭ', salary: 4000 },
  { deptCode: 'DEPT-BFM', fullName: 'Obsa Mohammed', fullNameAm: 'ኦብሳ መሐመድ', position: 'Bread Baker', positionAm: 'ዳቦ ጋጋሪ', salary: 12000 },
  { deptCode: 'DEPT-BFM', fullName: 'Amare Dese', fullNameAm: 'አማረ ደሴ', position: 'Bread Baker', positionAm: 'ዳቦ ጋጋሪ', salary: 11000 },
  { deptCode: 'DEPT-BFM', fullName: 'Abdi Elias', fullNameAm: 'አብዲ ኤልያስ', position: 'Assistant Baker', positionAm: 'ረዳት ጋጋሪ', salary: 9000 },
  { deptCode: 'DEPT-BFM', fullName: 'Kelifa Geli', fullNameAm: 'ከሊፋ ገሊ', position: 'Assistant Baker', positionAm: 'ረዳት ጋጋሪ', salary: 9000 },
  { deptCode: 'DEPT-BFM', fullName: 'Kebrom Gebre-Egziabher', fullNameAm: 'ክብሮም ገ/እግዚአብሔር', position: 'Assistant Baker', positionAm: 'ረዳት ጋጋሪ', salary: 10000 },
  { deptCode: 'DEPT-BFM', fullName: 'Mohammed Hussein', fullNameAm: 'መሐመድ ሑሴን', position: 'Assistant Baker', positionAm: 'ረዳት ጋጋሪ', salary: 10000 },
  { deptCode: 'DEPT-BFM', fullName: 'Meresa Abrah', fullNameAm: 'መረሳ አብርሃ', position: 'Driver', positionAm: 'ሹፌር', salary: 16650 },
  { deptCode: 'DEPT-BFM', fullName: 'Yosef Tariku', fullNameAm: 'ዮሴፍ ታሪኩ', position: 'Driver', positionAm: 'ሹፌር', salary: 14000 },
  { deptCode: 'DEPT-BFM', fullName: 'Mohabaw Sultan', fullNameAm: 'ሞሐባው ሱልጣን', position: 'Driver', positionAm: 'ሹፌር', salary: 10000 },
  { deptCode: 'DEPT-BFM', fullName: 'Tadele Ejigu', fullNameAm: 'ታደለ እጅጉ', position: 'Driver', positionAm: 'ሹፌር', salary: 20000 },
  { deptCode: 'DEPT-BFM', fullName: 'Jemal Tamiru', fullNameAm: 'ጀማል ታምሩ', position: 'Security Guard', positionAm: 'ጥበቃ', salary: 3000 },
  { deptCode: 'DEPT-BFM', fullName: 'Elias Kocheto', fullNameAm: 'ኤልያስ ቆጭቶ', position: 'Security Guard', positionAm: 'ጥበቃ', salary: 3000 },
  { deptCode: 'DEPT-BFM', fullName: 'Mekonnen Amede', fullNameAm: 'መኮነን አመዴ', position: 'Security Guard', positionAm: 'ጥበቃ', salary: 6000 },
  { deptCode: 'DEPT-BFM', fullName: 'Kidus Lema', fullNameAm: 'ቅዱስ ለማ', position: 'Flour Mill Worker', positionAm: 'ወፍጮ ቤት', salary: 3000 },
  { deptCode: 'DEPT-BFM', fullName: 'Mulugeta Mohabaw', fullNameAm: 'ሙሉቀን ሞሓባው', position: 'Flour Mill Worker', positionAm: 'ወፍጮ ቤት', salary: 15000 },
  { deptCode: 'DEPT-BFM', fullName: 'Wendimu Tedla', fullNameAm: 'ወንድሙ ተድላ', position: 'Flour Mill Worker', positionAm: 'ወፍጮ ቤት', salary: 9000 },
  { deptCode: 'DEPT-BFM', fullName: 'Tesfaye Arkeso', fullNameAm: 'ተስፋዬ አርኬሶ', position: 'Flour Mill Worker', positionAm: 'ወፍጮ ቤት', salary: 6000 },
  { deptCode: 'DEPT-BFM', fullName: 'Solomon Abdisa', fullNameAm: 'ሰለሞን አብዲሳ', position: 'Flour Mill Worker', positionAm: 'ወፍጮ ቤት', salary: 20000 },
  { deptCode: 'DEPT-BFM', fullName: 'Mekdes Tefera', fullNameAm: 'መቅደስ ተፈራ', position: 'Cake Maker', positionAm: 'ኬክ ሰሪ', salary: 20000 },
  { deptCode: 'DEPT-BFM', fullName: 'Kibrte Adimitew', fullNameAm: 'ክብርቴ አድምጠው', position: 'Cake Assistant', positionAm: 'ኬክ ረዳት', salary: 7000 },
  { deptCode: 'DEPT-BFM', fullName: 'Awel Qasim', fullNameAm: 'አወል ቃሲም', position: 'Biscuit Maker', positionAm: 'ብስኩት ሰሪ', salary: 7000 },
  { deptCode: 'DEPT-BFM', fullName: 'Ismael Kemal', fullNameAm: 'አስማኤል ከማል', position: 'Multipurpose Worker', positionAm: 'ሁለገብ', salary: 8000 },
  { deptCode: 'DEPT-BFM', fullName: 'Abezash Wendimu', fullNameAm: 'አበዛሽ ወንድሙ', position: 'Injera Baker', positionAm: 'እንጀራ ጋጋሪ', salary: 10000 },
  { deptCode: 'DEPT-BFM', fullName: 'Wudnesh Solomon', fullNameAm: 'ውድነሽ ሰለሞን', position: 'Cleaner', positionAm: 'ጽዳት', salary: 6000 },
  { deptCode: 'DEPT-BFM', fullName: 'Alem Ambaw', fullNameAm: 'አለም አምባው', position: 'Kitchen Worker', positionAm: 'መግብ ቤት', salary: 7000 },
  { deptCode: 'DEPT-BFM', fullName: 'Merge Chala', fullNameAm: ' መርጌ ጫላ'.trim(), position: 'Cleaner', positionAm: 'ጽዳት', salary: 6000 },
  { deptCode: 'DEPT-BFM', fullName: 'Tegbaru Meseret', fullNameAm: 'ተግባሩ መሠረት', position: 'Assistant Baker', positionAm: 'ረዳት ጋጋሪ', salary: 6500 },
  { deptCode: 'DEPT-BFM', fullName: 'Birhan Belete', fullNameAm: 'ብርሃን በለጠ', position: 'Assistant Accountant', positionAm: 'ረዳት ሂሳብ ሰራተኛ', salary: 7000 },
];

function computeEthTaxForSeed(taxable: number): number {
  if (taxable <= 2000) return 0;
  if (taxable <= 4000) return Math.max(0, taxable * 0.15 - 300);
  if (taxable <= 7000) return taxable * 0.2 - 500;
  if (taxable <= 10000) return taxable * 0.25 - 850;
  if (taxable <= 14000) return taxable * 0.3 - 1350;
  return taxable * 0.35 - 2050;
}

function seedMasterEmployees77(firstBranchId: number): { injDeptId: number; bfmDeptId: number; payrollNetTotal: number } {
  const insDept = db.prepare(`
    INSERT INTO departments (code, name, name_am, supervisor_name)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET name = excluded.name, name_am = excluded.name_am, supervisor_name = excluded.supervisor_name
  `);
  insDept.run('DEPT-INJ', 'Injera Production Department', 'የእንጀራ ምርት ክፍል', 'Dese Goshu');
  insDept.run('DEPT-BFM', 'Bakery and Flour Mill Department', 'የዳቦ እና የዱቄት ወፍጮ ክፍል', 'Mitiku Shume');
  const injDeptId = (db.prepare("SELECT id FROM departments WHERE code = 'DEPT-INJ'").get() as { id: number }).id;
  const bfmDeptId = (db.prepare("SELECT id FROM departments WHERE code = 'DEPT-BFM'").get() as { id: number }).id;

  const insEmp = db.prepare(`
    INSERT INTO employees (
      emp_code, id_number, full_name, full_name_am, phone, email, address, emergency_contact,
      department_id, branch_id, position, position_am, hire_date, contract_type,
      basic_salary, housing_allowance, transport_allowance, bank_name, bank_account_number,
      leave_balance, status
    ) VALUES (?, ?, ?, ?, ?, NULL, 'Gambella, Ethiopia', NULL, ?, ?, ?, ?, '2024-01-01', 'Permanent', ?, 0, 0, 'Commercial Bank of Ethiopia', ?, 18, 'Active')
  `);

  const empIdByName = new Map<string, number>();
  const empRows: { id: number; salary: number }[] = [];

  MASTER_EMPLOYEES_77.forEach((item, idx) => {
    const seq = String(idx + 1).padStart(3, '0');
    const empCode = `EMP-${seq}`;
    const idNumber = `ETH-ID-104${seq}`;
    const phoneSuffix = String(1000 + idx).padStart(4, '0');
    const phone = `+251 91 ${String(110 + (idx % 80)).padStart(3, '0')} ${phoneSuffix}`;
    const bankAcct = `1000245819${seq}`;
    const deptId = item.deptCode === 'DEPT-INJ' ? injDeptId : bfmDeptId;

    const r = insEmp.run(
      empCode, idNumber, item.fullName, item.fullNameAm, phone,
      deptId, firstBranchId, item.position, item.positionAm,
      item.salary, bankAcct
    );
    const empId = Number(r.lastInsertRowid);
    empIdByName.set(item.fullName, empId);
    empRows.push({ id: empId, salary: item.salary });
  });

  const attNames: Array<[string, string | null, string, number, number, string]> = [
    ['Dese Goshu', '07:55', 'Present', 0, 0, 'Injera Morning Shift'],
    ['Desta Tareqegn', '06:00', 'Present', 0, 0, 'Injera Morning Shift'],
    ['Mitiku Shume', '07:50', 'Present', 0, 0, 'Management Shift'],
    ['Zemene Fentaw', '06:15', 'Present', 0, 0, 'Bakery Supervisor Shift'],
    ['Abebe Asrade', '08:02', 'Present', 0, 0, 'Accounting Office Shift'],
    ['Rahmet Kedir', '06:30', 'Present', 0, 0, 'Morning Counter Shift'],
    ['Obsa Mohammed', '04:30', 'Present', 0, 1.5, 'Early Bake Shift'],
    ['Mekdes Tefera', '06:10', 'Present', 0, 0, 'Cake Station Shift'],
  ];
  const insAtt = db.prepare('INSERT INTO attendance (employee_id, work_date, clock_in, clock_out, status, late_minutes, overtime_hours, shift_name) VALUES (?, ?, ?, NULL, ?, ?, ?, ?)');
  for (const [name, clockIn, status, late, ot, shift] of attNames) {
    const eid = empIdByName.get(name);
    if (eid) insAtt.run(eid, '2026-12-10', clockIn, status, late, ot, shift);
  }

  const rahmetId = empIdByName.get('Rahmet Kedir') || empRows[0].id;
  const obsaId = empIdByName.get('Obsa Mohammed') || empRows[0].id;
  const destaId = empIdByName.get('Desta Tareqegn') || empRows[0].id;
  const mekdesId = empIdByName.get('Mekdes Tefera') || empRows[0].id;

  db.prepare('INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, days_count, reason, status) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    obsaId, 'Annual Leave', '2026-12-10', '2026-12-11', 2, 'Family commitment', 'Approved'
  );
  db.prepare('INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, days_count, reason, status) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    rahmetId, 'Annual Leave', '2026-12-18', '2026-12-20', 3, 'Holiday travel request', 'Pending'
  );

  db.prepare('INSERT INTO hr_records (employee_id, record_type, title, record_date, score_or_outcome, notes) VALUES (?, ?, ?, ?, ?, ?)').run(
    mekdesId, 'Performance Appraisal', 'Q4 Patisserie & Cake Quality Review', '2026-11-28', '4.9 / 5.0', 'Consistent celebration cake finishing and zero wastage'
  );
  db.prepare('INSERT INTO hr_records (employee_id, record_type, title, record_date, score_or_outcome, notes) VALUES (?, ?, ?, ?, ?, ?)').run(
    destaId, 'Food Safety Training', 'Injera Production Hygiene & Shift Coordination', '2026-11-15', 'Certified', 'Completed teff fermentation and kitchen sanitation standards'
  );

  const runRes = db.prepare(`
    INSERT INTO payroll_runs (payroll_no, period_month, branch_id, total_gross, total_deductions, total_net, status, created_by, approved_by)
    VALUES ('PAY-2026-11', '2026-11', NULL, 0, 0, 0, 'Approved', 7, 1)
  `).run();
  const payrollId = Number(runRes.lastInsertRowid);
  const insItem = db.prepare(`
    INSERT INTO payroll_items (payroll_id, employee_id, basic_salary, allowances, overtime_pay, bonuses, tax_deduction, pension_deduction, advances, net_salary)
    VALUES (?, ?, ?, 0, 0, 0, ?, ?, 0, ?)
  `);
  let totalGross = 0;
  let totalDed = 0;
  let totalNet = 0;
  for (const er of empRows) {
    const gross = er.salary;
    const tax = Number(computeEthTaxForSeed(gross).toFixed(2));
    const pension = Number((gross * 0.07).toFixed(2));
    const net = Number((gross - tax - pension).toFixed(2));
    totalGross += gross;
    totalDed += tax + pension;
    totalNet += net;
    insItem.run(payrollId, er.id, gross, tax, pension, net);
  }
  const roundedNet = Number(totalNet.toFixed(2));
  db.prepare('UPDATE payroll_runs SET total_gross = ?, total_deductions = ?, total_net = ? WHERE id = ?').run(
    Number(totalGross.toFixed(2)),
    Number(totalDed.toFixed(2)),
    roundedNet,
    payrollId
  );

  return { injDeptId, bfmDeptId, payrollNetTotal: roundedNet };
}

function replaceEmployeeListWith77(useTransaction = true) {
  const ownTx = useTransaction && !(_db as any).isTransaction;
  if (ownTx) db.exec('BEGIN');
  try {
    db.exec(`
      UPDATE users SET department_id = NULL;
      DELETE FROM hr_records;
      DELETE FROM payroll_items;
      DELETE FROM payroll_runs;
      DELETE FROM leave_requests;
      DELETE FROM attendance;
      DELETE FROM employees;
      DELETE FROM departments;
    `);

    const firstBranchId = (db.prepare('SELECT id FROM branches ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id || 1;
    const { bfmDeptId, payrollNetTotal } = seedMasterEmployees77(firstBranchId);

    db.prepare('UPDATE users SET department_id = ?').run(bfmDeptId);
    db.prepare("UPDATE permanent_expenses SET default_amount = ? WHERE category = 'Payroll'").run(payrollNetTotal);
    db.prepare("DELETE FROM notifications WHERE module = 'Leave Management'").run();
    db.prepare(`INSERT INTO notifications (title, message, severity, module) VALUES
      ('Pending Leave Request', 'Rahmet Kedir requested 3 days Annual Leave starting 2026-12-18.', 'Info', 'Leave Management')
    `).run();

    db.prepare("INSERT INTO system_settings (key, value) VALUES ('employee_payroll_v2_77', '1') ON CONFLICT(key) DO UPDATE SET value = '1'").run();
    if (ownTx) db.exec('COMMIT');
  } catch (err) {
    if (ownTx) db.exec('ROLLBACK');
    throw err;
  }
}

function seedInitialData() {
  db.exec('BEGIN');
  try {
    // 1. Branches
    db.prepare(`INSERT INTO branches (code, name, address, phone, manager_name, is_main) VALUES
      ('FBP-GOND', 'FBP Gonder Sefer', 'Gonder Sefer, Gambella', '+251 47 551 4210', 'Dawit Bekele', 1),
      ('FBP-GILO', 'FBP Gilo Adebabay', 'Gilo Adebabay, Gambella', '+251 47 551 1904', 'Tigist Hailu', 0),
      ('BR-GAMB', 'Gambella', 'Main Road, Gambella', '+251 47 551 8831', 'Yohannes Tadesse', 0)
    `).run();

    // 2. Warehouses
    db.prepare(`INSERT INTO warehouses (branch_id, code, name, type) VALUES
      (1, 'WH-BOLE-MAIN', 'FBP Gonder Sefer Central Finished & Retail Store', 'Retail & Finished'),
      (1, 'WH-BOLE-RAW', 'FBP Gonder Sefer Cold Room & Dry Ingredients Store', 'Raw Materials'),
      (2, 'WH-KAZ-MAIN', 'FBP Gilo Adebabay Boutique Store', 'Retail & Finished'),
      (3, 'WH-SAR-MAIN', 'Gambella Bakehouse Store', 'Retail & Finished')
    `).run();

    // 3. Departments (Injera Production & Bakery and Flour Mill)
    const rInjDept = db.prepare(`INSERT INTO departments (code, name, name_am, supervisor_name) VALUES (?, ?, ?, ?)`).run(
      'DEPT-INJ', 'Injera Production Department', 'የእንጀራ ምርት ክፍል', 'Dese Goshu'
    );
    const rBfmDept = db.prepare(`INSERT INTO departments (code, name, name_am, supervisor_name) VALUES (?, ?, ?, ?)`).run(
      'DEPT-BFM', 'Bakery and Flour Mill Department', 'የዳቦ እና የዱቄት ወፍጮ ክፍል', 'Mitiku Shume'
    );
    const injDeptId = Number(rInjDept.lastInsertRowid);
    const bfmDeptId = Number(rBfmDept.lastInsertRowid);

    // 4. Roles (All 11 required roles)
    const rolesData = [
      ['owner', 'Owner / Super Admin', 'Full business ownership access, financial approvals, payroll, system settings, and audit logs', 1],
      ['general_manager', 'General Manager', 'Manage daily operations, approve purchases, monitor sales, production, and department managers', 1],
      ['pos_cashier', 'POS / Cashier', 'Access POS terminal, scan barcodes, process sales, print receipts, authorized returns, view own shift', 1],
      ['inventory_manager', 'Inventory Manager', 'Receive/issue/transfer stock, conduct stock counts, generate barcodes, monitor expiry dates', 1],
      ['purchasing_officer', 'Purchasing Officer', 'Manage suppliers, purchase orders, goods received notes, supplier invoices, and purchase reports', 1],
      ['production_manager', 'Production Manager', 'Manage recipes, production planning, batch production orders, ingredient consumption, and wastage', 1],
      ['hr_manager', 'HR Manager', 'Employee records, attendance, leave approvals, payroll generation, and performance records', 1],
      ['accountant', 'Accountant', 'Chart of accounts, AP/AR, expenses, cash & bank, journal entries, and financial statements', 1],
      ['supervisor', 'Department Supervisor', 'Monitor assigned department operations, staff attendance, and submit approval requests', 1],
      ['it_admin', 'IT Administrator', 'Technical system administration, user accounts, roles, database backups, error & audit logs (separated from financial approvals)', 1],
      ['expense_payroll_officer', 'Expense & Payroll Officer', 'Permanent expenses (staff meal, fuel, utilities, firewood, charcoal, rent), disbursements, and payroll operations', 1],
      ['developer', 'Developer / Super Admin', 'Full developer, engineering, system configuration, IT administration, database backups, and all ERP module permissions', 1]
    ];
    const insertRole = db.prepare('INSERT INTO roles (slug, name, description, is_system) VALUES (?, ?, ?, ?)');
    for (const r of rolesData) insertRole.run(...r);

    // Granular Permissions per role
    const allModules = [
      'dashboard', 'pos', 'sales', 'products', 'categories', 'product_images', 'barcodes',
      'inventory', 'warehouses', 'stock_receiving', 'stock_issuing', 'stock_transfers', 'stock_adjustments',
      'purchasing', 'suppliers', 'production', 'recipes', 'production_planning', 'customers',
      'hr', 'employees', 'attendance', 'leave', 'payroll', 'accounting', 'expenses',
      'financial_reports', 'business_reports', 'branches', 'users', 'roles',
      'notifications', 'settings', 'it_admin', 'backup_restore', 'audit_logs'
    ];

    const roleMap: Record<string, string[]> = {
      owner: allModules,
      general_manager: allModules.filter(m => !['it_admin', 'backup_restore', 'roles'].includes(m)),
      pos_cashier: ['pos', 'sales', 'customers', 'notifications'],
      inventory_manager: ['dashboard', 'products', 'categories', 'product_images', 'barcodes', 'inventory', 'warehouses', 'stock_receiving', 'stock_issuing', 'stock_transfers', 'stock_adjustments', 'notifications', 'business_reports'],
      purchasing_officer: ['dashboard', 'purchasing', 'suppliers', 'stock_receiving', 'inventory', 'products', 'barcodes', 'notifications', 'business_reports'],
      production_manager: ['dashboard', 'production', 'recipes', 'production_planning', 'inventory', 'stock_issuing', 'products', 'notifications', 'business_reports'],
      hr_manager: ['dashboard', 'hr', 'employees', 'attendance', 'leave', 'payroll', 'notifications', 'business_reports'],
      accountant: ['dashboard', 'accounting', 'expenses', 'financial_reports', 'business_reports', 'sales', 'purchasing', 'suppliers', 'customers', 'payroll', 'notifications'],
      supervisor: ['dashboard', 'production', 'production_planning', 'attendance', 'leave', 'inventory', 'stock_issuing', 'notifications'],
      // IT Admin: technical access WITHOUT financial/payroll approval authority
      it_admin: ['dashboard', 'users', 'roles', 'branches', 'settings', 'it_admin', 'backup_restore', 'audit_logs', 'notifications', 'barcodes', 'products', 'product_images'],
      expense_payroll_officer: ['dashboard', 'expenses', 'payroll', 'employees', 'attendance', 'accounting', 'financial_reports', 'business_reports', 'production', 'notifications'],
      developer: allModules
    };

    const insertPerm = db.prepare(`INSERT INTO role_permissions (role_id, module, can_view, can_create, can_edit, can_approve, can_delete, can_export) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const roleRows = db.prepare('SELECT id, slug FROM roles').all() as { id: number; slug: string }[];
    for (const rr of roleRows) {
      const allowed = roleMap[rr.slug] || [];
      for (const mod of allowed) {
        const isItRestricted = rr.slug === 'it_admin' && ['accounting', 'payroll', 'expenses', 'purchasing'].includes(mod);
        const canApprove = isItRestricted ? 0 : (['owner', 'developer', 'general_manager', 'hr_manager', 'accountant', 'inventory_manager', 'production_manager', 'it_admin'].includes(rr.slug) || (rr.slug === 'expense_payroll_officer' && mod === 'expenses')) ? 1 : 0;
        const canDelete = ['owner', 'developer', 'it_admin', 'general_manager'].includes(rr.slug) ? 1 : 0;
        insertPerm.run(rr.id, mod, 1, 1, 1, canApprove, canDelete, 1);
      }
    }

    // 5. Users (with scrypt-hashed demo passwords; demo quick-login works smoothly)
    const demoPassHash = hashPassword('Fikir@2026');
    const usersData = [
      ['owner', 'Sisay Dejene (Owner)', 'sisay@fikirbakery.et', demoPassHash, 1, 1, bfmDeptId],
      ['gm', 'Dawit Bekele (GM)', 'dawit@fikirbakery.et', demoPassHash, 2, 1, bfmDeptId],
      ['cashier1', 'Sara Kebede (Cashier)', 'sara@fikirbakery.et', demoPassHash, 3, 1, bfmDeptId],
      ['inventory', 'Solomon Tadesse (Inventory)', 'solomon@fikirbakery.et', demoPassHash, 4, 1, bfmDeptId],
      ['purchasing', 'Abebe Tsegaye (Purchasing)', 'abebe@fikirbakery.et', demoPassHash, 5, 1, bfmDeptId],
      ['production', 'Samuel Girma (Head Baker)', 'samuel@fikirbakery.et', demoPassHash, 6, 1, injDeptId],
      ['hr', 'Rahel Mekonnen (HR)', 'rahel@fikirbakery.et', demoPassHash, 7, 1, bfmDeptId],
      ['accountant', 'Hanna Solomon (Accountant)', 'hanna@fikirbakery.et', demoPassHash, 8, 1, bfmDeptId],
      ['supervisor', 'Mekdes Tesfaye (Pastry Sup.)', 'mekdes@fikirbakery.et', demoPassHash, 9, 2, bfmDeptId],
      ['itadmin', 'Bereket Desta (IT Admin)', 'bereket@fikirbakery.et', demoPassHash, 10, 1, bfmDeptId],
      ['expenses', 'Birtukan Tadesse (Expense & Payroll)', 'birtukan@fikirbakery.et', demoPassHash, 11, 1, bfmDeptId],
      ['developer', 'Developer (burage335)', 'burage335@gmail.com', demoPassHash, 12, 1, bfmDeptId]
    ];
    const insertUser = db.prepare('INSERT INTO users (username, full_name, email, password_hash, role_id, branch_id, department_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const u of usersData) insertUser.run(...u);

    // 6 & 7 & 8 & 10. Categories, 39-Item Master Catalog, 30 Sellable Bakery Products, Inventory, Kitchen Consumption & Purchase Orders
    seedMasterCatalog39(2, 1);
    seedSellableCatalog30(false);

    // 9. Suppliers
    db.prepare(`INSERT INTO suppliers (code, name, contact_person, phone, email, address, tin_number, payment_terms, balance, rating) VALUES
      ('SUP-001', 'Kality Premium Flour Mills S.C.', 'Getachew Lemma', '+251 11 439 1122', 'sales@kalitymills.et', 'Akaki Kality, Addis Ababa', '0004829104', 'Net 30', 64500, 4.9),
      ('SUP-002', 'Sebeta Agro Dairy & Butter PLC', 'Birtukan Worku', '+251 11 338 4501', 'orders@sebetadairy.et', 'Sebeta, Oromia', '0019283746', 'Net 15', 38200, 4.7),
      ('SUP-003', 'Abyssinia Patisserie Imports', 'Daniel Berhane', '+251 91 124 9088', 'import@abyssiniapatisserie.com', 'Bole Medhanialem, Addis Ababa', '0038471920', 'Net 30', 92000, 4.8),
      ('SUP-004', 'Addis Eco Packaging Solutions', 'Selamawit Tesfaye', '+251 91 208 4419', 'hello@addispack.et', 'Gerji Industrial Zone', '0055918273', 'Cash on Delivery', 0, 4.6)
    `).run();

    db.prepare(`INSERT INTO supplier_invoices (invoice_no, supplier_id, grn_id, invoice_date, due_date, total_amount, paid_amount, status) VALUES
      ('SINV-4410', 1, NULL, '2026-12-07', '2027-01-06', 64500, 0, 'Unpaid'),
      ('SINV-4411', 2, NULL, '2026-12-01', '2026-12-16', 38200, 0, 'Unpaid'),
      ('SINV-4412', 3, NULL, '2026-11-28', '2026-12-28', 92000, 0, 'Unpaid')
    `).run();

    // 13. Customers
    db.prepare(`INSERT INTO customers (code, name, customer_type, phone, email, address, credit_limit, balance, loyalty_points) VALUES
      ('CUST-000', 'Walk-in Retail Guest', 'Retail', '+251 11 000 0000', NULL, 'Gambella', 0, 0, 0),
      ('CUST-001', 'Skylight Executive Lounge', 'Corporate', '+251 11 681 8181', 'procurement@skylightlounge.et', 'Gambella Main Rd', 150000, 42500, 1480),
      ('CUST-002', 'Tomoca Coffee Roasters', 'Corporate', '+251 11 662 3910', 'orders@tomoca.et', 'Gonder Sefer', 80000, 18900, 820),
      ('CUST-003', 'Selamawit Girma', 'VIP Retail', '+251 91 145 7722', 'selam.girma@gmail.com', 'Gilo Adebabay', 15000, 0, 540),
      ('CUST-004', 'Kuriftu Resort & Spa', 'Corporate', '+251 11 433 8800', 'fnb@kuriftu.et', 'Regional Corporate Client', 200000, 29400, 2150)
    `).run();

    // 14. Active POS Shift + Historical & Today's POS Transactions (for rich 14-day charts!)
    db.prepare(`INSERT INTO pos_shifts (shift_no, branch_id, cashier_id, opened_at, opening_cash, expected_cash, status, notes) VALUES
      ('FBP-GONDER-1210', 1, 3, '2026-12-10 06:30:00', 5000, 14250, 'Open', 'Morning flagship shift')
    `).run();

    const insertTx = db.prepare(`INSERT INTO pos_transactions (receipt_no, branch_id, warehouse_id, shift_id, cashier_id, customer_id, subtotal, discount_amount, tax_amount, total_amount, payment_method, payment_details, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Completed', ?)`);

    const historicalSales = [
      ['RCP-261127-01', 1, 1, null, 3, 1, 18500, 0, 2400, 20900, 'Cash', '2026-11-27 11:20:00'],
      ['RCP-261128-01', 2, 3, null, 9, 2, 22400, 0, 2900, 25300, 'Card', '2026-11-28 14:15:00'],
      ['RCP-261129-01', 1, 1, null, 3, 4, 31200, 500, 4100, 34800, 'Bank Transfer', '2026-11-29 10:05:00'],
      ['RCP-261130-01', 3, 4, null, 3, 1, 19800, 0, 2550, 22350, 'Mobile (Telebirr)', '2026-11-30 16:40:00'],
      ['RCP-261201-01', 1, 1, null, 3, 2, 26400, 0, 3420, 29820, 'Card', '2026-12-01 09:30:00'],
      ['RCP-261202-01', 2, 3, null, 9, 1, 24100, 0, 3120, 27220, 'Cash', '2026-12-02 15:10:00'],
      ['RCP-261203-01', 1, 1, null, 3, 4, 38900, 1000, 4950, 42850, 'Bank Transfer', '2026-12-03 12:00:00'],
      ['RCP-261204-01', 1, 1, null, 3, 3, 28500, 0, 3700, 32200, 'Mobile (Telebirr)', '2026-12-04 17:20:00'],
      ['RCP-261205-01', 2, 3, null, 9, 1, 33600, 0, 4350, 37950, 'Cash', '2026-12-05 13:45:00'],
      ['RCP-261206-01', 1, 1, null, 3, 2, 44200, 0, 5740, 49940, 'Split', '2026-12-06 11:10:00'],
      ['RCP-261207-01', 3, 4, null, 3, 1, 35800, 0, 4650, 40450, 'Card', '2026-12-07 16:00:00'],
      ['RCP-261208-01', 1, 1, null, 3, 2, 41200, 500, 5300, 46000, 'Bank Transfer', '2026-12-08 10:25:00'],
      ['RCP-261209-01', 1, 1, null, 3, 4, 48600, 0, 6310, 54910, 'Mobile (Telebirr)', '2026-12-09 15:50:00'],
      ['RCP-261210-01', 1, 1, 1, 3, 3, 3950, 0, 549, 4499, 'Cash', '2026-12-10 08:12:00'],
      ['RCP-261210-02', 1, 1, 1, 3, 2, 12400, 0, 1650, 14050, 'Mobile (Telebirr)', '2026-12-10 09:40:00'],
      ['RCP-261210-03', 1, 1, 1, 3, 1, 4751, 0, 0, 4751, 'Cash', '2026-12-10 10:15:00'],
      ['RCP-261210-04', 2, 3, null, 9, 1, 6820, 0, 890, 7710, 'Card', '2026-12-10 10:35:00']
    ];

    for (const s of historicalSales) {
      insertTx.run(s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7], s[8], s[9], s[10], JSON.stringify({ method: s[10] }), s[11]);
    }

    // 15. Chart of Accounts (ETB)
    const accountsData = [
      ['1000', 'Cash on Hand (Flagship & Branches)', 'Asset', 'Debit', 184500],
      ['1010', 'Commercial Bank of Ethiopia (CBE)', 'Asset', 'Debit', 1420000],
      ['1020', 'Dashen Bank Operational Account', 'Asset', 'Debit', 685000],
      ['1030', 'Telebirr Merchant Wallet', 'Asset', 'Debit', 214000],
      ['1100', 'Accounts Receivable (Customers)', 'Asset', 'Debit', 90800],
      ['1200', 'Inventory Asset (Raw & Finished)', 'Asset', 'Debit', 392400],
      ['1500', 'Bakery Ovens & Kitchen Equipment', 'Asset', 'Debit', 2450000],
      ['2000', 'Accounts Payable (Suppliers)', 'Liability', 'Credit', 194700],
      ['2100', 'Ethiopian VAT Payable (15%)', 'Liability', 'Credit', 68400],
      ['2200', 'Salaries & Payroll Payable', 'Liability', 'Credit', 145000],
      ['3000', 'Owner Capital & Retained Earnings', 'Equity', 'Credit', 4780000],
      ['4000', 'Bakery & Patisserie Sales Revenue', 'Revenue', 'Credit', 527780],
      ['4100', 'Sales Returns & Allowances', 'Revenue', 'Debit', 0],
      ['5000', 'Cost of Goods Sold (COGS)', 'Expense', 'Debit', 198400],
      ['5100', 'Production Wastage & Spoilage', 'Expense', 'Debit', 6800],
      ['5200', 'Daily Kitchen Consumption Expense', 'Expense', 'Debit', 0],
      ['6000', 'Salaries & Wages Expense', 'Expense', 'Debit', 148000],
      ['6100', 'Shop Rent & Utilities Expense', 'Expense', 'Debit', 78000],
      ['6200', 'Oven Power, Gas & Maintenance', 'Expense', 'Debit', 24500],
      ['6210', 'Fuel, Firewood & Charcoal Expense', 'Expense', 'Debit', 0],
      ['6300', 'Packaging & Marketing Expense', 'Expense', 'Debit', 14200],
      ['6310', 'Staff Meal & Welfare Expense', 'Expense', 'Debit', 0]
    ];
    const insertAcc = db.prepare('INSERT INTO accounts (code, name, account_type, normal_balance, balance) VALUES (?, ?, ?, ?, ?)');
    for (const a of accountsData) insertAcc.run(...a);

    // Seed initial balanced Journal Entries matching our balances
    db.prepare(`INSERT INTO journal_entries (ref_no, entry_date, description, source_module, source_id, branch_id, created_by) VALUES
      ('JE-2026-001', '2026-12-01', 'Opening Capital & Bank Balances', 'Accounting', 'INIT', 1, 8),
      ('JE-2026-002', '2026-12-09', 'Monthly Bakery & Patisserie Sales Summary', 'POS', 'BATCH-DEC', 1, 8),
      ('JE-2026-003', '2026-12-08', 'December Shop Rent & Oven Utilities', 'Expenses', 'EXP-DEC', 1, 8)
    `).run();

    db.prepare(`INSERT INTO journal_lines (journal_id, account_id, debit, credit, memo) VALUES
      (1, 2, 1420000, 0, 'CBE Main Balance'),
      (1, 3, 685000, 0, 'Dashen Bank Balance'),
      (1, 1, 184500, 0, 'Branch Cash Floats'),
      (1, 7, 2450000, 0, 'Deck Ovens & Mixers'),
      (1, 6, 392400, 0, 'Opening Inventory'),
      (1, 11, 0, 5131900, 'Owner Capital'),
      (2, 4, 214000, 0, 'Telebirr Settlements'),
      (2, 5, 90800, 0, 'Corporate Credit Sales'),
      (2, 1, 222980, 0, 'Cash & Card Drawer Deposits'),
      (2, 12, 0, 459380, 'Net Pastry & Bread Sales'),
      (2, 9, 0, 68400, 'Ethiopian 15% VAT Collected'),
      (3, 17, 78000, 0, 'Bole & Kazanchis Rent'),
      (3, 18, 24500, 0, '3-Phase Oven Electricity & LPG'),
      (3, 2, 0, 102500, 'Bank Transfer Settlement')
    `).run();

    // 16. Expenses
    db.prepare(`INSERT INTO expenses (expense_no, branch_id, category, description, amount, payment_account_code, expense_date, status, created_by, approved_by) VALUES
      ('EXP-2026-201', 1, 'Rent & Lease', 'Bole Flagship Store Monthly Lease', 52000, '1010', '2026-12-01', 'Approved', 8, 1),
      ('EXP-2026-202', 2, 'Rent & Lease', 'Kazanchis Boutique Monthly Lease', 26000, '1010', '2026-12-01', 'Approved', 8, 1),
      ('EXP-2026-203', 1, 'Utilities & Oven Gas', 'Commercial Deck Oven Electricity & LPG Refill', 24500, '1000', '2026-12-08', 'Approved', 8, 2),
      ('EXP-2026-204', 1, 'Equipment Maintenance', 'Spiral Dough Mixer Belt & Calibration', 8400, '1000', '2026-12-10', 'Pending', 6, NULL)
    `).run();

    // 17. Employees, Attendance, Leave, Payroll (77 bilingual employees across 2 departments)
    seedMasterEmployees77(1);

    // 18. Notifications
    db.prepare(`INSERT INTO notifications (title, message, severity, module) VALUES
      ('Low Stock Warning', 'Butter is at 30 kg (below 40 kg reorder point). PO-2026-201 is approved for receiving.', 'Warning', 'Inventory'),
      ('Expiring Ingredient Alert', 'Strawberry stock (8 kg) expires on 2026-12-20.', 'Critical', 'Inventory'),
      ('Pending Purchase Approval', 'PO-2026-202 (500 kg Flour, 41,000 ETB) awaits management approval.', 'Warning', 'Purchasing'),
      ('Pending Leave Request', 'Rahmet Kedir requested 3 days Annual Leave starting 2026-12-18.', 'Info', 'Leave Management'),
      ('Active POS Shift', 'FBP Gonder Sefer Morning Shift (FBP-GONDER-1210) is currently open.', 'Info', 'POS')
    `).run();

    // 19. System Settings
    db.prepare(`INSERT OR REPLACE INTO system_settings (key, value) VALUES
      ('company_name', 'FIKIR Bakery & Pastry'),
      ('company_tin', '0049182736'),
      ('company_phone', '+251 47 551 4210'),
      ('company_email', 'info@fikirbakery.com'),
      ('company_address', 'Gonder Sefer · Gilo Adebabay · Gambella, Ethiopia'),
      ('currency', 'ETB'),
      ('vat_rate', '15'),
      ('costing_method', 'FIFO'),
      ('session_timeout_minutes', '480'),
      ('demo_mode_enabled', '0'),
      ('receipt_footer', 'Thank you for choosing FIKIR Bakery & Pastry! Freshly baked in Gambella.'),
      ('fiscal_year', '2026/2027 (EC 2019)'),
      ('product_catalog_v2_39', '1'),
      ('sellable_catalog_v1_30', '1'),
      ('employee_payroll_v2_77', '1')
    `).run();

    // 20. Initial Audit Logs
    db.prepare(`INSERT INTO audit_logs (user_id, username, module, action, entity_type, entity_id, details) VALUES
      (1, 'owner', 'System', 'System Initialized', 'Database', 'INIT', 'FIKIR Bakery & Pastry ERP database seeded with 39-item catalog and multi-branch data'),
      (2, 'gm', 'Purchasing', 'Approved Purchase Order', 'PurchaseOrder', 'PO-2026-201', 'Approved 28,520 ETB Butter & Sugar order for Gonder Sefer Raw Store')
    `).run();

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
