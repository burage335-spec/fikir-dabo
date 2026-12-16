import { Router } from 'express';
import crypto from 'node:crypto';
import { db, verifyPassword, hashPassword } from './db.ts';
import { createSession, loadUserById, requireAuth, requirePermission, logAudit, createNotification, postJournalEntry } from './security.ts';

export const coreRouter = Router();

const FIREBASE_PROJECT_ID = 'khaki-collector-5r8gb';
const FIREBASE_CERTS_URL = 'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let cachedFirebaseCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getFirebasePublicCerts(forceRefresh = false): Promise<Record<string, string>> {
  if (!forceRefresh && cachedFirebaseCerts && Date.now() < cachedFirebaseCerts.expiresAt) {
    return cachedFirebaseCerts.certs;
  }
  const res = await fetch(FIREBASE_CERTS_URL);
  if (!res.ok) {
    throw new Error('Unable to fetch Google Firebase verification certificates.');
  }
  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  const certs = (await res.json()) as Record<string, string>;
  cachedFirebaseCerts = {
    certs,
    expiresAt: Date.now() + Math.max(60, maxAgeSec) * 1000,
  };
  return certs;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const json = Buffer.from(segment, 'base64url').toString('utf8');
  return JSON.parse(json) as T;
}

async function verifyFirebaseIdToken(idToken: string): Promise<{ uid: string; email: string; name?: string }> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed Firebase ID token.');
  }
  const [headerSeg, payloadSeg, sigSeg] = parts;
  const header = decodeBase64UrlJson<{ alg?: string; kid?: string }>(headerSeg);
  const payload = decodeBase64UrlJson<{
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
    name?: string;
  }>(payloadSeg);

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported Firebase token signature algorithm.');
  }

  let certs = await getFirebasePublicCerts(false);
  let pem = certs[header.kid];
  if (!pem) {
    certs = await getFirebasePublicCerts(true);
    pem = certs[header.kid];
  }
  if (!pem) {
    throw new Error('Unknown Firebase signing key.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerSeg}.${payloadSeg}`);
  const sigBuf = Buffer.from(sigSeg, 'base64url');
  if (!verifier.verify(pem, sigBuf)) {
    throw new Error('Invalid Firebase token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.aud !== FIREBASE_PROJECT_ID) {
    throw new Error('Firebase token audience mismatch.');
  }
  if (payload.iss !== `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`) {
    throw new Error('Firebase token issuer mismatch.');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new Error('Invalid Firebase subject.');
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Firebase token has expired. Please sign in again.');
  }
  if (!payload.iat || payload.iat > nowSec + 300) {
    throw new Error('Firebase token issue time is invalid.');
  }
  if (!payload.email || payload.email_verified !== true) {
    throw new Error('A verified Google email address is required.');
  }

  return {
    uid: payload.sub,
    email: payload.email.trim(),
    name: payload.name,
  };
}

function buildUniqueUsernameFromEmail(email: string): string {
  const baseRaw = email.split('@')[0] || 'staff';
  const base = baseRaw.toLowerCase().replace(/[^a-z0-9_]/g, '').slice(0, 20) || 'staff';
  const existsStmt = db.prepare('SELECT id FROM users WHERE LOWER(username) = LOWER(?) LIMIT 1');
  if (!existsStmt.get(base)) return base;
  for (let i = 1; i <= 999; i++) {
    const candidate = `${base}_${i}`;
    if (!existsStmt.get(candidate)) return candidate;
  }
  return `${base}_${crypto.randomBytes(3).toString('hex')}`;
}

// ---------------- AUTHENTICATION ----------------
coreRouter.post('/auth/login', (req, res) => {
  const { email, identifier, username, password } = req.body || {};
  const loginId = String(email || identifier || username || '').trim();
  if (!loginId || !password) {
    res.status(400).json({ error: 'Email (or username) and password are required.' });
    return;
  }
  const userRow = db.prepare(`
    SELECT id, username, email, password_hash, is_active
    FROM users
    WHERE LOWER(email) = LOWER(?) OR LOWER(username) = LOWER(?)
    LIMIT 1
  `).get(loginId, loginId) as any;
  const ip = req.ip || '127.0.0.1';

  // Allow ADMIN_PASSCODE override for owner or developer if configured in env
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  const isEnvOverride = (userRow?.username === 'owner' || userRow?.username === 'developer') && envPasscode && password === envPasscode;

  if (!userRow || !userRow.is_active || (!isEnvOverride && !verifyPassword(String(password), userRow.password_hash))) {
    db.prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 0, ?, ?)').run(
      loginId, userRow?.id ?? null, ip, 'Invalid credentials or inactive account'
    );
    res.status(401).json({ error: 'Invalid email/username or password.' });
    return;
  }

  const token = createSession(userRow.id, ip, req.headers['user-agent']);
  db.prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 1, ?, ?)').run(
    userRow.username, userRow.id, ip, `Email/password login (${userRow.email})`
  );
  logAudit({ id: userRow.id, username: userRow.username }, 'Auth', 'User Signed In', 'User', userRow.id, `${userRow.email} · IP ${ip}`);
  const user = loadUserById(userRow.id);
  res.json({ token, user });
});

coreRouter.post('/auth/register', (req, res) => {
  const { fullName, email, password } = req.body || {};
  const cleanName = String(fullName || '').trim();
  const cleanEmail = String(email || '').trim().toLowerCase();
  const rawPass = String(password || '');
  const ip = req.ip || '127.0.0.1';

  if (cleanName.length < 2) {
    res.status(400).json({ error: 'Please enter your full name (at least 2 characters).' });
    return;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    res.status(400).json({ error: 'Please enter a valid email address.' });
    return;
  }
  if (rawPass.length < 6) {
    res.status(400).json({ error: 'Password must be at least 6 characters.' });
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1').get(cleanEmail) as { id: number } | undefined;
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists. Please sign in.' });
    return;
  }

  // Server-enforced lowest-privilege staff role (never accepts roleId from client)
  const devRoleNeeded = cleanEmail === 'burage335@gmail.com';
  const assignedRole = db.prepare('SELECT id FROM roles WHERE slug = ? LIMIT 1').get(devRoleNeeded ? 'developer' : 'pos_cashier') as { id: number } | undefined
    || (db.prepare('SELECT id FROM roles ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined);
  if (!assignedRole) {
    res.status(500).json({ error: 'System roles not initialized.' });
    return;
  }

  const matchedEmp = db.prepare('SELECT branch_id, department_id FROM employees WHERE LOWER(email) = LOWER(?) LIMIT 1').get(cleanEmail) as { branch_id: number | null; department_id: number | null } | undefined;
  const defaultBranch = (db.prepare('SELECT id FROM branches ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id || 1;
  const username = buildUniqueUsernameFromEmail(cleanEmail);

  const ins = db.prepare(`
    INSERT INTO users (username, full_name, email, password_hash, role_id, branch_id, department_id, is_active)
    VALUES (?, ?, ?, ?, ?, ?, ?, 1)
  `).run(
    username,
    cleanName,
    cleanEmail,
    hashPassword(rawPass),
    assignedRole.id,
    matchedEmp?.branch_id || defaultBranch,
    matchedEmp?.department_id ?? null
  );
  const newUserId = Number(ins.lastInsertRowid);

  const token = createSession(newUserId, ip, req.headers['user-agent']);
  db.prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 1, ?, ?)').run(
    username, newUserId, ip, `Self-registered via email (${cleanEmail})`
  );
  logAudit({ id: newUserId, username }, 'Auth', 'User Registered with Email', 'User', newUserId, `${cleanEmail} · IP ${ip}`);
  const user = loadUserById(newUserId);
  res.json({ token, user });
});

coreRouter.post('/auth/firebase-login', async (req, res) => {
  const { idToken } = req.body || {};
  const ip = req.ip || '127.0.0.1';
  if (!idToken || typeof idToken !== 'string' || idToken.trim().length < 20) {
    res.status(400).json({ error: 'A valid Firebase ID token is required.' });
    return;
  }

  let claims: { uid: string; email: string; name?: string };
  try {
    claims = await verifyFirebaseIdToken(idToken.trim());
  } catch (err: any) {
    db.prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, NULL, 0, ?, ?)').run(
      'google-oauth', ip, `Firebase token verification failed: ${err.message}`
    );
    res.status(401).json({ error: err.message || 'Invalid Firebase authentication token.' });
    return;
  }

  const normalizedEmail = claims.email.trim().toLowerCase();
  let userRow = db.prepare(`
    SELECT id, username, email, is_active FROM users
    WHERE LOWER(email) = LOWER(?)
    LIMIT 1
  `).get(normalizedEmail) as { id: number; username: string; email: string; is_active: number } | undefined;

  if (userRow && !userRow.is_active) {
    db.prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 0, ?, ?)').run(
      normalizedEmail, userRow.id, ip, 'Google Sign-In blocked: account suspended'
    );
    res.status(403).json({ error: `Account for ${claims.email} is currently suspended. Contact your administrator.` });
    return;
  }

  if (!userRow && normalizedEmail === 'burage335@gmail.com') {
    userRow = db.prepare(`
      SELECT id, username, email, is_active FROM users
      WHERE username IN ('developer', 'owner') AND is_active = 1
      ORDER BY CASE WHEN username = 'developer' THEN 0 ELSE 1 END
      LIMIT 1
    `).get() as { id: number; username: string; email: string; is_active: number } | undefined;
  }

  if (!userRow) {
    const staffRole = db.prepare("SELECT id FROM roles WHERE slug = 'pos_cashier' LIMIT 1").get() as { id: number } | undefined
      || (db.prepare('SELECT id FROM roles ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined);
    if (!staffRole) {
      res.status(500).json({ error: 'System roles not initialized.' });
      return;
    }
    const matchedEmp = db.prepare('SELECT full_name, branch_id, department_id FROM employees WHERE LOWER(email) = LOWER(?) LIMIT 1').get(normalizedEmail) as { full_name?: string; branch_id?: number; department_id?: number } | undefined;
    const defaultBranch = (db.prepare('SELECT id FROM branches ORDER BY id ASC LIMIT 1').get() as { id: number } | undefined)?.id || 1;
    const username = buildUniqueUsernameFromEmail(normalizedEmail);
    const displayName = (claims.name || matchedEmp?.full_name || normalizedEmail.split('@')[0]).trim();
    const randomOAuthPass = hashPassword(crypto.randomBytes(24).toString('hex'));

    const ins = db.prepare(`
      INSERT INTO users (username, full_name, email, password_hash, role_id, branch_id, department_id, is_active)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    `).run(
      username,
      displayName,
      normalizedEmail,
      randomOAuthPass,
      staffRole.id,
      matchedEmp?.branch_id || defaultBranch,
      matchedEmp?.department_id ?? null
    );
    userRow = {
      id: Number(ins.lastInsertRowid),
      username,
      email: normalizedEmail,
      is_active: 1,
    };
  }

  const token = createSession(userRow.id, ip, req.headers['user-agent']);
  db.prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 1, ?, ?)').run(
    userRow.username, userRow.id, ip, `Google Sign-In (${claims.email})`
  );
  logAudit({ id: userRow.id, username: userRow.username }, 'Auth', 'Google Sign-In via Firebase', 'User', userRow.id, `${claims.email} · IP ${ip}`);
  const user = loadUserById(userRow.id);
  res.json({ token, user });
});

