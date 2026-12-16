import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  username: text('username').notNull().unique(),
  fullName: text('full_name').notNull(),
  email: text('email').notNull().unique(),
  roleSlug: text('role_slug').notNull().default('pos_cashier'),
  branchId: integer('branch_id').notNull().default(1),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const branches = pgTable('branches', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  address: text('address').notNull(),
  phone: text('phone').notNull(),
  managerName: text('manager_name').notNull(),
  isMain: boolean('is_main').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow(),
});

export const products = pgTable('products', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  barcode: text('barcode').notNull().unique(),
  name: text('name').notNull(),
  productType: text('product_type').notNull().default('Finished Good'),
  unit: text('unit').notNull().default('pcs'),
  costPrice: doublePrecision('cost_price').notNull().default(0),
  sellingPrice: doublePrecision('selling_price').notNull().default(0),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow(),
});

export const employees = pgTable('employees', {
  id: serial('id').primaryKey(),
  empCode: text('emp_code').notNull().unique(),
  fullName: text('full_name').notNull(),
  fullNameAm: text('full_name_am'),
  position: text('position').notNull(),
  positionAm: text('position_am'),
  branchId: integer('branch_id').notNull().default(1),
  basicSalary: doublePrecision('basic_salary').notNull().default(0),
  status: text('status').notNull().default('Active'),
});

export const posTransactions = pgTable('pos_transactions', {
  id: serial('id').primaryKey(),
  receiptNo: text('receipt_no').notNull().unique(),
  branchId: integer('branch_id').notNull().default(1),
  totalAmount: doublePrecision('total_amount').notNull().default(0),
  paymentMethod: text('payment_method').notNull(),
  status: text('status').notNull().default('Completed'),
  createdAt: text('created_at').notNull(),
});

export const erpSnapshots = pgTable('erp_snapshots', {
  key: text('key').primaryKey(),
  version: integer('version').notNull().default(1),
  payloadGzipB64: text('payload_gzip_b64').notNull(),
  checksumSha256: text('checksum_sha256').notNull(),
  updatedBy: text('updated_by').notNull().default('system'),
  updatedAt: timestamp('updated_at').defaultNow(),
});
