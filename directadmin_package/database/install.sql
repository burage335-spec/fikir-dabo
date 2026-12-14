-- ============================================================================
-- FIKIR BAKERY & PASTRY ERP - COMPLETE MYSQL / MARIADB INSTALLATION SCHEMA
-- Compatible with MySQL 8.0+ and MariaDB 10.6+ on DirectAdmin Shared Hosting
-- Charset: utf8mb4_unicode_ci | Engine: InnoDB
-- ============================================================================

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS branches (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(24) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  address VARCHAR(255) NOT NULL,
  phone VARCHAR(40) NOT NULL,
  manager_name VARCHAR(100) NOT NULL,
  is_main TINYINT(1) NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS warehouses (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  branch_id INT UNSIGNED NOT NULL,
  code VARCHAR(32) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  type VARCHAR(48) NOT NULL DEFAULT 'General',
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  CONSTRAINT fk_wh_branch FOREIGN KEY (branch_id) REFERENCES branches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS departments (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(24) NOT NULL UNIQUE,
  name VARCHAR(100) NOT NULL,
  supervisor_name VARCHAR(100) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS roles (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  slug VARCHAR(48) NOT NULL UNIQUE,
  name VARCHAR(80) NOT NULL,
  description VARCHAR(255) NOT NULL,
  is_system TINYINT(1) NOT NULL DEFAULT 0
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS role_permissions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  role_id INT UNSIGNED NOT NULL,
  module VARCHAR(64) NOT NULL,
  can_view TINYINT(1) NOT NULL DEFAULT 0,
  can_create TINYINT(1) NOT NULL DEFAULT 0,
  can_edit TINYINT(1) NOT NULL DEFAULT 0,
  can_approve TINYINT(1) NOT NULL DEFAULT 0,
  can_delete TINYINT(1) NOT NULL DEFAULT 0,
  can_export TINYINT(1) NOT NULL DEFAULT 0,
  UNIQUE KEY uq_role_mod (role_id, module),
  CONSTRAINT fk_rp_role FOREIGN KEY (role_id) REFERENCES roles(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) NOT NULL UNIQUE,
  full_name VARCHAR(120) NOT NULL,
  email VARCHAR(160) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role_id INT UNSIGNED NOT NULL,
  branch_id INT UNSIGNED NOT NULL,
  department_id INT UNSIGNED NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  last_login DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_user_role FOREIGN KEY (role_id) REFERENCES roles(id),
  CONSTRAINT fk_user_branch FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_user_dept FOREIGN KEY (department_id) REFERENCES departments(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS sessions (
  token VARCHAR(128) PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  ip_address VARCHAR(45) NULL,
  user_agent VARCHAR(255) NULL,
  expires_at DATETIME NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sess_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS hr_records (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  employee_id INT UNSIGNED NOT NULL,
  record_type VARCHAR(48) NOT NULL,
  title VARCHAR(150) NOT NULL,
  record_date DATE NOT NULL,
  score_or_outcome VARCHAR(80) NULL,
  notes TEXT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS login_history (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  username VARCHAR(64) NOT NULL,
  user_id INT UNSIGNED NULL,
  success TINYINT(1) NOT NULL,
  ip_address VARCHAR(45) NULL,
  note VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_lh_user (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NULL,
  username VARCHAR(64) NOT NULL,
  module VARCHAR(64) NOT NULL,
  action VARCHAR(120) NOT NULL,
  entity_type VARCHAR(64) NULL,
  entity_id VARCHAR(64) NULL,
  details TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_audit_created (created_at),
  INDEX idx_audit_mod (module)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS categories (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(100) NOT NULL UNIQUE,
  type VARCHAR(40) NOT NULL DEFAULT 'Finished Good',
  description VARCHAR(255) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS products (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(32) NOT NULL UNIQUE,
  barcode VARCHAR(64) NOT NULL UNIQUE,
  barcode_format VARCHAR(16) NOT NULL DEFAULT 'EAN13',
  name VARCHAR(150) NOT NULL,
  category_id INT UNSIGNED NOT NULL,
  product_type VARCHAR(40) NOT NULL DEFAULT 'Finished Good',
  unit VARCHAR(24) NOT NULL DEFAULT 'pcs',
  cost_price DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  selling_price DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  tax_rate DECIMAL(5,2) NOT NULL DEFAULT 15.00,
  reorder_level DECIMAL(12,3) NOT NULL DEFAULT 10.000,
  is_weight_based TINYINT(1) NOT NULL DEFAULT 0,
  track_expiry TINYINT(1) NOT NULL DEFAULT 1,
  image_url MEDIUMTEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_prod_cat FOREIGN KEY (category_id) REFERENCES categories(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS product_images (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  product_id INT UNSIGNED NOT NULL,
  image_url MEDIUMTEXT NOT NULL,
  caption VARCHAR(120) NULL,
  is_primary TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_pimg_prod FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS barcodes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  product_id INT UNSIGNED NOT NULL,
  barcode_value VARCHAR(64) NOT NULL UNIQUE,
  format VARCHAR(16) NOT NULL DEFAULT 'CODE128',
  batch_number VARCHAR(64) NULL,
  expiry_date DATE NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_bar_prod FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS inventory (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  warehouse_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  batch_number VARCHAR(64) NOT NULL DEFAULT 'BATCH-001',
  expiry_date DATE NULL,
  qty_on_hand DECIMAL(12,3) NOT NULL DEFAULT 0.000,
  unit_cost DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  received_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uq_inv_wh_prod_batch (warehouse_id, product_id, batch_number),
  INDEX idx_inv_expiry (expiry_date),
  CONSTRAINT fk_inv_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  CONSTRAINT fk_inv_prod FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_movements (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  warehouse_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  batch_number VARCHAR(64) NULL,
  movement_type VARCHAR(48) NOT NULL,
  qty_change DECIMAL(12,3) NOT NULL,
  unit_cost DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  reference_type VARCHAR(48) NULL,
  reference_id VARCHAR(64) NULL,
  notes VARCHAR(255) NULL,
  created_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_sm_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  CONSTRAINT fk_sm_prod FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_transfers (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  transfer_no VARCHAR(32) NOT NULL UNIQUE,
  from_warehouse_id INT UNSIGNED NOT NULL,
  to_warehouse_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  batch_number VARCHAR(64) NOT NULL,
  qty DECIMAL(12,3) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'In Transit',
  notes VARCHAR(255) NULL,
  requested_by INT UNSIGNED NULL,
  received_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  received_at DATETIME NULL,
  CONSTRAINT fk_trf_from FOREIGN KEY (from_warehouse_id) REFERENCES warehouses(id),
  CONSTRAINT fk_trf_to FOREIGN KEY (to_warehouse_id) REFERENCES warehouses(id),
  CONSTRAINT fk_trf_prod FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_adjustments (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  adjustment_no VARCHAR(32) NOT NULL UNIQUE,
  warehouse_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  batch_number VARCHAR(64) NOT NULL,
  reason VARCHAR(64) NOT NULL,
  qty_change DECIMAL(12,3) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'Pending',
  notes VARCHAR(255) NULL,
  requested_by INT UNSIGNED NULL,
  approved_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_adj_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  CONSTRAINT fk_adj_prod FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_issue_orders (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  issue_number VARCHAR(32) NOT NULL UNIQUE,
  branch_id INT UNSIGNED NOT NULL,
  warehouse_id INT UNSIGNED NOT NULL,
  department_name VARCHAR(120) NOT NULL,
  recipient_name VARCHAR(120) NOT NULL,
  issue_date DATE NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'Pending Approval',
  total_cost DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  notes TEXT NULL,
  requested_by INT UNSIGNED NULL,
  approved_by INT UNSIGNED NULL,
  issued_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_iss_br FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_iss_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS stock_issue_items (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  issue_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  batch_number VARCHAR(64) NULL,
  qty DECIMAL(12,3) NOT NULL,
  unit_cost DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  line_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  CONSTRAINT fk_issi_ord FOREIGN KEY (issue_id) REFERENCES stock_issue_orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_issi_prod FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS suppliers (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(24) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  contact_person VARCHAR(100) NOT NULL,
  phone VARCHAR(40) NOT NULL,
  email VARCHAR(160) NULL,
  address VARCHAR(255) NULL,
  tin_number VARCHAR(32) NULL,
  payment_terms VARCHAR(48) DEFAULT 'Net 30',
  balance DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  rating DECIMAL(3,1) NOT NULL DEFAULT 4.8,
  is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS purchase_orders (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  po_number VARCHAR(32) NOT NULL UNIQUE,
  supplier_id INT UNSIGNED NOT NULL,
  branch_id INT UNSIGNED NOT NULL,
  warehouse_id INT UNSIGNED NOT NULL,
  order_date DATE NOT NULL,
  expected_date DATE NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'Pending Approval',
  subtotal DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  tax_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  total_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  notes TEXT NULL,
  created_by INT UNSIGNED NULL,
  approved_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_po_sup FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  CONSTRAINT fk_po_br FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_po_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS purchase_order_items (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  po_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  qty_ordered DECIMAL(12,3) NOT NULL,
  qty_received DECIMAL(12,3) NOT NULL DEFAULT 0.000,
  unit_cost DECIMAL(12,2) NOT NULL,
  tax_rate DECIMAL(5,2) NOT NULL DEFAULT 15.00,
  CONSTRAINT fk_poi_po FOREIGN KEY (po_id) REFERENCES purchase_orders(id) ON DELETE CASCADE,
  CONSTRAINT fk_poi_prod FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS goods_received_notes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  grn_number VARCHAR(32) NOT NULL UNIQUE,
  po_id INT UNSIGNED NOT NULL,
  supplier_id INT UNSIGNED NOT NULL,
  warehouse_id INT UNSIGNED NOT NULL,
  received_date DATE NOT NULL,
  total_value DECIMAL(14,2) NOT NULL,
  received_by INT UNSIGNED NULL,
  notes TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_grn_po FOREIGN KEY (po_id) REFERENCES purchase_orders(id),
  CONSTRAINT fk_grn_sup FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  CONSTRAINT fk_grn_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supplier_invoices (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  invoice_no VARCHAR(32) NOT NULL UNIQUE,
  supplier_id INT UNSIGNED NOT NULL,
  grn_id INT UNSIGNED NULL,
  invoice_date DATE NOT NULL,
  due_date DATE NOT NULL,
  total_amount DECIMAL(14,2) NOT NULL,
  paid_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  status VARCHAR(24) NOT NULL DEFAULT 'Unpaid',
  CONSTRAINT fk_sinv_sup FOREIGN KEY (supplier_id) REFERENCES suppliers(id),
  CONSTRAINT fk_sinv_grn FOREIGN KEY (grn_id) REFERENCES goods_received_notes(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS recipes (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(32) NOT NULL UNIQUE,
  product_id INT UNSIGNED NOT NULL,
  name VARCHAR(150) NOT NULL,
  version INT NOT NULL DEFAULT 1,
  expected_yield DECIMAL(12,3) NOT NULL DEFAULT 1.000,
  yield_unit VARCHAR(24) NOT NULL DEFAULT 'pcs',
  prep_time_min INT NOT NULL DEFAULT 30,
  bake_time_min INT NOT NULL DEFAULT 25,
  instructions TEXT NOT NULL,
  total_ingredient_cost DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  unit_cost DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_rec_prod FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS recipe_ingredients (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  recipe_id INT UNSIGNED NOT NULL,
  ingredient_product_id INT UNSIGNED NOT NULL,
  qty DECIMAL(12,3) NOT NULL,
  unit VARCHAR(24) NOT NULL,
  CONSTRAINT fk_ri_rec FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE,
  CONSTRAINT fk_ri_prod FOREIGN KEY (ingredient_product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS recipe_versions (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  recipe_id INT UNSIGNED NOT NULL,
  version INT NOT NULL,
  snapshot_json JSON NOT NULL,
  changed_by VARCHAR(100) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_rv_rec FOREIGN KEY (recipe_id) REFERENCES recipes(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS production_orders (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  order_no VARCHAR(32) NOT NULL UNIQUE,
  recipe_id INT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  branch_id INT UNSIGNED NOT NULL,
  warehouse_id INT UNSIGNED NOT NULL,
  planned_qty DECIMAL(12,3) NOT NULL,
  actual_qty DECIMAL(12,3) NOT NULL DEFAULT 0.000,
  wastage_qty DECIMAL(12,3) NOT NULL DEFAULT 0.000,
  scheduled_date DATE NOT NULL,
  assigned_staff VARCHAR(150) NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'Planned',
  total_cost DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  notes TEXT NULL,
  created_by INT UNSIGNED NULL,
  completed_at DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_prd_rec FOREIGN KEY (recipe_id) REFERENCES recipes(id),
  CONSTRAINT fk_prd_prod FOREIGN KEY (product_id) REFERENCES products(id),
  CONSTRAINT fk_prd_br FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_prd_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kitchen_consumptions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  consumption_no VARCHAR(32) NOT NULL UNIQUE,
  branch_id INT UNSIGNED NOT NULL,
  warehouse_id INT UNSIGNED NOT NULL,
  consumption_date DATE NOT NULL,
  kitchen_section VARCHAR(100) NOT NULL DEFAULT 'Main Bakery Kitchen',
  recorded_by_name VARCHAR(120) NOT NULL,
  total_cost DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  deduct_stock TINYINT(1) NOT NULL DEFAULT 1,
  notes TEXT NULL,
  created_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_kc_date (consumption_date),
  CONSTRAINT fk_kc_br FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_kc_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS kitchen_consumption_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  consumption_id BIGINT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  qty DECIMAL(12,3) NOT NULL,
  unit VARCHAR(24) NOT NULL,
  unit_cost DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  line_total DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  notes VARCHAR(255) NULL,
  CONSTRAINT fk_kci_kc FOREIGN KEY (consumption_id) REFERENCES kitchen_consumptions(id) ON DELETE CASCADE,
  CONSTRAINT fk_kci_prod FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS customers (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(24) NOT NULL UNIQUE,
  name VARCHAR(150) NOT NULL,
  customer_type VARCHAR(32) NOT NULL DEFAULT 'Retail',
  phone VARCHAR(40) NOT NULL,
  email VARCHAR(160) NULL,
  address VARCHAR(255) NULL,
  credit_limit DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  balance DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  loyalty_points INT NOT NULL DEFAULT 0,
  is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pos_shifts (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  shift_no VARCHAR(32) NOT NULL UNIQUE,
  branch_id INT UNSIGNED NOT NULL,
  cashier_id INT UNSIGNED NOT NULL,
  opened_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at DATETIME NULL,
  opening_cash DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  expected_cash DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  counted_cash DECIMAL(12,2) NULL,
  variance DECIMAL(12,2) NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'Open',
  notes VARCHAR(255) NULL,
  CONSTRAINT fk_sh_br FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_sh_user FOREIGN KEY (cashier_id) REFERENCES users(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pos_transactions (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  receipt_no VARCHAR(32) NOT NULL UNIQUE,
  branch_id INT UNSIGNED NOT NULL,
  warehouse_id INT UNSIGNED NOT NULL,
  shift_id INT UNSIGNED NULL,
  cashier_id INT UNSIGNED NOT NULL,
  customer_id INT UNSIGNED NULL,
  subtotal DECIMAL(14,2) NOT NULL,
  discount_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  tax_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  total_amount DECIMAL(14,2) NOT NULL,
  payment_method VARCHAR(48) NOT NULL,
  payment_details JSON NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'Completed',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_pos_created (created_at),
  CONSTRAINT fk_pt_br FOREIGN KEY (branch_id) REFERENCES branches(id),
  CONSTRAINT fk_pt_wh FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  CONSTRAINT fk_pt_sh FOREIGN KEY (shift_id) REFERENCES pos_shifts(id),
  CONSTRAINT fk_pt_user FOREIGN KEY (cashier_id) REFERENCES users(id),
  CONSTRAINT fk_pt_cust FOREIGN KEY (customer_id) REFERENCES customers(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS pos_transaction_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  transaction_id BIGINT UNSIGNED NOT NULL,
  product_id INT UNSIGNED NOT NULL,
  qty DECIMAL(12,3) NOT NULL,
  unit_price DECIMAL(12,2) NOT NULL,
  unit_cost DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  tax_amount DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  line_total DECIMAL(14,2) NOT NULL,
  CONSTRAINT fk_pti_tx FOREIGN KEY (transaction_id) REFERENCES pos_transactions(id) ON DELETE CASCADE,
  CONSTRAINT fk_pti_prod FOREIGN KEY (product_id) REFERENCES products(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS accounts (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(16) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  account_type VARCHAR(24) NOT NULL,
  normal_balance VARCHAR(10) NOT NULL,
  balance DECIMAL(16,2) NOT NULL DEFAULT 0.00,
  is_active TINYINT(1) NOT NULL DEFAULT 1
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS journal_entries (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  ref_no VARCHAR(32) NOT NULL UNIQUE,
  entry_date DATE NOT NULL,
  description VARCHAR(255) NOT NULL,
  source_module VARCHAR(48) NOT NULL,
  source_id VARCHAR(64) NULL,
  branch_id INT UNSIGNED NULL,
  created_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX idx_je_date (entry_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS journal_lines (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  journal_id BIGINT UNSIGNED NOT NULL,
  account_id INT UNSIGNED NOT NULL,
  debit DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  credit DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  memo VARCHAR(255) NULL,
  CONSTRAINT fk_jl_je FOREIGN KEY (journal_id) REFERENCES journal_entries(id) ON DELETE CASCADE,
  CONSTRAINT fk_jl_acc FOREIGN KEY (account_id) REFERENCES accounts(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS expenses (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  expense_no VARCHAR(32) NOT NULL UNIQUE,
  branch_id INT UNSIGNED NOT NULL,
  category VARCHAR(64) NOT NULL,
  expense_type VARCHAR(24) NOT NULL DEFAULT 'One-Off',
  description VARCHAR(255) NOT NULL,
  amount DECIMAL(14,2) NOT NULL,
  payment_account_code VARCHAR(16) NOT NULL DEFAULT '1000',
  expense_date DATE NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'Pending',
  created_by INT UNSIGNED NULL,
  approved_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_exp_br FOREIGN KEY (branch_id) REFERENCES branches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS permanent_expenses (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  branch_id INT UNSIGNED NOT NULL,
  category VARCHAR(64) NOT NULL,
  title VARCHAR(150) NOT NULL,
  default_amount DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  frequency VARCHAR(24) NOT NULL DEFAULT 'Monthly',
  payment_account_code VARCHAR(16) NOT NULL DEFAULT '1000',
  due_day INT NOT NULL DEFAULT 1,
  notes TEXT NULL,
  is_active TINYINT(1) NOT NULL DEFAULT 1,
  last_posted_date DATE NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_pexp_br FOREIGN KEY (branch_id) REFERENCES branches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS employees (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  emp_code VARCHAR(24) NOT NULL UNIQUE,
  id_number VARCHAR(64) NULL,
  full_name VARCHAR(120) NOT NULL,
  phone VARCHAR(40) NOT NULL,
  email VARCHAR(160) NULL,
  address VARCHAR(255) NULL,
  emergency_contact VARCHAR(160) NULL,
  department_id INT UNSIGNED NOT NULL,
  branch_id INT UNSIGNED NOT NULL,
  position VARCHAR(100) NOT NULL,
  hire_date DATE NOT NULL,
  contract_type VARCHAR(32) NOT NULL DEFAULT 'Permanent',
  basic_salary DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  housing_allowance DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  transport_allowance DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  bank_name VARCHAR(120) NULL,
  bank_account_number VARCHAR(64) NULL,
  leave_balance INT NOT NULL DEFAULT 18,
  status VARCHAR(24) NOT NULL DEFAULT 'Active',
  photo_url LONGTEXT NULL,
  cv_data_url LONGTEXT NULL,
  cv_filename VARCHAR(255) NULL,
  CONSTRAINT fk_emp_dept FOREIGN KEY (department_id) REFERENCES departments(id),
  CONSTRAINT fk_emp_br FOREIGN KEY (branch_id) REFERENCES branches(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS attendance (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  employee_id INT UNSIGNED NOT NULL,
  work_date DATE NOT NULL,
  clock_in VARCHAR(10) NULL,
  clock_out VARCHAR(10) NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'Present',
  late_minutes INT NOT NULL DEFAULT 0,
  overtime_hours DECIMAL(5,2) NOT NULL DEFAULT 0.00,
  shift_name VARCHAR(48) NOT NULL DEFAULT 'Morning Shift',
  UNIQUE KEY uq_att_emp_date (employee_id, work_date),
  CONSTRAINT fk_att_emp FOREIGN KEY (employee_id) REFERENCES employees(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS leave_requests (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  employee_id INT UNSIGNED NOT NULL,
  leave_type VARCHAR(48) NOT NULL,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  days_count INT NOT NULL,
  reason VARCHAR(255) NOT NULL,
  status VARCHAR(24) NOT NULL DEFAULT 'Pending',
  approved_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT fk_lr_emp FOREIGN KEY (employee_id) REFERENCES employees(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payroll_runs (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  payroll_no VARCHAR(32) NOT NULL UNIQUE,
  period_month VARCHAR(10) NOT NULL,
  branch_id INT UNSIGNED NULL,
  total_gross DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  total_deductions DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  total_net DECIMAL(14,2) NOT NULL DEFAULT 0.00,
  status VARCHAR(24) NOT NULL DEFAULT 'Draft',
  created_by INT UNSIGNED NULL,
  approved_by INT UNSIGNED NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS payroll_items (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  payroll_id INT UNSIGNED NOT NULL,
  employee_id INT UNSIGNED NOT NULL,
  basic_salary DECIMAL(12,2) NOT NULL,
  allowances DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  overtime_pay DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  bonuses DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  tax_deduction DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  pension_deduction DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  advances DECIMAL(12,2) NOT NULL DEFAULT 0.00,
  net_salary DECIMAL(12,2) NOT NULL,
  CONSTRAINT fk_pi_run FOREIGN KEY (payroll_id) REFERENCES payroll_runs(id) ON DELETE CASCADE,
  CONSTRAINT fk_pi_emp FOREIGN KEY (employee_id) REFERENCES employees(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS notifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(150) NOT NULL,
  message TEXT NOT NULL,
  severity VARCHAR(24) NOT NULL DEFAULT 'Info',
  module VARCHAR(64) NOT NULL,
  is_read TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS system_settings (
  setting_key VARCHAR(64) PRIMARY KEY,
  setting_value TEXT NOT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS backups (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  filename VARCHAR(160) NOT NULL,
  size_bytes BIGINT NOT NULL,
  created_by VARCHAR(100) NOT NULL,
  notes VARCHAR(255) NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Default Ethiopian System Settings & Chart of Accounts
INSERT IGNORE INTO system_settings (setting_key, setting_value) VALUES
('company_name', 'FIKIR Bakery & Pastry'),
('company_tin', '0049182736'),
('company_phone', '+251 47 551 4210'),
('company_email', 'info@fikirbakery.com'),
('company_address', 'Gonder Sefer · Gilo Adebabay · Gambella, Ethiopia'),
('currency', 'ETB'),
('vat_rate', '15'),
('costing_method', 'FIFO'),
('session_timeout_minutes', '480'),
('demo_mode_enabled', '0');

INSERT IGNORE INTO roles (id, slug, name, description, is_system) VALUES
(1, 'owner', 'Owner / Super Admin', 'Full business ownership and financial approval authority', 1),
(2, 'general_manager', 'General Manager', 'Daily operations, purchase approvals, and departmental oversight', 1),
(3, 'pos_cashier', 'POS / Cashier', 'POS terminal, barcode scanning, receipt printing, and shift closing', 1),
(4, 'inventory_manager', 'Inventory Manager', 'Warehouses, receiving, transfers, counts, and expiry control', 1),
(5, 'purchasing_officer', 'Purchasing Officer', 'Suppliers, purchase orders, GRNs, and supplier invoices', 1),
(6, 'production_manager', 'Production Manager', 'Recipes, production planning, batch completion, and wastage', 1),
(7, 'hr_manager', 'HR Manager', 'Employees, attendance, leave approvals, and payroll', 1),
(8, 'accountant', 'Accountant', 'Chart of accounts, AP/AR, expenses, and financial statements', 1),
(9, 'supervisor', 'Department Supervisor', 'Departmental operations and staff scheduling', 1),
(10, 'it_admin', 'IT Administrator', 'Technical system administration, backups, and security logs', 1),
(11, 'expense_payroll_officer', 'Expense & Payroll Officer', 'Permanent expenses (staff meal, fuel, utilities, firewood, charcoal, rent), disbursements, and payroll operations', 1);

INSERT IGNORE INTO accounts (code, name, account_type, normal_balance, balance) VALUES
('1000', 'Cash on Hand', 'Asset', 'Debit', 0.00),
('1010', 'Commercial Bank of Ethiopia (CBE)', 'Asset', 'Debit', 0.00),
('1020', 'Dashen / Abyssinia Bank Account', 'Asset', 'Debit', 0.00),
('1030', 'Telebirr Merchant Wallet', 'Asset', 'Debit', 0.00),
('1100', 'Accounts Receivable', 'Asset', 'Debit', 0.00),
('1200', 'Inventory Asset', 'Asset', 'Debit', 0.00),
('2000', 'Accounts Payable', 'Liability', 'Credit', 0.00),
('2100', 'Ethiopian VAT Payable (15%)', 'Liability', 'Credit', 0.00),
('2200', 'Salaries Payable', 'Liability', 'Credit', 0.00),
('3000', 'Owner Capital & Retained Earnings', 'Equity', 'Credit', 0.00),
('4000', 'Bakery & Patisserie Sales Revenue', 'Revenue', 'Credit', 0.00),
('4100', 'Sales Returns & Allowances', 'Revenue', 'Debit', 0.00),
('5000', 'Cost of Goods Sold', 'Expense', 'Debit', 0.00),
('5100', 'Production Wastage & Spoilage', 'Expense', 'Debit', 0.00),
('5200', 'Daily Kitchen Consumption Expense', 'Expense', 'Debit', 0.00),
('6000', 'Salaries & Wages Expense', 'Expense', 'Debit', 0.00),
('6100', 'Rent & Utilities Expense', 'Expense', 'Debit', 0.00),
('6200', 'Utilities & Equipment Maintenance', 'Expense', 'Debit', 0.00),
('6210', 'Fuel, Firewood & Charcoal Expense', 'Expense', 'Debit', 0.00),
('6300', 'General Operating Expense', 'Expense', 'Debit', 0.00),
('6310', 'Staff Meal & Welfare Expense', 'Expense', 'Debit', 0.00);

INSERT IGNORE INTO customers (id, code, name, customer_type, phone, credit_limit, balance, loyalty_points, is_active) VALUES
(1, 'CUST-000', 'Walk-in Retail Guest', 'Retail', '+251 00 000 0000', 0.00, 0.00, 0, 1);

SET FOREIGN_KEY_CHECKS = 1;