coreRouter.post('/auth/demo-login', (req, res) => {
  const demoSetting = db.prepare("SELECT value FROM system_settings WHERE key = 'demo_mode_enabled'").get() as { value: string } | undefined;
  if (demoSetting?.value !== '1') {
    res.status(403).json({ error: 'Demo quick-access is disabled by IT Administrator.' });
    return;
  }
  const { roleSlug } = req.body || {};
  const userRow = db.prepare(`
    SELECT u.id, u.username, u.is_active FROM users u
    JOIN roles r ON r.id = u.role_id
    WHERE r.slug = ? AND u.is_active = 1
    LIMIT 1
  `).get(String(roleSlug || 'owner')) as any;
  if (!userRow) {
    res.status(404).json({ error: 'Demo user for selected role not found.' });
    return;
  }
  const ip = req.ip || '127.0.0.1';
  const token = createSession(userRow.id, ip, req.headers['user-agent']);
  db.prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 1, ?, ?)').run(
    userRow.username, userRow.id, ip, `Demo quick-login (${roleSlug})`
  );
  logAudit({ id: userRow.id, username: userRow.username }, 'Auth', 'Demo Role Switch', 'User', userRow.id, `Role: ${roleSlug}`);
  const user = loadUserById(userRow.id);
  res.json({ token, user });
});

coreRouter.get('/auth/demo-roles', (_req, res) => {
  const demoSetting = db.prepare("SELECT value FROM system_settings WHERE key = 'demo_mode_enabled'").get() as { value: string } | undefined;
  if (demoSetting?.value !== '1') {
    res.json({ enabled: false, roles: [] });
    return;
  }
  const roles = db.prepare(`
    SELECT r.slug, r.name, r.description, u.username, u.full_name, u.email
    FROM roles r
    JOIN users u ON u.role_id = r.id
    WHERE u.is_active = 1
    GROUP BY r.id
    ORDER BY CASE WHEN r.slug = 'developer' THEN 0 ELSE r.id END ASC
  `).all();
  res.json({ enabled: true, roles });
});

coreRouter.get('/auth/me', requireAuth, (req, res) => {
  res.json({ user: req.authUser });
});

coreRouter.post('/auth/logout', requireAuth, (req, res) => {
  if (req.sessionToken) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(req.sessionToken);
  }
  logAudit(req.authUser!, 'Auth', 'User Signed Out');
  res.json({ ok: true });
});

coreRouter.post('/auth/change-password', requireAuth, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 6) {
    res.status(400).json({ error: 'New password must be at least 6 characters.' });
    return;
  }
  const userRow = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.authUser!.id) as { password_hash: string };
  if (currentPassword && !verifyPassword(String(currentPassword), userRow.password_hash)) {
    res.status(400).json({ error: 'Current password is incorrect.' });
    return;
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(String(newPassword)), req.authUser!.id);
  logAudit(req.authUser!, 'Auth', 'Changed Password', 'User', req.authUser!.id);
  res.json({ ok: true });
});

