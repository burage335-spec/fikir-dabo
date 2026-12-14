import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const BACKUP_DIR = path.resolve(DATA_DIR, 'backups');
export const DB_PATH = path.resolve(DATA_DIR, 'fikir_erp.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(BACKUP_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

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
      prep_time_min INTEGER NOT NULL DEFAULT 30,
      bake_time_min INTEGER NOT NULL DEFAULT 25,
      instructions TEXT NOT NULL,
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

    CREATE TABLE IF NOT EXISTS employees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      emp_code TEXT NOT NULL UNIQUE,
      id_number TEXT,
      full_name TEXT NOT NULL,
      phone TEXT NOT NULL,
      email TEXT,
      address TEXT,
      emergency_contact TEXT,
      department_id INTEGER NOT NULL REFERENCES departments(id),
      branch_id INTEGER NOT NULL REFERENCES branches(id),
      position TEXT NOT NULL,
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
      total_deductions REAL NOT NULL DEFAULT 0,
      total_net REAL NOT NULL DEFAULT 0,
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
      allowances REAL NOT NULL DEFAULT 0,
      overtime_pay REAL NOT NULL DEFAULT 0,
      bonuses REAL NOT NULL DEFAULT 0,
      tax_deduction REAL NOT NULL DEFAULT 0,
      pension_deduction REAL NOT NULL DEFAULT 0,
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

    CREATE INDEX IF NOT EXISTS idx_inv_prod ON inventory(product_id);
    CREATE INDEX IF NOT EXISTS idx_inv_exp ON inventory(expiry_date);
    CREATE INDEX IF NOT EXISTS idx_pos_date ON pos_transactions(created_at);
    CREATE INDEX IF NOT EXISTS idx_je_date ON journal_entries(entry_date);
    CREATE INDEX IF NOT EXISTS idx_audit_time ON audit_logs(created_at);
  `);

  const branchCount = (db.prepare('SELECT COUNT(*) as c FROM branches').get() as { c: number }).c;
  if (branchCount === 0) {
    seedInitialData();
  } else {
    db.prepare("UPDATE branches SET code = 'BR-GOND', name = 'Gonder sefer', address = 'Gonder Sefer, Gambella' WHERE code = 'BR-BOLE' OR name = 'Bole Flagship Bakery & Atelier'").run();
    db.prepare("UPDATE branches SET code = 'BR-GILO', name = 'Gilo adebabay', address = 'Gilo Adebabay, Gambella' WHERE code = 'BR-KAZ' OR name = 'Kazanchis Pastry Boutique'").run();
    db.prepare("UPDATE branches SET code = 'BR-GAMB', name = 'Gambella', address = 'Main Road, Gambella' WHERE code = 'BR-SAR' OR name = 'Sarbet Artisan Bakehouse'").run();
    db.prepare("UPDATE warehouses SET name = 'Gonder sefer Central Finished & Retail Store' WHERE code = 'WH-BOLE-MAIN'").run();
    db.prepare("UPDATE warehouses SET name = 'Gonder sefer Cold Room & Dry Ingredients Store' WHERE code = 'WH-BOLE-RAW'").run();
    db.prepare("UPDATE warehouses SET name = 'Gilo adebabay Boutique Store' WHERE code = 'WH-KAZ-MAIN'").run();
    db.prepare("UPDATE warehouses SET name = 'Gambella Bakehouse Store' WHERE code = 'WH-SAR-MAIN'").run();
  }

  // Idempotent upgrades for existing SQLite databases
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

  const issueCount = (db.prepare('SELECT COUNT(*) as c FROM stock_issue_orders').get() as { c: number }).c;
  if (issueCount === 0) {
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

  const empCols = (db.prepare('PRAGMA table_info(employees)').all() as { name: string }[]).map((c) => c.name);
  if (!empCols.includes('photo_url')) db.exec('ALTER TABLE employees ADD COLUMN photo_url TEXT');
  if (!empCols.includes('cv_data_url')) db.exec('ALTER TABLE employees ADD COLUMN cv_data_url TEXT');
  if (!empCols.includes('cv_filename')) db.exec('ALTER TABLE employees ADD COLUMN cv_filename TEXT');
  if (!empCols.includes('id_number')) db.exec('ALTER TABLE employees ADD COLUMN id_number TEXT');
  if (!empCols.includes('bank_name')) db.exec('ALTER TABLE employees ADD COLUMN bank_name TEXT');
  if (!empCols.includes('bank_account_number')) db.exec('ALTER TABLE employees ADD COLUMN bank_account_number TEXT');

  const seedEmpBankMap: Record<string, [string, string, string]> = {
    'EMP-001': ['ETH-ID-104821', 'Commercial Bank of Ethiopia', '1000245819201'],
    'EMP-002': ['ETH-ID-104822', 'Commercial Bank of Ethiopia', '1000245819202'],
    'EMP-003': ['ETH-ID-104823', 'Commercial Bank of Ethiopia', '1000245819203'],
    'EMP-004': ['ETH-ID-104824', 'Dashen Bank', '0042819204114'],
    'EMP-005': ['ETH-ID-104825', 'Commercial Bank of Ethiopia', '1000245819205'],
    'EMP-006': ['ETH-ID-104826', 'Commercial Bank of Ethiopia', '1000245819206'],
    'EMP-007': ['ETH-ID-104827', 'Awash Bank', '0132089145207'],
    'EMP-008': ['ETH-ID-104828', 'Commercial Bank of Ethiopia', '1000245819208'],
  };
  const backfillEmpStmt = db.prepare(`
    UPDATE employees
    SET id_number = COALESCE(id_number, ?),
        bank_name = COALESCE(bank_name, ?),
        bank_account_number = COALESCE(bank_account_number, ?)
    WHERE emp_code = ? AND (id_number IS NULL OR bank_account_number IS NULL)
  `);
  for (const [code, [idNum, bank, acct]] of Object.entries(seedEmpBankMap)) {
    backfillEmpStmt.run(idNum, bank, acct, code);
  }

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
  if (kitchenCount === 0) {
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
    db.prepare(
      'INSERT INTO users (username, full_name, email, password_hash, role_id, branch_id, department_id) VALUES (?, ?, ?, ?, ?, 1, 6)'
    ).run(
      'expenses',
      'Birtukan Tadesse (Expense & Payroll)',
      'birtukan@fikirbakery.et',
      hashPassword('Fikir@2026'),
      role11.id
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
}

function seedInitialData() {
  db.exec('BEGIN');
  try {
    // 1. Branches
    db.prepare(`INSERT INTO branches (code, name, address, phone, manager_name, is_main) VALUES
      ('BR-GOND', 'Gonder sefer', 'Gonder Sefer, Gambella', '+251 47 551 4210', 'Dawit Bekele', 1),
      ('BR-GILO', 'Gilo adebabay', 'Gilo Adebabay, Gambella', '+251 47 551 1904', 'Tigist Hailu', 0),
      ('BR-GAMB', 'Gambella', 'Main Road, Gambella', '+251 47 551 8831', 'Yohannes Tadesse', 0)
    `).run();

    // 2. Warehouses
    db.prepare(`INSERT INTO warehouses (branch_id, code, name, type) VALUES
      (1, 'WH-BOLE-MAIN', 'Gonder sefer Central Finished & Retail Store', 'Retail & Finished'),
      (1, 'WH-BOLE-RAW', 'Gonder sefer Cold Room & Dry Ingredients Store', 'Raw Materials'),
      (2, 'WH-KAZ-MAIN', 'Gilo adebabay Boutique Store', 'Retail & Finished'),
      (3, 'WH-SAR-MAIN', 'Gambella Bakehouse Store', 'Retail & Finished')
    `).run();

    // 3. Departments
    db.prepare(`INSERT INTO departments (code, name, supervisor_name) VALUES
      ('DEPT-MGT', 'Executive Management', 'Fikirte Alemu'),
      ('DEPT-BAK', 'Artisan Bread Production', 'Samuel Girma'),
      ('DEPT-PAT', 'Patisserie & Celebration Cakes', 'Mekdes Tesfaye'),
      ('DEPT-POS', 'Retail & Point of Sale', 'Sara Kebede'),
      ('DEPT-PUR', 'Purchasing & Logistics', 'Abebe Tsegaye'),
      ('DEPT-FIN', 'Finance & Accounting', 'Hanna Solomon'),
      ('DEPT-HR', 'Human Resources', 'Rahel Mekonnen'),
      ('DEPT-IT', 'IT & Systems Administration', 'Bereket Desta')
    `).run();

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
      ['expense_payroll_officer', 'Expense & Payroll Officer', 'Permanent expenses (staff meal, fuel, utilities, firewood, charcoal, rent), disbursements, and payroll operations', 1]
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
      expense_payroll_officer: ['dashboard', 'expenses', 'payroll', 'employees', 'attendance', 'accounting', 'financial_reports', 'business_reports', 'production', 'notifications']
    };

    const insertPerm = db.prepare(`INSERT INTO role_permissions (role_id, module, can_view, can_create, can_edit, can_approve, can_delete, can_export) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    const roleRows = db.prepare('SELECT id, slug FROM roles').all() as { id: number; slug: string }[];
    for (const rr of roleRows) {
      const allowed = roleMap[rr.slug] || [];
      for (const mod of allowed) {
        const isItRestricted = rr.slug === 'it_admin' && ['accounting', 'payroll', 'expenses', 'purchasing'].includes(mod);
        const canApprove = isItRestricted ? 0 : (['owner', 'general_manager', 'hr_manager', 'accountant', 'inventory_manager', 'production_manager', 'it_admin'].includes(rr.slug) || (rr.slug === 'expense_payroll_officer' && mod === 'expenses')) ? 1 : 0;
        const canDelete = ['owner', 'it_admin', 'general_manager'].includes(rr.slug) ? 1 : 0;
        insertPerm.run(rr.id, mod, 1, 1, 1, canApprove, canDelete, 1);
      }
    }

    // 5. Users (with scrypt-hashed demo passwords; demo quick-login works smoothly)
    const demoPassHash = hashPassword('Fikir@2026');
    const usersData = [
      ['owner', 'Fikirte Alemu (Owner)', 'fikirte@fikirbakery.et', demoPassHash, 1, 1, 1],
      ['gm', 'Dawit Bekele (GM)', 'dawit@fikirbakery.et', demoPassHash, 2, 1, 1],
      ['cashier1', 'Sara Kebede (Cashier)', 'sara@fikirbakery.et', demoPassHash, 3, 1, 4],
      ['inventory', 'Solomon Tadesse (Inventory)', 'solomon@fikirbakery.et', demoPassHash, 4, 1, 5],
      ['purchasing', 'Abebe Tsegaye (Purchasing)', 'abebe@fikirbakery.et', demoPassHash, 5, 1, 5],
      ['production', 'Samuel Girma (Head Baker)', 'samuel@fikirbakery.et', demoPassHash, 6, 1, 2],
      ['hr', 'Rahel Mekonnen (HR)', 'rahel@fikirbakery.et', demoPassHash, 7, 1, 7],
      ['accountant', 'Hanna Solomon (Accountant)', 'hanna@fikirbakery.et', demoPassHash, 8, 1, 6],
      ['supervisor', 'Mekdes Tesfaye (Pastry Sup.)', 'mekdes@fikirbakery.et', demoPassHash, 9, 2, 3],
      ['itadmin', 'Bereket Desta (IT Admin)', 'bereket@fikirbakery.et', demoPassHash, 10, 1, 8],
      ['expenses', 'Birtukan Tadesse (Expense & Payroll)', 'birtukan@fikirbakery.et', demoPassHash, 11, 1, 6]
    ];
    const insertUser = db.prepare('INSERT INTO users (username, full_name, email, password_hash, role_id, branch_id, department_id) VALUES (?, ?, ?, ?, ?, ?, ?)');
    for (const u of usersData) insertUser.run(...u);

    // 6. Categories
    db.prepare(`INSERT INTO categories (name, type, description) VALUES
      ('Viennoiserie & Pastries', 'Finished Good', 'Laminated butter croissants, brioche, danishes, and cinnamon rolls'),
      ('Artisan Breads', 'Finished Good', 'Slow-fermented sourdough, country loaves, and baguettes'),
      ('Celebration Cakes', 'Finished Good', 'Signature entremets, chocolate ganache cakes, and custom orders'),
      ('Fine Patisserie & Tarts', 'Finished Good', 'Seasonal fruit tarts, eclairs, and plated patisserie'),
      ('Raw Baking Ingredients', 'Raw Material', 'Flour, butter, Belgian chocolate, sugar, yeast, and dairy'),
      ('Packaging & Boxes', 'Packaging', 'Gold-foil cake boxes, kraft pastry bags, ribbons, and labels'),
      ('Bakery Consumables', 'Consumables', 'Parchment sheets, piping bags, and sanitation supplies')
    `).run();

    // 7. Products (with our generated high-res food photography!)
    const productsData = [
      ['FP-CRO-01', '2001000001014', 'EAN13', 'Artisan Butter Croissant', 1, 'Finished Good', 'pcs', 48, 125, 15, 25, 0, 1, '/src/assets/images/product_croissant_1796897329804.jpg'],
      ['FP-SOU-02', '2001000001021', 'EAN13', 'Country Sourdough Boule (800g)', 2, 'Finished Good', 'loaf', 110, 290, 0, 12, 1, 1, '/src/assets/images/product_sourdough_1796897329530.jpg'],
      ['FP-CAK-03', '2001000001038', 'EAN13', 'Royal Dark Chocolate Ganache Cake', 3, 'Finished Good', 'cake', 950, 2450, 15, 4, 0, 1, '/src/assets/images/product_chocolate_cake_1796897332219.jpg'],
      ['FP-TRT-04', '2001000001045', 'EAN13', 'Fresh Berry Vanilla Pastry Tart', 4, 'Finished Good', 'pcs', 145, 360, 15, 10, 0, 1, '/src/assets/images/product_fruit_tart_1796897332541.jpg'],
      ['FP-CIN-05', '2001000001052', 'EAN13', 'Vanilla Bean Brioche Cinnamon Roll', 1, 'Finished Good', 'pcs', 55, 145, 15, 20, 0, 1, '/src/assets/images/product_cinnamon_roll_1796897330375.jpg'],
      ['FP-BAG-06', '2001000001069', 'EAN13', 'Rustic French Baguette', 2, 'Finished Good', 'pcs', 35, 95, 0, 20, 0, 1, '/src/assets/images/product_sourdough_1796897329530.jpg'],
      ['FP-ECH-07', '2001000001076', 'EAN13', 'Almond Praline Croissant', 1, 'Finished Good', 'pcs', 68, 175, 15, 15, 0, 1, '/src/assets/images/product_croissant_1796897329804.jpg'],
      ['FP-OPR-08', '2001000001083', 'EAN13', 'Gold Leaf Opera Entremet Slice', 4, 'Finished Good', 'slice', 110, 285, 15, 10, 0, 1, '/src/assets/images/product_chocolate_cake_1796897332219.jpg'],
      ['RM-FLR-01', '8901000002011', 'CODE128', 'Premium Strong Bread Flour (kg)', 5, 'Raw Material', 'kg', 78, 0, 0, 150, 1, 1, null],
      ['RM-BTR-02', '8901000002028', 'CODE128', 'Cultured European Pastry Butter (kg)', 5, 'Raw Material', 'kg', 620, 0, 15, 40, 1, 1, null],
      ['RM-CHC-03', '8901000002035', 'CODE128', 'Callebaut 70% Dark Couverture (kg)', 5, 'Raw Material', 'kg', 1450, 0, 15, 15, 1, 1, null],
      ['RM-SUG-04', '8901000002042', 'CODE128', 'Refined Caster Sugar (kg)', 5, 'Raw Material', 'kg', 95, 0, 15, 80, 1, 1, null],
      ['RM-CRM-05', '8901000002059', 'CODE128', 'Fresh Dairy Whipping Cream (L)', 5, 'Raw Material', 'L', 340, 0, 15, 25, 0, 1, null],
      ['RM-EGG-06', '8901000002066', 'CODE128', 'Farm Fresh Whole Eggs (tray/30)', 5, 'Raw Material', 'tray', 420, 0, 0, 15, 0, 1, null],
      ['RM-BRY-07', '8901000002073', 'CODE128', 'Fresh Strawberries & Raspberries (kg)', 5, 'Raw Material', 'kg', 480, 0, 0, 10, 1, 1, null],
      ['PK-BOX-01', '8901000003018', 'CODE128', 'FIKIR Gold-Foil Cake Box 10"', 6, 'Packaging', 'pcs', 42, 0, 15, 60, 0, 0, null],
      ['PK-BAG-02', '8901000003025', 'CODE128', 'Kraft Artisan Pastry Bag', 6, 'Packaging', 'pcs', 8.5, 0, 15, 300, 0, 0, null],
      ['CN-PCH-01', '8901000004015', 'CODE128', 'Silicone Baking Parchment Roll', 7, 'Consumables', 'roll', 310, 0, 15, 8, 0, 0, null]
    ];
    const insertProd = db.prepare(`INSERT INTO products (code, barcode, barcode_format, name, category_id, product_type, unit, cost_price, selling_price, tax_rate, reorder_level, is_weight_based, track_expiry, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const p of productsData) insertProd.run(...p);

    // Product Images & Barcodes tables
    const allProds = db.prepare('SELECT id, barcode, barcode_format, image_url FROM products').all() as { id: number; barcode: string; barcode_format: string; image_url: string | null }[];
    const insertImg = db.prepare('INSERT INTO product_images (product_id, image_url, caption, is_primary) VALUES (?, ?, ?, 1)');
    const insertBar = db.prepare('INSERT INTO barcodes (product_id, barcode_value, format, batch_number) VALUES (?, ?, ?, ?)');
    for (const pr of allProds) {
      if (pr.image_url) insertImg.run(pr.id, pr.image_url, 'Studio product image');
      insertBar.run(pr.id, pr.barcode, pr.barcode_format, 'BATCH-2026-01');
    }

    // 8. Inventory across warehouses (including a low-stock & expiring batch so alerts are real!)
    const invRows = [
      // Bole Finished Store (wh 1)
      [1, 1, 'B-CRO-1210', '2026-12-12', 46, 48],
      [1, 2, 'B-SOU-1210', '2026-12-13', 24, 110],
      [1, 3, 'B-CAK-1210', '2026-12-14', 6, 950],
      [1, 4, 'B-TRT-1210', '2026-12-11', 14, 145],
      [1, 5, 'B-CIN-1210', '2026-12-12', 32, 55],
      [1, 6, 'B-BAG-1210', '2026-12-11', 38, 35],
      [1, 7, 'B-ECH-1210', '2026-12-12', 18, 68],
      [1, 8, 'B-OPR-1210', '2026-12-13', 16, 110],
      // Bole Raw Store (wh 2)
      [2, 9, 'RM-FLR-2611', '2027-04-30', 620, 78],
      [2, 10, 'RM-BTR-2612', '2026-12-22', 28, 620], // Low stock (<40) & expiring soon!
      [2, 11, 'RM-CHC-2610', '2027-08-15', 45, 1450],
      [2, 12, 'RM-SUG-2610', '2028-01-01', 210, 95],
      [2, 13, 'RM-CRM-2612', '2026-12-14', 18, 340], // Low stock (<25) & expiring soon!
      [2, 14, 'RM-EGG-2612', '2026-12-19', 22, 420],
      [2, 15, 'RM-BRY-2612', '2026-12-12', 7.5, 480], // Low stock (<10) & expiring in 2 days!
      [2, 16, 'PK-BOX-2611', null, 180, 42],
      [2, 17, 'PK-BAG-2611', null, 950, 8.5],
      [2, 18, 'CN-PCH-2611', null, 14, 310],
      // Kazanchis Boutique (wh 3)
      [3, 1, 'K-CRO-1210', '2026-12-12', 28, 48],
      [3, 2, 'K-SOU-1210', '2026-12-13', 14, 110],
      [3, 3, 'K-CAK-1210', '2026-12-14', 3, 950],
      [3, 4, 'K-TRT-1210', '2026-12-11', 9, 145],
      // Sarbet Bakehouse (wh 4)
      [4, 1, 'S-CRO-1210', '2026-12-12', 22, 48],
      [4, 2, 'S-SOU-1210', '2026-12-13', 19, 110],
      [4, 5, 'S-CIN-1210', '2026-12-12', 24, 55]
    ];
    const insertInv = db.prepare('INSERT INTO inventory (warehouse_id, product_id, batch_number, expiry_date, qty_on_hand, unit_cost) VALUES (?, ?, ?, ?, ?, ?)');
    for (const i of invRows) insertInv.run(...i);

    // 9. Suppliers
    db.prepare(`INSERT INTO suppliers (code, name, contact_person, phone, email, address, tin_number, payment_terms, balance, rating) VALUES
      ('SUP-001', 'Kality Premium Flour Mills S.C.', 'Getachew Lemma', '+251 11 439 1122', 'sales@kalitymills.et', 'Akaki Kality, Addis Ababa', '0004829104', 'Net 30', 64500, 4.9),
      ('SUP-002', 'Sebeta Agro Dairy & Butter PLC', 'Birtukan Worku', '+251 11 338 4501', 'orders@sebetadairy.et', 'Sebeta, Oromia', '0019283746', 'Net 15', 38200, 4.7),
      ('SUP-003', 'Abyssinia Patisserie Imports', 'Daniel Berhane', '+251 91 124 9088', 'import@abyssiniapatisserie.com', 'Bole Medhanialem, Addis Ababa', '0038471920', 'Net 30', 92000, 4.8),
      ('SUP-004', 'Addis Eco Packaging Solutions', 'Selamawit Tesfaye', '+251 91 208 4419', 'hello@addispack.et', 'Gerji Industrial Zone', '0055918273', 'Cash on Delivery', 0, 4.6)
    `).run();

    // 10. Purchase Orders (1 Approved awaiting receiving, 1 Pending Approval, 1 Received)
    db.prepare(`INSERT INTO purchase_orders (po_number, supplier_id, branch_id, warehouse_id, order_date, expected_date, status, subtotal, tax_amount, total_amount, notes, created_by, approved_by) VALUES
      ('PO-2026-104', 2, 1, 2, '2026-12-09', '2026-12-11', 'Approved', 34000, 5100, 39100, 'Urgent butter & cream replenishment before weekend rush', 5, 2),
      ('PO-2026-105', 3, 1, 2, '2026-12-10', '2026-12-13', 'Pending Approval', 43500, 6525, 50025, 'Belgian 70% couverture & seasonal berries', 5, NULL),
      ('PO-2026-103', 1, 1, 2, '2026-12-05', '2026-12-07', 'Received', 46800, 0, 46800, '600 kg Strong Bread Flour', 5, 1)
    `).run();

    db.prepare(`INSERT INTO purchase_order_items (po_id, product_id, qty_ordered, qty_received, unit_cost, tax_rate) VALUES
      (1, 10, 40, 0, 620, 15),
      (1, 13, 27, 0, 340, 15),
      (2, 11, 30, 0, 1450, 15),
      (3, 9, 600, 600, 78, 0)
    `).run();

    db.prepare(`INSERT INTO goods_received_notes (grn_number, po_id, supplier_id, warehouse_id, received_date, total_value, received_by, notes) VALUES
      ('GRN-2026-088', 3, 1, 2, '2026-12-07', 46800, 4, 'Verified 24 x 25kg bags, zero moisture damage')
    `).run();

    db.prepare(`INSERT INTO supplier_invoices (invoice_no, supplier_id, grn_id, invoice_date, due_date, total_amount, paid_amount, status) VALUES
      ('SINV-4410', 1, 1, '2026-12-07', '2027-01-06', 64500, 0, 'Unpaid'),
      ('SINV-4411', 2, NULL, '2026-12-01', '2026-12-16', 38200, 0, 'Unpaid'),
      ('SINV-4412', 3, NULL, '2026-11-28', '2026-12-28', 92000, 0, 'Unpaid')
    `).run();

    // 11. Recipes & Ingredients
    db.prepare(`INSERT INTO recipes (code, product_id, name, version, expected_yield, yield_unit, prep_time_min, bake_time_min, instructions, total_ingredient_cost, unit_cost) VALUES
      ('REC-CRO-01', 1, 'Classic French Butter Croissant (Batch 36)', 2, 36, 'pcs', 180, 18, '1. Mix flour, sugar, yeast & cold milk. 2. Rest 12h at 4C. 3. Laminate with 2.4kg cultured butter (3 single folds). 4. Proof 2.5h at 26C and bake at 195C for 18 min.', 1728, 48),
      ('REC-SOU-02', 2, 'Country Levain Sourdough (Batch 15)', 1, 15, 'loaf', 240, 38, '1. Autolyse flour & water 60m. 2. Fold in active levain & sea salt. 3. Bulk ferment 4h with 4 coil folds. 4. Cold retard overnight, bake in steam deck oven at 245C.', 1650, 110),
      ('REC-CAK-03', 3, 'Royal Dark Chocolate Ganache Cake (1 Whole)', 1, 1, 'cake', 90, 35, '1. Bake 3 dark cocoa sponge layers. 2. Prepare 70% dark chocolate whipped ganache & mirror glaze. 3. Assemble, chill 4h, finish with 24k edible gold leaf.', 950, 950),
      ('REC-TRT-04', 4, 'Fresh Berry Vanilla Tart (Batch 12)', 1, 12, 'pcs', 75, 22, '1. Blind-bake pate sucree shells. 2. Pipe Madagascar vanilla pastry cream. 3. Crown with fresh strawberries & raspberries and glaze.', 1740, 145),
      ('REC-CIN-05', 5, 'Vanilla Bean Brioche Cinnamon Roll (Batch 24)', 1, 24, 'pcs', 140, 24, '1. Enrich brioche dough with butter & eggs. 2. Roll with Ceylon cinnamon brown sugar. 3. Bake at 180C and brush with vanilla bean glaze.', 1320, 55)
    `).run();

    db.prepare(`INSERT INTO recipe_ingredients (recipe_id, ingredient_product_id, qty, unit) VALUES
      (1, 9, 3.2, 'kg'), (1, 10, 2.2, 'kg'), (1, 12, 0.4, 'kg'), (1, 14, 0.2, 'tray'),
      (2, 9, 10.0, 'kg'), (2, 12, 0.2, 'kg'),
      (3, 11, 0.45, 'kg'), (3, 13, 0.6, 'L'), (3, 10, 0.15, 'kg'), (3, 12, 0.3, 'kg'),
      (4, 9, 1.5, 'kg'), (4, 10, 0.8, 'kg'), (4, 13, 1.2, 'L'), (4, 15, 1.2, 'kg'),
      (5, 9, 2.8, 'kg'), (5, 10, 1.1, 'kg'), (5, 12, 0.9, 'kg'), (5, 14, 0.5, 'tray')
    `).run();

    db.prepare(`INSERT INTO recipe_versions (recipe_id, version, snapshot_json, changed_by) VALUES
      (1, 1, '{"expected_yield":32,"unit_cost":51.5,"note":"Initial butter lamination spec"}', 'Samuel Girma'),
      (1, 2, '{"expected_yield":36,"unit_cost":48.0,"note":"Optimized dough hydration and roll trimming"}', 'Samuel Girma')
    `).run();

    // 12. Production Orders (1 Completed today, 1 In Progress, 1 Planned)
    db.prepare(`INSERT INTO production_orders (order_no, recipe_id, product_id, branch_id, warehouse_id, planned_qty, actual_qty, wastage_qty, scheduled_date, assigned_staff, status, total_cost, notes, created_by, completed_at) VALUES
      ('PRD-2026-410', 1, 1, 1, 1, 72, 70, 2, '2026-12-10', 'Samuel Girma & Team', 'Completed', 3456, 'Morning viennoiserie bake complete', 6, '2026-12-10 06:15:00'),
      ('PRD-2026-411', 2, 2, 1, 1, 30, 30, 0, '2026-12-10', 'Samuel Girma', 'Completed', 3300, 'Morning sourdough loaves stocked at Bole counter', 6, '2026-12-10 07:05:00'),
      ('PRD-2026-412', 4, 4, 1, 1, 24, 0, 0, '2026-12-10', 'Mekdes Tesfaye', 'In Progress', 3480, 'Afternoon patisserie display batch', 6, NULL),
      ('PRD-2026-413', 3, 3, 1, 1, 4, 0, 0, '2026-12-11', 'Mekdes Tesfaye', 'Planned', 3800, 'Pre-ordered weekend celebration cakes', 6, NULL)
    `).run();

    // 13. Customers
    db.prepare(`INSERT INTO customers (code, name, customer_type, phone, email, address, credit_limit, balance, loyalty_points) VALUES
      ('CUST-000', 'Walk-in Retail Guest', 'Retail', '+251 11 000 0000', NULL, 'Addis Ababa', 0, 0, 0),
      ('CUST-001', 'Skylight Executive Lounge', 'Corporate', '+251 11 681 8181', 'procurement@skylightlounge.et', 'Bole International Airport Rd', 150000, 42500, 1480),
      ('CUST-002', 'Tomoca Coffee Roasters (Bole)', 'Corporate', '+251 11 662 3910', 'orders@tomoca.et', 'Bole Atlas, Addis Ababa', 80000, 18900, 820),
      ('CUST-003', 'Selamawit Girma', 'VIP Retail', '+251 91 145 7722', 'selam.girma@gmail.com', 'Old Airport, Addis Ababa', 15000, 0, 540),
      ('CUST-004', 'Kuriftu Resort & Spa', 'Corporate', '+251 11 433 8800', 'fnb@kuriftu.et', 'Bishoftu / Bole Liaison', 200000, 29400, 2150)
    `).run();

    // 14. Active POS Shift + Historical & Today's POS Transactions (for rich 14-day charts!)
    db.prepare(`INSERT INTO pos_shifts (shift_no, branch_id, cashier_id, opened_at, opening_cash, expected_cash, status, notes) VALUES
      ('SHF-BOLE-1210', 1, 3, '2026-12-10 06:30:00', 5000, 14250, 'Open', 'Morning flagship shift')
    `).run();

    const insertTx = db.prepare(`INSERT INTO pos_transactions (receipt_no, branch_id, warehouse_id, shift_id, cashier_id, customer_id, subtotal, discount_amount, tax_amount, total_amount, payment_method, payment_details, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Completed', ?)`);
    const insertTxItem = db.prepare(`INSERT INTO pos_transaction_items (transaction_id, product_id, qty, unit_price, unit_cost, tax_amount, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)`);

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
      // Today's sales (2026-12-10)
      ['RCP-261210-01', 1, 1, 1, 3, 3, 3950, 0, 549, 4499, 'Cash', '2026-12-10 08:12:00'],
      ['RCP-261210-02', 1, 1, 1, 3, 2, 12400, 0, 1650, 14050, 'Mobile (Telebirr)', '2026-12-10 09:40:00'],
      ['RCP-261210-03', 1, 1, 1, 3, 1, 4751, 0, 0, 4751, 'Cash', '2026-12-10 10:15:00'],
      ['RCP-261210-04', 2, 3, null, 9, 1, 6820, 0, 890, 7710, 'Card', '2026-12-10 10:35:00']
    ];

    for (const s of historicalSales) {
      const res = insertTx.run(s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7], s[8], s[9], s[10], JSON.stringify({ method: s[10] }), s[11]);
      const txId = Number(res.lastInsertRowid);
      // Link realistic product items so best-sellers & profitability reports work accurately!
      insertTxItem.run(txId, 1, 24, 125, 48, 450, 3450);
      insertTxItem.run(txId, 3, 2, 2450, 950, 735, 5635);
      insertTxItem.run(txId, 4, 10, 360, 145, 540, 4140);
      insertTxItem.run(txId, 2, 8, 290, 110, 0, 2320);
      insertTxItem.run(txId, 5, 16, 145, 55, 348, 2668);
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

    // 17. Employees, Attendance, Leave, Payroll
    db.prepare(`INSERT INTO employees (emp_code, id_number, full_name, phone, email, address, emergency_contact, department_id, branch_id, position, hire_date, contract_type, basic_salary, housing_allowance, transport_allowance, bank_name, bank_account_number, leave_balance, status) VALUES
      ('EMP-001', 'ETH-ID-104821', 'Dawit Bekele', '+251 91 120 4411', 'dawit@fikirbakery.et', 'Bole Bulbula, Addis Ababa', 'Meron Bekele +251 91 188 2200', 1, 1, 'General Manager', '2023-03-01', 'Permanent', 42000, 6000, 2500, 'Commercial Bank of Ethiopia', '1000245819201', 16, 'Active'),
      ('EMP-002', 'ETH-ID-104822', 'Samuel Girma', '+251 91 234 5510', 'samuel@fikirbakery.et', 'Yeka Abado, Addis Ababa', 'Girma Tadesse +251 91 111 3344', 2, 1, 'Head Artisan Baker', '2023-04-15', 'Permanent', 28000, 3500, 1800, 'Commercial Bank of Ethiopia', '1000245819202', 14, 'Active'),
      ('EMP-003', 'ETH-ID-104823', 'Mekdes Tesfaye', '+251 91 345 6621', 'mekdes@fikirbakery.et', 'Kazanchis, Addis Ababa', 'Tesfaye Alemu +251 91 200 1122', 3, 2, 'Pastry Chef Supervisor', '2023-06-01', 'Permanent', 26000, 3000, 1800, 'Commercial Bank of Ethiopia', '1000245819203', 18, 'Active'),
      ('EMP-004', 'ETH-ID-104824', 'Sara Kebede', '+251 91 456 7732', 'sara@fikirbakery.et', 'Megenagna, Addis Ababa', 'Kebede Haile +251 91 300 4455', 4, 1, 'Senior POS Cashier', '2024-01-10', 'Permanent', 12500, 1500, 1200, 'Dashen Bank', '0042819204114', 15, 'Active'),
      ('EMP-005', 'ETH-ID-104825', 'Solomon Tadesse', '+251 91 567 8843', 'solomon@fikirbakery.et', 'Gerji, Addis Ababa', 'Tadesse Bacha +251 91 400 7788', 5, 1, 'Inventory Controller', '2024-02-20', 'Permanent', 18000, 2000, 1500, 'Commercial Bank of Ethiopia', '1000245819205', 17, 'Active'),
      ('EMP-006', 'ETH-ID-104826', 'Hanna Solomon', '+251 91 678 9954', 'hanna@fikirbakery.et', 'CMC, Addis Ababa', 'Solomon Dagne +251 91 500 9911', 6, 1, 'Chief Accountant', '2023-09-01', 'Permanent', 31000, 4000, 2000, 'Commercial Bank of Ethiopia', '1000245819206', 18, 'Active'),
      ('EMP-007', 'ETH-ID-104827', 'Abebe Tsegaye', '+251 91 789 1065', 'abebe@fikirbakery.et', 'Saris, Addis Ababa', 'Tsegaye Worku +251 91 600 2233', 5, 1, 'Purchasing Officer', '2024-05-12', 'Permanent', 19500, 2000, 1500, 'Awash Bank', '0132089145207', 18, 'Active'),
      ('EMP-008', 'ETH-ID-104828', 'Yohannes Tadesse', '+251 91 890 2176', 'yohannes@fikirbakery.et', 'Sarbet, Addis Ababa', 'Almaz Tadesse +251 91 700 8899', 4, 3, 'Branch Baker & Cashier', '2024-08-01', 'Permanent', 15000, 1800, 1200, 'Commercial Bank of Ethiopia', '1000245819208', 16, 'Active')
    `).run();

    db.prepare(`INSERT INTO attendance (employee_id, work_date, clock_in, clock_out, status, late_minutes, overtime_hours, shift_name) VALUES
      (1, '2026-12-10', '07:55', NULL, 'Present', 0, 0, 'Executive Shift'),
      (2, '2026-12-10', '04:30', NULL, 'Present', 0, 1.5, 'Early Bake Shift'),
      (3, '2026-12-10', '06:05', NULL, 'Present', 5, 0, 'Morning Pastry Shift'),
      (4, '2026-12-10', '06:28', NULL, 'Present', 0, 0, 'Morning POS Shift'),
      (5, '2026-12-10', '07:45', NULL, 'Present', 0, 0, 'Warehouse Shift'),
      (6, '2026-12-10', '08:12', NULL, 'Late', 12, 0, 'Office Shift'),
      (7, '2026-12-10', '08:00', NULL, 'Present', 0, 0, 'Office Shift'),
      (8, '2026-12-10', NULL, NULL, 'On Leave', 0, 0, 'Sarbet Shift')
    `).run();

    db.prepare(`INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, days_count, reason, status) VALUES
      (8, 'Annual Leave', '2026-12-10', '2026-12-11', 2, 'Family commitment in Hawassa', 'Approved'),
      (4, 'Annual Leave', '2026-12-18', '2026-12-20', 3, 'Holiday travel request', 'Pending')
    `).run();

    const seedPayRun = db.prepare(`INSERT INTO payroll_runs (payroll_no, period_month, branch_id, total_gross, total_deductions, total_net, status, created_by, approved_by) VALUES
      ('PAY-2026-11', '2026-11', NULL, 229300, 72570, 156730, 'Approved', 7, 1)
    `).run();
    const seedPayId = Number(seedPayRun.lastInsertRowid);
    const seedTaxCalc = (taxable: number): number => {
      if (taxable <= 2000) return 0;
      if (taxable <= 4000) return Math.max(0, taxable * 0.15 - 300);
      if (taxable <= 7000) return taxable * 0.2 - 500;
      if (taxable <= 10000) return taxable * 0.25 - 850;
      if (taxable <= 14000) return taxable * 0.3 - 1350;
      return taxable * 0.35 - 2050;
    };
    const seededEmps = db.prepare('SELECT id, basic_salary, housing_allowance, transport_allowance FROM employees ORDER BY id ASC').all() as {
      id: number; basic_salary: number; housing_allowance: number; transport_allowance: number;
    }[];
    const insSeedPayItem = db.prepare(`
      INSERT INTO payroll_items (payroll_id, employee_id, basic_salary, allowances, overtime_pay, bonuses, tax_deduction, pension_deduction, advances, net_salary)
      VALUES (?, ?, ?, ?, 0, 0, ?, ?, 0, ?)
    `);
    for (const se of seededEmps) {
      const allow = Number(se.housing_allowance || 0) + Number(se.transport_allowance || 0);
      const gross = Number(se.basic_salary) + allow;
      const tax = Number(seedTaxCalc(Number(se.basic_salary) + Number(se.housing_allowance || 0)).toFixed(2));
      const pension = Number((Number(se.basic_salary) * 0.07).toFixed(2));
      const net = Number((gross - tax - pension).toFixed(2));
      insSeedPayItem.run(seedPayId, se.id, se.basic_salary, allow, tax, pension, net);
    }

    db.prepare(`INSERT INTO hr_records (employee_id, record_type, title, record_date, score_or_outcome, notes) VALUES
      (2, 'Performance', 'Q4 Artisan Quality Review', '2026-11-28', '4.9 / 5.0', 'Zero lamination defects across 4,200 croissants'),
      (4, 'Training', 'Barcode POS & Telebirr Reconciliation Workshop', '2026-11-15', 'Certified', 'Completed split-payment and shift closing certification')
    `).run();

    // 18. Notifications
    db.prepare(`INSERT INTO notifications (title, message, severity, module) VALUES
      ('Expiring Ingredient Alert', 'Fresh Strawberries & Raspberries (Batch RM-BRY-2612, 7.5 kg) expires on 2026-12-12.', 'Critical', 'Inventory'),
      ('Low Stock Warning', 'Cultured European Pastry Butter is at 28 kg (below 40 kg reorder point). PO-2026-104 is approved for receiving.', 'Warning', 'Inventory'),
      ('Pending Purchase Approval', 'PO-2026-105 from Abyssinia Patisserie Imports (50,025 ETB) awaits management approval.', 'Warning', 'Purchasing'),
      ('Pending Leave Request', 'Sara Kebede requested 3 days Annual Leave starting 2026-12-18.', 'Info', 'Leave Management'),
      ('Active POS Shift', 'Bole Flagship Morning Shift (SHF-BOLE-1210) is currently open.', 'Info', 'POS')
    `).run();

    // 19. System Settings
    db.prepare(`INSERT INTO system_settings (key, value) VALUES
      ('company_name', 'FIKIR Bakery & Pastry'),
      ('company_tin', '0049182736'),
      ('company_phone', '+251 47 551 4210'),
      ('company_email', 'info@fikirbakery.com'),
      ('company_address', 'Gonder Sefer · Gilo Adebabay · Gambella, Ethiopia'),
      ('currency', 'ETB'),
      ('vat_rate', '15'),
      ('costing_method', 'FIFO'),
      ('session_timeout_minutes', '480'),
      ('demo_mode_enabled', '1'),
      ('receipt_footer', 'Thank you for choosing FIKIR Bakery & Pastry! Freshly baked in Gambella.'),
      ('fiscal_year', '2026/2027 (EC 2019)')
    `).run();

    // 20. Initial Audit Logs
    db.prepare(`INSERT INTO audit_logs (user_id, username, module, action, entity_type, entity_id, details) VALUES
      (1, 'owner', 'System', 'System Initialized', 'Database', 'INIT', 'FIKIR Bakery & Pastry ERP database seeded with multi-branch operational data'),
      (2, 'gm', 'Purchasing', 'Approved Purchase Order', 'PurchaseOrder', 'PO-2026-104', 'Approved 39,100 ETB butter & cream order for Bole Raw Store'),
      (6, 'production', 'Production', 'Completed Batch Production', 'ProductionOrder', 'PRD-2026-410', 'Produced 70 Artisan Butter Croissants (2 wastage)')
    `).run();

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
