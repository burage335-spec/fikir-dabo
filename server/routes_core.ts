import { Router } from 'express';
import { db, verifyPassword, hashPassword } from './db.ts';
import { createSession, loadUserById, requireAuth, requirePermission, logAudit, createNotification, postJournalEntry } from './security.ts';

export const coreRouter = Router();

// ---------------- AUTHENTICATION ----------------
coreRouter.post('/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }
  const userRow = db.prepare('SELECT id, username, password_hash, is_active FROM users WHERE username = ?').get(String(username).trim()) as any;
  const ip = req.ip || '127.0.0.1';

  // Allow ADMIN_PASSCODE override for owner if configured in env
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  const isEnvOverride = userRow?.username === 'owner' && envPasscode && password === envPasscode;

  if (!userRow || !userRow.is_active || (!isEnvOverride && !verifyPassword(String(password), userRow.password_hash))) {
    db.prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 0, ?, ?)').run(
      String(username), userRow?.id ?? null, ip, 'Invalid credentials or inactive account'
    );
    res.status(401).json({ error: 'Invalid username or password.' });
    return;
  }

  const token = createSession(userRow.id, ip, req.headers['user-agent']);
  db.prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 1, ?, ?)').run(
    userRow.username, userRow.id, ip, 'Password login'
  );
  logAudit({ id: userRow.id, username: userRow.username }, 'Auth', 'User Signed In', 'User', userRow.id, `IP ${ip}`);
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
    SELECT r.slug, r.name, r.description, u.username, u.full_name
    FROM roles r
    JOIN users u ON u.role_id = r.id
    WHERE u.is_active = 1
    GROUP BY r.id
    ORDER BY r.id ASC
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
  const activeShift = db.prepare("SELECT * FROM pos_shifts WHERE branch_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1").get(branchId);

  res.json({ warehouseId: whId, products, categories, customers, activeShift });
});

coreRouter.get('/pos/shifts', requireAuth, requirePermission('pos', 'view'), (req, res) => {
  const shifts = db.prepare(`
    SELECT s.*, b.name as branch_name, u.full_name as cashier_name
    FROM pos_shifts s
    JOIN branches b ON b.id = s.branch_id
    JOIN users u ON u.id = s.cashier_id
    ORDER BY s.id DESC LIMIT 30
  `).all();
  res.json(shifts);
});

coreRouter.post('/pos/shifts/open', requireAuth, requirePermission('pos', 'create'), (req, res) => {
  const { branchId, openingCash, notes } = req.body || {};
  const bId = Number(branchId || req.authUser!.branch_id);
  const existing = db.prepare("SELECT id FROM pos_shifts WHERE branch_id = ? AND status = 'Open'").get(bId);
  if (existing) {
    res.status(400).json({ error: 'An open POS shift already exists for this branch.' });
    return;
  }
  const shiftNo = `SHF-${Date.now().toString().slice(-6)}`;
  const cash = Number(openingCash || 0);
  const r = db.prepare(`
    INSERT INTO pos_shifts (shift_no, branch_id, cashier_id, opening_cash, expected_cash, status, notes)
    VALUES (?, ?, ?, ?, ?, 'Open', ?)
  `).run(shiftNo, bId, req.authUser!.id, cash, cash, notes || '');
  logAudit(req.authUser!, 'POS', 'Opened POS Shift', 'POSShift', shiftNo, `Opening cash: ${cash} ETB`);
  res.json(db.prepare('SELECT * FROM pos_shifts WHERE id = ?').get(Number(r.lastInsertRowid)));
});

coreRouter.post('/pos/shifts/:id/close', requireAuth, requirePermission('pos', 'edit'), (req, res) => {
  const shiftId = Number(req.params.id);
  const { countedCash, notes } = req.body || {};
  const shift = db.prepare('SELECT * FROM pos_shifts WHERE id = ?').get(shiftId) as any;
  if (!shift || shift.status !== 'Open') {
    res.status(400).json({ error: 'Shift not found or already closed.' });
    return;
  }
  const counted = Number(countedCash ?? shift.expected_cash);
  const variance = Number((counted - shift.expected_cash).toFixed(2));
  db.prepare(`
    UPDATE pos_shifts SET status = 'Closed', closed_at = datetime('now'), counted_cash = ?, variance = ?, notes = COALESCE(?, notes)
    WHERE id = ?
  `).run(counted, variance, notes ?? null, shiftId);
  logAudit(req.authUser!, 'POS', 'Closed POS Shift', 'POSShift', shift.shift_no, `Expected: ${shift.expected_cash}, Counted: ${counted}, Variance: ${variance}`);
  res.json(db.prepare('SELECT * FROM pos_shifts WHERE id = ?').get(shiftId));
});

coreRouter.post('/pos/checkout', requireAuth, requirePermission('pos', 'create'), (req, res) => {
  const { branchId, warehouseId, customerId, items, discountAmount, paymentMethod, splitDetails, authCode } = req.body || {};
  if (!Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Cart is empty.' });
    return;
  }
  const bId = Number(branchId || req.authUser!.branch_id);
  const whId = Number(warehouseId || 1);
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
    const activeShift = db.prepare("SELECT id FROM pos_shifts WHERE branch_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1").get(bId) as { id: number } | undefined;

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
      INSERT INTO pos_transactions (receipt_no, branch_id, warehouse_id, shift_id, cashier_id, customer_id, subtotal, discount_amount, tax_amount, total_amount, payment_method, payment_details, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Completed')
    `).run(
      receiptNo, bId, whId, activeShift?.id ?? null, req.authUser!.id, customerId ? Number(customerId) : 1,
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

    res.json({
      transaction: db.prepare('SELECT * FROM pos_transactions WHERE id = ?').get(txId),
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
    SELECT t.*, b.name as branch_name, u.full_name as cashier_name, COALESCE(c.name, 'Walk-in Guest') as customer_name
    FROM pos_transactions t
    JOIN branches b ON b.id = t.branch_id
    JOIN users u ON u.id = t.cashier_id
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