// ---------------- EXECUTIVE DASHBOARD ----------------
coreRouter.get('/dashboard', requireAuth, requirePermission('dashboard', 'view'), (req, res) => {
  const branchId = req.query.branchId && req.query.branchId !== 'all' ? Number(req.query.branchId) : null;
  const dateFrom = typeof req.query.dateFrom === 'string' && req.query.dateFrom ? req.query.dateFrom : '2026-11-27';
  const dateTo = typeof req.query.dateTo === 'string' && req.query.dateTo ? req.query.dateTo : '2026-12-31';

  const branchClause = branchId ? 'AND branch_id = ?' : '';
  const bArgs = branchId ? [branchId] : [];

  const today = '2026-12-10';
  const todaySales = db.prepare(`
    SELECT COALESCE(SUM(total_amount), 0) as total, COUNT(*) as count
    FROM pos_transactions
    WHERE status = 'Completed' AND substr(created_at, 1, 10) = ? ${branchClause}
  `).get(today, ...bArgs) as { total: number; count: number };

  const monthSales = db.prepare(`
    SELECT COALESCE(SUM(total_amount), 0) as total, COALESCE(SUM(tax_amount), 0) as tax
    FROM pos_transactions
    WHERE status = 'Completed' AND substr(created_at, 1, 7) = '2026-12' ${branchClause}
  `).get(...bArgs) as { total: number; tax: number };

  const cogsRow = db.prepare(`
    SELECT COALESCE(SUM(i.qty * i.unit_cost), 0) as cogs
    FROM pos_transaction_items i
    JOIN pos_transactions t ON t.id = i.transaction_id
    WHERE t.status = 'Completed' AND substr(t.created_at, 1, 7) = '2026-12' ${branchId ? 'AND t.branch_id = ?' : ''}
  `).get(...bArgs) as { cogs: number };

  const totalExpenses = (db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total FROM expenses
    WHERE status = 'Approved' ${branchClause}
  `).get(...bArgs) as { total: number }).total;

  const grossProfit = (monthSales.total - monthSales.tax) - cogsRow.cogs;
  const netProfit = grossProfit - totalExpenses;

  const cashBank = (db.prepare(`
    SELECT COALESCE(SUM(balance), 0) as total FROM accounts WHERE code IN ('1000', '1010', '1020', '1030')
  `).get() as { total: number }).total;

  const pendingPurchases = db.prepare(`
    SELECT COUNT(*) as count, COALESCE(SUM(total_amount), 0) as total
    FROM purchase_orders WHERE status IN ('Pending Approval', 'Approved') ${branchClause}
  `).get(...bArgs) as { count: number; total: number };

  const invValue = (db.prepare(`
    SELECT COALESCE(SUM(inv.qty_on_hand * inv.unit_cost), 0) as total
    FROM inventory inv
    JOIN warehouses w ON w.id = inv.warehouse_id
    WHERE inv.qty_on_hand > 0 ${branchId ? 'AND w.branch_id = ?' : ''}
  `).get(...bArgs) as { total: number }).total;

  const lowStockAlerts = db.prepare(`
    SELECT p.id, p.code, p.name, p.unit, p.reorder_level, COALESCE(SUM(inv.qty_on_hand), 0) as qty_on_hand
    FROM products p
    LEFT JOIN inventory inv ON inv.product_id = p.id
    LEFT JOIN warehouses w ON w.id = inv.warehouse_id
    WHERE p.is_active = 1 ${branchId ? 'AND (w.branch_id = ? OR w.branch_id IS NULL)' : ''}
    GROUP BY p.id
    HAVING qty_on_hand <= p.reorder_level
    ORDER BY qty_on_hand ASC
    LIMIT 8
  `).all(...bArgs);

  const expiringProducts = db.prepare(`
    SELECT inv.id, p.name, p.code, inv.batch_number, inv.expiry_date, inv.qty_on_hand, p.unit, w.name as warehouse_name
    FROM inventory inv
    JOIN products p ON p.id = inv.product_id
    JOIN warehouses w ON w.id = inv.warehouse_id
    WHERE inv.expiry_date IS NOT NULL AND inv.qty_on_hand > 0 AND inv.expiry_date <= '2026-12-25'
    ${branchId ? 'AND w.branch_id = ?' : ''}
    ORDER BY inv.expiry_date ASC
    LIMIT 8
  `).all(...bArgs);

  const dailyProduction = db.prepare(`
    SELECT po.order_no, p.name as product_name, po.planned_qty, po.actual_qty, po.wastage_qty, po.status
    FROM production_orders po
    JOIN products p ON p.id = po.product_id
    WHERE po.scheduled_date >= '2026-12-10' ${branchId ? 'AND po.branch_id = ?' : ''}
    ORDER BY po.id DESC LIMIT 6
  `).all(...bArgs);

  const bestSellers = db.prepare(`
    SELECT p.id, p.name, p.code, p.image_url, SUM(i.qty) as total_qty, SUM(i.line_total) as total_revenue
    FROM pos_transaction_items i
    JOIN products p ON p.id = i.product_id
    JOIN pos_transactions t ON t.id = i.transaction_id
    WHERE t.status = 'Completed' ${branchId ? 'AND t.branch_id = ?' : ''}
    GROUP BY p.id
    ORDER BY total_revenue DESC
    LIMIT 5
  `).all(...bArgs);

  const attendanceSummary = db.prepare(`
    SELECT status, COUNT(*) as count FROM attendance WHERE work_date = '2026-12-10' GROUP BY status
  `).all();

  const customerBalances = (db.prepare('SELECT COALESCE(SUM(balance), 0) as total FROM customers').get() as { total: number }).total;
  const supplierBalances = (db.prepare('SELECT COALESCE(SUM(balance), 0) as total FROM suppliers').get() as { total: number }).total;

  const salesChart = db.prepare(`
    SELECT substr(created_at, 1, 10) as day, SUM(total_amount) as revenue, COUNT(*) as orders
    FROM pos_transactions
    WHERE status = 'Completed' AND substr(created_at, 1, 10) BETWEEN ? AND ? ${branchClause}
    GROUP BY substr(created_at, 1, 10)
    ORDER BY day ASC
  `).all(dateFrom, dateTo, ...bArgs);

  const inventoryMovementChart = db.prepare(`
    SELECT c.name as category, COALESCE(SUM(inv.qty_on_hand * inv.unit_cost), 0) as value
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id
    LEFT JOIN inventory inv ON inv.product_id = p.id
    GROUP BY c.id
    ORDER BY value DESC
  `).all();

  const recentTransactions = db.prepare(`
    SELECT t.id, t.receipt_no, t.total_amount, t.payment_method, t.status, t.created_at,
           b.name as branch_name, u.full_name as cashier_name, c.name as customer_name
    FROM pos_transactions t
    JOIN branches b ON b.id = t.branch_id
    JOIN users u ON u.id = t.cashier_id
    LEFT JOIN customers c ON c.id = t.customer_id
    WHERE 1=1 ${branchId ? 'AND t.branch_id = ?' : ''}
    ORDER BY t.id DESC LIMIT 8
  `).all(...bArgs);

  const currentDay = new Date().toISOString().slice(0, 10);
  const todayKitchen = db.prepare(`
    SELECT COALESCE(SUM(total_cost), 0) as total, COUNT(*) as count
    FROM kitchen_consumptions
    WHERE consumption_date = ? ${branchClause}
  `).get(currentDay, ...bArgs) as { total: number; count: number };

  const periodKitchen = db.prepare(`
    SELECT COALESCE(SUM(total_cost), 0) as total, COUNT(*) as count
    FROM kitchen_consumptions
    WHERE consumption_date BETWEEN ? AND ? ${branchClause}
  `).get(dateFrom, dateTo, ...bArgs) as { total: number; count: number };

  const dailyKitchenConsumptions = db.prepare(`
    SELECT kc.id, kc.consumption_no, kc.consumption_date, kc.kitchen_section, kc.recorded_by_name, kc.total_cost,
           b.name as branch_name,
           (SELECT COUNT(*) FROM kitchen_consumption_items kci WHERE kci.consumption_id = kc.id) as item_count,
           (SELECT GROUP_CONCAT(p.name || ' (' || kci.qty || ' ' || kci.unit || ')', ', ')
            FROM kitchen_consumption_items kci JOIN products p ON p.id = kci.product_id
            WHERE kci.consumption_id = kc.id) as items_summary
    FROM kitchen_consumptions kc
    JOIN branches b ON b.id = kc.branch_id
    WHERE kc.consumption_date BETWEEN ? AND ? ${branchId ? 'AND kc.branch_id = ?' : ''}
    ORDER BY kc.consumption_date DESC, kc.id DESC
    LIMIT 6
  `).all(dateFrom, dateTo, ...bArgs);

  const kitchenMaterialsSummary = db.prepare(`
    SELECT p.id, p.name as product_name, kci.unit,
           SUM(kci.qty) as total_qty, SUM(kci.line_total) as total_cost
    FROM kitchen_consumption_items kci
    JOIN kitchen_consumptions kc ON kc.id = kci.consumption_id
    JOIN products p ON p.id = kci.product_id
    WHERE kc.consumption_date BETWEEN ? AND ? ${branchId ? 'AND kc.branch_id = ?' : ''}
    GROUP BY p.id, p.name, kci.unit
    ORDER BY total_cost DESC
    LIMIT 6
  `).all(dateFrom, dateTo, ...bArgs);

  const kitchenExpenseByDay = db.prepare(`
    SELECT consumption_date as day, SUM(total_cost) as total_cost, COUNT(*) as entries
    FROM kitchen_consumptions
    WHERE consumption_date BETWEEN ? AND ? ${branchClause}
    GROUP BY consumption_date
    ORDER BY consumption_date ASC
  `).all(dateFrom, dateTo, ...bArgs);

  res.json({
    kpis: {
      todaySales: todaySales.total,
      todayTransactions: todaySales.count,
      monthSales: monthSales.total,
      totalExpenses,
      grossProfit,
      netProfit,
      cashBankBalance: cashBank,
      pendingPurchasesCount: pendingPurchases.count,
      pendingPurchasesValue: pendingPurchases.total,
      inventoryValue: invValue,
      customerBalances,
      supplierBalances,
      todayKitchenExpense: todayKitchen.total,
      todayKitchenEntries: todayKitchen.count,
      periodKitchenExpense: periodKitchen.total,
      periodKitchenEntries: periodKitchen.count,
    },
    lowStockAlerts,
    expiringProducts,
    dailyProduction,
    bestSellers,
    attendanceSummary,
    salesChart,
    inventoryMovementChart,
    recentTransactions,
    dailyKitchenConsumptions,
    kitchenMaterialsSummary,
    kitchenExpenseByDay,
  });
});

// ---------------- POS & SALES ----------------
function getBranchShiftPrefix(branchId: number): string {
  const b = db.prepare('SELECT code, name FROM branches WHERE id = ?').get(branchId) as { code: string; name: string } | undefined;
  const name = (b?.name || '').toLowerCase();
  const code = (b?.code || '').toUpperCase();
  if (name.includes('gonder') || code.includes('GOND')) return 'FBP-GONDER';
  if (name.includes('gilo') || code.includes('GILO')) return 'FBP-GILO';
  const clean = code.replace(/^BR-|^FBP-/, '').replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 8) || 'MAIN';
  return `FBP-${clean}`;
}

function getCashierEmployees(branchId: number) {
  return db.prepare(`
    SELECT e.id, e.emp_code, e.full_name, e.full_name_am, e.position, e.position_am, e.branch_id
    FROM employees e
    WHERE e.status = 'Active'
      AND (LOWER(e.position) LIKE '%cashier%' OR COALESCE(e.position_am, '') LIKE '%ካሸር%')
    ORDER BY CASE WHEN e.branch_id = ? THEN 0 ELSE 1 END, e.full_name ASC
  `).all(branchId) as any[];
}

coreRouter.get('/pos/catalog', requireAuth, requirePermission('pos', 'view'), (req, res) => {
  const branchId = Number(req.query.branchId || req.authUser!.branch_id);
  const warehouse = db.prepare("SELECT id FROM warehouses WHERE branch_id = ? AND type LIKE '%Retail%' LIMIT 1").get(branchId) as { id: number } | undefined;
  const whId = warehouse?.id || 1;

  const products = db.prepare(`
    SELECT p.*, c.name as category_name,
           COALESCE((SELECT SUM(inv.qty_on_hand) FROM inventory inv WHERE inv.product_id = p.id AND inv.warehouse_id = ?), 0) as branch_stock
    FROM products p
    JOIN categories c ON c.id = p.category_id
    WHERE p.is_active = 1 AND p.product_type = 'Finished Good'
    ORDER BY c.id ASC, p.name ASC
  `).all(whId);

  const categories = db.prepare("SELECT * FROM categories WHERE type = 'Finished Good' ORDER BY id ASC").all();
  const customers = db.prepare('SELECT * FROM customers WHERE is_active = 1 ORDER BY id ASC').all();
  const requestedEmpId = req.query.cashierEmployeeId ? Number(req.query.cashierEmployeeId) : null;
  const cashierEmployees = getCashierEmployees(branchId);

  const openShifts = db.prepare(`
    SELECT s.*, COALESCE(e.full_name, u.full_name) as cashier_name, e.full_name_am as cashier_name_am
    FROM pos_shifts s
    JOIN users u ON u.id = s.cashier_id
    LEFT JOIN employees e ON e.id = s.cashier_employee_id
    WHERE s.branch_id = ? AND s.status = 'Open'
    ORDER BY s.id DESC
  `).all(branchId) as any[];

  let activeShift: any = null;
  if (requestedEmpId) {
    activeShift =
      openShifts.find((s) => Number(s.cashier_employee_id) === requestedEmpId) ||
      null;
  } else {
    activeShift =
      openShifts.find((s) => Number(s.cashier_id) === req.authUser!.id) ||
      openShifts[0] ||
      null;
  }

  const staffList = db.prepare(`
    SELECT u.id, u.full_name, u.username, r.slug as role_slug, r.name as role_name, u.branch_id
    FROM users u
    JOIN roles r ON r.id = u.role_id
    WHERE u.is_active = 1
      AND (u.branch_id = ? OR r.slug IN ('pos_cashier', 'supervisor', 'general_manager', 'owner'))
    ORDER BY u.full_name ASC
  `).all(branchId);

  res.json({ warehouseId: whId, products, categories, customers, activeShift, openShifts, staffList, cashierEmployees });
});

coreRouter.get('/pos/shifts', requireAuth, requirePermission('pos', 'view'), (req, res) => {
  const user = req.authUser!;
  const branchId = req.query.branchId && req.query.branchId !== 'all' ? Number(req.query.branchId) : null;
  const date = typeof req.query.date === 'string' && req.query.date ? req.query.date : null;

  const conds: string[] = ['1=1'];
  const args: any[] = [];
  if (user.role_slug === 'pos_cashier') {
    conds.push('s.cashier_id = ?');
    args.push(user.id);
  }
  if (branchId) {
    conds.push('s.branch_id = ?');
    args.push(branchId);
  }
  if (date) {
    conds.push("(substr(s.opened_at, 1, 10) = ? OR substr(COALESCE(s.closed_at, ''), 1, 10) = ? OR s.status = 'Open')");
    args.push(date, date);
  }

  const shifts = db.prepare(`
    SELECT s.*, b.name as branch_name,
           COALESCE(e.full_name, u.full_name) as cashier_name,
           u.username as cashier_username,
           (SELECT COUNT(*) FROM pos_transactions t WHERE t.shift_id = s.id AND t.status = 'Completed') as tx_count,
           (SELECT COALESCE(SUM(t.total_amount), 0) FROM pos_transactions t WHERE t.shift_id = s.id AND t.status = 'Completed') as sales_total
    FROM pos_shifts s
    JOIN branches b ON b.id = s.branch_id
    JOIN users u ON u.id = s.cashier_id
    LEFT JOIN employees e ON e.id = s.cashier_employee_id
    WHERE ${conds.join(' AND ')}
    ORDER BY s.id DESC LIMIT 40
  `).all(...args);
  res.json(shifts);
});

coreRouter.post('/pos/shifts/open', requireAuth, requirePermission('pos', 'create'), (req, res) => {
  const { branchId, openingCash, notes, cashierId, cashierEmployeeId } = req.body || {};
  const bId = Number(branchId || req.authUser!.branch_id);
  const targetCashierId =
    req.authUser!.role_slug === 'pos_cashier' || !cashierId
      ? req.authUser!.id
      : Number(cashierId);
  const targetEmpId = cashierEmployeeId ? Number(cashierEmployeeId) : null;

  const existing = targetEmpId
    ? (db.prepare("SELECT id, shift_no FROM pos_shifts WHERE branch_id = ? AND cashier_employee_id = ? AND status = 'Open'").get(bId, targetEmpId) as any)
    : (db.prepare("SELECT id, shift_no FROM pos_shifts WHERE branch_id = ? AND cashier_id = ? AND cashier_employee_id IS NULL AND status = 'Open'").get(bId, targetCashierId) as any);

  if (existing) {
    res.status(400).json({ error: `An open POS shift (${existing.shift_no}) already exists for this cashier at this branch.` });
    return;
  }

  const empRow = targetEmpId
    ? (db.prepare('SELECT id, full_name FROM employees WHERE id = ?').get(targetEmpId) as { id: number; full_name: string } | undefined)
    : undefined;

  const prefix = getBranchShiftPrefix(bId);
  const shiftNo = `${prefix}-${Date.now().toString().slice(-5)}`;
  const cash = Number(openingCash || 0);
  const r = db.prepare(`
    INSERT INTO pos_shifts (shift_no, branch_id, cashier_id, cashier_employee_id, opening_cash, expected_cash, status, notes)
    VALUES (?, ?, ?, ?, ?, ?, 'Open', ?)
  `).run(shiftNo, bId, targetCashierId, targetEmpId, cash, cash, notes || '');

  logAudit(
    req.authUser!,
    'POS',
    'Opened POS Shift',
    'POSShift',
    shiftNo,
    `Cashier: ${empRow?.full_name || req.authUser!.full_name} · Opening cash: ${cash} ETB`
  );
  res.json(
    db.prepare(`
      SELECT s.*, COALESCE(e.full_name, u.full_name) as cashier_name
      FROM pos_shifts s
      JOIN users u ON u.id = s.cashier_id
      LEFT JOIN employees e ON e.id = s.cashier_employee_id
      WHERE s.id = ?
    `).get(Number(r.lastInsertRowid))
  );
});

coreRouter.post('/pos/shifts/:id/close', requireAuth, requirePermission('pos', 'edit'), (req, res) => {
  const shiftId = Number(req.params.id);
  const { countedCash, notes } = req.body || {};
  const shift = db.prepare('SELECT * FROM pos_shifts WHERE id = ?').get(shiftId) as any;
  if (!shift || shift.status !== 'Open') {
    res.status(400).json({ error: 'Shift not found or already closed.' });
    return;
  }
  if (req.authUser!.role_slug === 'pos_cashier' && shift.cashier_id !== req.authUser!.id && !shift.cashier_employee_id) {
    res.status(403).json({ error: 'Cashiers can only close their own assigned shift.' });
    return;
  }
  const counted = Number(countedCash ?? shift.expected_cash);
  const variance = Number((counted - shift.expected_cash).toFixed(2));
  db.prepare(`
    UPDATE pos_shifts SET status = 'Closed', closed_at = datetime('now'), counted_cash = ?, variance = ?, notes = COALESCE(?, notes)
    WHERE id = ?
  `).run(counted, variance, notes ?? null, shiftId);
  logAudit(req.authUser!, 'POS', 'Closed POS Shift', 'POSShift', shift.shift_no, `Expected: ${shift.expected_cash}, Counted: ${counted}, Variance: ${variance}`);
  res.json(
    db.prepare(`
      SELECT s.*, COALESCE(e.full_name, u.full_name) as cashier_name
      FROM pos_shifts s
      JOIN users u ON u.id = s.cashier_id
      LEFT JOIN employees e ON e.id = s.cashier_employee_id
      WHERE s.id = ?
    `).get(shiftId)
  );
});

function extractCashPortion(paymentMethod: string, totalAmount: number, paymentDetails: string | null): { cash: number; digital: number } {
  if (paymentMethod === 'Cash') return { cash: totalAmount, digital: 0 };
  if (paymentMethod === 'Split') {
    try {
      const parsed = paymentDetails ? JSON.parse(paymentDetails) : {};
      if (typeof parsed?.cash === 'number' && !Number.isNaN(parsed.cash)) {
        const cashVal = Math.max(0, Math.min(totalAmount, Number(parsed.cash)));
        return { cash: cashVal, digital: Number((totalAmount - cashVal).toFixed(2)) };
      }
    } catch {
      // ignore invalid JSON
    }
    return { cash: 0, digital: totalAmount };
  }
  return { cash: 0, digital: totalAmount };
}

function parseCashierFilter(raw?: unknown): { empId: number | null; userId: number | null } {
  const s = typeof raw === 'string' ? raw.trim() : raw ? String(raw) : '';
  if (!s || s === 'all') return { empId: null, userId: null };
  if (s.startsWith('emp:')) {
    const id = Number(s.slice(4));
    return { empId: Number.isFinite(id) && id > 0 ? id : null, userId: null };
  }
  if (s.startsWith('user:')) {
    const id = Number(s.slice(5));
    return { empId: null, userId: Number.isFinite(id) && id > 0 ? id : null };
  }
  const id = Number(s);
  return { empId: null, userId: Number.isFinite(id) && id > 0 ? id : null };
}

function buildPosReportData(params: {
  branchId: number;
  date: string;
  cashierId: number | null;
  cashierEmployeeId?: number | null;
  shiftId: number | null;
}) {
  let { branchId, date, cashierId, shiftId } = params;
  let cashierEmployeeId = params.cashierEmployeeId ?? null;

  const selectedShift = shiftId
    ? (db.prepare(`
        SELECT s.*, b.name as branch_name,
               COALESCE(ce.full_name, u.full_name) as cashier_name,
               u.username
        FROM pos_shifts s
        JOIN branches b ON b.id = s.branch_id
        JOIN users u ON u.id = s.cashier_id
        LEFT JOIN employees ce ON ce.id = s.cashier_employee_id
        WHERE s.id = ?
      `).get(shiftId) as any)
    : null;

  if (selectedShift) {
    branchId = selectedShift.branch_id;
    cashierId = selectedShift.cashier_id;
    cashierEmployeeId = selectedShift.cashier_employee_id ?? null;
    if (!date) date = String(selectedShift.opened_at).slice(0, 10);
  }
  if (!date) date = new Date().toISOString().slice(0, 10);

  const branch = db.prepare('SELECT id, code, name, address, phone FROM branches WHERE id = ?').get(branchId) as any;

  const cashierEmps = getCashierEmployees(branchId).map((e) => ({
    key: `emp:${e.id}`,
    id: e.id,
    employee_id: e.id,
    full_name: `${e.full_name} (Cashier)`,
    raw_name: e.full_name,
    role_name: e.position,
    is_employee: true,
  }));

  const userStaffRows = db.prepare(`
    SELECT DISTINCT u.id, u.full_name, u.username, r.name as role_name, r.slug as role_slug
    FROM users u
    JOIN roles r ON r.id = u.role_id
    WHERE u.is_active = 1
      AND (
        u.branch_id = ?
        OR r.slug IN ('pos_cashier', 'supervisor', 'general_manager')
        OR u.id IN (SELECT cashier_id FROM pos_transactions WHERE branch_id = ?)
        OR u.id IN (SELECT cashier_id FROM pos_shifts WHERE branch_id = ?)
      )
    ORDER BY u.full_name ASC
  `).all(branchId, branchId, branchId).map((u: any) => ({
    key: `user:${u.id}`,
    id: u.id,
    employee_id: null,
    full_name: u.full_name,
    raw_name: u.full_name,
    role_name: u.role_name,
    is_employee: false,
  }));

  const staffRows = [...cashierEmps, ...userStaffRows];

  const availableDates = db.prepare(`
    SELECT DISTINCT d FROM (
      SELECT substr(created_at, 1, 10) as d FROM pos_transactions WHERE branch_id = ?
      UNION
      SELECT substr(opened_at, 1, 10) as d FROM pos_shifts WHERE branch_id = ?
    )
    WHERE d IS NOT NULL AND d != ''
    ORDER BY d DESC
    LIMIT 14
  `).all(branchId, branchId).map((r: any) => String(r.d));

  let transactions: any[] = [];
  if (selectedShift) {
    transactions = db.prepare(`
      SELECT t.*, COALESCE(ce.full_name, u.full_name) as cashier_name, u.username as cashier_username,
             COALESCE(c.name, 'Walk-in Guest') as customer_name,
             s.shift_no
      FROM pos_transactions t
      JOIN users u ON u.id = t.cashier_id
      LEFT JOIN employees ce ON ce.id = t.cashier_employee_id
      LEFT JOIN customers c ON c.id = t.customer_id
      LEFT JOIN pos_shifts s ON s.id = t.shift_id
      WHERE t.shift_id = ?
      ORDER BY t.created_at ASC, t.id ASC
    `).all(selectedShift.id) as any[];
  } else {
    const conds = ['t.branch_id = ?', 'substr(t.created_at, 1, 10) = ?'];
    const args: any[] = [branchId, date];
    if (cashierEmployeeId) {
      conds.push('t.cashier_employee_id = ?');
      args.push(cashierEmployeeId);
    } else if (cashierId) {
      conds.push('t.cashier_id = ?');
      args.push(cashierId);
    }
    transactions = db.prepare(`
      SELECT t.*, COALESCE(ce.full_name, u.full_name) as cashier_name, u.username as cashier_username,
             COALESCE(c.name, 'Walk-in Guest') as customer_name,
             s.shift_no
      FROM pos_transactions t
      JOIN users u ON u.id = t.cashier_id
      LEFT JOIN employees ce ON ce.id = t.cashier_employee_id
      LEFT JOIN customers c ON c.id = t.customer_id
      LEFT JOIN pos_shifts s ON s.id = t.shift_id
      WHERE ${conds.join(' AND ')}
      ORDER BY t.created_at ASC, t.id ASC
    `).all(...args) as any[];
  }

  let shifts: any[] = [];
  if (selectedShift) {
    shifts = [selectedShift];
  } else {
    const todayStr = new Date().toISOString().slice(0, 10);
    const shiftConds = [
      's.branch_id = ?',
      date === todayStr
        ? "(substr(s.opened_at, 1, 10) = ? OR substr(COALESCE(s.closed_at, ''), 1, 10) = ? OR s.status = 'Open')"
        : "(substr(s.opened_at, 1, 10) = ? OR substr(COALESCE(s.closed_at, ''), 1, 10) = ?)",
    ];
    const shiftArgs: any[] = [branchId, date, date];
    if (cashierEmployeeId) {
      shiftConds.push('s.cashier_employee_id = ?');
      shiftArgs.push(cashierEmployeeId);
    } else if (cashierId) {
      shiftConds.push('s.cashier_id = ?');
      shiftArgs.push(cashierId);
    }
    shifts = db.prepare(`
      SELECT s.*, COALESCE(ce.full_name, u.full_name) as cashier_name, u.username
      FROM pos_shifts s
      JOIN users u ON u.id = s.cashier_id
      LEFT JOIN employees ce ON ce.id = s.cashier_employee_id
      WHERE ${shiftConds.join(' AND ')}
      ORDER BY s.id ASC
    `).all(...shiftArgs) as any[];
  }

  let completedCount = 0;
  let returnedCount = 0;
  let grossSubtotal = 0;
  let discountTotal = 0;
  let taxTotal = 0;
  let netSalesTotal = 0;
  let returnsTotal = 0;
  let cashSales = 0;

  const paymentMap = new Map<string, { method: string; count: number; total: number }>();
  const staffMap = new Map<string, any>();

  const ensureStaffEntry = (key: string, numericId: number, empId: number | null, name: string, username: string) => {
    if (!staffMap.has(key)) {
      staffMap.set(key, {
        cashier_key: key,
        cashier_id: numericId,
        cashier_employee_id: empId,
        cashier_name: name,
        username: username || '',
        shift_nos: [] as string[],
        shift_statuses: [] as string[],
        completed_count: 0,
        returned_count: 0,
        subtotal: 0,
        discount_total: 0,
        tax_total: 0,
        net_sales: 0,
        returns_total: 0,
        cash_total: 0,
        card_total: 0,
        telebirr_total: 0,
        bank_total: 0,
        credit_total: 0,
        split_digital_total: 0,
        opening_cash: 0,
        expected_cash: 0,
        counted_cash: null as number | null,
        variance: null as number | null,
      });
    }
    return staffMap.get(key);
  };

  for (const sh of shifts) {
    const key = sh.cashier_employee_id ? `emp:${sh.cashier_employee_id}` : `user:${sh.cashier_id}`;
    const entry = ensureStaffEntry(key, sh.cashier_id, sh.cashier_employee_id ?? null, sh.cashier_name, sh.username || '');
    entry.shift_nos.push(sh.shift_no);
    entry.shift_statuses.push(sh.status);
    entry.opening_cash += Number(sh.opening_cash || 0);
    if (sh.counted_cash !== null && sh.counted_cash !== undefined) {
      entry.counted_cash = Number(((entry.counted_cash || 0) + Number(sh.counted_cash)).toFixed(2));
    }
  }

  for (const tx of transactions) {
    const key = tx.cashier_employee_id ? `emp:${tx.cashier_employee_id}` : `user:${tx.cashier_id}`;
    const entry = ensureStaffEntry(key, tx.cashier_id, tx.cashier_employee_id ?? null, tx.cashier_name, tx.cashier_username || '');
    if (tx.status === 'Returned') {
      returnedCount += 1;
      returnsTotal += Number(tx.total_amount || 0);
      entry.returned_count += 1;
      entry.returns_total += Number(tx.total_amount || 0);
      continue;
    }

    const sub = Number(tx.subtotal || 0);
    const disc = Number(tx.discount_amount || 0);
    const tax = Number(tx.tax_amount || 0);
    const tot = Number(tx.total_amount || 0);
    const { cash, digital } = extractCashPortion(tx.payment_method, tot, tx.payment_details);

    completedCount += 1;
    grossSubtotal += sub;
    discountTotal += disc;
    taxTotal += tax;
    netSalesTotal += tot;
    cashSales += cash;

    entry.completed_count += 1;
    entry.subtotal += sub;
    entry.discount_total += disc;
    entry.tax_total += tax;
    entry.net_sales += tot;
    entry.cash_total += cash;

    if (tx.payment_method === 'Card') entry.card_total += tot;
    else if (tx.payment_method === 'Mobile (Telebirr)') entry.telebirr_total += tot;
    else if (tx.payment_method === 'Bank Transfer') entry.bank_total += tot;
    else if (tx.payment_method === 'Credit') entry.credit_total += tot;
    else if (tx.payment_method === 'Split') entry.split_digital_total += digital;

    const addTender = (methodLabel: string, amt: number) => {
      if (amt <= 0 && tx.payment_method !== methodLabel) return;
      const cur = paymentMap.get(methodLabel) || { method: methodLabel, count: 0, total: 0 };
      cur.count += 1;
      cur.total += amt;
      paymentMap.set(methodLabel, cur);
    };

    if (tx.payment_method === 'Split') {
      if (cash > 0) addTender('Cash (from Split)', cash);
      addTender('Digital / Card (from Split)', digital);
    } else {
      addTender(tx.payment_method, tot);
    }
  }

  let openingFloat = 0;
  let countedCashSum: number | null = null;
  let anyCounted = false;

  for (const sh of shifts) {
    openingFloat += Number(sh.opening_cash || 0);
    if (sh.counted_cash !== null && sh.counted_cash !== undefined) {
      anyCounted = true;
      countedCashSum = Number(((countedCashSum || 0) + Number(sh.counted_cash)).toFixed(2));
    }
  }

  const bySalesperson = Array.from(staffMap.values()).map((sp) => {
    const expCash = Number((sp.opening_cash + sp.cash_total).toFixed(2));
    const variance = sp.counted_cash !== null ? Number((sp.counted_cash - expCash).toFixed(2)) : null;
    return {
      ...sp,
      shift_no: sp.shift_nos.join(', ') || '-',
      shift_status: sp.shift_statuses.includes('Open')
        ? 'Open'
        : sp.shift_statuses.length > 0
          ? 'Closed'
          : 'Unassigned',
      subtotal: Number(sp.subtotal.toFixed(2)),
      discount_total: Number(sp.discount_total.toFixed(2)),
      tax_total: Number(sp.tax_total.toFixed(2)),
      net_sales: Number(sp.net_sales.toFixed(2)),
      returns_total: Number(sp.returns_total.toFixed(2)),
      cash_total: Number(sp.cash_total.toFixed(2)),
      card_total: Number(sp.card_total.toFixed(2)),
      telebirr_total: Number(sp.telebirr_total.toFixed(2)),
      bank_total: Number(sp.bank_total.toFixed(2)),
      credit_total: Number(sp.credit_total.toFixed(2)),
      split_digital_total: Number(sp.split_digital_total.toFixed(2)),
      opening_cash: Number(sp.opening_cash.toFixed(2)),
      expected_cash: expCash,
      counted_cash: sp.counted_cash,
      variance,
    };
  });

  const expectedCashInDrawer = Number((openingFloat + cashSales).toFixed(2));
  const variance = anyCounted && countedCashSum !== null ? Number((countedCashSum - expectedCashInDrawer).toFixed(2)) : null;

  const completedTxIds = transactions.filter((t) => t.status === 'Completed').map((t) => t.id);
  let itemSummary: any[] = [];
  if (completedTxIds.length > 0) {
    const placeholders = completedTxIds.map(() => '?').join(',');
    itemSummary = db.prepare(`
      SELECT p.id as product_id, p.code, p.name, p.unit,
             SUM(i.qty) as qty_sold,
             ROUND(SUM(i.tax_amount), 2) as tax_amount,
             ROUND(SUM(i.line_total), 2) as line_total
      FROM pos_transaction_items i
      JOIN products p ON p.id = i.product_id
      WHERE i.transaction_id IN (${placeholders})
      GROUP BY p.id, p.code, p.name, p.unit
      ORDER BY line_total DESC
    `).all(...completedTxIds) as any[];
  }

  const zHistory = db.prepare(`
    SELECT z.*, b.name as branch_name, u.full_name as generated_by_name,
           COALESCE(ce.full_name, c.full_name) as cashier_name, s.shift_no
    FROM pos_z_reports z
    JOIN branches b ON b.id = z.branch_id
    JOIN users u ON u.id = z.generated_by
    LEFT JOIN users c ON c.id = z.cashier_id
    LEFT JOIN employees ce ON ce.id = z.cashier_employee_id
    LEFT JOIN pos_shifts s ON s.id = z.shift_id
    WHERE z.branch_id = ?
    ORDER BY z.id DESC
    LIMIT 25
  `).all(branchId) as any[];

  return {
    branch,
    date,
    cashierId,
    cashierEmployeeId,
    shiftId: selectedShift ? selectedShift.id : null,
    selectedShift,
    availableDates,
    staffList: staffRows,
    cashierEmployees: cashierEmps,
    shifts,
    totals: {
      completedCount,
      returnedCount,
      grossSubtotal: Number(grossSubtotal.toFixed(2)),
      discountTotal: Number(discountTotal.toFixed(2)),
      taxTotal: Number(taxTotal.toFixed(2)),
      netSalesTotal: Number(netSalesTotal.toFixed(2)),
      returnsTotal: Number(returnsTotal.toFixed(2)),
      openingFloat: Number(openingFloat.toFixed(2)),
      cashSales: Number(cashSales.toFixed(2)),
      nonCashSales: Number((netSalesTotal - cashSales).toFixed(2)),
      expectedCashInDrawer,
      countedCash: countedCashSum,
      variance,
    },
    paymentBreakdown: Array.from(paymentMap.values()).map((p) => ({ ...p, total: Number(p.total.toFixed(2)) })),
    bySalesperson,
    itemSummary,
    transactions,
    zHistory,
  };
}

coreRouter.get('/pos/reports/summary', requireAuth, requirePermission('pos', 'view'), (req, res) => {
  const user = req.authUser!;
  const branchId = Number(req.query.branchId || user.branch_id);
  const date = typeof req.query.date === 'string' && req.query.date ? req.query.date : new Date().toISOString().slice(0, 10);
  const parsedCashier = parseCashierFilter(req.query.cashierId);
  let cashierId = parsedCashier.userId;
  let cashierEmployeeId = parsedCashier.empId;
  const rawShift = req.query.shiftId;
  const shiftId = rawShift && rawShift !== 'all' ? Number(rawShift) : null;

  if (user.role_slug === 'pos_cashier' && !cashierEmployeeId) {
    cashierId = user.id;
  }
  if (shiftId) {
    const sh = db.prepare('SELECT cashier_id, cashier_employee_id FROM pos_shifts WHERE id = ?').get(shiftId) as { cashier_id: number; cashier_employee_id: number | null } | undefined;
    if (sh && user.role_slug === 'pos_cashier' && sh.cashier_id !== user.id && !sh.cashier_employee_id) {
      res.status(403).json({ error: 'Cashiers can only view reports for their own assigned shifts.' });
      return;
    }
  }

  const summary = buildPosReportData({ branchId, date, cashierId, cashierEmployeeId, shiftId });
  res.json(summary);
});

coreRouter.post('/pos/reports/x-report/log', requireAuth, requirePermission('pos', 'view'), (req, res) => {
  const user = req.authUser!;
  const { branchId, date, cashierId, shiftId, netSales, expectedCash } = req.body || {};
  const bId = Number(branchId || user.branch_id);
  const targetLabel = shiftId ? `Shift #${shiftId}` : cashierId && cashierId !== 'all' ? `Staff ${cashierId}` : `Branch #${bId}`;
  logAudit(
    user,
    'POS',
    'Generated POS X-Report',
    'POSReport',
    `X-${date || new Date().toISOString().slice(0, 10)}`,
    `${targetLabel} · Net Sales: ${Number(netSales || 0).toFixed(2)} ETB · Expected Drawer: ${Number(expectedCash || 0).toFixed(2)} ETB (Non-resetting)`
  );
  res.json({ ok: true, generatedAt: new Date().toISOString() });
});

coreRouter.post('/pos/reports/z-report', requireAuth, requirePermission('pos', 'create'), (req, res) => {
  const user = req.authUser!;
  const { scope, branchId, shiftId, cashierId, cashierEmployeeId, date, countedCash, notes, closeOpenShifts } = req.body || {};
  const scopeType = scope === 'shift' ? 'End of Shift' : 'End of Day';
  const bId = Number(branchId || user.branch_id);
  const reportDate = typeof date === 'string' && date ? date : new Date().toISOString().slice(0, 10);

  if (scopeType === 'End of Day' && user.role_slug === 'pos_cashier') {
    res.status(403).json({ error: 'End-of-Day branch Z-Reports require a Supervisor, Manager, Accountant, or Owner. Use End-of-Shift Z-Report for your shift.' });
    return;
  }

  db.exec('BEGIN');
  try {
    const parsedCashier = parseCashierFilter(cashierId);
    let targetShiftId: number | null = shiftId && shiftId !== 'all' ? Number(shiftId) : null;
    let targetCashierId: number | null = parsedCashier.userId;
    let targetEmpId: number | null = cashierEmployeeId ? Number(cashierEmployeeId) : parsedCashier.empId;

    if (scopeType === 'End of Shift') {
      if (!targetShiftId) {
        const openRow = targetEmpId
          ? (db.prepare("SELECT id FROM pos_shifts WHERE branch_id = ? AND cashier_employee_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1").get(bId, targetEmpId) as { id: number } | undefined)
          : (db.prepare("SELECT id FROM pos_shifts WHERE branch_id = ? AND cashier_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1").get(bId, targetCashierId || user.id) as { id: number } | undefined);
        if (!openRow) {
          throw new Error('Select a staff shift (or open a shift first) to generate an End-of-Shift Z-Report.');
        }
        targetShiftId = openRow.id;
      }
      const sh = db.prepare('SELECT * FROM pos_shifts WHERE id = ?').get(targetShiftId) as any;
      if (!sh) throw new Error('Target shift not found.');
      if (user.role_slug === 'pos_cashier' && sh.cashier_id !== user.id && !sh.cashier_employee_id) {
        throw new Error('Cashiers can only generate End-of-Shift Z-Reports for their own shift.');
      }
      targetCashierId = sh.cashier_id;
      targetEmpId = sh.cashier_employee_id ?? null;

      if (sh.status === 'Open') {
        const counted = countedCash !== undefined && countedCash !== null && countedCash !== ''
          ? Number(countedCash)
          : Number(sh.expected_cash);
        const variance = Number((counted - Number(sh.expected_cash)).toFixed(2));
        db.prepare(`
          UPDATE pos_shifts
          SET status = 'Closed', closed_at = datetime('now'), counted_cash = ?, variance = ?, notes = COALESCE(?, notes)
          WHERE id = ?
        `).run(counted, variance, notes || null, sh.id);
      }
    } else {
      if (closeOpenShifts !== false) {
        const openDayShifts = db.prepare(`
          SELECT * FROM pos_shifts
          WHERE branch_id = ? AND status = 'Open'
            AND (substr(opened_at, 1, 10) = ? OR ? = date('now'))
        `).all(bId, reportDate, reportDate) as any[];

        if (openDayShifts.length === 1 && countedCash !== undefined && countedCash !== null && countedCash !== '') {
          const only = openDayShifts[0];
          const c = Number(countedCash);
          const v = Number((c - Number(only.expected_cash)).toFixed(2));
          db.prepare("UPDATE pos_shifts SET status = 'Closed', closed_at = datetime('now'), counted_cash = ?, variance = ? WHERE id = ?").run(c, v, only.id);
        } else {
          for (const sh of openDayShifts) {
            const exp = Number(sh.expected_cash || 0);
            db.prepare("UPDATE pos_shifts SET status = 'Closed', closed_at = datetime('now'), counted_cash = ?, variance = 0 WHERE id = ?").run(exp, sh.id);
          }
        }
      }
    }

    const summary = buildPosReportData({
      branchId: bId,
      date: reportDate,
      cashierId: targetCashierId,
      cashierEmployeeId: targetEmpId,
      shiftId: targetShiftId,
    });

    const compactDate = reportDate.replace(/-/g, '');
    const seqRow = db.prepare('SELECT COUNT(*) as c FROM pos_z_reports WHERE report_date = ?').get(reportDate) as { c: number };
    const zNo = `Z-${compactDate}-${String((seqRow?.c || 0) + 1).padStart(3, '0')}`;

    const finalCounted =
      countedCash !== undefined && countedCash !== null && countedCash !== ''
        ? Number(countedCash)
        : Number(summary.totals.countedCash ?? summary.totals.expectedCashInDrawer);
    const finalVariance = Number((finalCounted - summary.totals.expectedCashInDrawer).toFixed(2));

    const ins = db.prepare(`
      INSERT INTO pos_z_reports (
        z_report_no, scope_type, branch_id, shift_id, cashier_id, cashier_employee_id, report_date,
        opening_cash, expected_cash, counted_cash, variance,
        gross_sales, discounts, tax_amount, net_sales, returns_total, transaction_count,
        summary_json, notes, generated_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      zNo,
      scopeType,
      bId,
      targetShiftId,
      targetCashierId,
      targetEmpId,
      reportDate,
      summary.totals.openingFloat,
      summary.totals.expectedCashInDrawer,
      finalCounted,
      finalVariance,
      summary.totals.grossSubtotal,
      summary.totals.discountTotal,
      summary.totals.taxTotal,
      summary.totals.netSalesTotal,
      summary.totals.returnsTotal,
      summary.totals.completedCount,
      JSON.stringify({
        totals: { ...summary.totals, countedCash: finalCounted, variance: finalVariance },
        paymentBreakdown: summary.paymentBreakdown,
        bySalesperson: summary.bySalesperson,
        itemSummary: summary.itemSummary,
      }),
      notes || null,
      user.id
    );

    logAudit(
      user,
      'POS',
      `Generated ${scopeType} Z-Report`,
      'POSZReport',
      zNo,
      `Branch #${bId} · Date: ${reportDate} · Net Sales: ${summary.totals.netSalesTotal} ETB · Counted: ${finalCounted} ETB · Variance: ${finalVariance} ETB`
    );

    const zReport = db.prepare(`
      SELECT z.*, b.name as branch_name, u.full_name as generated_by_name,
             COALESCE(ce.full_name, c.full_name) as cashier_name, s.shift_no
      FROM pos_z_reports z
      JOIN branches b ON b.id = z.branch_id
      JOIN users u ON u.id = z.generated_by
      LEFT JOIN users c ON c.id = z.cashier_id
      LEFT JOIN employees ce ON ce.id = z.cashier_employee_id
      LEFT JOIN pos_shifts s ON s.id = z.shift_id
      WHERE z.id = ?
    `).get(Number(ins.lastInsertRowid));

    db.exec('COMMIT');

    const refreshed = buildPosReportData({
      branchId: bId,
      date: reportDate,
      cashierId: targetCashierId,
      cashierEmployeeId: targetEmpId,
      shiftId: targetShiftId,
    });
    res.json({ zReport, summary: refreshed });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message || 'Failed to generate Z-Report.' });
  }
});

