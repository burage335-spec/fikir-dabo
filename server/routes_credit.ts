import crypto from 'node:crypto';
import { Router, type Request, type Response, type NextFunction } from 'express';
import {
  db,
  decryptCredential,
  encryptCredential,
  generateSystemPassword,
  hashPassword,
  verifyPassword,
} from './db.ts';
import {
  createNotification,
  logAudit,
  postJournalEntry,
  requireAuth,
  requirePermission,
} from './security.ts';

export const creditRouter = Router();

interface ClientProfile {
  id: number;
  code: string;
  name: string;
  customer_type: string;
  tin_number: string | null;
  contact_person: string | null;
  phone: string;
  email: string | null;
  address: string | null;
  credit_limit: number;
  balance: number;
  is_credit_client: boolean;
  portal_enabled: boolean;
  portal_username: string | null;
  profile_submitted_at: string | null;
  is_staff_admin?: boolean;
  staff_role?: string;
}

interface PortalStaffUser {
  id: number;
  username: string;
  full_name: string;
  email: string;
  role_slug: string;
}

declare global {
  namespace Express {
    interface Request {
      clientProfile?: ClientProfile;
      clientSessionToken?: string;
      portalStaffUser?: PortalStaffUser;
    }
  }
}

function matchesEnvAnchorPasscode(input: string): boolean {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (!envPasscode || !input) return false;
  const envHash = crypto.createHash('sha256').update(envPasscode, 'utf8').digest();
  const inputHash = crypto.createHash('sha256').update(String(input), 'utf8').digest();
  return crypto.timingSafeEqual(envHash, inputHash);
}

function mapStaffAdminProfile(u: PortalStaffUser): ClientProfile {
  return {
    id: 0,
    code: u.role_slug === 'owner' ? 'OWNER' : 'DEV',
    name: `${u.full_name} (Admin Access)`,
    customer_type: 'Portal Administrator',
    tin_number: null,
    contact_person: u.full_name,
    phone: '',
    email: u.email || null,
    address: 'FIKIR Bakery & Pastry HQ',
    credit_limit: 0,
    balance: 0,
    is_credit_client: true,
    portal_enabled: true,
    portal_username: u.username,
    profile_submitted_at: new Date().toISOString(),
    is_staff_admin: true,
    staff_role: u.role_slug,
  };
}

const DELIVERY_STATUSES = [
  'Pending',
  'Confirmed / In Production',
  'Ready for Delivery',
  'Delivered',
  'Cancelled',
] as const;

type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

const ALLOWED_PAYMENT_ACCOUNTS = new Set(['1000', '1010', '1020', '1030']);

function mapSafeClient(row: any): ClientProfile {
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    customer_type: row.customer_type,
    tin_number: row.tin_number || null,
    contact_person: row.contact_person || null,
    phone: row.phone || '',
    email: row.email || null,
    address: row.address || null,
    credit_limit: Number(row.credit_limit || 0),
    balance: Number(row.balance || 0),
    is_credit_client: Boolean(row.is_credit_client),
    portal_enabled: Boolean(row.portal_enabled),
    portal_username: row.portal_username || null,
    profile_submitted_at: row.profile_submitted_at || null,
  };
}

function loadClientById(customerId: number): ClientProfile | null {
  const row = db
    .prepare(
      `SELECT id, code, name, customer_type, tin_number, contact_person, phone, email, address,
              credit_limit, balance, is_credit_client, portal_enabled, portal_username,
              profile_submitted_at, is_active
       FROM customers
       WHERE id = ?`
    )
    .get(customerId) as any;
  if (!row || !row.is_active || !row.portal_enabled) return null;
  return mapSafeClient(row);
}

function requireClientAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  if (!token) {
    res.status(401).json({ error: 'Client portal sign-in required.' });
    return;
  }

  const sess = db
    .prepare('SELECT customer_id, expires_at FROM client_portal_sessions WHERE token = ?')
    .get(token) as { customer_id: number; expires_at: string } | undefined;

  if (sess) {
    if (new Date(sess.expires_at).getTime() < Date.now()) {
      db.prepare('DELETE FROM client_portal_sessions WHERE token = ?').run(token);
      res.status(401).json({ error: 'Client session expired. Please sign in again.' });
      return;
    }

    const client = loadClientById(sess.customer_id);
    if (!client) {
      res.status(401).json({ error: 'Client portal account is disabled or not found.' });
      return;
    }

    req.clientProfile = client;
    req.clientSessionToken = token;
    next();
    return;
  }

  // Fallback: check Owner / Developer portal session
  const staffSess = db
    .prepare('SELECT user_id, expires_at FROM client_portal_staff_sessions WHERE token = ?')
    .get(token) as { user_id: number; expires_at: string } | undefined;

  if (!staffSess) {
    res.status(401).json({ error: 'Invalid or expired client session.' });
    return;
  }
  if (new Date(staffSess.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM client_portal_staff_sessions WHERE token = ?').run(token);
    res.status(401).json({ error: 'Client session expired. Please sign in again.' });
    return;
  }

  const staffRow = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.email, u.is_active, r.slug as role_slug
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE u.id = ? LIMIT 1`
    )
    .get(staffSess.user_id) as (PortalStaffUser & { is_active: number }) | undefined;

  if (!staffRow || !staffRow.is_active || !['owner', 'developer'].includes(staffRow.role_slug)) {
    db.prepare('DELETE FROM client_portal_staff_sessions WHERE token = ?').run(token);
    res.status(401).json({ error: 'Admin portal account is inactive or unauthorized.' });
    return;
  }

  req.portalStaffUser = staffRow;
  req.clientProfile = mapStaffAdminProfile(staffRow);
  req.clientSessionToken = token;
  next();
}

function generateOrderNo(): string {
  const datePart = new Date().toISOString().slice(2, 10).replace(/-/g, '');
  const rand = crypto.randomInt(100, 999);
  return `CRO-${datePart}-${Date.now().toString().slice(-3)}${rand}`;
}

function computePaymentStatus(totalAmount: number, paidAmount: number): 'Unpaid' | 'Partial' | 'Paid' {
  if (paidAmount <= 0.009) return 'Unpaid';
  if (paidAmount + 0.01 >= totalAmount) return 'Paid';
  return 'Partial';
}

function hydrateCreditOrders(rows: any[]) {
  if (rows.length === 0) return [];
  const getItems = db.prepare('SELECT * FROM credit_order_items WHERE order_id = ? ORDER BY id ASC');
  const getPayments = db.prepare('SELECT * FROM credit_order_payments WHERE order_id = ? ORDER BY id DESC');
  return rows.map((o) => {
    const items = getItems.all(o.id) as any[];
    const payments = getPayments.all(o.id) as any[];
    const remaining = Math.max(0, Number((Number(o.total_amount || 0) - Number(o.paid_amount || 0)).toFixed(2)));
    return {
      ...o,
      total_amount: Number(o.total_amount || 0),
      paid_amount: Number(o.paid_amount || 0),
      remaining_amount: remaining,
      items,
      payments,
    };
  });
}

function createCreditOrderTransaction(params: {
  customerId: number;
  branchId: number | null;
  deliveryDate: string;
  notes: string;
  items: Array<{ productId: number; qty: number }>;
  submittedVia: 'Portal' | 'Staff';
  createdByUserId: number | null;
}) {
  const cust = db
    .prepare('SELECT * FROM customers WHERE id = ? AND is_active = 1')
    .get(params.customerId) as any;
  if (!cust) {
    throw new Error('Client account not found or inactive.');
  }

  if (!Array.isArray(params.items) || params.items.length === 0) {
    throw new Error('Please add at least one product to the order.');
  }

  const findProduct = db.prepare(
    "SELECT id, name, unit, selling_price, product_type, is_active FROM products WHERE id = ? AND is_active = 1"
  );

  const resolvedLines: Array<{
    productId: number;
    productName: string;
    unit: string;
    qty: number;
    unitPrice: number;
    lineTotal: number;
  }> = [];

  for (const raw of params.items) {
    const productId = Number(raw?.productId);
    const qty = Number(raw?.qty);
    if (!Number.isFinite(productId) || productId <= 0) {
      throw new Error('Invalid product selected.');
    }
    if (!Number.isFinite(qty) || qty <= 0) {
      throw new Error('Order quantity must be greater than zero.');
    }
    const prod = findProduct.get(productId) as any;
    if (!prod || prod.product_type !== 'Finished Good') {
      throw new Error('Only active finished goods can be ordered on credit.');
    }
    const unitPrice = Number(prod.selling_price || 0);
    const lineTotal = Number((qty * unitPrice).toFixed(2));
    resolvedLines.push({
      productId: prod.id,
      productName: prod.name,
      unit: prod.unit || 'pcs',
      qty: Number(qty.toFixed(2)),
      unitPrice,
      lineTotal,
    });
  }

  const totalAmount = Number(resolvedLines.reduce((sum, l) => sum + l.lineTotal, 0).toFixed(2));
  if (totalAmount <= 0) {
    throw new Error('Order total must be greater than zero.');
  }

  // Check exposure against credit limit (delivered AR + open unpaid orders)
  const openRow = db
    .prepare(
      `SELECT COALESCE(SUM(MAX(0, total_amount - paid_amount)), 0) as open_unpaid
       FROM credit_orders
       WHERE customer_id = ? AND delivery_status NOT IN ('Delivered', 'Cancelled')`
    )
    .get(cust.id) as { open_unpaid: number };

  const currentExposure = Number(cust.balance || 0) + Number(openRow?.open_unpaid || 0);
  const creditLimit = Number(cust.credit_limit || 0);
  if (creditLimit > 0 && currentExposure + totalAmount > creditLimit + 0.01) {
    const available = Math.max(0, creditLimit - currentExposure);
    throw new Error(
      `Order exceeds credit limit (${creditLimit.toLocaleString()} ETB). Available credit: ${available.toLocaleString()} ETB.`
    );
  }

  const orderNo = generateOrderNo();
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(params.deliveryDate)
    ? params.deliveryDate
    : new Date().toISOString().slice(0, 10);

  db.exec('BEGIN');
  try {
    const insOrder = db
      .prepare(
        `INSERT INTO credit_orders (
          order_no, customer_id, branch_id, delivery_date, total_amount, paid_amount,
          delivery_status, payment_status, notes, submitted_via, created_by_user_id
        ) VALUES (?, ?, ?, ?, ?, 0, 'Pending', 'Unpaid', ?, ?, ?)`
      )
      .run(
        orderNo,
        cust.id,
        params.branchId ?? null,
        cleanDate,
        totalAmount,
        params.notes.trim() || null,
        params.submittedVia,
        params.createdByUserId ?? null
      );

    const orderId = Number(insOrder.lastInsertRowid);
    const insItem = db.prepare(
      `INSERT INTO credit_order_items (order_id, product_id, product_name, unit, qty, unit_price, line_total)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    for (const line of resolvedLines) {
      insItem.run(orderId, line.productId, line.productName, line.unit, line.qty, line.unitPrice, line.lineTotal);
    }

    const totalQty = resolvedLines.reduce((s, l) => s + l.qty, 0);
    const msg = `${cust.name} placed credit order ${orderNo} (${totalQty} items · ${totalAmount.toLocaleString()} ETB) for delivery on ${cleanDate}.`;
    for (const role of ['production_manager', 'head_of_sales', 'owner', 'general_manager']) {
      createNotification('New B2B Credit Order', msg, 'Info', 'Credit Orders', role);
    }

    db.exec('COMMIT');
    const created = db
      .prepare(
        `SELECT co.*, c.name as customer_name, c.code as customer_code, c.tin_number, c.contact_person,
                c.phone as customer_phone, b.name as branch_name
         FROM credit_orders co
         JOIN customers c ON c.id = co.customer_id
         LEFT JOIN branches b ON b.id = co.branch_id
         WHERE co.id = ?`
      )
      .get(orderId) as any;
    return hydrateCreditOrders([created])[0];
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// ==================== CLIENT PORTAL ROUTES (ISOLATED CLIENT AUTH) ====================
creditRouter.post('/client-portal/login', (req, res) => {
  const { username, password } = req.body || {};
  const cleanUser = String(username || '').trim().toLowerCase();
  const rawPass = typeof password === 'string' ? password : '';

  if (!cleanUser || !rawPass) {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }

  const row = db
    .prepare(
      `SELECT id, code, name, customer_type, tin_number, contact_person, phone, email, address,
              credit_limit, balance, is_credit_client, portal_enabled, portal_username,
              portal_password_hash, profile_submitted_at, is_active
       FROM customers
       WHERE LOWER(portal_username) = LOWER(?)
       LIMIT 1`
    )
    .get(cleanUser) as any;

  if (row && row.is_active && row.portal_enabled && row.portal_password_hash && verifyPassword(rawPass, row.portal_password_hash)) {
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    db.prepare(
      'INSERT INTO client_portal_sessions (token, customer_id, ip_address, user_agent, expires_at) VALUES (?, ?, ?, ?, ?)'
    ).run(token, row.id, req.ip || '127.0.0.1', req.headers['user-agent'] || 'Client Portal', expiresAt);

    logAudit({ id: null, username: `client:${row.portal_username}` }, 'Client Portal', 'Client Signed In', 'Customer', row.code, row.name);
    res.json({ token, client: mapSafeClient(row) });
    return;
  }

  // Allow Owner & Developer to sign into the B2B Client Portal using their exact same ERP username & password
  const staffRow = db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.email, u.password_hash, u.is_active, r.slug as role_slug
       FROM users u
       JOIN roles r ON r.id = u.role_id
       WHERE LOWER(u.username) = LOWER(?) AND r.slug IN ('owner', 'developer')
       LIMIT 1`
    )
    .get(cleanUser) as (PortalStaffUser & { password_hash: string; is_active: number }) | undefined;

  if (
    staffRow &&
    staffRow.is_active &&
    (verifyPassword(rawPass, staffRow.password_hash) || matchesEnvAnchorPasscode(rawPass))
  ) {
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
    db.prepare(
      'INSERT INTO client_portal_staff_sessions (token, user_id, ip_address, user_agent, expires_at) VALUES (?, ?, ?, ?, ?)'
    ).run(token, staffRow.id, req.ip || '127.0.0.1', req.headers['user-agent'] || 'Client Portal (Admin)', expiresAt);

    logAudit(
      { id: staffRow.id, username: staffRow.username },
      'Client Portal',
      'Admin Signed In to B2B Portal',
      'User',
      staffRow.username,
      `${staffRow.role_slug} portal access`
    );
    res.json({ token, client: mapStaffAdminProfile(staffRow) });
    return;
  }

  res.status(401).json({ error: 'Invalid client portal username or password.' });
});

creditRouter.post('/client-portal/logout', requireClientAuth, (req, res) => {
  if (req.clientSessionToken) {
    db.prepare('DELETE FROM client_portal_sessions WHERE token = ?').run(req.clientSessionToken);
    db.prepare('DELETE FROM client_portal_staff_sessions WHERE token = ?').run(req.clientSessionToken);
  }
  res.json({ ok: true });
});

creditRouter.get('/client-portal/me', requireClientAuth, (req, res) => {
  const client = req.clientProfile!;

  if (req.portalStaffUser) {
    const openRow = db
      .prepare(
        `SELECT COALESCE(SUM(MAX(0, total_amount - paid_amount)), 0) as open_unpaid
         FROM credit_orders
         WHERE delivery_status NOT IN ('Delivered', 'Cancelled')`
      )
      .get() as { open_unpaid: number };
    const totalsRow = db
      .prepare(
        `SELECT COALESCE(SUM(total_amount), 0) as total_ordered,
                COALESCE(SUM(paid_amount), 0) as total_paid,
                COALESCE(SUM(MAX(0, total_amount - paid_amount)), 0) as total_remaining
         FROM credit_orders
         WHERE delivery_status != 'Cancelled'`
      )
      .get() as { total_ordered: number; total_paid: number; total_remaining: number };
    const arRow = db
      .prepare('SELECT COALESCE(SUM(balance), 0) as total_ar FROM customers WHERE is_credit_client = 1')
      .get() as { total_ar: number };

    res.json({
      ...client,
      balance: Number(arRow?.total_ar || 0),
      pending_order_total: Number(openRow?.open_unpaid || 0),
      total_ordered: Number(totalsRow?.total_ordered || 0),
      total_paid: Number(totalsRow?.total_paid || 0),
      total_remaining: Number(totalsRow?.total_remaining || 0),
      available_credit: 0,
    });
    return;
  }

  const openRow = db
    .prepare(
      `SELECT COALESCE(SUM(MAX(0, total_amount - paid_amount)), 0) as open_unpaid
       FROM credit_orders
       WHERE customer_id = ? AND delivery_status NOT IN ('Delivered', 'Cancelled')`
    )
    .get(client.id) as { open_unpaid: number };

  const totalsRow = db
    .prepare(
      `SELECT COALESCE(SUM(total_amount), 0) as total_ordered,
              COALESCE(SUM(paid_amount), 0) as total_paid,
              COALESCE(SUM(MAX(0, total_amount - paid_amount)), 0) as total_remaining
       FROM credit_orders
       WHERE customer_id = ? AND delivery_status != 'Cancelled'`
    )
    .get(client.id) as { total_ordered: number; total_paid: number; total_remaining: number };

  res.json({
    ...client,
    pending_order_total: Number(openRow?.open_unpaid || 0),
    total_ordered: Number(totalsRow?.total_ordered || 0),
    total_paid: Number(totalsRow?.total_paid || 0),
    total_remaining: Number(totalsRow?.total_remaining || 0),
    available_credit:
      client.credit_limit > 0
        ? Math.max(0, Number((client.credit_limit - client.balance - Number(openRow?.open_unpaid || 0)).toFixed(2)))
        : 0,
  });
});

creditRouter.put('/client-portal/profile', requireClientAuth, (req, res) => {
  if (req.portalStaffUser) {
    res.status(400).json({ error: 'Admin accounts manage B2B client profiles from ERP → Credit Orders → Client Profiles.' });
    return;
  }
  const client = req.clientProfile!;
  const { tinNumber, contactPerson, phone, email, address } = req.body || {};

  const cleanTin = String(tinNumber || '').trim();
  const cleanContact = String(contactPerson || '').trim();
  const cleanPhone = String(phone || '').trim();
  const cleanEmail = email ? String(email).trim().toLowerCase() : null;
  const cleanAddress = address ? String(address).trim() : null;

  if (!cleanTin) {
    res.status(400).json({ error: 'TIN Number is required.' });
    return;
  }
  if (!cleanContact) {
    res.status(400).json({ error: 'Contact person name is required.' });
    return;
  }
  if (!cleanPhone) {
    res.status(400).json({ error: 'Contact phone number is required.' });
    return;
  }

  db.prepare(
    `UPDATE customers
     SET tin_number = ?,
         contact_person = ?,
         phone = ?,
         email = ?,
         address = COALESCE(?, address),
         profile_submitted_at = datetime('now')
     WHERE id = ?`
  ).run(cleanTin, cleanContact, cleanPhone, cleanEmail, cleanAddress, client.id);

  for (const role of ['head_of_sales', 'owner', 'general_manager']) {
    createNotification(
      'Client Profile Submitted',
      `${client.name} updated profile (TIN: ${cleanTin} · Contact: ${cleanContact} · Phone: ${cleanPhone}).`,
      'Info',
      'Credit Orders',
      role
    );
  }
  logAudit({ id: null, username: `client:${client.portal_username}` }, 'Client Portal', 'Submitted Client Profile', 'Customer', client.code, `TIN: ${cleanTin} · ${cleanContact}`);

  res.json(loadClientById(client.id));
});

creditRouter.get('/client-portal/catalog', requireClientAuth, (req, res) => {
  const products = db
    .prepare(
      `SELECT p.id, p.code, p.name, p.unit, p.selling_price, p.image_url, c.name as category_name
       FROM products p
       JOIN categories c ON c.id = p.category_id
       WHERE p.is_active = 1 AND p.product_type = 'Finished Good'
       ORDER BY p.selling_price ASC, p.name ASC`
    )
    .all();

  const branches = db
    .prepare('SELECT id, code, name, address FROM branches WHERE is_active = 1 ORDER BY id ASC')
    .all();

  const creditClients = req.portalStaffUser
    ? db
        .prepare(
          `SELECT id, code, name, tin_number, contact_person, phone, address, credit_limit, balance
           FROM customers
           WHERE is_active = 1 AND (is_credit_client = 1 OR portal_enabled = 1)
           ORDER BY name ASC`
        )
        .all()
    : undefined;

  res.json({ products, branches, ...(creditClients ? { creditClients } : {}) });
});

creditRouter.get('/client-portal/orders', requireClientAuth, (req, res) => {
  if (req.portalStaffUser) {
    const rows = db
      .prepare(
        `SELECT co.*, c.name as customer_name, c.code as customer_code, c.tin_number,
                c.contact_person, c.phone as customer_phone, c.address as customer_address,
                b.name as branch_name
         FROM credit_orders co
         JOIN customers c ON c.id = co.customer_id
         LEFT JOIN branches b ON b.id = co.branch_id
         ORDER BY co.id DESC
         LIMIT 200`
      )
      .all() as any[];
    res.json(hydrateCreditOrders(rows));
    return;
  }

  const client = req.clientProfile!;
  const rows = db
    .prepare(
      `SELECT co.*, c.name as customer_name, c.code as customer_code, c.tin_number,
              c.contact_person, c.phone as customer_phone, c.address as customer_address,
              b.name as branch_name
       FROM credit_orders co
       JOIN customers c ON c.id = co.customer_id
       LEFT JOIN branches b ON b.id = co.branch_id
       WHERE co.customer_id = ?
       ORDER BY co.id DESC`
    )
    .all(client.id) as any[];
  res.json(hydrateCreditOrders(rows));
});

creditRouter.post('/client-portal/orders', requireClientAuth, (req, res) => {
  const { customerId, branchId, deliveryDate, notes, items } = req.body || {};
  const targetCustomerId = req.portalStaffUser ? Number(customerId) : req.clientProfile!.id;
  if (!targetCustomerId || !Number.isFinite(targetCustomerId)) {
    res.status(400).json({ error: 'Please select a B2B credit client for this order.' });
    return;
  }

  try {
    const order = createCreditOrderTransaction({
      customerId: targetCustomerId,
      branchId: branchId ? Number(branchId) : null,
      deliveryDate: typeof deliveryDate === 'string' ? deliveryDate : new Date().toISOString().slice(0, 10),
      notes: typeof notes === 'string' ? notes : '',
      items: Array.isArray(items) ? items : [],
      submittedVia: 'Portal',
      createdByUserId: req.portalStaffUser?.id ?? null,
    });
    logAudit(
      req.portalStaffUser
        ? { id: req.portalStaffUser.id, username: req.portalStaffUser.username }
        : { id: null, username: `client:${req.clientProfile!.portal_username}` },
      'Client Portal',
      'Placed Credit Order',
      'CreditOrder',
      order.order_no,
      `${order.customer_name} · ${order.total_amount} ETB`
    );
    res.status(201).json(order);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

// ==================== STAFF CREDIT ORDERS & PRODUCTION DEMAND ====================
creditRouter.get('/credit-orders', requireAuth, requirePermission('credit_orders', 'view'), (req, res) => {
  const deliveryStatus = typeof req.query.deliveryStatus === 'string' ? req.query.deliveryStatus : '';
  const paymentStatus = typeof req.query.paymentStatus === 'string' ? req.query.paymentStatus : '';
  const deliveryDate = typeof req.query.deliveryDate === 'string' ? req.query.deliveryDate : '';
  const customerId = req.query.customerId ? Number(req.query.customerId) : null;
  const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';

  const clauses: string[] = ['1=1'];
  const args: any[] = [];

  if (deliveryStatus && deliveryStatus !== 'all') {
    clauses.push('co.delivery_status = ?');
    args.push(deliveryStatus);
  }
  if (paymentStatus && paymentStatus !== 'all') {
    clauses.push('co.payment_status = ?');
    args.push(paymentStatus);
  }
  if (deliveryDate) {
    clauses.push('co.delivery_date = ?');
    args.push(deliveryDate);
  }
  if (customerId) {
    clauses.push('co.customer_id = ?');
    args.push(customerId);
  }
  if (search) {
    clauses.push('(LOWER(co.order_no) LIKE ? OR LOWER(c.name) LIKE ? OR LOWER(COALESCE(c.contact_person, \'\')) LIKE ? OR LOWER(COALESCE(c.tin_number, \'\')) LIKE ?)');
    const like = `%${search}%`;
    args.push(like, like, like, like);
  }

  const rows = db
    .prepare(
      `SELECT co.*,
              c.name as customer_name, c.code as customer_code, c.tin_number, c.contact_person,
              c.phone as customer_phone, c.credit_limit, c.balance as customer_balance,
              b.name as branch_name
       FROM credit_orders co
       JOIN customers c ON c.id = co.customer_id
       LEFT JOIN branches b ON b.id = co.branch_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY CASE WHEN co.delivery_status = 'Pending' THEN 0
                     WHEN co.delivery_status = 'Confirmed / In Production' THEN 1
                     WHEN co.delivery_status = 'Ready for Delivery' THEN 2
                     ELSE 3 END,
                co.delivery_date ASC,
                co.id DESC`
    )
    .all(...args) as any[];

  res.json(hydrateCreditOrders(rows));
});

creditRouter.get('/credit-orders/production-summary', requireAuth, (req, res) => {
  const user = req.authUser!;
  const hasAccess =
    user.role_slug === 'owner' ||
    user.role_slug === 'developer' ||
    user.permissions['credit_orders']?.view ||
    user.permissions['production']?.view ||
    user.permissions['production_planning']?.view;
  if (!hasAccess) {
    res.status(403).json({ error: 'Permission denied.' });
    return;
  }

  const deliveryDate = typeof req.query.date === 'string' && req.query.date ? req.query.date : '';
  const clauses = ["co.delivery_status IN ('Pending', 'Confirmed / In Production', 'Ready for Delivery')"];
  const args: any[] = [];
  if (deliveryDate) {
    clauses.push('co.delivery_date = ?');
    args.push(deliveryDate);
  }

  const rows = db
    .prepare(
      `SELECT coi.product_id, coi.product_name, coi.unit, coi.qty, coi.line_total,
              co.id as order_id, co.order_no, co.delivery_date, co.delivery_status,
              c.id as customer_id, c.name as customer_name,
              COALESCE(cat.name, 'Finished Goods') as category_name
       FROM credit_order_items coi
       JOIN credit_orders co ON co.id = coi.order_id
       JOIN customers c ON c.id = co.customer_id
       LEFT JOIN products p ON p.id = coi.product_id
       LEFT JOIN categories cat ON cat.id = p.category_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY coi.product_name ASC, co.delivery_date ASC`
    )
    .all(...args) as any[];

  const productMap = new Map<
    number,
    {
      product_id: number;
      product_name: string;
      category_name: string;
      unit: string;
      total_qty: number;
      total_value: number;
      order_ids: Set<number>;
      pending_qty: number;
      in_production_qty: number;
      ready_qty: number;
      clients: Array<{
        order_no: string;
        customer_name: string;
        delivery_date: string;
        delivery_status: string;
        qty: number;
      }>;
    }
  >();

  const uniqueOrders = new Set<number>();
  const uniqueClients = new Set<number>();

  for (const r of rows) {
    uniqueOrders.add(r.order_id);
    uniqueClients.add(r.customer_id);
    let entry = productMap.get(r.product_id);
    if (!entry) {
      entry = {
        product_id: r.product_id,
        product_name: r.product_name,
        category_name: r.category_name,
        unit: r.unit,
        total_qty: 0,
        total_value: 0,
        order_ids: new Set(),
        pending_qty: 0,
        in_production_qty: 0,
        ready_qty: 0,
        clients: [],
      };
      productMap.set(r.product_id, entry);
    }
    const qty = Number(r.qty || 0);
    entry.total_qty = Number((entry.total_qty + qty).toFixed(2));
    entry.total_value = Number((entry.total_value + Number(r.line_total || 0)).toFixed(2));
    entry.order_ids.add(r.order_id);
    if (r.delivery_status === 'Pending') entry.pending_qty = Number((entry.pending_qty + qty).toFixed(2));
    else if (r.delivery_status === 'Confirmed / In Production') entry.in_production_qty = Number((entry.in_production_qty + qty).toFixed(2));
    else if (r.delivery_status === 'Ready for Delivery') entry.ready_qty = Number((entry.ready_qty + qty).toFixed(2));

    entry.clients.push({
      order_no: r.order_no,
      customer_name: r.customer_name,
      delivery_date: r.delivery_date,
      delivery_status: r.delivery_status,
      qty,
    });
  }

  const products = Array.from(productMap.values())
    .map((e) => ({
      product_id: e.product_id,
      product_name: e.product_name,
      category_name: e.category_name,
      unit: e.unit,
      total_qty: e.total_qty,
      total_value: e.total_value,
      order_count: e.order_ids.size,
      pending_qty: e.pending_qty,
      in_production_qty: e.in_production_qty,
      ready_qty: e.ready_qty,
      clients: e.clients,
    }))
    .sort((a, b) => b.total_qty - a.total_qty);

  res.json({
    date: deliveryDate || 'all',
    activeOrderCount: uniqueOrders.size,
    clientCount: uniqueClients.size,
    totalUnitsOrdered: Number(products.reduce((s, p) => s + p.total_qty, 0).toFixed(2)),
    totalOrderValue: Number(products.reduce((s, p) => s + p.total_value, 0).toFixed(2)),
    products,
  });
});

creditRouter.post('/credit-orders', requireAuth, requirePermission('credit_orders', 'create'), (req, res) => {
  const { customerId, branchId, deliveryDate, notes, items } = req.body || {};
  try {
    const order = createCreditOrderTransaction({
      customerId: Number(customerId),
      branchId: branchId ? Number(branchId) : req.authUser!.branch_id,
      deliveryDate: typeof deliveryDate === 'string' ? deliveryDate : new Date().toISOString().slice(0, 10),
      notes: typeof notes === 'string' ? notes : '',
      items: Array.isArray(items) ? items : [],
      submittedVia: 'Staff',
      createdByUserId: req.authUser!.id,
    });
    logAudit(req.authUser!, 'Credit Orders', 'Created B2B Credit Order', 'CreditOrder', order.order_no, `${order.customer_name} · ${order.total_amount} ETB`);
    res.status(201).json(order);
  } catch (err: any) {
    res.status(400).json({ error: err.message });
  }
});

creditRouter.patch('/credit-orders/:id/delivery', requireAuth, requirePermission('credit_orders', 'edit'), (req, res) => {
  const orderId = Number(req.params.id);
  const { deliveryStatus, deliveryDate, notes } = req.body || {};

  if (!DELIVERY_STATUSES.includes(deliveryStatus as DeliveryStatus)) {
    res.status(400).json({ error: 'Invalid delivery status.' });
    return;
  }

  const order = db
    .prepare(
      `SELECT co.*, c.name as customer_name, c.code as customer_code
       FROM credit_orders co
       JOIN customers c ON c.id = co.customer_id
       WHERE co.id = ?`
    )
    .get(orderId) as any;

  if (!order) {
    res.status(404).json({ error: 'Credit order not found.' });
    return;
  }

  const prevStatus = order.delivery_status as DeliveryStatus;
  const nextStatus = deliveryStatus as DeliveryStatus;

  if (prevStatus === 'Cancelled' && nextStatus !== 'Cancelled') {
    res.status(400).json({ error: 'Cancelled orders cannot be reopened.' });
    return;
  }
  if (nextStatus === 'Cancelled' && Number(order.paid_amount || 0) > 0) {
    res.status(400).json({ error: 'Cannot cancel an order that already has recorded payments.' });
    return;
  }

  db.exec('BEGIN');
  try {
    const cleanDate =
      typeof deliveryDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)
        ? deliveryDate
        : order.delivery_date;

    const transitioningToDelivered = prevStatus !== 'Delivered' && nextStatus === 'Delivered';
    const reversingDelivered = prevStatus === 'Delivered' && nextStatus === 'Cancelled';

    db.prepare(
      `UPDATE credit_orders
       SET delivery_status = ?,
           delivery_date = ?,
           notes = COALESCE(?, notes),
           delivered_at = CASE WHEN ? THEN datetime('now') ELSE delivered_at END,
           updated_at = datetime('now')
       WHERE id = ?`
    ).run(nextStatus, cleanDate, typeof notes === 'string' ? notes.trim() : null, transitioningToDelivered ? 1 : 0, orderId);

    // Post AR + Sales Revenue when goods are actually delivered on credit
    if (transitioningToDelivered) {
      const remainingToAR = Number(order.total_amount || 0);
      if (remainingToAR > 0) {
        const unpaidAfterPrepay = Math.max(0, Number((remainingToAR - Number(order.paid_amount || 0)).toFixed(2)));
        if (unpaidAfterPrepay > 0) {
          db.prepare('UPDATE customers SET balance = balance + ? WHERE id = ?').run(unpaidAfterPrepay, order.customer_id);
        }
        postJournalEntry({
          date: new Date().toISOString().slice(0, 10),
          description: `Credit Sale Delivery · ${order.order_no} (${order.customer_name})`,
          sourceModule: 'Credit Orders',
          sourceId: order.order_no,
          branchId: order.branch_id ?? req.authUser!.branch_id,
          createdBy: req.authUser!.id,
          lines: [
            { accountCode: '1100', debit: remainingToAR, credit: 0, memo: `AR from ${order.customer_name}` },
            { accountCode: '4000', debit: 0, credit: remainingToAR, memo: `Credit Sales Revenue ${order.order_no}` },
          ],
        });
      }
    }

    if (reversingDelivered) {
      const revAmt = Number(order.total_amount || 0);
      if (revAmt > 0) {
        db.prepare('UPDATE customers SET balance = MAX(0, balance - ?) WHERE id = ?').run(revAmt, order.customer_id);
        postJournalEntry({
          date: new Date().toISOString().slice(0, 10),
          description: `Cancelled Credit Delivery · ${order.order_no} (${order.customer_name})`,
          sourceModule: 'Credit Orders',
          sourceId: order.order_no,
          branchId: order.branch_id ?? req.authUser!.branch_id,
          createdBy: req.authUser!.id,
          lines: [
            { accountCode: '4100', debit: revAmt, credit: 0, memo: `Sales Return/Cancel ${order.order_no}` },
            { accountCode: '1100', debit: 0, credit: revAmt, memo: `Reversal for ${order.customer_name}` },
          ],
        });
      }
    }

    logAudit(
      req.authUser!,
      'Credit Orders',
      'Updated Delivery Status',
      'CreditOrder',
      order.order_no,
      `${prevStatus} -> ${nextStatus}`
    );

    db.exec('COMMIT');
    const updated = db
      .prepare(
        `SELECT co.*, c.name as customer_name, c.code as customer_code, c.tin_number, c.contact_person,
                c.phone as customer_phone, b.name as branch_name
         FROM credit_orders co
         JOIN customers c ON c.id = co.customer_id
         LEFT JOIN branches b ON b.id = co.branch_id
         WHERE co.id = ?`
      )
      .get(orderId) as any;
    res.json(hydrateCreditOrders([updated])[0]);
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

creditRouter.post('/credit-orders/:id/payments', requireAuth, requirePermission('credit_orders', 'approve'), (req, res) => {
  const orderId = Number(req.params.id);
  const { amount, paymentMethod, paymentAccountCode, referenceNo, notes } = req.body || {};

  const payAmt = Number(amount || 0);
  if (!Number.isFinite(payAmt) || payAmt <= 0) {
    res.status(400).json({ error: 'Payment amount must be greater than zero.' });
    return;
  }

  const accCode = ALLOWED_PAYMENT_ACCOUNTS.has(String(paymentAccountCode || ''))
    ? String(paymentAccountCode)
    : '1010';
  const method = String(paymentMethod || 'Bank Transfer').trim() || 'Bank Transfer';

  const order = db
    .prepare(
      `SELECT co.*, c.name as customer_name, c.code as customer_code
       FROM credit_orders co
       JOIN customers c ON c.id = co.customer_id
       WHERE co.id = ?`
    )
    .get(orderId) as any;

  if (!order) {
    res.status(404).json({ error: 'Credit order not found.' });
    return;
  }
  if (order.delivery_status === 'Cancelled') {
    res.status(400).json({ error: 'Cannot record payment for a cancelled order.' });
    return;
  }

  const remaining = Number((Number(order.total_amount || 0) - Number(order.paid_amount || 0)).toFixed(2));
  if (payAmt > remaining + 0.01) {
    res.status(400).json({ error: `Payment exceeds remaining balance (${remaining.toFixed(2)} ETB).` });
    return;
  }

  const newPaid = Number((Number(order.paid_amount || 0) + payAmt).toFixed(2));
  const newPayStatus = computePaymentStatus(Number(order.total_amount || 0), newPaid);

  db.exec('BEGIN');
  try {
    db.prepare(
      `INSERT INTO credit_order_payments (
        order_id, customer_id, amount, payment_method, payment_account_code,
        reference_no, notes, recorded_by_user_id, recorded_by_name
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      orderId,
      order.customer_id,
      payAmt,
      method,
      accCode,
      referenceNo ? String(referenceNo).trim() : null,
      notes ? String(notes).trim() : null,
      req.authUser!.id,
      req.authUser!.full_name
    );

    db.prepare(
      `UPDATE credit_orders
       SET paid_amount = ?, payment_status = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(newPaid, newPayStatus, orderId);

    // If order is already delivered, reduce AR balance
    if (order.delivery_status === 'Delivered') {
      db.prepare('UPDATE customers SET balance = MAX(0, balance - ?) WHERE id = ?').run(payAmt, order.customer_id);
    }

    postJournalEntry({
      date: new Date().toISOString().slice(0, 10),
      description: `Credit Order Payment · ${order.order_no} (${order.customer_name})`,
      sourceModule: 'Credit Orders',
      sourceId: order.order_no,
      branchId: order.branch_id ?? req.authUser!.branch_id,
      createdBy: req.authUser!.id,
      lines: [
        { accountCode: accCode, debit: payAmt, credit: 0, memo: `${method}${referenceNo ? ` (${referenceNo})` : ''} from ${order.customer_name}` },
        { accountCode: '1100', debit: 0, credit: payAmt, memo: `Settlement ${order.order_no}` },
      ],
    });

    for (const role of ['owner', 'general_manager', 'accountant', 'head_of_sales']) {
      createNotification(
        'Credit Order Payment Submitted',
        `${req.authUser!.full_name} recorded ${payAmt.toLocaleString()} ETB (${method}) for ${order.customer_name} · ${order.order_no} (${newPayStatus}).`,
        'Info',
        'Credit Orders',
        role
      );
    }
    logAudit(
      req.authUser!,
      'Credit Orders',
      'Submitted Credit Payment',
      'CreditOrder',
      order.order_no,
      `${payAmt} ETB via ${method} · Status: ${newPayStatus}`
    );

    db.exec('COMMIT');
    const updated = db
      .prepare(
        `SELECT co.*, c.name as customer_name, c.code as customer_code, c.tin_number, c.contact_person,
                c.phone as customer_phone, b.name as branch_name
         FROM credit_orders co
         JOIN customers c ON c.id = co.customer_id
         LEFT JOIN branches b ON b.id = co.branch_id
         WHERE co.id = ?`
      )
      .get(orderId) as any;
    res.json(hydrateCreditOrders([updated])[0]);
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

// ==================== CLIENT PROFILE & PORTAL CREDENTIALS MANAGEMENT ====================
creditRouter.put('/customers/:id/profile', requireAuth, requirePermission('customers', 'edit'), (req, res) => {
  const custId = Number(req.params.id);
  const { name, tinNumber, contactPerson, phone, email, address, creditLimit, isCreditClient, portalEnabled } = req.body || {};

  const existing = db.prepare('SELECT * FROM customers WHERE id = ?').get(custId) as any;
  if (!existing) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }

  const nextName = name !== undefined && String(name).trim() ? String(name).trim() : existing.name;
  const nextTin = tinNumber !== undefined ? (String(tinNumber).trim() || null) : existing.tin_number;
  const nextContact = contactPerson !== undefined ? (String(contactPerson).trim() || null) : existing.contact_person;
  const nextPhone = phone !== undefined ? String(phone).trim() : existing.phone;
  const nextEmail = email !== undefined ? (String(email).trim().toLowerCase() || null) : existing.email;
  const nextAddr = address !== undefined ? (String(address).trim() || null) : existing.address;
  const nextLimit = creditLimit !== undefined ? Math.max(0, Number(creditLimit || 0)) : Number(existing.credit_limit || 0);
  const nextCreditFlag = isCreditClient !== undefined ? (isCreditClient ? 1 : 0) : existing.is_credit_client;
  const nextPortalFlag = portalEnabled !== undefined ? (portalEnabled ? 1 : 0) : existing.portal_enabled;

  db.prepare(
    `UPDATE customers
     SET name = ?,
         tin_number = ?,
         contact_person = ?,
         phone = ?,
         email = ?,
         address = ?,
         credit_limit = ?,
         is_credit_client = ?,
         portal_enabled = ?,
         customer_type = CASE WHEN ? = 1 THEN 'Credit Client' ELSE customer_type END,
         profile_submitted_at = COALESCE(profile_submitted_at, CASE WHEN ? IS NOT NULL AND ? != '' THEN datetime('now') ELSE NULL END)
     WHERE id = ?`
  ).run(
    nextName,
    nextTin,
    nextContact,
    nextPhone,
    nextEmail,
    nextAddr,
    nextLimit,
    nextCreditFlag,
    nextPortalFlag,
    nextCreditFlag,
    nextTin,
    nextPhone,
    custId
  );

  logAudit(req.authUser!, 'Customers', 'Updated Client Profile', 'Customer', existing.code, `TIN: ${nextTin || '-'} · Contact: ${nextContact || '-'}`);
  const row = db
    .prepare(
      `SELECT id, code, name, customer_type, tin_number, contact_person, phone, email, address,
              credit_limit, balance, loyalty_points, is_active, is_credit_client,
              portal_enabled, portal_username, profile_submitted_at
       FROM customers WHERE id = ?`
    )
    .get(custId);
  res.json(row);
});

creditRouter.post('/customers/:id/portal-credentials', requireAuth, requirePermission('customers', 'edit'), (req, res) => {
  const custId = Number(req.params.id);
  const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(custId) as any;
  if (!cust) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }

  let username = cust.portal_username ? String(cust.portal_username).trim().toLowerCase() : '';
  if (!username) {
    const slugBase = String(cust.name || 'client')
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .join('.')
      .slice(0, 22) || 'client';
    username = slugBase;
    const check = db.prepare('SELECT id FROM customers WHERE LOWER(portal_username) = LOWER(?) AND id != ?');
    let counter = 2;
    while (check.get(username, custId)) {
      username = `${slugBase.slice(0, 18)}${counter}`;
      counter++;
    }
  }

  const freshPw = generateSystemPassword();
  db.prepare(
    `UPDATE customers
     SET portal_username = ?,
         portal_password_hash = ?,
         portal_credential_cipher = ?,
         portal_enabled = 1,
         is_credit_client = 1
     WHERE id = ?`
  ).run(username, hashPassword(freshPw), encryptCredential(freshPw), custId);

  logAudit(req.authUser!, 'Customers', 'Generated Client Portal Credentials', 'Customer', cust.code, `Username: ${username}`);
  res.json({
    id: cust.id,
    code: cust.code,
    name: cust.name,
    portal_username: username,
    portal_password: freshPw,
  });
});

// Helper used by GET /customers to include decrypted portal password only for authorized staff
export function attachCustomerPortalMeta(rows: any[], canViewSecrets: boolean) {
  return rows.map((r) => {
    const { portal_password_hash: _hash, portal_credential_cipher: cipher, ...rest } = r;
    return {
      ...rest,
      is_credit_client: Boolean(rest.is_credit_client),
      portal_enabled: Boolean(rest.portal_enabled),
      portal_password: canViewSecrets ? decryptCredential(cipher) : null,
    };
  });
}