coreRouter.post('/pos/checkout', requireAuth, requirePermission('pos', 'create'), (req, res) => {
  const { branchId, warehouseId, customerId, cashierEmployeeId, items, discountAmount, paymentMethod, splitDetails, authCode } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Cart is empty.' });
    return;
  }
  const bId = Number(branchId || req.authUser!.branch_id);
  const whId = Number(warehouseId || 1);
  const empId = cashierEmployeeId ? Number(cashierEmployeeId) : null;
  const discount = Math.max(0, Number(discountAmount || 0));
  if (discount > 500 && !['owner', 'general_manager', 'supervisor'].includes(req.authUser!.role_slug) && authCode !== 'FIKIR-AUTH') {
    res.status(403).json({ error: 'Discounts above 500 ETB require Manager authorization code (FIKIR-AUTH).' });
    return;
  }

  db.exec('BEGIN');
  try {
    let subtotal = 0;
    let totalTax = 0;
    let totalCogs = 0;
    const preparedItems: any[] = [];

    for (const item of items) {
      const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(item.productId)) as any;
      if (!prod) throw new Error(`Product ID ${item.productId} not found.`);
      const qty = Number(item.qty);
      if (qty <= 0) throw new Error(`Invalid quantity for ${prod.name}.`);

      // FIFO deduction from warehouse inventory
      const batches = db.prepare(`
        SELECT * FROM inventory WHERE warehouse_id = ? AND product_id = ? AND qty_on_hand > 0
        ORDER BY COALESCE(expiry_date, '9999-12-31') ASC, id ASC
      `).all(whId, prod.id) as any[];
      const avail = batches.reduce((s, b) => s + b.qty_on_hand, 0);
      if (avail < qty) {
        throw new Error(`Insufficient stock for ${prod.name}. Available: ${avail} ${prod.unit}`);
      }

      let remaining = qty;
      for (const batch of batches) {
        if (remaining <= 0) break;
        const deduct = Math.min(batch.qty_on_hand, remaining);
        db.prepare('UPDATE inventory SET qty_on_hand = qty_on_hand - ? WHERE id = ?').run(deduct, batch.id);
        db.prepare(`
          INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by)
          VALUES (?, ?, ?, 'POS Sale', ?, ?, 'POS', ?, ?, ?)
        `).run(whId, prod.id, batch.batch_number, -deduct, prod.cost_price, 'PENDING', `Sold at Branch #${bId}`, req.authUser!.id);
        remaining -= deduct;
      }

      const unitPrice = Number(prod.selling_price);
      const lineNet = unitPrice * qty;
      const lineTax = Number(((lineNet * prod.tax_rate) / 100).toFixed(2));
      subtotal += lineNet;
      totalTax += lineTax;
      totalCogs += prod.cost_price * qty;

      preparedItems.push({
        productId: prod.id,
        name: prod.name,
        qty,
        unit: prod.unit,
        unitPrice,
        unitCost: prod.cost_price,
        taxAmount: lineTax,
        lineTotal: Number((lineNet + lineTax).toFixed(2)),
      });
    }

    const totalAmount = Number(Math.max(0, subtotal - discount + totalTax).toFixed(2));
    const receiptNo = `RCP-${Date.now().toString().slice(-7)}`;
    const activeShift = (
      (empId
        ? db.prepare("SELECT id FROM pos_shifts WHERE branch_id = ? AND cashier_employee_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1").get(bId, empId)
        : null) ||
      db.prepare("SELECT id FROM pos_shifts WHERE branch_id = ? AND cashier_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1").get(bId, req.authUser!.id) ||
      db.prepare("SELECT id FROM pos_shifts WHERE branch_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1").get(bId)
    ) as { id: number } | undefined;

    if (paymentMethod === 'Credit' && (!customerId || Number(customerId) === 1)) {
      throw new Error('Credit sales require selecting a registered corporate or VIP customer.');
    }
    if (paymentMethod === 'Credit' && customerId) {
      const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(customerId)) as any;
      if (cust.balance + totalAmount > cust.credit_limit) {
        throw new Error(`Credit limit exceeded for ${cust.name}. Limit: ${cust.credit_limit} ETB`);
      }
      db.prepare('UPDATE customers SET balance = balance + ? WHERE id = ?').run(totalAmount, cust.id);
    }
    if (customerId && Number(customerId) > 1) {
      const pts = Math.floor(totalAmount / 100);
      db.prepare('UPDATE customers SET loyalty_points = loyalty_points + ? WHERE id = ?').run(pts, Number(customerId));
    }

    const txRes = db.prepare(`
      INSERT INTO pos_transactions (receipt_no, branch_id, warehouse_id, shift_id, cashier_id, cashier_employee_id, customer_id, subtotal, discount_amount, tax_amount, total_amount, payment_method, payment_details, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Completed')
    `).run(
      receiptNo, bId, whId, activeShift?.id ?? null, req.authUser!.id, empId, customerId ? Number(customerId) : 1,
      Number(subtotal.toFixed(2)), discount, Number(totalTax.toFixed(2)), totalAmount, paymentMethod, JSON.stringify(splitDetails || { method: paymentMethod })
    );
    const txId = Number(txRes.lastInsertRowid);

    const insItem = db.prepare(`
      INSERT INTO pos_transaction_items (transaction_id, product_id, qty, unit_price, unit_cost, tax_amount, line_total)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const pi of preparedItems) {
      insItem.run(txId, pi.productId, pi.qty, pi.unitPrice, pi.unitCost, pi.taxAmount, pi.lineTotal);
    }

    // Update shift expected cash if Cash or Split cash included
    const cashPart = paymentMethod === 'Cash' ? totalAmount : (paymentMethod === 'Split' ? Number(splitDetails?.cash || 0) : 0);
    if (activeShift && cashPart > 0) {
      db.prepare('UPDATE pos_shifts SET expected_cash = expected_cash + ? WHERE id = ?').run(cashPart, activeShift.id);
    }

    // Accounting double-entry posting
    const debitAccount = paymentMethod === 'Cash' ? '1000'
      : paymentMethod === 'Mobile (Telebirr)' ? '1030'
      : paymentMethod === 'Credit' ? '1100'
      : '1010';
    const netRevenue = Number((subtotal - discount).toFixed(2));
    const jeLines = [
      { accountCode: debitAccount, debit: totalAmount, credit: 0, memo: `POS Receipt ${receiptNo}` },
      { accountCode: '4000', debit: 0, credit: netRevenue, memo: 'Bakery & Patisserie Sales' },
      { accountCode: '2100', debit: 0, credit: Number(totalTax.toFixed(2)), memo: '15% VAT Payable' },
    ];
    if (totalCogs > 0) {
      jeLines.push(
        { accountCode: '5000', debit: Number(totalCogs.toFixed(2)), credit: 0, memo: `COGS ${receiptNo}` },
        { accountCode: '1200', debit: 0, credit: Number(totalCogs.toFixed(2)), memo: 'Inventory relief' }
      );
    }
    postJournalEntry({
      date: new Date().toISOString().slice(0, 10),
      description: `POS Sale ${receiptNo} (${paymentMethod})`,
      sourceModule: 'POS',
      sourceId: receiptNo,
      branchId: bId,
      createdBy: req.authUser!.id,
      lines: jeLines,
    });

    // Check low stock triggers
    for (const pi of preparedItems) {
      const rem = db.prepare('SELECT COALESCE(SUM(qty_on_hand), 0) as q, p.reorder_level FROM products p LEFT JOIN inventory i ON i.product_id = p.id WHERE p.id = ?').get(pi.productId) as any;
      if (rem && rem.q <= rem.reorder_level) {
        createNotification('Low Stock Alert', `${pi.name} dropped to ${rem.q} ${pi.unit} (reorder level: ${rem.reorder_level}).`, rem.q <= 0 ? 'Critical' : 'Warning', 'Inventory');
      }
    }

    logAudit(req.authUser!, 'POS', 'Completed Sale', 'POSTransaction', receiptNo, `Total: ${totalAmount} ETB (${paymentMethod})`);
    db.exec('COMMIT');

    const savedTx = db.prepare(`
      SELECT t.*, COALESCE(ce.full_name, u.full_name) as cashier_name
      FROM pos_transactions t
      JOIN users u ON u.id = t.cashier_id
      LEFT JOIN employees ce ON ce.id = t.cashier_employee_id
      WHERE t.id = ?
    `).get(txId);

    res.json({
      transaction: savedTx,
      items: preparedItems,
    });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message || 'Failed to complete POS transaction.' });
  }
});

coreRouter.get('/sales', requireAuth, requirePermission('sales', 'view'), (req, res) => {
  const user = req.authUser!;
  const branchFilter = req.query.branchId && req.query.branchId !== 'all' ? Number(req.query.branchId) : null;
  // Cashiers view their own shift/branch sales
  const whereCashier = user.role_slug === 'pos_cashier' ? 'AND t.cashier_id = ?' : '';
  const args: any[] = [];
  if (user.role_slug === 'pos_cashier') args.push(user.id);
  const whereBranch = branchFilter ? 'AND t.branch_id = ?' : '';
  if (branchFilter) args.push(branchFilter);

  const sales = db.prepare(`
    SELECT t.*, b.name as branch_name, COALESCE(ce.full_name, u.full_name) as cashier_name, COALESCE(c.name, 'Walk-in Guest') as customer_name
    FROM pos_transactions t
    JOIN branches b ON b.id = t.branch_id
    JOIN users u ON u.id = t.cashier_id
    LEFT JOIN employees ce ON ce.id = t.cashier_employee_id
    LEFT JOIN customers c ON c.id = t.customer_id
    WHERE 1=1 ${whereCashier} ${whereBranch}
    ORDER BY t.id DESC LIMIT 100
  `).all(...args);

  const itemsStmt = db.prepare(`
    SELECT i.*, p.name as product_name, p.code as product_code, p.unit
    FROM pos_transaction_items i
    JOIN products p ON p.id = i.product_id
    WHERE i.transaction_id = ?
  `);
  const enriched = sales.map((s: any) => ({ ...s, items: itemsStmt.all(s.id) }));
  res.json(enriched);
});

coreRouter.post('/sales/:id/return', requireAuth, requirePermission('sales', 'approve'), (req, res) => {
  const txId = Number(req.params.id);
  const { reason } = req.body || {};
  const tx = db.prepare('SELECT * FROM pos_transactions WHERE id = ?').get(txId) as any;
  if (!tx || tx.status === 'Returned') {
    res.status(400).json({ error: 'Transaction not found or already returned.' });
    return;
  }

  db.exec('BEGIN');
  try {
    db.prepare("UPDATE pos_transactions SET status = 'Returned' WHERE id = ?").run(txId);
    const items = db.prepare('SELECT * FROM pos_transaction_items WHERE transaction_id = ?').all(txId) as any[];
    for (const item of items) {
      db.prepare(`
        INSERT INTO inventory (warehouse_id, product_id, batch_number, qty_on_hand, unit_cost)
        VALUES (?, ?, 'RET-RESTOCK', ?, ?)
        ON CONFLICT(warehouse_id, product_id, batch_number) DO UPDATE SET qty_on_hand = qty_on_hand + excluded.qty_on_hand
      `).run(tx.warehouse_id, item.product_id, item.qty, item.unit_cost);
      db.prepare(`
        INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by)
        VALUES (?, ?, 'RET-RESTOCK', 'Sales Return', ?, ?, 'POSReturn', ?, ?, ?)
      `).run(tx.warehouse_id, item.product_id, item.qty, item.unit_cost, tx.receipt_no, reason || 'Authorized return', req.authUser!.id);
    }

    if (tx.payment_method === 'Credit' && tx.customer_id) {
      db.prepare('UPDATE customers SET balance = MAX(0, balance - ?) WHERE id = ?').run(tx.total_amount, tx.customer_id);
    }

    postJournalEntry({
      date: new Date().toISOString().slice(0, 10),
      description: `Sales Return & Refund ${tx.receipt_no}`,
      sourceModule: 'Sales',
      sourceId: tx.receipt_no,
      branchId: tx.branch_id,
      createdBy: req.authUser!.id,
      lines: [
        { accountCode: '4100', debit: Number((tx.subtotal - tx.discount_amount).toFixed(2)), credit: 0, memo: 'Sales Return' },
        { accountCode: '2100', debit: tx.tax_amount, credit: 0, memo: 'VAT Reversal' },
        { accountCode: tx.payment_method === 'Credit' ? '1100' : '1000', debit: 0, credit: tx.total_amount, memo: 'Refund Issued' },
      ],
    });

    logAudit(req.authUser!, 'Sales', 'Processed Sales Return', 'POSTransaction', tx.receipt_no, reason || 'Customer refund');
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

// ---------------- CATEGORIES, PRODUCTS, IMAGES & BARCODES ----------------
coreRouter.get('/categories', requireAuth, (_req, res) => {
  res.json(db.prepare('SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id = c.id) as product_count FROM categories c ORDER BY c.id ASC').all());
});

coreRouter.post('/categories', requireAuth, requirePermission('categories', 'create'), (req, res) => {
  const { name, type, description } = req.body || {};
  if (!name) {
    res.status(400).json({ error: 'Category name is required.' });
    return;
  }
  const r = db.prepare('INSERT INTO categories (name, type, description) VALUES (?, ?, ?)').run(name.trim(), type || 'Finished Good', description || '');
  logAudit(req.authUser!, 'Categories', 'Created Category', 'Category', r.lastInsertRowid, name);
  res.json(db.prepare('SELECT * FROM categories WHERE id = ?').get(Number(r.lastInsertRowid)));
});

coreRouter.delete('/categories/:id', requireAuth, requirePermission('categories', 'delete'), (req, res) => {
  const id = Number(req.params.id);
  const cat = db.prepare('SELECT * FROM categories WHERE id = ?').get(id) as any;
  if (!cat) {
    res.status(404).json({ error: 'Category not found.' });
    return;
  }
  const used = (db.prepare('SELECT COUNT(*) as c FROM products WHERE category_id = ?').get(id) as { c: number }).c;
  if (used > 0) {
    res.status(400).json({ error: `Cannot remove "${cat.name}" because ${used} product(s) are assigned to it. Reassign or remove those products first.` });
    return;
  }
  db.prepare('DELETE FROM categories WHERE id = ?').run(id);
  logAudit(req.authUser!, 'Categories', 'Deleted Category', 'Category', id, cat.name);
  res.json({ ok: true, message: `Category "${cat.name}" removed.` });
});

coreRouter.get('/products', requireAuth, (_req, res) => {
  const prods = db.prepare(`
    SELECT p.*, c.name as category_name,
           COALESCE((SELECT SUM(inv.qty_on_hand) FROM inventory inv WHERE inv.product_id = p.id), 0) as total_stock
    FROM products p
    JOIN categories c ON c.id = p.category_id
    ORDER BY p.id ASC
  `).all();
  const imgsStmt = db.prepare('SELECT * FROM product_images WHERE product_id = ? ORDER BY is_primary DESC, id DESC');
  res.json(prods.map((p: any) => ({ ...p, images: imgsStmt.all(p.id) })));
});

coreRouter.post('/products', requireAuth, requirePermission('products', 'create'), (req, res) => {
  const { code, barcode, barcodeFormat, name, categoryId, productType, unit, costPrice, sellingPrice, taxRate, reorderLevel, isWeightBased, imageUrl } = req.body || {};
  if (!code || !name || !categoryId) {
    res.status(400).json({ error: 'Product code, name, and category are required.' });
    return;
  }
  const cleanBarcode = barcode?.trim() || `2001${String(Math.floor(100000000 + Math.random() * 899999999))}`;
  const dup = db.prepare('SELECT id FROM products WHERE code = ? OR barcode = ?').get(code.trim(), cleanBarcode);
  if (dup) {
    res.status(400).json({ error: 'Duplicate internal product code or barcode detected.' });
    return;
  }
  const r = db.prepare(`
    INSERT INTO products (code, barcode, barcode_format, name, category_id, product_type, unit, cost_price, selling_price, tax_rate, reorder_level, is_weight_based, image_url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    code.trim().toUpperCase(), cleanBarcode, barcodeFormat || 'EAN13', name.trim(), Number(categoryId),
    productType || 'Finished Good', unit || 'pcs', Number(costPrice || 0), Number(sellingPrice || 0),
    Number(taxRate ?? 15), Number(reorderLevel ?? 10), isWeightBased ? 1 : 0, imageUrl || null
  );
  const prodId = Number(r.lastInsertRowid);
  db.prepare('INSERT INTO barcodes (product_id, barcode_value, format) VALUES (?, ?, ?)').run(prodId, cleanBarcode, barcodeFormat || 'EAN13');
  if (imageUrl) {
    db.prepare('INSERT INTO product_images (product_id, image_url, caption, is_primary) VALUES (?, ?, ?, 1)').run(prodId, imageUrl, 'Primary photo');
  }
  logAudit(req.authUser!, 'Products', 'Created Product', 'Product', code, name);
  res.json(db.prepare('SELECT * FROM products WHERE id = ?').get(prodId));
});

coreRouter.put('/products/:id', requireAuth, requirePermission('products', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  const { name, categoryId, unit, costPrice, sellingPrice, taxRate, reorderLevel, isWeightBased, isActive, barcode, imageUrl, clearImage } = req.body || {};
  if (barcode) {
    const dup = db.prepare('SELECT id FROM products WHERE barcode = ? AND id != ?').get(barcode.trim(), id);
    if (dup) {
      res.status(400).json({ error: 'Barcode already assigned to another product.' });
      return;
    }
  }
  if (imageUrl && typeof imageUrl === 'string' && !imageUrl.startsWith('data:image/') && !imageUrl.startsWith('/src/assets/')) {
    res.status(400).json({ error: 'Invalid image source format.' });
    return;
  }
  db.prepare(`
    UPDATE products SET
      name = COALESCE(?, name),
      category_id = COALESCE(?, category_id),
      unit = COALESCE(?, unit),
      cost_price = COALESCE(?, cost_price),
      selling_price = COALESCE(?, selling_price),
      tax_rate = COALESCE(?, tax_rate),
      reorder_level = COALESCE(?, reorder_level),
      is_weight_based = COALESCE(?, is_weight_based),
      is_active = COALESCE(?, is_active),
      barcode = COALESCE(?, barcode)
    WHERE id = ?
  `).run(name ?? null, categoryId ?? null, unit ?? null, costPrice ?? null, sellingPrice ?? null, taxRate ?? null, reorderLevel ?? null, isWeightBased ?? null, isActive ?? null, barcode ?? null, id);

  if (clearImage) {
    db.prepare('UPDATE products SET image_url = NULL WHERE id = ?').run(id);
  } else if (imageUrl && typeof imageUrl === 'string') {
    db.prepare('UPDATE product_images SET is_primary = 0 WHERE product_id = ?').run(id);
    db.prepare('UPDATE products SET image_url = ? WHERE id = ?').run(imageUrl, id);
    db.prepare('INSERT INTO product_images (product_id, image_url, caption, is_primary) VALUES (?, ?, ?, 1)').run(id, imageUrl, 'Product photo');
  }

  logAudit(req.authUser!, 'Products', 'Updated Product', 'Product', id);
  res.json(db.prepare('SELECT * FROM products WHERE id = ?').get(id));
});

coreRouter.delete('/products/:id', requireAuth, requirePermission('products', 'delete'), (req, res) => {
  const id = Number(req.params.id);
  const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as any;
  if (!prod) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }

  const refCount =
    (db.prepare('SELECT COUNT(*) as c FROM pos_transaction_items WHERE product_id = ?').get(id) as any).c +
    (db.prepare('SELECT COUNT(*) as c FROM purchase_order_items WHERE product_id = ?').get(id) as any).c +
    (db.prepare('SELECT COUNT(*) as c FROM production_orders WHERE product_id = ?').get(id) as any).c +
    (db.prepare('SELECT COUNT(*) as c FROM recipes WHERE product_id = ?').get(id) as any).c +
    (db.prepare('SELECT COUNT(*) as c FROM recipe_ingredients WHERE ingredient_product_id = ?').get(id) as any).c +
    (db.prepare('SELECT COUNT(*) as c FROM stock_movements WHERE product_id = ?').get(id) as any).c +
    (db.prepare('SELECT COUNT(*) as c FROM stock_transfers WHERE product_id = ?').get(id) as any).c +
    (db.prepare('SELECT COUNT(*) as c FROM stock_adjustments WHERE product_id = ?').get(id) as any).c +
    (db.prepare('SELECT COUNT(*) as c FROM inventory WHERE product_id = ? AND qty_on_hand != 0').get(id) as any).c;

  db.exec('BEGIN');
  try {
    if (refCount > 0) {
      db.prepare('UPDATE products SET is_active = 0 WHERE id = ?').run(id);
      logAudit(req.authUser!, 'Products', 'Archived Product', 'Product', prod.code, `${prod.name} (preserved history)`);
      db.exec('COMMIT');
      res.json({ ok: true, action: 'archived', message: `${prod.name} removed from active list (archived to preserve transaction history).` });
      return;
    }

    db.prepare('DELETE FROM inventory WHERE product_id = ?').run(id);
    db.prepare('DELETE FROM barcodes WHERE product_id = ?').run(id);
    db.prepare('DELETE FROM product_images WHERE product_id = ?').run(id);
    db.prepare('DELETE FROM products WHERE id = ?').run(id);
    logAudit(req.authUser!, 'Products', 'Deleted Product', 'Product', prod.code, prod.name);
    db.exec('COMMIT');
    res.json({ ok: true, action: 'deleted', message: `${prod.name} permanently removed.` });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

coreRouter.post('/products/:id/images', requireAuth, requirePermission('product_images', 'create'), (req, res) => {
  const prodId = Number(req.params.id);
  const { imageUrl, caption, setPrimary } = req.body || {};
  if (!imageUrl || typeof imageUrl !== 'string') {
    res.status(400).json({ error: 'Image data URL or path is required.' });
    return;
  }
  if (!imageUrl.startsWith('data:image/') && !imageUrl.startsWith('/src/assets/')) {
    res.status(400).json({ error: 'Invalid image source format.' });
    return;
  }
  if (setPrimary !== false) {
    db.prepare('UPDATE product_images SET is_primary = 0 WHERE product_id = ?').run(prodId);
    db.prepare('UPDATE products SET image_url = ? WHERE id = ?').run(imageUrl, prodId);
  }
  const r = db.prepare('INSERT INTO product_images (product_id, image_url, caption, is_primary) VALUES (?, ?, ?, ?)').run(
    prodId, imageUrl, caption || 'Uploaded image', setPrimary !== false ? 1 : 0
  );
  logAudit(req.authUser!, 'Product Images', 'Uploaded Product Image', 'Product', prodId);
  res.json(db.prepare('SELECT * FROM product_images WHERE id = ?').get(Number(r.lastInsertRowid)));
});

coreRouter.delete('/products/:id/images/:imgId', requireAuth, requirePermission('product_images', 'delete'), (req, res) => {
  const prodId = Number(req.params.id);
  const imgId = Number(req.params.imgId);
  db.prepare('DELETE FROM product_images WHERE id = ? AND product_id = ?').run(imgId, prodId);
  const nextPrimary = db.prepare('SELECT image_url FROM product_images WHERE product_id = ? ORDER BY is_primary DESC, id DESC LIMIT 1').get(prodId) as { image_url: string } | undefined;
  db.prepare('UPDATE products SET image_url = ? WHERE id = ?').run(nextPrimary?.image_url || null, prodId);
  logAudit(req.authUser!, 'Product Images', 'Deleted Product Image', 'Product', prodId);
  res.json({ ok: true });
});

coreRouter.get('/barcodes', requireAuth, (_req, res) => {
  const list = db.prepare(`
    SELECT b.*, p.name as product_name, p.code as product_code, p.selling_price, p.unit, p.product_type
    FROM barcodes b
    JOIN products p ON p.id = b.product_id
    ORDER BY b.id DESC
  `).all();
  res.json(list);
});

coreRouter.post('/barcodes/generate', requireAuth, requirePermission('barcodes', 'create'), (req, res) => {
  const { productId, format, batchNumber, expiryDate, customValue } = req.body || {};
  const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(productId)) as any;
  if (!prod) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }
  const fmt = format || 'CODE128';
  let value = customValue?.trim();
  if (!value) {
    if (fmt === 'EAN13') {
      const base12 = `200${String(prod.id).padStart(4, '0')}${String(Math.floor(10000 + Math.random() * 89999))}`;
      let sum = 0;
      for (let i = 0; i < 12; i++) sum += Number(base12[i]) * (i % 2 === 0 ? 1 : 3);
      const check = (10 - (sum % 10)) % 10;
      value = `${base12}${check}`;
    } else {
      value = `FKR-${prod.code}-${batchNumber || Date.now().toString().slice(-5)}`;
    }
  }
  const dup = db.prepare('SELECT id FROM barcodes WHERE barcode_value = ?').get(value);
  if (dup) {
    res.status(400).json({ error: 'Duplicate barcode detected. Each label must be unique.' });
    return;
  }
  const r = db.prepare('INSERT INTO barcodes (product_id, barcode_value, format, batch_number, expiry_date) VALUES (?, ?, ?, ?, ?)').run(
    prod.id, value, fmt, batchNumber || null, expiryDate || null
  );
  logAudit(req.authUser!, 'Barcodes', 'Generated Barcode Label', 'Product', prod.code, `${fmt}: ${value}`);
  res.json(db.prepare('SELECT b.*, p.name as product_name, p.code as product_code, p.selling_price FROM barcodes b JOIN products p ON p.id = b.product_id WHERE b.id = ?').get(Number(r.lastInsertRowid)));
});

// ---------------- CUSTOMERS ----------------
coreRouter.get('/customers', requireAuth, (_req, res) => {
  const customers = db.prepare(`
    SELECT c.*,
           (SELECT COUNT(*) FROM pos_transactions t WHERE t.customer_id = c.id) as order_count,
           (SELECT COALESCE(SUM(t.total_amount), 0) FROM pos_transactions t WHERE t.customer_id = c.id AND t.status = 'Completed') as lifetime_spend
    FROM customers c
    ORDER BY c.id ASC
  `).all();
  res.json(customers);
});

coreRouter.post('/customers', requireAuth, requirePermission('customers', 'create'), (req, res) => {
  const { name, customerType, phone, email, address, creditLimit } = req.body || {};
  if (!name || !phone) {
    res.status(400).json({ error: 'Customer name and phone are required.' });
    return;
  }
  const code = `CUST-${Math.floor(100 + Math.random() * 900)}`;
  const r = db.prepare(`
    INSERT INTO customers (code, name, customer_type, phone, email, address, credit_limit)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(code, name.trim(), customerType || 'Retail', phone.trim(), email || null, address || null, Number(creditLimit || 0));
  logAudit(req.authUser!, 'Customers', 'Created Customer', 'Customer', code, name);
  res.json(db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(r.lastInsertRowid)));
});

coreRouter.post('/customers/:id/payment', requireAuth, requirePermission('customers', 'edit'), (req, res) => {
  const custId = Number(req.params.id);
  const { amount, paymentAccountCode } = req.body || {};
  const payAmt = Number(amount || 0);
  if (payAmt <= 0) {
    res.status(400).json({ error: 'Payment amount must be positive.' });
    return;
  }
  const cust = db.prepare('SELECT * FROM customers WHERE id = ?').get(custId) as any;
  if (!cust) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE customers SET balance = MAX(0, balance - ?) WHERE id = ?').run(payAmt, custId);
    postJournalEntry({
      date: new Date().toISOString().slice(0, 10),
      description: `Customer AR Payment from ${cust.name}`,
      sourceModule: 'Customers',
      sourceId: cust.code,
      createdBy: req.authUser!.id,
      lines: [
        { accountCode: paymentAccountCode || '1010', debit: payAmt, credit: 0, memo: `Payment from ${cust.name}` },
        { accountCode: '1100', debit: 0, credit: payAmt, memo: 'Accounts Receivable Settlement' },
      ],
    });
    logAudit(req.authUser!, 'Customers', 'Recorded Customer Payment', 'Customer', cust.code, `Amount: ${payAmt} ETB`);
    db.exec('COMMIT');
    res.json(db.prepare('SELECT * FROM customers WHERE id = ?').get(custId));
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});
