import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import { db, verifyPassword, hashPassword, encryptCredential } from './db.ts';
import { createSession, createHandoffCode, consumeHandoffCode, loadUserById, requireAuth, requirePermission, logAudit, createNotification, postJournalEntry } from './security.ts';
import { buildBilingualManualPdfBuffer } from './manualPdf.ts';
import { evaluatePasswordPolicy } from '../src/passwordPolicy.ts';
import { attachCustomerPortalMeta } from './routes_credit.ts';
import {
  roundQty,
  roundMoney,
  resolveDefaultWarehouseId,
  generateNextSkuDetails,
  generateUniqueSku,
  propagateProductCostChange,
  applyWarehouseStockChange,
} from './productUtils.ts';

export const coreRouter = Router();

function matchesEnvAdminPasscode(input: string): { matched: boolean; hash: string } {
  const envPasscode = process.env.ADMIN_PASSCODE?.trim();
  if (!envPasscode || !input) return { matched: false, hash: '' };
  const envHash = crypto.createHash('sha256').update(envPasscode, 'utf8').digest();
  const inputHash = crypto.createHash('sha256').update(String(input), 'utf8').digest();
  return {
    matched: crypto.timingSafeEqual(envHash, inputHash),
    hash: envHash.toString('hex'),
  };
}

// ---------------- AUTHENTICATION (SYSTEM USERNAME & PASSWORD ONLY) ----------------
coreRouter.post('/auth/login', (req, res) => {
  const { username, identifier, email, password } = req.body || {};
  const rawInput = String(username || identifier || '').trim();
  if (email && !rawInput) {
    res.status(400).json({ error: 'Email login is disabled. Please sign in using your system-generated username and password.' });
    return;
  }
  if (!rawInput || !password) {
    res.status(400).json({ error: 'Username and password are required.' });
    return;
  }
  if (rawInput.includes('@')) {
    res.status(400).json({ error: 'Email login is disabled. Please sign in using your system-generated username and password.' });
    return;
  }

  const loginUsername = rawInput.toLowerCase();
  const userRow = db.prepare(`
    SELECT id, username, email, password_hash, is_active
    FROM users
    WHERE LOWER(username) = LOWER(?)
    LIMIT 1
  `).get(loginUsername) as any;
  const ip = req.ip || '127.0.0.1';

  if (!userRow || !userRow.is_active) {
    db.prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 0, ?, ?)').run(
      loginUsername, userRow?.id ?? null, ip, 'Invalid username or password, or inactive account'
    );
    res.status(401).json({ error: 'Invalid username or password.' });
    return;
  }

  const passwordMatchesHash = verifyPassword(String(password), userRow.password_hash);
  let usedOneTimePasscode = false;

  if (!passwordMatchesHash) {
    const envCheck = matchesEnvAdminPasscode(String(password));
    if (!envCheck.matched) {
      db.prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 0, ?, ?)').run(
        loginUsername, userRow.id, ip, 'Invalid username or password, or inactive account'
      );
      res.status(401).json({ error: 'Invalid username or password.' });
      return;
    }

    const isAnchorAdmin = userRow.username === 'owner' || userRow.username === 'developer';
    if (!isAnchorAdmin) {
      const alreadyUsed = db.prepare(
        'SELECT 1 FROM one_time_login_uses WHERE user_id = ? AND passcode_hash = ? LIMIT 1'
      ).get(userRow.id, envCheck.hash);
      if (alreadyUsed) {
        db.prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 0, ?, ?)').run(
          userRow.username, userRow.id, ip, 'One-time shared passcode already used'
        );
        res.status(401).json({
          error: 'Your one-time shared password has already been used. Sign in with your personal password or ask an admin to reset it.',
        });
        return;
      }
      db.prepare(
        'INSERT INTO one_time_login_uses (user_id, passcode_hash) VALUES (?, ?)'
      ).run(userRow.id, envCheck.hash);
      db.prepare('UPDATE users SET is_temp_password = 1 WHERE id = ?').run(userRow.id);
      usedOneTimePasscode = true;
    }
  }

  const token = createSession(userRow.id, ip, req.headers['user-agent']);
  db.prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 1, ?, ?)').run(
    userRow.username,
    userRow.id,
    ip,
    usedOneTimePasscode ? `One-time passcode login (${userRow.username})` : `System username login (${userRow.username})`
  );
  if (usedOneTimePasscode) {
    logAudit({ id: userRow.id, username: userRow.username }, 'Auth', 'One-Time Passcode Sign-In', 'User', userRow.id, `${userRow.username} used one-time recovery passcode · IP ${ip}`);
    for (const recipientRole of ['owner', 'general_manager', 'developer']) {
      createNotification(
        'One-Time Passcode Sign-In',
        `${userRow.username} signed in using the one-time shared passcode and was prompted to set a personal password.`,
        'Warning',
        'Security',
        recipientRole
      );
    }
  } else {
    logAudit({ id: userRow.id, username: userRow.username }, 'Auth', 'User Signed In', 'User', userRow.id, `${userRow.username} · IP ${ip}`);
  }
  const user = loadUserById(userRow.id);
  const handoffCode = req.body?.issueHandoff ? createHandoffCode(userRow.id) : undefined;
  res.json({ token, user, ...(handoffCode ? { handoffCode } : {}) });
});

coreRouter.post('/auth/register', (_req, res) => {
  res.status(403).json({
    error: 'Self-registration is disabled. Ask an administrator to generate your username and password in User Management.',
  });
});

coreRouter.post('/auth/firebase-login', (_req, res) => {
  res.status(403).json({
    error: 'Email and Google sign-in are disabled. Sign in using your system-generated username and password.',
  });
});

coreRouter.post('/auth/handoff-exchange', (req, res) => {
  const { code } = req.body || {};
  const userId = consumeHandoffCode(code);
  if (!userId) {
    res.status(401).json({ error: 'Login portal ticket expired or already used. Please sign in again.' });
    return;
  }
  const user = loadUserById(userId);
  if (!user) {
    res.status(401).json({ error: 'Account inactive or not found.' });
    return;
  }
  const ip = req.ip || '127.0.0.1';
  const token = createSession(userId, ip, req.headers['user-agent']);
  logAudit({ id: user.id, username: user.username }, 'Auth', 'WordPress Portal Handoff Sign-In', 'User', user.id, `${user.username} · IP ${ip}`);
  res.json({ token, user });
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
  const lastPass = typeof currentPassword === 'string' ? currentPassword : '';
  const nextPass = typeof newPassword === 'string' ? newPassword : '';

  if (!lastPass.trim()) {
    res.status(400).json({ error: 'Last / current password is required.' });
    return;
  }
  const pwCheck = evaluatePasswordPolicy(nextPass);
  if (!pwCheck.valid) {
    res.status(400).json({ error: pwCheck.error || 'Password does not meet complexity requirements.' });
    return;
  }
  if (nextPass === lastPass) {
    res.status(400).json({ error: 'New password must be different from your last password.' });
    return;
  }

  const authUser = req.authUser!;
  const userRow = db.prepare('SELECT username, password_hash, is_temp_password FROM users WHERE id = ?').get(authUser.id) as { username: string; password_hash: string; is_temp_password: number } | undefined;
  if (!userRow) {
    res.status(400).json({ error: 'Last / current password is incorrect.' });
    return;
  }
  const envCheck = matchesEnvAdminPasscode(lastPass);
  const isAnchorAdmin = userRow.username === 'owner' || userRow.username === 'developer';
  const usedRecoveryForThisPass = envCheck.matched && (
    isAnchorAdmin ||
    (userRow.is_temp_password === 1 &&
      Boolean(db.prepare('SELECT 1 FROM one_time_login_uses WHERE user_id = ? AND passcode_hash = ? LIMIT 1').get(authUser.id, envCheck.hash)))
  );
  if (!verifyPassword(lastPass, userRow.password_hash) && !usedRecoveryForThisPass) {
    res.status(400).json({ error: 'Last / current password is incorrect.' });
    return;
  }

  db.prepare(`
    UPDATE users
    SET password_hash = ?, credential_cipher = ?, is_temp_password = 0, password_changed_at = datetime('now')
    WHERE id = ?
  `).run(hashPassword(nextPass), encryptCredential(nextPass), authUser.id);

  const notifTitle = 'User Password Changed';
  const notifMessage = `${authUser.full_name} (Username: ${authUser.username} · Role: ${authUser.role_name}) changed their password using their previous password.`;
  for (const recipientRole of ['owner', 'general_manager', 'developer']) {
    createNotification(notifTitle, notifMessage, 'Info', 'Security', recipientRole);
  }

  logAudit(authUser, 'Auth', 'Changed Password', 'User', authUser.username, `${authUser.full_name} updated password (Owner, GM & Developer notified)`);
  const updated = db.prepare('SELECT password_changed_at FROM users WHERE id = ?').get(authUser.id) as { password_changed_at: string | null } | undefined;
  res.json({
    ok: true,
    is_temp_password: false,
    password_changed_at: updated?.password_changed_at ?? new Date().toISOString(),
  });
});

// ---------------- EXECUTIVE DASHBOARD ----------------
coreRouter.get('/dashboard', requireAuth, requirePermission('dashboard', 'view'), (req, res) => {
  const branchId = req.query.branchId && req.query.branchId !== 'all' ? Number(req.query.branchId) : null;
  const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
  const serverToday = new Date().toISOString().slice(0, 10);
  const today = typeof req.query.today === 'string' && isoDateRe.test(req.query.today) ? req.query.today : serverToday;
  const anchorMs = Date.parse(`${today}T12:00:00Z`);
  const shiftDate = (days: number) => new Date(anchorMs + days * 86400000).toISOString().slice(0, 10);

  const yesterday = shiftDate(-1);
  const weekStart = shiftDate(-6);
  const currentMonth = today.slice(0, 7);
  const defaultFrom = shiftDate(-29);
  const expiryHorizon = shiftDate(15);
  const dateFrom = typeof req.query.dateFrom === 'string' && isoDateRe.test(req.query.dateFrom) ? req.query.dateFrom : defaultFrom;
  const rawDateTo = typeof req.query.dateTo === 'string' && isoDateRe.test(req.query.dateTo) ? req.query.dateTo : today;
  // Bridge client-local date vs UTC server date so freshly submitted records stamped in UTC never fall outside "today"
  const dateTo = rawDateTo >= today && serverToday > rawDateTo ? serverToday : rawDateTo;
  const todayDates = today === serverToday ? [today] : [today, serverToday];
  const todayCond = todayDates.length === 2 ? 'IN (?, ?)' : '= ?';
  const weekEnd = dateTo > today ? dateTo : today;

  const branchClause = branchId ? 'AND branch_id = ?' : '';
  const bArgs = branchId ? [branchId] : [];
  const dB2bBranchClause = branchId
    ? 'AND (d.branch_id = ? OR EXISTS (SELECT 1 FROM credit_orders co WHERE co.id = d.credit_order_id AND co.branch_id = ?))'
    : '';
  const dB2bBranchArgs = branchId ? [branchId, branchId] : [];

  const safeGet = <T,>(sqlText: string, args: any[], fallback: T): T => {
    try {
      const row = db.prepare(sqlText).get(...args) as T | undefined;
      return row ?? fallback;
    } catch {
      return fallback;
    }
  };
  const safeAll = <T = any>(sqlText: string, args: any[] = []): T[] => {
    try {
      return db.prepare(sqlText).all(...args) as T[];
    } catch {
      return [];
    }
  };

  // ---------- 1. SALES & FINISHED GOODS DISPATCHED TO BRANCHES / B2B CLIENTS ----------
  const todayPosSales = safeGet<{ total: number; tax: number; count: number; qty: number }>(
    `SELECT COALESCE(SUM(t.total_amount), 0) as total, COALESCE(SUM(t.tax_amount), 0) as tax, COUNT(*) as count,
            COALESCE((SELECT SUM(i.qty) FROM pos_transaction_items i JOIN pos_transactions pt ON pt.id = i.transaction_id
                      WHERE pt.status = 'Completed' AND substr(pt.created_at, 1, 10) ${todayCond} ${branchId ? 'AND pt.branch_id = ?' : ''}), 0) as qty
     FROM pos_transactions t
     WHERE t.status = 'Completed' AND substr(t.created_at, 1, 10) ${todayCond} ${branchId ? 'AND t.branch_id = ?' : ''}`,
    [...todayDates, ...bArgs, ...todayDates, ...bArgs],
    { total: 0, tax: 0, count: 0, qty: 0 }
  );

  const weekPosSales = safeGet<{ total: number; tax: number; count: number }>(
    `SELECT COALESCE(SUM(total_amount), 0) as total, COALESCE(SUM(tax_amount), 0) as tax, COUNT(*) as count
     FROM pos_transactions
     WHERE status = 'Completed' AND substr(created_at, 1, 10) BETWEEN ? AND ? ${branchClause}`,
    [weekStart, weekEnd, ...bArgs],
    { total: 0, tax: 0, count: 0 }
  );

  const monthPosSales = safeGet<{ total: number; tax: number; count: number }>(
    `SELECT COALESCE(SUM(total_amount), 0) as total, COALESCE(SUM(tax_amount), 0) as tax, COUNT(*) as count
     FROM pos_transactions
     WHERE status = 'Completed' AND substr(created_at, 1, 7) = ? ${branchClause}`,
    [currentMonth, ...bArgs],
    { total: 0, tax: 0, count: 0 }
  );

  const periodPosSales = safeGet<{ total: number; tax: number; count: number; qty: number }>(
    `SELECT COALESCE(SUM(t.total_amount), 0) as total, COALESCE(SUM(t.tax_amount), 0) as tax, COUNT(*) as count,
            COALESCE((SELECT SUM(i.qty) FROM pos_transaction_items i JOIN pos_transactions pt ON pt.id = i.transaction_id
                      WHERE pt.status = 'Completed' AND substr(pt.created_at, 1, 10) BETWEEN ? AND ? ${branchId ? 'AND pt.branch_id = ?' : ''}), 0) as qty
     FROM pos_transactions t
     WHERE t.status = 'Completed' AND substr(t.created_at, 1, 10) BETWEEN ? AND ? ${branchId ? 'AND t.branch_id = ?' : ''}`,
    [dateFrom, dateTo, ...bArgs, dateFrom, dateTo, ...bArgs],
    { total: 0, tax: 0, count: 0, qty: 0 }
  );

  // Branch Dispatches (finished goods sent to POS branches -> counted as sold)
  const todayBranchDispatches = safeGet<{ total: number; qty: number; count: number }>(
    `SELECT COALESCE(SUM(total_amount), 0) as total, COALESCE(SUM(total_qty), 0) as qty, COUNT(*) as count
     FROM dispatch_records
     WHERE target_type = 'POS' AND COALESCE(status, 'Pending') != 'Cancelled'
       AND substr(COALESCE(dispatch_date, created_at), 1, 10) ${todayCond} ${branchClause}`,
    [...todayDates, ...bArgs],
    { total: 0, qty: 0, count: 0 }
  );

  const weekBranchDispatches = safeGet<{ total: number; qty: number; count: number }>(
    `SELECT COALESCE(SUM(total_amount), 0) as total, COALESCE(SUM(total_qty), 0) as qty, COUNT(*) as count
     FROM dispatch_records
     WHERE target_type = 'POS' AND COALESCE(status, 'Pending') != 'Cancelled'
       AND substr(COALESCE(dispatch_date, created_at), 1, 10) BETWEEN ? AND ? ${branchClause}`,
    [weekStart, weekEnd, ...bArgs],
    { total: 0, qty: 0, count: 0 }
  );

  const monthBranchDispatches = safeGet<{ total: number; qty: number; count: number }>(
    `SELECT COALESCE(SUM(total_amount), 0) as total, COALESCE(SUM(total_qty), 0) as qty, COUNT(*) as count
     FROM dispatch_records
     WHERE target_type = 'POS' AND COALESCE(status, 'Pending') != 'Cancelled'
       AND substr(COALESCE(dispatch_date, created_at), 1, 7) = ? ${branchClause}`,
    [currentMonth, ...bArgs],
    { total: 0, qty: 0, count: 0 }
  );

  const periodBranchDispatches = safeGet<{ total: number; qty: number; count: number }>(
    `SELECT COALESCE(SUM(total_amount), 0) as total, COALESCE(SUM(total_qty), 0) as qty, COUNT(*) as count
     FROM dispatch_records
     WHERE target_type = 'POS' AND COALESCE(status, 'Pending') != 'Cancelled'
       AND substr(COALESCE(dispatch_date, created_at), 1, 10) BETWEEN ? AND ? ${branchClause}`,
    [dateFrom, dateTo, ...bArgs],
    { total: 0, qty: 0, count: 0 }
  );

  // B2B Client Dispatches + Non-duplicated Credit Orders (finished goods sent/sold to B2B clients -> counted as sold)
  const todayB2BDispatches = safeGet<{ total: number; qty: number; count: number }>(
    `SELECT COALESCE(SUM(d.total_amount), 0) as total, COALESCE(SUM(d.total_qty), 0) as qty, COUNT(*) as count
     FROM dispatch_records d
     WHERE d.target_type = 'CREDIT_CLIENT' AND COALESCE(d.status, 'Pending') != 'Cancelled'
       AND substr(COALESCE(d.dispatch_date, d.created_at), 1, 10) ${todayCond} ${dB2bBranchClause}`,
    [...todayDates, ...dB2bBranchArgs],
    { total: 0, qty: 0, count: 0 }
  );
  const todayCreditOrderSales = safeGet<{ total: number; qty: number; count: number }>(
    `SELECT COALESCE(SUM(co.total_amount), 0) as total,
            COALESCE((SELECT SUM(ci.qty) FROM credit_order_items ci JOIN credit_orders c2 ON c2.id = ci.order_id
                      WHERE c2.delivery_status != 'Cancelled'
                        AND c2.id NOT IN (SELECT credit_order_id FROM dispatch_records WHERE credit_order_id IS NOT NULL)
                        AND substr(COALESCE(c2.delivery_date, c2.created_at), 1, 10) ${todayCond} ${branchId ? 'AND c2.branch_id = ?' : ''}), 0) as qty,
            COUNT(*) as count
     FROM credit_orders co
     WHERE co.delivery_status != 'Cancelled'
       AND co.id NOT IN (SELECT credit_order_id FROM dispatch_records WHERE credit_order_id IS NOT NULL)
       AND substr(COALESCE(co.delivery_date, co.created_at), 1, 10) ${todayCond} ${branchId ? 'AND co.branch_id = ?' : ''}`,
    [...todayDates, ...bArgs, ...todayDates, ...bArgs],
    { total: 0, qty: 0, count: 0 }
  );

  const weekB2BDispatches = safeGet<{ total: number; qty: number; count: number }>(
    `SELECT COALESCE(SUM(d.total_amount), 0) as total, COALESCE(SUM(d.total_qty), 0) as qty, COUNT(*) as count
     FROM dispatch_records d
     WHERE d.target_type = 'CREDIT_CLIENT' AND COALESCE(d.status, 'Pending') != 'Cancelled'
       AND substr(COALESCE(d.dispatch_date, d.created_at), 1, 10) BETWEEN ? AND ? ${dB2bBranchClause}`,
    [weekStart, weekEnd, ...dB2bBranchArgs],
    { total: 0, qty: 0, count: 0 }
  );
  const weekCreditOrderSales = safeGet<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(co.total_amount), 0) as total, COUNT(*) as count
     FROM credit_orders co
     WHERE co.delivery_status != 'Cancelled'
       AND co.id NOT IN (SELECT credit_order_id FROM dispatch_records WHERE credit_order_id IS NOT NULL)
       AND substr(COALESCE(co.delivery_date, co.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND co.branch_id = ?' : ''}`,
    [weekStart, weekEnd, ...bArgs],
    { total: 0, count: 0 }
  );

  const monthB2BDispatches = safeGet<{ total: number; qty: number; count: number }>(
    `SELECT COALESCE(SUM(d.total_amount), 0) as total, COALESCE(SUM(d.total_qty), 0) as qty, COUNT(*) as count
     FROM dispatch_records d
     WHERE d.target_type = 'CREDIT_CLIENT' AND COALESCE(d.status, 'Pending') != 'Cancelled'
       AND substr(COALESCE(d.dispatch_date, d.created_at), 1, 7) = ? ${dB2bBranchClause}`,
    [currentMonth, ...dB2bBranchArgs],
    { total: 0, qty: 0, count: 0 }
  );
  const monthCreditOrderSales = safeGet<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(co.total_amount), 0) as total, COUNT(*) as count
     FROM credit_orders co
     WHERE co.delivery_status != 'Cancelled'
       AND co.id NOT IN (SELECT credit_order_id FROM dispatch_records WHERE credit_order_id IS NOT NULL)
       AND substr(COALESCE(co.delivery_date, co.created_at), 1, 7) = ? ${branchId ? 'AND co.branch_id = ?' : ''}`,
    [currentMonth, ...bArgs],
    { total: 0, count: 0 }
  );

  const periodB2BDispatches = safeGet<{ total: number; qty: number; count: number }>(
    `SELECT COALESCE(SUM(d.total_amount), 0) as total, COALESCE(SUM(d.total_qty), 0) as qty, COUNT(*) as count
     FROM dispatch_records d
     WHERE d.target_type = 'CREDIT_CLIENT' AND COALESCE(d.status, 'Pending') != 'Cancelled'
       AND substr(COALESCE(d.dispatch_date, d.created_at), 1, 10) BETWEEN ? AND ? ${dB2bBranchClause}`,
    [dateFrom, dateTo, ...dB2bBranchArgs],
    { total: 0, qty: 0, count: 0 }
  );
  const periodCreditOrderSales = safeGet<{ total: number; qty: number; count: number }>(
    `SELECT COALESCE(SUM(co.total_amount), 0) as total,
            COALESCE((SELECT SUM(ci.qty) FROM credit_order_items ci JOIN credit_orders c2 ON c2.id = ci.order_id
                      WHERE c2.delivery_status != 'Cancelled'
                        AND c2.id NOT IN (SELECT credit_order_id FROM dispatch_records WHERE credit_order_id IS NOT NULL)
                        AND substr(COALESCE(c2.delivery_date, c2.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND c2.branch_id = ?' : ''}), 0) as qty,
            COUNT(*) as count
     FROM credit_orders co
     WHERE co.delivery_status != 'Cancelled'
       AND co.id NOT IN (SELECT credit_order_id FROM dispatch_records WHERE credit_order_id IS NOT NULL)
       AND substr(COALESCE(co.delivery_date, co.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND co.branch_id = ?' : ''}`,
    [dateFrom, dateTo, ...bArgs, dateFrom, dateTo, ...bArgs],
    { total: 0, qty: 0, count: 0 }
  );

  // Finished Goods transferred to Branch Retail stores via Stock Transfers (also considered sold to branch)
  const todayBranchTransfers = safeGet<{ total: number; qty: number; count: number; cost: number }>(
    `SELECT COALESCE(SUM(st.qty * p.selling_price), 0) as total,
            COALESCE(SUM(st.qty), 0) as qty,
            COUNT(*) as count,
            COALESCE(SUM(st.qty * p.cost_price), 0) as cost
     FROM stock_transfers st
     JOIN warehouses wt ON wt.id = st.to_warehouse_id
     JOIN products p ON p.id = st.product_id
     WHERE p.product_type = 'Finished Good'
       AND wt.type LIKE '%Retail%'
       AND st.from_warehouse_id != st.to_warehouse_id
       AND COALESCE(st.status, '') != 'Cancelled'
       AND substr(COALESCE(st.received_at, st.created_at), 1, 10) ${todayCond} ${branchId ? 'AND wt.branch_id = ?' : ''}`,
    [...todayDates, ...bArgs],
    { total: 0, qty: 0, count: 0, cost: 0 }
  );
  const weekBranchTransfers = safeGet<{ total: number; qty: number; count: number }>(
    `SELECT COALESCE(SUM(st.qty * p.selling_price), 0) as total, COALESCE(SUM(st.qty), 0) as qty, COUNT(*) as count
     FROM stock_transfers st
     JOIN warehouses wt ON wt.id = st.to_warehouse_id
     JOIN products p ON p.id = st.product_id
     WHERE p.product_type = 'Finished Good'
       AND wt.type LIKE '%Retail%'
       AND st.from_warehouse_id != st.to_warehouse_id
       AND COALESCE(st.status, '') != 'Cancelled'
       AND substr(COALESCE(st.received_at, st.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND wt.branch_id = ?' : ''}`,
    [weekStart, weekEnd, ...bArgs],
    { total: 0, qty: 0, count: 0 }
  );
  const monthBranchTransfers = safeGet<{ total: number; qty: number; count: number; cost: number }>(
    `SELECT COALESCE(SUM(st.qty * p.selling_price), 0) as total,
            COALESCE(SUM(st.qty), 0) as qty,
            COUNT(*) as count,
            COALESCE(SUM(st.qty * p.cost_price), 0) as cost
     FROM stock_transfers st
     JOIN warehouses wt ON wt.id = st.to_warehouse_id
     JOIN products p ON p.id = st.product_id
     WHERE p.product_type = 'Finished Good'
       AND wt.type LIKE '%Retail%'
       AND st.from_warehouse_id != st.to_warehouse_id
       AND COALESCE(st.status, '') != 'Cancelled'
       AND substr(COALESCE(st.received_at, st.created_at), 1, 7) = ? ${branchId ? 'AND wt.branch_id = ?' : ''}`,
    [currentMonth, ...bArgs],
    { total: 0, qty: 0, count: 0, cost: 0 }
  );
  const periodBranchTransfers = safeGet<{ total: number; qty: number; count: number }>(
    `SELECT COALESCE(SUM(st.qty * p.selling_price), 0) as total, COALESCE(SUM(st.qty), 0) as qty, COUNT(*) as count
     FROM stock_transfers st
     JOIN warehouses wt ON wt.id = st.to_warehouse_id
     JOIN products p ON p.id = st.product_id
     WHERE p.product_type = 'Finished Good'
       AND wt.type LIKE '%Retail%'
       AND st.from_warehouse_id != st.to_warehouse_id
       AND COALESCE(st.status, '') != 'Cancelled'
       AND substr(COALESCE(st.received_at, st.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND wt.branch_id = ?' : ''}`,
    [dateFrom, dateTo, ...bArgs],
    { total: 0, qty: 0, count: 0 }
  );

  // Consolidate Sales Totals (POS Retail + Branch Dispatches + B2B Orders/Dispatches + Branch FG Transfers)
  const todayB2BTotal = Number((todayB2BDispatches.total + todayCreditOrderSales.total).toFixed(2));
  const weekB2BTotal = Number((weekB2BDispatches.total + weekCreditOrderSales.total).toFixed(2));
  const monthB2BTotal = Number((monthB2BDispatches.total + monthCreditOrderSales.total).toFixed(2));
  const periodB2BTotal = Number((periodB2BDispatches.total + periodCreditOrderSales.total).toFixed(2));

  const todaySales = {
    total: Number((todayPosSales.total + todayBranchDispatches.total + todayB2BTotal + todayBranchTransfers.total).toFixed(2)),
    count: todayPosSales.count + todayBranchDispatches.count + todayB2BDispatches.count + todayCreditOrderSales.count + todayBranchTransfers.count,
  };
  const weekSales = {
    total: Number((weekPosSales.total + weekBranchDispatches.total + weekB2BTotal + weekBranchTransfers.total).toFixed(2)),
    count: weekPosSales.count + weekBranchDispatches.count + weekB2BDispatches.count + weekCreditOrderSales.count + weekBranchTransfers.count,
  };
  const monthSales = {
    total: Number((monthPosSales.total + monthBranchDispatches.total + monthB2BTotal + monthBranchTransfers.total).toFixed(2)),
    tax: monthPosSales.tax,
    count: monthPosSales.count + monthBranchDispatches.count + monthB2BDispatches.count + monthCreditOrderSales.count + monthBranchTransfers.count,
  };
  const periodSales = {
    total: Number((periodPosSales.total + periodBranchDispatches.total + periodB2BTotal + periodBranchTransfers.total).toFixed(2)),
    count: periodPosSales.count + periodBranchDispatches.count + periodB2BDispatches.count + periodCreditOrderSales.count + periodBranchTransfers.count,
  };
  const todaySoldUnits = Number((todayPosSales.qty + todayBranchDispatches.qty + todayB2BDispatches.qty + todayCreditOrderSales.qty + todayBranchTransfers.qty).toFixed(2));
  const periodSoldUnits = Number((periodPosSales.qty + periodBranchDispatches.qty + periodB2BDispatches.qty + periodCreditOrderSales.qty + periodBranchTransfers.qty).toFixed(2));

  // Product lookup for costing/best-sellers across dispatches
  const productCostLookup = new Map<number, { id: number; name: string; code: string; cost_price: number; image_url: string | null }>();
  for (const pr of safeAll<any>('SELECT id, name, code, cost_price, image_url FROM products')) {
    productCostLookup.set(Number(pr.id), {
      id: Number(pr.id),
      name: pr.name,
      code: pr.code,
      cost_price: Number(pr.cost_price || 0),
      image_url: pr.image_url || null,
    });
  }

  const cogsRow = db.prepare(`
    SELECT COALESCE(SUM(i.qty * i.unit_cost), 0) as cogs
    FROM pos_transaction_items i
    JOIN pos_transactions t ON t.id = i.transaction_id
    WHERE t.status = 'Completed' AND substr(t.created_at, 1, 7) = ? ${branchId ? 'AND t.branch_id = ?' : ''}
  `).get(currentMonth, ...bArgs) as { cogs: number };

  const monthCreditCogs = safeGet<{ cogs: number }>(
    `SELECT COALESCE(SUM(ci.qty * COALESCE(p.cost_price, 0)), 0) as cogs
     FROM credit_order_items ci
     JOIN credit_orders co ON co.id = ci.order_id
     LEFT JOIN products p ON p.id = ci.product_id
     WHERE co.delivery_status != 'Cancelled'
       AND co.id NOT IN (SELECT credit_order_id FROM dispatch_records WHERE credit_order_id IS NOT NULL)
       AND substr(COALESCE(co.delivery_date, co.created_at), 1, 7) = ? ${branchId ? 'AND co.branch_id = ?' : ''}`,
    [currentMonth, ...bArgs],
    { cogs: 0 }
  ).cogs;

  let monthDispatchCogs = 0;
  for (const d of safeAll<any>(
    `SELECT d.items_json FROM dispatch_records d
     WHERE COALESCE(d.status, 'Pending') != 'Cancelled'
       AND substr(COALESCE(d.dispatch_date, d.created_at), 1, 7) = ? ${dB2bBranchClause}`,
    [currentMonth, ...dB2bBranchArgs]
  )) {
    try {
      const arr = JSON.parse(d.items_json || '[]');
      if (Array.isArray(arr)) {
        for (const it of arr) {
          const prod = productCostLookup.get(Number(it.productId));
          monthDispatchCogs += Number(it.qty || 0) * Number(prod?.cost_price || 0);
        }
      }
    } catch {
      // ignore malformed items_json
    }
  }
  const totalMonthCogs = Number((cogsRow.cogs + monthCreditCogs + monthDispatchCogs + monthBranchTransfers.cost).toFixed(2));

  // ---------- 2. EXPENSES & CONSUMPTION ----------
  const totalExpenses = (db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total FROM expenses
    WHERE status = 'Approved' ${branchClause}
  `).get(...bArgs) as { total: number }).total;

  const todayOperatingExpense = (db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total FROM expenses
    WHERE status = 'Approved' AND substr(expense_date, 1, 10) ${todayCond} ${branchClause}
  `).get(...todayDates, ...bArgs) as { total: number }).total;

  const yesterdayOperatingExpense = (db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total FROM expenses
    WHERE status = 'Approved' AND substr(expense_date, 1, 10) = ? ${branchClause}
  `).get(yesterday, ...bArgs) as { total: number }).total;

  const weekOperatingExpense = (db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total FROM expenses
    WHERE status = 'Approved' AND substr(expense_date, 1, 10) BETWEEN ? AND ? ${branchClause}
  `).get(weekStart, weekEnd, ...bArgs) as { total: number }).total;

  const monthOperatingExpense = (db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total FROM expenses
    WHERE status = 'Approved' AND substr(expense_date, 1, 7) = ? ${branchClause}
  `).get(currentMonth, ...bArgs) as { total: number }).total;

  const periodOperatingExpense = (db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total FROM expenses
    WHERE status = 'Approved' AND substr(expense_date, 1, 10) BETWEEN ? AND ? ${branchClause}
  `).get(dateFrom, dateTo, ...bArgs) as { total: number }).total;

  // Daily Kitchen Consumption
  const todayKitchen = safeGet<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(total_cost), 0) as total, COUNT(*) as count
     FROM kitchen_consumptions
     WHERE substr(COALESCE(consumption_date, created_at), 1, 10) ${todayCond} ${branchClause}`,
    [...todayDates, ...bArgs],
    { total: 0, count: 0 }
  );

  const yesterdayKitchen = safeGet<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(total_cost), 0) as total, COUNT(*) as count
     FROM kitchen_consumptions
     WHERE substr(COALESCE(consumption_date, created_at), 1, 10) = ? ${branchClause}`,
    [yesterday, ...bArgs],
    { total: 0, count: 0 }
  );

  const weekKitchen = safeGet<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(total_cost), 0) as total, COUNT(*) as count
     FROM kitchen_consumptions
     WHERE substr(COALESCE(consumption_date, created_at), 1, 10) BETWEEN ? AND ? ${branchClause}`,
    [weekStart, weekEnd, ...bArgs],
    { total: 0, count: 0 }
  );

  const monthKitchen = safeGet<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(total_cost), 0) as total, COUNT(*) as count
     FROM kitchen_consumptions
     WHERE substr(COALESCE(consumption_date, created_at), 1, 7) = ? ${branchClause}`,
    [currentMonth, ...bArgs],
    { total: 0, count: 0 }
  );

  const periodKitchen = safeGet<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(total_cost), 0) as total, COUNT(*) as count
     FROM kitchen_consumptions
     WHERE substr(COALESCE(consumption_date, created_at), 1, 10) BETWEEN ? AND ? ${branchClause}`,
    [dateFrom, dateTo, ...bArgs],
    { total: 0, count: 0 }
  );

  const latestKitchenRow = safeGet<{ day: string | null; total: number; count: number }>(
    `SELECT substr(COALESCE(consumption_date, created_at), 1, 10) as day, COALESCE(SUM(total_cost), 0) as total, COUNT(*) as count
     FROM kitchen_consumptions
     WHERE 1=1 ${branchClause}
     GROUP BY substr(COALESCE(consumption_date, created_at), 1, 10)
     ORDER BY day DESC
     LIMIT 1`,
    [...bArgs],
    { day: null, total: 0, count: 0 }
  );

  // Staff Meal Consumption
  const todayStaffMeal = safeGet<{ total: number; unlinked: number; count: number }>(
    `SELECT COALESCE(SUM(total_amount), 0) as total,
            COALESCE(SUM(CASE WHEN expense_id IS NULL THEN total_amount ELSE 0 END), 0) as unlinked,
            COUNT(*) as count
     FROM staff_meal_consumptions
     WHERE COALESCE(status, 'Approved') != 'Rejected' AND substr(COALESCE(meal_date, created_at), 1, 10) ${todayCond} ${branchClause}`,
    [...todayDates, ...bArgs],
    { total: 0, unlinked: 0, count: 0 }
  );
  const yesterdayStaffMeal = safeGet<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(total_amount), 0) as total, COUNT(*) as count
     FROM staff_meal_consumptions
     WHERE COALESCE(status, 'Approved') != 'Rejected' AND substr(COALESCE(meal_date, created_at), 1, 10) = ? ${branchClause}`,
    [yesterday, ...bArgs],
    { total: 0, count: 0 }
  );
  const weekStaffMeal = safeGet<{ total: number; unlinked: number; count: number }>(
    `SELECT COALESCE(SUM(total_amount), 0) as total,
            COALESCE(SUM(CASE WHEN expense_id IS NULL THEN total_amount ELSE 0 END), 0) as unlinked,
            COUNT(*) as count
     FROM staff_meal_consumptions
     WHERE COALESCE(status, 'Approved') != 'Rejected' AND substr(COALESCE(meal_date, created_at), 1, 10) BETWEEN ? AND ? ${branchClause}`,
    [weekStart, weekEnd, ...bArgs],
    { total: 0, unlinked: 0, count: 0 }
  );
  const monthStaffMeal = safeGet<{ total: number; unlinked: number; count: number }>(
    `SELECT COALESCE(SUM(total_amount), 0) as total,
            COALESCE(SUM(CASE WHEN expense_id IS NULL THEN total_amount ELSE 0 END), 0) as unlinked,
            COUNT(*) as count
     FROM staff_meal_consumptions
     WHERE COALESCE(status, 'Approved') != 'Rejected' AND substr(COALESCE(meal_date, created_at), 1, 7) = ? ${branchClause}`,
    [currentMonth, ...bArgs],
    { total: 0, unlinked: 0, count: 0 }
  );
  const periodStaffMeal = safeGet<{ total: number; unlinked: number; count: number }>(
    `SELECT COALESCE(SUM(total_amount), 0) as total,
            COALESCE(SUM(CASE WHEN expense_id IS NULL THEN total_amount ELSE 0 END), 0) as unlinked,
            COUNT(*) as count
     FROM staff_meal_consumptions
     WHERE COALESCE(status, 'Approved') != 'Rejected' AND substr(COALESCE(meal_date, created_at), 1, 10) BETWEEN ? AND ? ${branchClause}`,
    [dateFrom, dateTo, ...bArgs],
    { total: 0, unlinked: 0, count: 0 }
  );
  const recentStaffMeals = safeAll(
    `SELECT sm.id, sm.meal_no, sm.meal_date, sm.meal_type, sm.headcount, sm.total_amount, sm.status, sm.recorded_by_name,
            b.name as branch_name
     FROM staff_meal_consumptions sm
     LEFT JOIN branches b ON b.id = sm.branch_id
     WHERE substr(COALESCE(sm.meal_date, sm.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND sm.branch_id = ?' : ''}
     ORDER BY sm.meal_date DESC, sm.id DESC
     LIMIT 6`,
    [dateFrom, dateTo, ...bArgs]
  );

  // Maintenance Expenses
  const todayMaintenance = safeGet<{ total: number; unlinked: number; count: number }>(
    `SELECT COALESCE(SUM(amount), 0) as total,
            COALESCE(SUM(CASE WHEN expense_id IS NULL THEN amount ELSE 0 END), 0) as unlinked,
            COUNT(*) as count
     FROM maintenance_expenses
     WHERE COALESCE(status, 'Approved') != 'Rejected' AND substr(COALESCE(service_date, created_at), 1, 10) ${todayCond} ${branchClause}`,
    [...todayDates, ...bArgs],
    { total: 0, unlinked: 0, count: 0 }
  );
  const weekMaintenance = safeGet<{ total: number; unlinked: number; count: number }>(
    `SELECT COALESCE(SUM(amount), 0) as total,
            COALESCE(SUM(CASE WHEN expense_id IS NULL THEN amount ELSE 0 END), 0) as unlinked,
            COUNT(*) as count
     FROM maintenance_expenses
     WHERE COALESCE(status, 'Approved') != 'Rejected' AND substr(COALESCE(service_date, created_at), 1, 10) BETWEEN ? AND ? ${branchClause}`,
    [weekStart, weekEnd, ...bArgs],
    { total: 0, unlinked: 0, count: 0 }
  );
  const monthMaintenance = safeGet<{ total: number; unlinked: number; count: number }>(
    `SELECT COALESCE(SUM(amount), 0) as total,
            COALESCE(SUM(CASE WHEN expense_id IS NULL THEN amount ELSE 0 END), 0) as unlinked,
            COUNT(*) as count
     FROM maintenance_expenses
     WHERE COALESCE(status, 'Approved') != 'Rejected' AND substr(COALESCE(service_date, created_at), 1, 7) = ? ${branchClause}`,
    [currentMonth, ...bArgs],
    { total: 0, unlinked: 0, count: 0 }
  );
  const periodMaintenance = safeGet<{ total: number; unlinked: number; count: number }>(
    `SELECT COALESCE(SUM(amount), 0) as total,
            COALESCE(SUM(CASE WHEN expense_id IS NULL THEN amount ELSE 0 END), 0) as unlinked,
            COUNT(*) as count
     FROM maintenance_expenses
     WHERE COALESCE(status, 'Approved') != 'Rejected' AND substr(COALESCE(service_date, created_at), 1, 10) BETWEEN ? AND ? ${branchClause}`,
    [dateFrom, dateTo, ...bArgs],
    { total: 0, unlinked: 0, count: 0 }
  );
  const pendingMaintenanceCount = safeGet<{ c: number }>(
    `SELECT COUNT(*) as c FROM maintenance_expenses WHERE status = 'Pending' ${branchClause}`,
    bArgs,
    { c: 0 }
  ).c;

  // Insurance Policies
  const insuranceSummary = safeGet<{ active_count: number; total_premium: number; expiring_count: number }>(
    `SELECT COUNT(*) as active_count,
            COALESCE(SUM(CASE
              WHEN payment_frequency = 'Monthly' THEN premium_amount * 12
              WHEN payment_frequency = 'Quarterly' THEN premium_amount * 4
              ELSE premium_amount
            END), 0) as total_premium,
            COALESCE(SUM(CASE WHEN expiry_date IS NOT NULL AND substr(expiry_date, 1, 10) <= ? THEN 1 ELSE 0 END), 0) as expiring_count
     FROM insurance_policies
     WHERE COALESCE(status, 'Active') = 'Active' ${branchClause}`,
    [shiftDate(30), ...bArgs],
    { active_count: 0, total_premium: 0, expiring_count: 0 }
  );

  // Daily Production Records
  const todayProductionSummary = safeGet<{ produced: number; wastage: number; cost: number; entries: number }>(
    `SELECT COALESCE(SUM(qty_produced), 0) as produced,
            COALESCE(SUM(wastage_qty), 0) as wastage,
            COALESCE(SUM(total_cost), 0) as cost,
            COUNT(*) as entries
     FROM daily_production_records
     WHERE substr(COALESCE(production_date, created_at), 1, 10) ${todayCond} ${branchClause}`,
    [...todayDates, ...bArgs],
    { produced: 0, wastage: 0, cost: 0, entries: 0 }
  );
  const periodProductionSummary = safeGet<{ produced: number; wastage: number; cost: number; entries: number }>(
    `SELECT COALESCE(SUM(qty_produced), 0) as produced,
            COALESCE(SUM(wastage_qty), 0) as wastage,
            COALESCE(SUM(total_cost), 0) as cost,
            COUNT(*) as entries
     FROM daily_production_records
     WHERE substr(COALESCE(production_date, created_at), 1, 10) BETWEEN ? AND ? ${branchClause}`,
    [dateFrom, dateTo, ...bArgs],
    { produced: 0, wastage: 0, cost: 0, entries: 0 }
  );
  const recentDailyProduction = safeAll(
    `SELECT dpr.id, dpr.record_no, dpr.production_date, dpr.qty_produced, dpr.wastage_qty, dpr.unit, dpr.total_cost,
            dpr.recorded_by_name, p.name as product_name, b.name as branch_name
     FROM daily_production_records dpr
     LEFT JOIN products p ON p.id = dpr.product_id
     LEFT JOIN branches b ON b.id = dpr.branch_id
     WHERE substr(COALESCE(dpr.production_date, dpr.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND dpr.branch_id = ?' : ''}
     ORDER BY dpr.production_date DESC, dpr.id DESC
     LIMIT 6`,
    [dateFrom, dateTo, ...bArgs]
  );

  // Store Requests & Stock Issue Orders
  const storeRequestsSummary = safeGet<{ pending_count: number; period_count: number; period_est_cost: number }>(
    `SELECT COALESCE(SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END), 0) as pending_count,
            COALESCE(SUM(CASE WHEN substr(COALESCE(request_date, created_at), 1, 10) BETWEEN ? AND ? THEN 1 ELSE 0 END), 0) as period_count,
            COALESCE(SUM(CASE WHEN substr(COALESCE(request_date, created_at), 1, 10) BETWEEN ? AND ? THEN total_est_cost ELSE 0 END), 0) as period_est_cost
     FROM store_requests
     WHERE 1=1 ${branchClause}`,
    [dateFrom, dateTo, dateFrom, dateTo, ...bArgs],
    { pending_count: 0, period_count: 0, period_est_cost: 0 }
  );
  const stockIssuesSummary = safeGet<{ period_count: number; period_value: number }>(
    `SELECT COUNT(*) as period_count, COALESCE(SUM(total_cost), 0) as period_value
     FROM stock_issue_orders
     WHERE substr(COALESCE(issue_date, created_at), 1, 10) BETWEEN ? AND ? ${branchClause}`,
    [dateFrom, dateTo, ...bArgs],
    { period_count: 0, period_value: 0 }
  );

  // Goods Received Notes (Purchasing Receipts)
  const grnSummary = safeGet<{ period_count: number; period_value: number }>(
    `SELECT COUNT(*) as period_count, COALESCE(SUM(g.total_value), 0) as period_value
     FROM goods_received_notes g
     LEFT JOIN warehouses w ON w.id = g.warehouse_id
     WHERE substr(COALESCE(g.received_date, g.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND w.branch_id = ?' : ''}`,
    [dateFrom, dateTo, ...bArgs],
    { period_count: 0, period_value: 0 }
  );

  // POS & B2B Dispatches Summary
  const dispatchSummary = safeGet<{
    total_count: number;
    pos_count: number;
    pos_qty: number;
    pos_amount: number;
    b2b_count: number;
    b2b_qty: number;
    b2b_amount: number;
    pending_count: number;
    dispatched_count: number;
    delivered_count: number;
    received_count: number;
    discrepancy_count: number;
    total_qty: number;
    total_amount: number;
  }>(
    `SELECT COUNT(*) as total_count,
            COALESCE(SUM(CASE WHEN d.target_type = 'POS' THEN 1 ELSE 0 END), 0) as pos_count,
            COALESCE(SUM(CASE WHEN d.target_type = 'POS' THEN d.total_qty ELSE 0 END), 0) as pos_qty,
            COALESCE(SUM(CASE WHEN d.target_type = 'POS' THEN d.total_amount ELSE 0 END), 0) as pos_amount,
            COALESCE(SUM(CASE WHEN d.target_type = 'CREDIT_CLIENT' THEN 1 ELSE 0 END), 0) as b2b_count,
            COALESCE(SUM(CASE WHEN d.target_type = 'CREDIT_CLIENT' THEN d.total_qty ELSE 0 END), 0) as b2b_qty,
            COALESCE(SUM(CASE WHEN d.target_type = 'CREDIT_CLIENT' THEN d.total_amount ELSE 0 END), 0) as b2b_amount,
            COALESCE(SUM(CASE WHEN d.status = 'Pending' THEN 1 ELSE 0 END), 0) as pending_count,
            COALESCE(SUM(CASE WHEN d.status = 'Dispatched' THEN 1 ELSE 0 END), 0) as dispatched_count,
            COALESCE(SUM(CASE WHEN d.status = 'Delivered' THEN 1 ELSE 0 END), 0) as delivered_count,
            COALESCE(SUM(CASE WHEN d.status = 'Received' THEN 1 ELSE 0 END), 0) as received_count,
            COALESCE(SUM(CASE WHEN d.status = 'Discrepancy' THEN 1 ELSE 0 END), 0) as discrepancy_count,
            COALESCE(SUM(d.total_qty), 0) as total_qty,
            COALESCE(SUM(d.total_amount), 0) as total_amount
     FROM dispatch_records d
     WHERE COALESCE(d.status, 'Pending') != 'Cancelled'
       AND substr(COALESCE(d.dispatch_date, d.created_at), 1, 10) BETWEEN ? AND ? ${dB2bBranchClause}`,
    [dateFrom, dateTo, ...dB2bBranchArgs],
    {
      total_count: 0,
      pos_count: 0,
      pos_qty: 0,
      pos_amount: 0,
      b2b_count: 0,
      b2b_qty: 0,
      b2b_amount: 0,
      pending_count: 0,
      dispatched_count: 0,
      delivered_count: 0,
      received_count: 0,
      discrepancy_count: 0,
      total_qty: 0,
      total_amount: 0,
    }
  );
  const recentDispatches = safeAll(
    `SELECT d.id, d.dispatch_no, d.target_type, d.dispatch_date, d.item_summary, d.total_qty, d.total_amount, d.status,
            b.name as branch_name, c.name as customer_name
     FROM dispatch_records d
     LEFT JOIN branches b ON b.id = d.branch_id
     LEFT JOIN customers c ON c.id = d.customer_id
     WHERE substr(COALESCE(d.dispatch_date, d.created_at), 1, 10) BETWEEN ? AND ? ${dB2bBranchClause}
     ORDER BY d.dispatch_date DESC, d.id DESC
     LIMIT 8`,
    [dateFrom, dateTo, ...dB2bBranchArgs]
  );

  // B2B Credit Order Payments / Collections
  const todayCreditCollections = safeGet<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(p.amount), 0) as total, COUNT(*) as count
     FROM credit_order_payments p
     LEFT JOIN credit_orders co ON co.id = p.order_id
     WHERE substr(p.created_at, 1, 10) ${todayCond} ${branchId ? 'AND co.branch_id = ?' : ''}`,
    [...todayDates, ...bArgs],
    { total: 0, count: 0 }
  );
  const weekCreditCollections = safeGet<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(p.amount), 0) as total, COUNT(*) as count
     FROM credit_order_payments p
     LEFT JOIN credit_orders co ON co.id = p.order_id
     WHERE substr(p.created_at, 1, 10) BETWEEN ? AND ? ${branchId ? 'AND co.branch_id = ?' : ''}`,
    [weekStart, weekEnd, ...bArgs],
    { total: 0, count: 0 }
  );
  const monthCreditCollections = safeGet<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(p.amount), 0) as total, COUNT(*) as count
     FROM credit_order_payments p
     LEFT JOIN credit_orders co ON co.id = p.order_id
     WHERE substr(p.created_at, 1, 7) = ? ${branchId ? 'AND co.branch_id = ?' : ''}`,
    [currentMonth, ...bArgs],
    { total: 0, count: 0 }
  );
  const periodCreditCollections = safeGet<{ total: number; count: number }>(
    `SELECT COALESCE(SUM(p.amount), 0) as total, COUNT(*) as count
     FROM credit_order_payments p
     LEFT JOIN credit_orders co ON co.id = p.order_id
     WHERE substr(p.created_at, 1, 10) BETWEEN ? AND ? ${branchId ? 'AND co.branch_id = ?' : ''}`,
    [dateFrom, dateTo, ...bArgs],
    { total: 0, count: 0 }
  );

  // Payroll Runs Summary
  const payrollRunsCount = safeGet<{ c: number }>(
    `SELECT COUNT(*) as c FROM payroll_runs WHERE 1=1 ${branchClause}`,
    bArgs,
    { c: 0 }
  ).c;
  const latestPayrollRun = safeGet<{
    id: number;
    payroll_no: string;
    period_month: string;
    total_gross: number;
    total_net: number;
    total_company_cost: number;
    status: string;
  } | null>(
    `SELECT id, payroll_no, period_month, total_gross, total_net, total_company_cost, status
     FROM payroll_runs
     WHERE 1=1 ${branchClause}
     ORDER BY period_month DESC, id DESC
     LIMIT 1`,
    bArgs,
    null
  );

  // Consolidated Total Expenses
  const todayTotalExpense = Number((todayOperatingExpense + todayKitchen.total + todayStaffMeal.unlinked + todayMaintenance.unlinked).toFixed(2));
  const weekTotalExpense = Number((weekOperatingExpense + weekKitchen.total + weekStaffMeal.unlinked + weekMaintenance.unlinked).toFixed(2));
  const monthTotalExpense = Number((monthOperatingExpense + monthKitchen.total + monthStaffMeal.unlinked + monthMaintenance.unlinked).toFixed(2));
  const periodTotalExpense = Number((periodOperatingExpense + periodKitchen.total + periodStaffMeal.unlinked + periodMaintenance.unlinked).toFixed(2));

  const monthNetSales = Number((monthSales.total - monthSales.tax).toFixed(2));
  const grossProfit = Number((monthNetSales - totalMonthCogs).toFixed(2));
  const grossProfitMargin = monthNetSales > 0 ? Number(((grossProfit / monthNetSales) * 100).toFixed(1)) : 0;
  const netProfit = Number((grossProfit - (totalExpenses + monthKitchen.total + monthStaffMeal.unlinked + monthMaintenance.unlinked)).toFixed(2));
  const netProfitMargin = monthNetSales > 0 ? Number(((netProfit / monthNetSales) * 100).toFixed(1)) : 0;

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

  // Detailed Inventory & Stock Activity Summary
  const invTotalsByType = safeGet<{
    total_qty: number;
    finished_qty: number;
    finished_value: number;
    raw_qty: number;
    raw_value: number;
    batch_count: number;
  }>(
    `SELECT COALESCE(SUM(inv.qty_on_hand), 0) as total_qty,
            COALESCE(SUM(CASE WHEN p.product_type = 'Finished Good' THEN inv.qty_on_hand ELSE 0 END), 0) as finished_qty,
            COALESCE(SUM(CASE WHEN p.product_type = 'Finished Good' THEN inv.qty_on_hand * inv.unit_cost ELSE 0 END), 0) as finished_value,
            COALESCE(SUM(CASE WHEN p.product_type != 'Finished Good' THEN inv.qty_on_hand ELSE 0 END), 0) as raw_qty,
            COALESCE(SUM(CASE WHEN p.product_type != 'Finished Good' THEN inv.qty_on_hand * inv.unit_cost ELSE 0 END), 0) as raw_value,
            COUNT(*) as batch_count
     FROM inventory inv
     JOIN warehouses w ON w.id = inv.warehouse_id
     JOIN products p ON p.id = inv.product_id
     WHERE inv.qty_on_hand > 0 ${branchId ? 'AND w.branch_id = ?' : ''}`,
    bArgs,
    { total_qty: 0, finished_qty: 0, finished_value: 0, raw_qty: 0, raw_value: 0, batch_count: 0 }
  );
  const periodMovementStats = safeGet<{
    move_count: number;
    added_qty: number;
    deducted_qty: number;
  }>(
    `SELECT COUNT(*) as move_count,
            COALESCE(SUM(CASE WHEN m.qty_change > 0 THEN m.qty_change ELSE 0 END), 0) as added_qty,
            COALESCE(SUM(CASE WHEN m.qty_change < 0 THEN ABS(m.qty_change) ELSE 0 END), 0) as deducted_qty
     FROM stock_movements m
     LEFT JOIN warehouses w ON w.id = m.warehouse_id
     WHERE substr(m.created_at, 1, 10) BETWEEN ? AND ? ${branchId ? 'AND w.branch_id = ?' : ''}`,
    [dateFrom, dateTo, ...bArgs],
    { move_count: 0, added_qty: 0, deducted_qty: 0 }
  );
  const periodAdjustmentStats = safeGet<{ count: number }>(
    `SELECT COUNT(*) as count
     FROM stock_adjustments a
     LEFT JOIN warehouses w ON w.id = a.warehouse_id
     WHERE substr(a.created_at, 1, 10) BETWEEN ? AND ? ${branchId ? 'AND w.branch_id = ?' : ''}`,
    [dateFrom, dateTo, ...bArgs],
    { count: 0 }
  );
  const recentStockMovements = safeAll(
    `SELECT m.id, m.movement_type, m.qty_change, m.unit_cost, m.reference_type, m.reference_id, m.notes, m.created_at,
            p.name as product_name, p.unit, w.name as warehouse_name
     FROM stock_movements m
     JOIN products p ON p.id = m.product_id
     LEFT JOIN warehouses w ON w.id = m.warehouse_id
     WHERE substr(m.created_at, 1, 10) BETWEEN ? AND ? ${branchId ? 'AND w.branch_id = ?' : ''}
     ORDER BY m.id DESC
     LIMIT 8`,
    [dateFrom, dateTo, ...bArgs]
  );

  const inventorySummary = {
    totalQtyOnHand: Number(invTotalsByType.total_qty.toFixed(2)),
    finishedGoodsQty: Number(invTotalsByType.finished_qty.toFixed(2)),
    finishedGoodsValue: Number(invTotalsByType.finished_value.toFixed(2)),
    rawMaterialsQty: Number(invTotalsByType.raw_qty.toFixed(2)),
    rawMaterialsValue: Number(invTotalsByType.raw_value.toFixed(2)),
    activeBatchCount: invTotalsByType.batch_count,
    periodMovementsCount: periodMovementStats.move_count,
    periodAddedQty: Number(periodMovementStats.added_qty.toFixed(2)),
    periodDeductedQty: Number(periodMovementStats.deducted_qty.toFixed(2)),
    periodTransfersCount: periodBranchTransfers.count,
    periodTransfersQty: Number(periodBranchTransfers.qty.toFixed(2)),
    periodAdjustmentsCount: periodAdjustmentStats.count,
  };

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
    WHERE inv.expiry_date IS NOT NULL AND inv.qty_on_hand > 0 AND inv.expiry_date <= ?
    ${branchId ? 'AND w.branch_id = ?' : ''}
    ORDER BY inv.expiry_date ASC
    LIMIT 8
  `).all(expiryHorizon, ...bArgs);

  const dailyProduction = db.prepare(`
    SELECT po.order_no, p.name as product_name, po.planned_qty, po.actual_qty, po.wastage_qty, po.status
    FROM production_orders po
    JOIN products p ON p.id = po.product_id
    WHERE po.scheduled_date >= ? ${branchId ? 'AND po.branch_id = ?' : ''}
    ORDER BY po.id DESC LIMIT 6
  `).all(dateFrom, ...bArgs);

  // Best Sellers across POS Retail + Branch/B2B Dispatches + B2B Orders + Branch FG Transfers
  const bestSellerMap = new Map<number, { id: number; name: string; code: string; image_url: string | null; total_qty: number; total_revenue: number }>();
  const addBestSeller = (pid: number, name: string, code: string, img: string | null, qty: number, rev: number) => {
    if (!pid || qty <= 0) return;
    const prev = bestSellerMap.get(pid) || { id: pid, name, code, image_url: img, total_qty: 0, total_revenue: 0 };
    prev.total_qty = Number((prev.total_qty + qty).toFixed(2));
    prev.total_revenue = Number((prev.total_revenue + rev).toFixed(2));
    bestSellerMap.set(pid, prev);
  };

  for (const row of safeAll<any>(
    `SELECT p.id, p.name, p.code, p.image_url, SUM(i.qty) as total_qty, SUM(i.line_total) as total_revenue
     FROM pos_transaction_items i
     JOIN products p ON p.id = i.product_id
     JOIN pos_transactions t ON t.id = i.transaction_id
     WHERE t.status = 'Completed' AND substr(t.created_at, 1, 10) BETWEEN ? AND ? ${branchId ? 'AND t.branch_id = ?' : ''}
     GROUP BY p.id`,
    [dateFrom, dateTo, ...bArgs]
  )) {
    addBestSeller(Number(row.id), row.name, row.code, row.image_url, Number(row.total_qty), Number(row.total_revenue));
  }
  for (const row of safeAll<any>(
    `SELECT p.id, p.name, p.code, p.image_url, SUM(ci.qty) as total_qty, SUM(ci.line_total) as total_revenue
     FROM credit_order_items ci
     JOIN credit_orders co ON co.id = ci.order_id
     JOIN products p ON p.id = ci.product_id
     WHERE co.delivery_status != 'Cancelled'
       AND co.id NOT IN (SELECT credit_order_id FROM dispatch_records WHERE credit_order_id IS NOT NULL)
       AND substr(COALESCE(co.delivery_date, co.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND co.branch_id = ?' : ''}
     GROUP BY p.id`,
    [dateFrom, dateTo, ...bArgs]
  )) {
    addBestSeller(Number(row.id), row.name, row.code, row.image_url, Number(row.total_qty), Number(row.total_revenue));
  }
  for (const d of safeAll<any>(
    `SELECT d.items_json FROM dispatch_records d
     WHERE COALESCE(d.status, 'Pending') != 'Cancelled'
       AND substr(COALESCE(d.dispatch_date, d.created_at), 1, 10) BETWEEN ? AND ? ${dB2bBranchClause}`,
    [dateFrom, dateTo, ...dB2bBranchArgs]
  )) {
    try {
      const arr = JSON.parse(d.items_json || '[]');
      if (Array.isArray(arr)) {
        for (const it of arr) {
          const pid = Number(it.productId || 0);
          const prod = productCostLookup.get(pid);
          addBestSeller(
            pid,
            prod?.name || String(it.productName || 'Item'),
            prod?.code || '',
            prod?.image_url || null,
            Number(it.qty || 0),
            Number(it.lineTotal || 0)
          );
        }
      }
    } catch {
      // ignore malformed JSON
    }
  }
  for (const st of safeAll<any>(
    `SELECT p.id, p.name, p.code, p.image_url, SUM(st.qty) as total_qty, SUM(st.qty * p.selling_price) as total_revenue
     FROM stock_transfers st
     JOIN warehouses wt ON wt.id = st.to_warehouse_id
     JOIN products p ON p.id = st.product_id
     WHERE p.product_type = 'Finished Good' AND wt.type LIKE '%Retail%' AND st.from_warehouse_id != st.to_warehouse_id
       AND COALESCE(st.status, '') != 'Cancelled'
       AND substr(COALESCE(st.received_at, st.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND wt.branch_id = ?' : ''}
     GROUP BY p.id`,
    [dateFrom, dateTo, ...bArgs]
  )) {
    addBestSeller(Number(st.id), st.name, st.code, st.image_url, Number(st.total_qty), Number(st.total_revenue));
  }
  const bestSellers = Array.from(bestSellerMap.values())
    .sort((a, b) => (b.total_revenue - a.total_revenue) || (b.total_qty - a.total_qty))
    .slice(0, 6);

  const attendanceSummary = db.prepare(`
    SELECT status, COUNT(*) as count FROM attendance WHERE work_date ${todayCond} GROUP BY status
  `).all(...todayDates);

  const customerBalances = (db.prepare('SELECT COALESCE(SUM(balance), 0) as total FROM customers').get() as { total: number }).total;
  const supplierBalances = (db.prepare('SELECT COALESCE(SUM(balance), 0) as total FROM suppliers').get() as { total: number }).total;

  // Consolidated Sales Performance Chart (POS Retail + Branch Dispatches + B2B Orders/Dispatches + Branch Transfers)
  const chartMap = new Map<string, { day: string; revenue: number; posRevenue: number; branchRevenue: number; b2bRevenue: number; orders: number }>();
  const addChartPoint = (day: string, channel: 'pos' | 'branch' | 'b2b', amount: number, count: number) => {
    if (!day) return;
    const prev = chartMap.get(day) || { day, revenue: 0, posRevenue: 0, branchRevenue: 0, b2bRevenue: 0, orders: 0 };
    prev.revenue = Number((prev.revenue + amount).toFixed(2));
    if (channel === 'pos') prev.posRevenue = Number((prev.posRevenue + amount).toFixed(2));
    else if (channel === 'branch') prev.branchRevenue = Number((prev.branchRevenue + amount).toFixed(2));
    else prev.b2bRevenue = Number((prev.b2bRevenue + amount).toFixed(2));
    prev.orders += count;
    chartMap.set(day, prev);
  };
  for (const r of safeAll<any>(
    `SELECT substr(created_at, 1, 10) as day, SUM(total_amount) as revenue, COUNT(*) as orders
     FROM pos_transactions
     WHERE status = 'Completed' AND substr(created_at, 1, 10) BETWEEN ? AND ? ${branchClause}
     GROUP BY substr(created_at, 1, 10)`,
    [dateFrom, dateTo, ...bArgs]
  )) {
    addChartPoint(r.day, 'pos', Number(r.revenue || 0), Number(r.orders || 0));
  }
  for (const r of safeAll<any>(
    `SELECT substr(COALESCE(d.dispatch_date, d.created_at), 1, 10) as day, d.target_type,
            SUM(d.total_amount) as revenue, COUNT(*) as orders
     FROM dispatch_records d
     WHERE COALESCE(d.status, 'Pending') != 'Cancelled'
       AND substr(COALESCE(d.dispatch_date, d.created_at), 1, 10) BETWEEN ? AND ? ${dB2bBranchClause}
     GROUP BY substr(COALESCE(d.dispatch_date, d.created_at), 1, 10), d.target_type`,
    [dateFrom, dateTo, ...dB2bBranchArgs]
  )) {
    addChartPoint(r.day, r.target_type === 'POS' ? 'branch' : 'b2b', Number(r.revenue || 0), Number(r.orders || 0));
  }
  for (const r of safeAll<any>(
    `SELECT substr(COALESCE(co.delivery_date, co.created_at), 1, 10) as day,
            SUM(co.total_amount) as revenue, COUNT(*) as orders
     FROM credit_orders co
     WHERE co.delivery_status != 'Cancelled'
       AND co.id NOT IN (SELECT credit_order_id FROM dispatch_records WHERE credit_order_id IS NOT NULL)
       AND substr(COALESCE(co.delivery_date, co.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND co.branch_id = ?' : ''}
     GROUP BY substr(COALESCE(co.delivery_date, co.created_at), 1, 10)`,
    [dateFrom, dateTo, ...bArgs]
  )) {
    addChartPoint(r.day, 'b2b', Number(r.revenue || 0), Number(r.orders || 0));
  }
  for (const r of safeAll<any>(
    `SELECT substr(COALESCE(st.received_at, st.created_at), 1, 10) as day,
            SUM(st.qty * p.selling_price) as revenue, COUNT(*) as orders
     FROM stock_transfers st
     JOIN warehouses wt ON wt.id = st.to_warehouse_id
     JOIN products p ON p.id = st.product_id
     WHERE p.product_type = 'Finished Good' AND wt.type LIKE '%Retail%' AND st.from_warehouse_id != st.to_warehouse_id
       AND COALESCE(st.status, '') != 'Cancelled'
       AND substr(COALESCE(st.received_at, st.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND wt.branch_id = ?' : ''}
     GROUP BY substr(COALESCE(st.received_at, st.created_at), 1, 10)`,
    [dateFrom, dateTo, ...bArgs]
  )) {
    addChartPoint(r.day, 'branch', Number(r.revenue || 0), Number(r.orders || 0));
  }
  const salesChart = Array.from(chartMap.values()).sort((a, b) => a.day.localeCompare(b.day));

  const inventoryMovementChart = db.prepare(`
    SELECT c.name as category, COALESCE(SUM(inv.qty_on_hand * inv.unit_cost), 0) as value
    FROM categories c
    LEFT JOIN products p ON p.category_id = c.id
    LEFT JOIN inventory inv ON inv.product_id = p.id
    GROUP BY c.id
    ORDER BY value DESC
  `).all();

  // Recent Sales combining POS Retail + Branch Dispatches + B2B Orders/Dispatches
  const posRecent = safeAll<any>(
    `SELECT 'pos-' || t.id as uid, t.receipt_no, t.total_amount, t.payment_method, t.status, t.created_at,
            b.name as branch_name, u.full_name as cashier_name, c.name as customer_name,
            'POS Retail' as channel,
            COALESCE((SELECT SUM(i.qty) FROM pos_transaction_items i WHERE i.transaction_id = t.id), 0) as total_qty
     FROM pos_transactions t
     JOIN branches b ON b.id = t.branch_id
     JOIN users u ON u.id = t.cashier_id
     LEFT JOIN customers c ON c.id = t.customer_id
     WHERE substr(t.created_at, 1, 10) BETWEEN ? AND ? ${branchId ? 'AND t.branch_id = ?' : ''}
     ORDER BY t.id DESC LIMIT 6`,
    [dateFrom, dateTo, ...bArgs]
  );
  const dispatchRecent = safeAll<any>(
    `SELECT 'dsp-' || d.id as uid, d.dispatch_no as receipt_no, d.total_amount,
            CASE WHEN d.target_type = 'POS' THEN 'Branch Sale Dispatch' ELSE 'B2B Client Dispatch' END as payment_method,
            d.status, COALESCE(d.dispatch_date, d.created_at) as created_at,
            COALESCE(b.name, 'HQ / Central') as branch_name,
            COALESCE(NULLIF(d.dispatched_by_name, ''), 'Dispatch') as cashier_name,
            c.name as customer_name,
            CASE WHEN d.target_type = 'POS' THEN 'Branch Dispatch' ELSE 'B2B Dispatch' END as channel,
            d.total_qty, d.item_summary
     FROM dispatch_records d
     LEFT JOIN branches b ON b.id = d.branch_id
     LEFT JOIN customers c ON c.id = d.customer_id
     WHERE COALESCE(d.status, 'Pending') != 'Cancelled'
       AND substr(COALESCE(d.dispatch_date, d.created_at), 1, 10) BETWEEN ? AND ? ${dB2bBranchClause}
     ORDER BY COALESCE(d.dispatch_date, d.created_at) DESC, d.id DESC LIMIT 6`,
    [dateFrom, dateTo, ...dB2bBranchArgs]
  );
  const creditOrderRecent = safeAll<any>(
    `SELECT 'cro-' || co.id as uid, co.order_no as receipt_no, co.total_amount,
            'B2B Credit Order' as payment_method, co.delivery_status as status,
            COALESCE(co.delivery_date, co.created_at) as created_at,
            COALESCE(b.name, 'HQ') as branch_name, 'B2B Sales' as cashier_name,
            c.name as customer_name, 'B2B Order' as channel,
            COALESCE((SELECT SUM(ci.qty) FROM credit_order_items ci WHERE ci.order_id = co.id), 0) as total_qty
     FROM credit_orders co
     JOIN customers c ON c.id = co.customer_id
     LEFT JOIN branches b ON b.id = co.branch_id
     WHERE co.delivery_status != 'Cancelled'
       AND co.id NOT IN (SELECT credit_order_id FROM dispatch_records WHERE credit_order_id IS NOT NULL)
       AND substr(COALESCE(co.delivery_date, co.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND co.branch_id = ?' : ''}
     ORDER BY co.id DESC LIMIT 6`,
    [dateFrom, dateTo, ...bArgs]
  );
  const recentTransactions = [...posRecent, ...dispatchRecent, ...creditOrderRecent]
    .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
    .slice(0, 10);

  // Unified Live System Activity Feed across ALL operational modules
  const activityFeedRaw = [
    ...safeAll<any>(
      `SELECT 'act-pos-' || t.id as id, t.created_at as sort_ts, substr(t.created_at, 1, 10) as date,
              'POS Sale' as module, 'sales' as pageTarget, t.receipt_no as refNo,
              COALESCE(c.name, b.name) as title, t.payment_method || ' · ' || b.name as detail,
              t.total_amount as amount, t.status
       FROM pos_transactions t
       LEFT JOIN branches b ON b.id = t.branch_id
       LEFT JOIN customers c ON c.id = t.customer_id
       WHERE substr(t.created_at, 1, 10) BETWEEN ? AND ? ${branchId ? 'AND t.branch_id = ?' : ''}
       ORDER BY t.id DESC LIMIT 6`,
      [dateFrom, dateTo, ...bArgs]
    ),
    ...safeAll<any>(
      `SELECT 'act-dsp-' || d.id as id, COALESCE(d.created_at, d.dispatch_date) as sort_ts,
              substr(COALESCE(d.dispatch_date, d.created_at), 1, 10) as date,
              CASE WHEN d.target_type = 'POS' THEN 'Branch Dispatch (Sold)' ELSE 'B2B Dispatch (Sold)' END as module,
              CASE WHEN d.target_type = 'POS' THEN 'pos' ELSE 'credit_orders' END as pageTarget,
              d.dispatch_no as refNo,
              COALESCE(b.name, c.name, 'Dispatch') as title,
              d.item_summary || ' (' || d.total_qty || ' qty)' as detail,
              d.total_amount as amount, d.status
       FROM dispatch_records d
       LEFT JOIN branches b ON b.id = d.branch_id
       LEFT JOIN customers c ON c.id = d.customer_id
       WHERE substr(COALESCE(d.dispatch_date, d.created_at), 1, 10) BETWEEN ? AND ? ${dB2bBranchClause}
       ORDER BY d.id DESC LIMIT 6`,
      [dateFrom, dateTo, ...dB2bBranchArgs]
    ),
    ...safeAll<any>(
      `SELECT 'act-cro-' || co.id as id, co.created_at as sort_ts,
              substr(COALESCE(co.delivery_date, co.created_at), 1, 10) as date,
              'B2B Order (Sold)' as module, 'credit_orders' as pageTarget, co.order_no as refNo,
              c.name as title, COALESCE(b.name, 'HQ') || ' · Paid: ' || co.paid_amount as detail,
              co.total_amount as amount, co.delivery_status as status
       FROM credit_orders co
       JOIN customers c ON c.id = co.customer_id
       LEFT JOIN branches b ON b.id = co.branch_id
       WHERE co.delivery_status != 'Cancelled'
         AND substr(COALESCE(co.delivery_date, co.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND co.branch_id = ?' : ''}
       ORDER BY co.id DESC LIMIT 6`,
      [dateFrom, dateTo, ...bArgs]
    ),
    ...safeAll<any>(
      `SELECT 'act-kc-' || kc.id as id, kc.created_at as sort_ts,
              substr(COALESCE(kc.consumption_date, kc.created_at), 1, 10) as date,
              'Kitchen Consumption' as module, 'production' as pageTarget, kc.consumption_no as refNo,
              kc.kitchen_section as title, kc.recorded_by_name || ' · ' || b.name as detail,
              kc.total_cost as amount, 'Recorded' as status
       FROM kitchen_consumptions kc
       JOIN branches b ON b.id = kc.branch_id
       WHERE substr(COALESCE(kc.consumption_date, kc.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND kc.branch_id = ?' : ''}
       ORDER BY kc.id DESC LIMIT 6`,
      [dateFrom, dateTo, ...bArgs]
    ),
    ...safeAll<any>(
      `SELECT 'act-sm-' || sm.id as id, sm.created_at as sort_ts,
              substr(COALESCE(sm.meal_date, sm.created_at), 1, 10) as date,
              'Staff Meal' as module, 'expenses' as pageTarget, sm.meal_no as refNo,
              sm.meal_type || ' (' || sm.headcount || ' staff)' as title, COALESCE(b.name, 'HQ') || ' · ' || sm.recorded_by_name as detail,
              sm.total_amount as amount, COALESCE(sm.status, 'Approved') as status
       FROM staff_meal_consumptions sm
       LEFT JOIN branches b ON b.id = sm.branch_id
       WHERE substr(COALESCE(sm.meal_date, sm.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND sm.branch_id = ?' : ''}
       ORDER BY sm.id DESC LIMIT 6`,
      [dateFrom, dateTo, ...bArgs]
    ),
    ...safeAll<any>(
      `SELECT 'act-dp-' || dpr.id as id, dpr.created_at as sort_ts,
              substr(COALESCE(dpr.production_date, dpr.created_at), 1, 10) as date,
              'Daily Production' as module, 'production' as pageTarget, dpr.record_no as refNo,
              p.name || ' × ' || dpr.qty_produced || ' ' || dpr.unit as title,
              COALESCE(b.name, 'Bakehouse') || ' · Waste: ' || dpr.wastage_qty as detail,
              dpr.total_cost as amount, CASE WHEN dpr.add_to_stock = 1 THEN 'Stocked' ELSE 'Logged' END as status
       FROM daily_production_records dpr
       JOIN products p ON p.id = dpr.product_id
       LEFT JOIN branches b ON b.id = dpr.branch_id
       WHERE substr(COALESCE(dpr.production_date, dpr.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND dpr.branch_id = ?' : ''}
       ORDER BY dpr.id DESC LIMIT 6`,
      [dateFrom, dateTo, ...bArgs]
    ),
    ...safeAll<any>(
      `SELECT 'act-inv-' || m.id as id, m.created_at as sort_ts,
              substr(m.created_at, 1, 10) as date,
              'Inventory' as module, 'inventory' as pageTarget, COALESCE(m.reference_id, 'MOV-' || m.id) as refNo,
              p.name || ' (' || CASE WHEN m.qty_change >= 0 THEN '+' ELSE '' END || m.qty_change || ' ' || p.unit || ')' as title,
              m.movement_type || ' · ' || COALESCE(w.name, 'Warehouse') as detail,
              ROUND(ABS(m.qty_change) * m.unit_cost, 2) as amount, m.movement_type as status
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       LEFT JOIN warehouses w ON w.id = m.warehouse_id
       WHERE substr(m.created_at, 1, 10) BETWEEN ? AND ? ${branchId ? 'AND w.branch_id = ?' : ''}
       ORDER BY m.id DESC LIMIT 6`,
      [dateFrom, dateTo, ...bArgs]
    ),
    ...safeAll<any>(
      `SELECT 'act-iss-' || s.id as id, s.created_at as sort_ts,
              substr(COALESCE(s.issue_date, s.created_at), 1, 10) as date,
              'Stock Issue' as module, 'stock_issuing' as pageTarget, s.issue_number as refNo,
              s.department_name || ' · ' || s.recipient_name as title, COALESCE(b.name, 'Store') as detail,
              s.total_cost as amount, s.status
       FROM stock_issue_orders s
       LEFT JOIN branches b ON b.id = s.branch_id
       WHERE substr(COALESCE(s.issue_date, s.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND s.branch_id = ?' : ''}
       ORDER BY s.id DESC LIMIT 5`,
      [dateFrom, dateTo, ...bArgs]
    ),
    ...safeAll<any>(
      `SELECT 'act-grn-' || g.id as id, g.created_at as sort_ts,
              substr(COALESCE(g.received_date, g.created_at), 1, 10) as date,
              'Goods Received' as module, 'stock_receiving' as pageTarget, g.grn_number as refNo,
              COALESCE(s.name, 'Supplier') as title, COALESCE(w.name, 'Store') as detail,
              g.total_value as amount, 'Received' as status
       FROM goods_received_notes g
       LEFT JOIN suppliers s ON s.id = g.supplier_id
       LEFT JOIN warehouses w ON w.id = g.warehouse_id
       WHERE substr(COALESCE(g.received_date, g.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND w.branch_id = ?' : ''}
       ORDER BY g.id DESC LIMIT 5`,
      [dateFrom, dateTo, ...bArgs]
    ),
    ...safeAll<any>(
      `SELECT 'act-exp-' || e.id as id, e.created_at as sort_ts,
              substr(COALESCE(e.expense_date, e.created_at), 1, 10) as date,
              'Expense' as module, 'expenses' as pageTarget, e.expense_no as refNo,
              e.category || ' · ' || e.description as title, COALESCE(b.name, 'HQ') as detail,
              e.amount, e.status
       FROM expenses e
       LEFT JOIN branches b ON b.id = e.branch_id
       WHERE substr(COALESCE(e.expense_date, e.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND e.branch_id = ?' : ''}
       ORDER BY e.id DESC LIMIT 5`,
      [dateFrom, dateTo, ...bArgs]
    ),
    ...safeAll<any>(
      `SELECT 'act-mnt-' || me.id as id, me.created_at as sort_ts,
              substr(COALESCE(me.service_date, me.created_at), 1, 10) as date,
              'Maintenance' as module, 'maintenance_expenses' as pageTarget, me.maintenance_no as refNo,
              me.asset_name || ' · ' || me.category as title, COALESCE(me.vendor_name, 'Service') as detail,
              me.amount, me.status
       FROM maintenance_expenses me
       WHERE substr(COALESCE(me.service_date, me.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND me.branch_id = ?' : ''}
       ORDER BY me.id DESC LIMIT 5`,
      [dateFrom, dateTo, ...bArgs]
    ),
  ];

  const recentActivityFeed = activityFeedRaw
    .sort((a, b) => String(b.sort_ts || b.date || '').localeCompare(String(a.sort_ts || a.date || '')))
    .slice(0, 15);

  const dailyKitchenConsumptions = safeAll(
    `SELECT kc.id, kc.consumption_no, kc.consumption_date, kc.kitchen_section, kc.recorded_by_name, kc.total_cost,
            b.name as branch_name,
            (SELECT COUNT(*) FROM kitchen_consumption_items kci WHERE kci.consumption_id = kc.id) as item_count,
            (SELECT GROUP_CONCAT(p.name || ' (' || kci.qty || ' ' || kci.unit || ')', ', ')
             FROM kitchen_consumption_items kci JOIN products p ON p.id = kci.product_id
             WHERE kci.consumption_id = kc.id) as items_summary
     FROM kitchen_consumptions kc
     JOIN branches b ON b.id = kc.branch_id
     WHERE substr(COALESCE(kc.consumption_date, kc.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND kc.branch_id = ?' : ''}
     ORDER BY kc.consumption_date DESC, kc.id DESC
     LIMIT 10`,
    [dateFrom, dateTo, ...bArgs]
  );

  const kitchenMaterialsSummary = safeAll(
    `SELECT p.id, p.name as product_name, kci.unit,
            SUM(kci.qty) as total_qty, SUM(kci.line_total) as total_cost
     FROM kitchen_consumption_items kci
     JOIN kitchen_consumptions kc ON kc.id = kci.consumption_id
     JOIN products p ON p.id = kci.product_id
     WHERE substr(COALESCE(kc.consumption_date, kc.created_at), 1, 10) BETWEEN ? AND ? ${branchId ? 'AND kc.branch_id = ?' : ''}
     GROUP BY p.id, p.name, kci.unit
     ORDER BY total_cost DESC
     LIMIT 6`,
    [dateFrom, dateTo, ...bArgs]
  );

  const kitchenExpenseByDay = safeAll(
    `SELECT substr(COALESCE(consumption_date, created_at), 1, 10) as day, SUM(total_cost) as total_cost, COUNT(*) as entries
     FROM kitchen_consumptions
     WHERE substr(COALESCE(consumption_date, created_at), 1, 10) BETWEEN ? AND ? ${branchClause}
     GROUP BY substr(COALESCE(consumption_date, created_at), 1, 10)
     ORDER BY day ASC`,
    [dateFrom, dateTo, ...bArgs]
  );

  const rawCreditClients = db.prepare(`
    SELECT c.id, c.code, c.name, c.contact_person, c.phone, c.tin_number, c.credit_limit, c.balance,
           COALESCE((SELECT COUNT(*) FROM credit_orders co WHERE co.customer_id = c.id AND co.delivery_status != 'Cancelled' ${branchId ? 'AND co.branch_id = ?' : ''}), 0) as order_count,
           COALESCE((SELECT SUM(co.total_amount) FROM credit_orders co WHERE co.customer_id = c.id AND co.delivery_status != 'Cancelled' ${branchId ? 'AND co.branch_id = ?' : ''}), 0) as total_ordered,
           COALESCE((SELECT SUM(co.paid_amount) FROM credit_orders co WHERE co.customer_id = c.id AND co.delivery_status != 'Cancelled' ${branchId ? 'AND co.branch_id = ?' : ''}), 0) as total_paid,
           COALESCE((SELECT SUM(MAX(0, co.total_amount - co.paid_amount)) FROM credit_orders co WHERE co.customer_id = c.id AND co.delivery_status NOT IN ('Delivered', 'Cancelled') ${branchId ? 'AND co.branch_id = ?' : ''}), 0) as open_unpaid
    FROM customers c
    WHERE c.is_credit_client = 1 AND c.is_active = 1
  `).all(...(branchId ? [branchId, branchId, branchId, branchId] : [])) as Array<{
    id: number;
    code: string;
    name: string;
    contact_person: string | null;
    phone: string | null;
    tin_number: string | null;
    credit_limit: number;
    balance: number;
    order_count: number;
    total_ordered: number;
    total_paid: number;
    open_unpaid: number;
  }>;

  const creditClients = rawCreditClients
    .map((c) => {
      const ledgerBalance = Number(Number(c.balance || 0).toFixed(2));
      const openUnpaid = Number(Number(c.open_unpaid || 0).toFixed(2));
      const totalPaid = Number(Number(c.total_paid || 0).toFixed(2));
      const totalOrdered = Number(Number(c.total_ordered || 0).toFixed(2));
      const creditLimit = Number(Number(c.credit_limit || 0).toFixed(2));
      const amountOwed = Number((ledgerBalance + openUnpaid).toFixed(2));
      const status =
        creditLimit > 0 && amountOwed > creditLimit
          ? 'Over Limit'
          : ledgerBalance > 0
            ? 'Owing'
            : openUnpaid > 0
              ? 'Pending Order'
              : 'Clear';
      return {
        id: c.id,
        code: c.code,
        name: c.name,
        contact_person: c.contact_person || '',
        phone: c.phone || '',
        tin_number: c.tin_number || '',
        credit_limit: creditLimit,
        balance: ledgerBalance,
        open_unpaid: openUnpaid,
        order_count: Number(c.order_count || 0),
        total_ordered: totalOrdered,
        total_paid: totalPaid,
        amount_owed: amountOwed,
        status,
      };
    })
    .sort((a, b) => (b.amount_owed - a.amount_owed) || (b.total_ordered - a.total_ordered) || a.name.localeCompare(b.name));

  const creditSummary = {
    totalClients: creditClients.length,
    clientsOwingCount: creditClients.filter((c) => c.amount_owed > 0).length,
    settledClientsCount: creditClients.filter((c) => c.amount_owed <= 0).length,
    unlimitedClientsCount: creditClients.filter((c) => c.credit_limit <= 0).length,
    totalOwed: Number(creditClients.reduce((s, c) => s + c.amount_owed, 0).toFixed(2)),
    totalCappedOwed: Number(creditClients.filter((c) => c.credit_limit > 0).reduce((s, c) => s + c.amount_owed, 0).toFixed(2)),
    totalDeliveredReceivable: Number(creditClients.reduce((s, c) => s + c.balance, 0).toFixed(2)),
    totalPendingOrders: Number(creditClients.reduce((s, c) => s + c.open_unpaid, 0).toFixed(2)),
    totalPaid: Number(creditClients.reduce((s, c) => s + c.total_paid, 0).toFixed(2)),
    totalOrdered: Number(creditClients.reduce((s, c) => s + c.total_ordered, 0).toFixed(2)),
    totalCreditLimit: Number(creditClients.reduce((s, c) => s + c.credit_limit, 0).toFixed(2)),
  };

  const permRows = db.prepare(`
    SELECT pe.id, pe.branch_id, pe.category, pe.title, pe.default_amount, pe.frequency, pe.last_posted_date, b.name as branch_name
    FROM permanent_expenses pe
    LEFT JOIN branches b ON b.id = pe.branch_id
    WHERE pe.is_active = 1 ${branchId ? 'AND pe.branch_id = ?' : ''}
    ORDER BY pe.category ASC, pe.branch_id ASC
  `).all(...bArgs) as Array<{
    id: number;
    branch_id: number;
    category: string;
    title: string;
    default_amount: number;
    frequency: string;
    last_posted_date: string | null;
    branch_name: string | null;
  }>;

  const permPostedThisMonth = (db.prepare(`
    SELECT COALESCE(SUM(amount), 0) as total
    FROM expenses
    WHERE status = 'Approved' AND expense_type = 'Permanent' AND substr(expense_date, 1, 7) = ? ${branchClause}
  `).get(currentMonth, ...bArgs) as { total: number }).total;

  const catTotals = new Map<string, { category: string; monthlyAmount: number; itemCount: number; configuredCount: number }>();
  for (const row of permRows) {
    const rawAmt = Number(row.default_amount || 0);
    const monthlyAmt = row.frequency === 'Daily' ? rawAmt * 30 : row.frequency === 'Weekly' ? rawAmt * 4 : rawAmt;
    const key = row.category || 'Other';
    const prev = catTotals.get(key) || { category: key, monthlyAmount: 0, itemCount: 0, configuredCount: 0 };
    prev.monthlyAmount = Number((prev.monthlyAmount + monthlyAmt).toFixed(2));
    prev.itemCount += 1;
    if (monthlyAmt > 0) prev.configuredCount += 1;
    catTotals.set(key, prev);
  }

  const coreOrder = [
    'House / Shop Rent',
    'Water',
    'Electricity',
    'Firewood',
    'Staff Meal',
    'Charcoal',
    'Fuel',
    'Telecom & Internet',
    'Payroll',
  ];
  const permanentBreakdown = [
    ...coreOrder.map((cat) => catTotals.get(cat) || { category: cat, monthlyAmount: 0, itemCount: 0, configuredCount: 0 }),
    ...Array.from(catTotals.values()).filter((item) => !coreOrder.includes(item.category)),
  ];
  const permTotalMonthly = Number(
    Array.from(catTotals.values()).reduce((s, item) => s + item.monthlyAmount, 0).toFixed(2)
  );
  const permPayrollMonthly = Number((catTotals.get('Payroll')?.monthlyAmount || 0).toFixed(2));
  const permFacilitiesMonthly = Number((permTotalMonthly - permPayrollMonthly).toFixed(2));
  const rentEntry = catTotals.get('House / Shop Rent') || { monthlyAmount: 0, itemCount: 0, configuredCount: 0 };

  const permanentExpenseSummary = {
    totalMonthly: permTotalMonthly,
    facilitiesMonthly: permFacilitiesMonthly,
    payrollMonthly: permPayrollMonthly,
    activeCount: permRows.length,
    postedThisMonth: Number(permPostedThisMonth.toFixed(2)),
    rentTotalMonthly: rentEntry.monthlyAmount,
    rentBranchCount: rentEntry.itemCount,
    rentConfiguredCount: rentEntry.configuredCount,
    breakdown: permanentBreakdown,
  };

  res.json({
    meta: { today, serverToday, yesterday, weekStart, currentMonth, dateFrom, dateTo },
    kpis: {
      todaySales: todaySales.total,
      todayTransactions: todaySales.count,
      todaySoldUnits,
      weekSales: weekSales.total,
      weekTransactions: weekSales.count,
      monthSales: monthSales.total,
      monthTransactions: monthSales.count,
      periodSales: periodSales.total,
      periodTransactions: periodSales.count,
      periodSoldUnits,
      todayPosRetailSales: todayPosSales.total,
      weekPosRetailSales: weekPosSales.total,
      monthPosRetailSales: monthPosSales.total,
      periodPosRetailSales: periodPosSales.total,
      todayBranchDispatchSales: Number((todayBranchDispatches.total + todayBranchTransfers.total).toFixed(2)),
      weekBranchDispatchSales: Number((weekBranchDispatches.total + weekBranchTransfers.total).toFixed(2)),
      monthBranchDispatchSales: Number((monthBranchDispatches.total + monthBranchTransfers.total).toFixed(2)),
      periodBranchDispatchSales: Number((periodBranchDispatches.total + periodBranchTransfers.total).toFixed(2)),
      periodBranchDispatchQty: Number((periodBranchDispatches.qty + periodBranchTransfers.qty).toFixed(2)),
      todayB2BSales: todayB2BTotal,
      weekB2BSales: weekB2BTotal,
      monthB2BSales: monthB2BTotal,
      periodB2BSales: periodB2BTotal,
      periodB2BQty: Number((periodB2BDispatches.qty + periodCreditOrderSales.qty).toFixed(2)),
      monthNetSales,
      monthCogs: totalMonthCogs,
      totalExpenses,
      todayOperatingExpense,
      yesterdayOperatingExpense,
      weekOperatingExpense,
      monthOperatingExpense,
      periodOperatingExpense,
      todayTotalExpense,
      weekTotalExpense,
      monthTotalExpense,
      periodTotalExpense,
      grossProfit,
      grossProfitMargin,
      netProfit,
      netProfitMargin,
      cashBankBalance: cashBank,
      pendingPurchasesCount: pendingPurchases.count,
      pendingPurchasesValue: pendingPurchases.total,
      inventoryValue: invValue,
      customerBalances,
      supplierBalances,
      todayKitchenExpense: todayKitchen.total,
      todayKitchenEntries: todayKitchen.count,
      yesterdayKitchenExpense: yesterdayKitchen.total,
      yesterdayKitchenEntries: yesterdayKitchen.count,
      weekKitchenExpense: weekKitchen.total,
      weekKitchenEntries: weekKitchen.count,
      monthKitchenExpense: monthKitchen.total,
      monthKitchenEntries: monthKitchen.count,
      periodKitchenExpense: periodKitchen.total,
      periodKitchenEntries: periodKitchen.count,
      latestKitchenDate: latestKitchenRow.day,
      latestKitchenExpense: latestKitchenRow.total,
      latestKitchenEntries: latestKitchenRow.count,
      todayStaffMealExpense: todayStaffMeal.total,
      todayStaffMealEntries: todayStaffMeal.count,
      yesterdayStaffMealExpense: yesterdayStaffMeal.total,
      weekStaffMealExpense: weekStaffMeal.total,
      monthStaffMealExpense: monthStaffMeal.total,
      periodStaffMealExpense: periodStaffMeal.total,
      periodStaffMealEntries: periodStaffMeal.count,
      todayMaintenanceExpense: todayMaintenance.total,
      weekMaintenanceExpense: weekMaintenance.total,
      monthMaintenanceExpense: monthMaintenance.total,
      periodMaintenanceExpense: periodMaintenance.total,
      periodMaintenanceEntries: periodMaintenance.count,
      pendingMaintenanceCount,
      activeInsuranceCount: insuranceSummary.active_count,
      insuranceAnnualPremium: Number(Number(insuranceSummary.total_premium || 0).toFixed(2)),
      expiringInsuranceCount: insuranceSummary.expiring_count,
      todayProducedUnits: todayProductionSummary.produced,
      periodProducedUnits: periodProductionSummary.produced,
      periodProductionCost: periodProductionSummary.cost,
      periodWastageQty: periodProductionSummary.wastage,
      periodProductionEntries: periodProductionSummary.entries,
      pendingStoreRequests: storeRequestsSummary.pending_count,
      periodStoreRequests: storeRequestsSummary.period_count,
      periodStoreRequestsValue: storeRequestsSummary.period_est_cost,
      periodStockIssues: stockIssuesSummary.period_count,
      periodStockIssueValue: stockIssuesSummary.period_value,
      periodGrnCount: grnSummary.period_count,
      periodGrnValue: grnSummary.period_value,
      todayCreditCollections: todayCreditCollections.total,
      weekCreditCollections: weekCreditCollections.total,
      monthCreditCollections: monthCreditCollections.total,
      periodCreditCollections: periodCreditCollections.total,
      periodCreditCollectionsCount: periodCreditCollections.count,
      payrollRunsCount,
      permanentMonthlyExpense: permTotalMonthly,
      permanentFacilitiesMonthly: permFacilitiesMonthly,
    },
    permanentExpenseSummary,
    inventorySummary,
    recentStockMovements,
    dispatchSummary: {
      totalCount: dispatchSummary.total_count,
      posCount: dispatchSummary.pos_count,
      posQty: dispatchSummary.pos_qty,
      posAmount: dispatchSummary.pos_amount,
      b2bCount: dispatchSummary.b2b_count,
      b2bQty: dispatchSummary.b2b_qty,
      b2bAmount: dispatchSummary.b2b_amount,
      pendingCount: dispatchSummary.pending_count,
      dispatchedCount: dispatchSummary.dispatched_count,
      deliveredCount: dispatchSummary.delivered_count,
      receivedCount: dispatchSummary.received_count,
      discrepancyCount: dispatchSummary.discrepancy_count,
      totalQty: dispatchSummary.total_qty,
      totalAmount: dispatchSummary.total_amount,
    },
    latestPayrollRun,
    lowStockAlerts,
    expiringProducts,
    dailyProduction,
    recentDailyProduction,
    recentStaffMeals,
    recentDispatches,
    recentActivityFeed,
    bestSellers,
    attendanceSummary,
    salesChart,
    inventoryMovementChart,
    recentTransactions,
    dailyKitchenConsumptions,
    kitchenMaterialsSummary,
    kitchenExpenseByDay,
    creditSummary,
    creditClients,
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
  const whId = warehouse?.id ?? -1;

  const products = db.prepare(`
    SELECT p.*, c.name as category_name,
           COALESCE((SELECT SUM(inv.qty_on_hand) FROM inventory inv WHERE inv.product_id = p.id AND inv.warehouse_id = ?), 0) as branch_stock
    FROM products p
    JOIN categories c ON c.id = p.category_id
    WHERE p.is_active = 1 AND p.product_type = 'Finished Good'
    ORDER BY p.selling_price ASC, p.name ASC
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
      const taxRate = Number(prod.tax_rate || 0);
      const isTaxInclusive = Boolean(prod.tax_inclusive);
      const lineGross = unitPrice * qty;
      let lineNet: number;
      let lineTax: number;
      let lineTotal: number;
      if (isTaxInclusive && taxRate > 0) {
        lineNet = Number((lineGross / (1 + taxRate / 100)).toFixed(2));
        lineTax = Number((lineGross - lineNet).toFixed(2));
        lineTotal = Number(lineGross.toFixed(2));
      } else {
        lineNet = lineGross;
        lineTax = Number(((lineNet * taxRate) / 100).toFixed(2));
        lineTotal = Number((lineNet + lineTax).toFixed(2));
      }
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
        lineTotal,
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
      if (Number(cust.credit_limit || 0) > 0 && cust.balance + totalAmount > Number(cust.credit_limit)) {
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

coreRouter.get('/products/next-sku', requireAuth, (req, res) => {
  const productType = typeof req.query.productType === 'string' ? req.query.productType : 'Finished Good';
  const categoryId = req.query.categoryId ? Number(req.query.categoryId) : null;
  const details = generateNextSkuDetails(productType, Number.isFinite(categoryId) ? categoryId : null);
  res.json(details);
});

coreRouter.get('/products', requireAuth, (_req, res) => {
  const prods = db.prepare(`
    SELECT p.*, COALESCE(c.name, 'Uncategorized') as category_name,
           COALESCE((SELECT SUM(inv.qty_on_hand) FROM inventory inv WHERE inv.product_id = p.id), 0) as total_stock
    FROM products p
    LEFT JOIN categories c ON c.id = p.category_id
    ORDER BY CASE WHEN p.product_type = 'Finished Good' THEN 0 ELSE 1 END,
             CASE WHEN p.product_type = 'Finished Good' THEN p.selling_price ELSE 0 END ASC,
             CASE WHEN p.product_type = 'Finished Good' THEN p.name ELSE '' END ASC,
             p.id ASC
  `).all();
  const imgsStmt = db.prepare('SELECT * FROM product_images WHERE product_id = ? ORDER BY is_primary DESC, id DESC');
  const whRows = db.prepare(`
    SELECT inv.product_id, inv.warehouse_id, w.name as warehouse_name, w.code as warehouse_code,
           SUM(inv.qty_on_hand) as qty_on_hand
    FROM inventory inv
    JOIN warehouses w ON w.id = inv.warehouse_id
    GROUP BY inv.product_id, inv.warehouse_id, w.name, w.code
    ORDER BY inv.warehouse_id ASC
  `).all() as Array<{ product_id: number; warehouse_id: number; warehouse_name: string; warehouse_code: string; qty_on_hand: number }>;
  const whByProduct = new Map<number, Array<{ warehouse_id: number; warehouse_name: string; warehouse_code: string; qty_on_hand: number }>>();
  for (const row of whRows) {
    const list = whByProduct.get(row.product_id) || [];
    list.push({
      warehouse_id: row.warehouse_id,
      warehouse_name: row.warehouse_name,
      warehouse_code: row.warehouse_code,
      qty_on_hand: roundQty(Number(row.qty_on_hand || 0)),
    });
    whByProduct.set(row.product_id, list);
  }
  res.json(
    prods.map((p: any) => ({
      ...p,
      total_stock: roundQty(Number(p.total_stock || 0)),
      images: imgsStmt.all(p.id),
      warehouse_stock: whByProduct.get(p.id) || [],
    }))
  );
});

coreRouter.post('/products', requireAuth, requirePermission('products', 'create'), (req, res) => {
  const { code, autoSku, barcode, barcodeFormat, name, categoryId, productType, unit, costPrice, sellingPrice, taxRate, taxInclusive, reorderLevel, isWeightBased, imageUrl, initialQty, warehouseId } = req.body || {};
  if (!name || !String(name).trim() || !categoryId) {
    res.status(400).json({ error: 'Product name and category are required.' });
    return;
  }
  const cleanType = typeof productType === 'string' && productType.trim() ? productType.trim() : 'Finished Good';
  const cleanCatId = Number(categoryId);
  if (!Number.isInteger(cleanCatId) || cleanCatId <= 0) {
    res.status(400).json({ error: 'Valid category is required.' });
    return;
  }
  const useAutoSku = autoSku === true || !code || !String(code).trim();
  const cleanBarcode = barcode?.trim() || `2001${String(Math.floor(100000000 + Math.random() * 899999999))}`;
  const startQty = initialQty === undefined || initialQty === null || initialQty === '' ? 0 : Number(initialQty);
  if (!Number.isFinite(startQty) || startQty < 0) {
    res.status(400).json({ error: 'Initial quantity must be a valid non-negative number.' });
    return;
  }
  const parsedCost = costPrice === undefined || costPrice === null || costPrice === '' ? 0 : Number(costPrice);
  const parsedSell = sellingPrice === undefined || sellingPrice === null || sellingPrice === '' ? 0 : Number(sellingPrice);
  if (!Number.isFinite(parsedCost) || parsedCost < 0) {
    res.status(400).json({ error: 'Cost price must be a valid non-negative number.' });
    return;
  }
  if (!Number.isFinite(parsedSell) || parsedSell < 0) {
    res.status(400).json({ error: 'Selling price must be a valid non-negative number.' });
    return;
  }
  if (imageUrl && typeof imageUrl === 'string' && !imageUrl.startsWith('data:image/') && !imageUrl.startsWith('/src/assets/')) {
    res.status(400).json({ error: 'Invalid image source format.' });
    return;
  }
  const targetWhId = startQty > 0 ? resolveDefaultWarehouseId(cleanType, req.authUser!.branch_id, warehouseId) : null;
  if (startQty > 0 && !targetWhId) {
    res.status(400).json({ error: 'Valid warehouse is required to set initial stock quantity.' });
    return;
  }

  db.exec('BEGIN');
  try {
    const cleanCode = useAutoSku
      ? generateUniqueSku(cleanType, cleanCatId)
      : String(code).trim().toUpperCase();
    const dup = db.prepare('SELECT id FROM products WHERE UPPER(code) = UPPER(?) OR barcode = ?').get(cleanCode, cleanBarcode);
    if (dup) {
      db.exec('ROLLBACK');
      res.status(400).json({ error: 'Duplicate internal product code or barcode detected.' });
      return;
    }

    const cleanCost = roundMoney(parsedCost);
    const cleanSell = roundMoney(parsedSell);
    const r = db.prepare(`
      INSERT INTO products (code, barcode, barcode_format, name, category_id, product_type, unit, cost_price, selling_price, tax_rate, tax_inclusive, reorder_level, is_weight_based, image_url)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      cleanCode, cleanBarcode, barcodeFormat || 'EAN13', String(name).trim(), cleanCatId,
      cleanType, String(unit || 'pcs').trim() || 'pcs', cleanCost, cleanSell,
      Number(taxRate ?? 15), taxInclusive ? 1 : 0, Number(reorderLevel ?? 10), isWeightBased ? 1 : 0, imageUrl || null
    );
    const prodId = Number(r.lastInsertRowid);
    db.prepare('INSERT INTO barcodes (product_id, barcode_value, format) VALUES (?, ?, ?)').run(prodId, cleanBarcode, barcodeFormat || 'EAN13');
    if (imageUrl) {
      db.prepare('INSERT INTO product_images (product_id, image_url, caption, is_primary) VALUES (?, ?, ?, 1)').run(prodId, imageUrl, 'Primary photo');
    }
    if (startQty > 0 && targetWhId) {
      const roundedStart = roundQty(startQty);
      db.prepare(`
        INSERT INTO inventory (warehouse_id, product_id, batch_number, qty_on_hand, unit_cost)
        VALUES (?, ?, 'OPENING-STOCK', ?, ?)
      `).run(targetWhId, prodId, roundedStart, cleanCost);
      db.prepare(`
        INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by)
        VALUES (?, ?, 'OPENING-STOCK', 'Opening Stock', ?, ?, 'Product Catalog', ?, ?, ?)
      `).run(targetWhId, prodId, roundedStart, cleanCost, cleanCode, 'Initial quantity entered on product creation', req.authUser!.id);
    }
    logAudit(
      req.authUser!,
      'Products',
      'Created Product',
      'Product',
      cleanCode,
      startQty > 0 ? `${String(name).trim()} (Initial qty: ${roundQty(startQty)})` : String(name).trim()
    );
    db.exec('COMMIT');
    res.json(db.prepare('SELECT * FROM products WHERE id = ?').get(prodId));
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message || 'Failed to create product.' });
  }
});

coreRouter.post('/products/:id/stock', requireAuth, requirePermission('products', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }
  const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as any;
  if (!prod) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }

  const { warehouseId, mode, qty, reason, notes } = req.body || {};
  const validModes = new Set(['add', 'deduct', 'set']);
  if (!validModes.has(mode)) {
    res.status(400).json({ error: 'Mode must be add, deduct, or set.' });
    return;
  }

  const parsedQty = Number(qty);
  if (!Number.isFinite(parsedQty)) {
    res.status(400).json({ error: 'Quantity must be a valid number.' });
    return;
  }
  const cleanQty = roundQty(parsedQty);
  if ((mode === 'add' || mode === 'deduct') && cleanQty <= 0) {
    res.status(400).json({ error: 'Quantity must be greater than zero.' });
    return;
  }
  if (mode === 'set' && cleanQty < 0) {
    res.status(400).json({ error: 'Quantity cannot be negative.' });
    return;
  }

  const targetWhId = resolveDefaultWarehouseId(prod.product_type, req.authUser!.branch_id, warehouseId);
  if (!targetWhId) {
    res.status(400).json({ error: 'Selected warehouse was not found or is inactive.' });
    return;
  }

  const cleanReason = typeof reason === 'string' ? reason.trim().slice(0, 120) : '';
  const cleanNotes = typeof notes === 'string' ? notes.trim().slice(0, 400) : '';

  db.exec('BEGIN');
  try {
    const wh = db.prepare('SELECT id, name FROM warehouses WHERE id = ?').get(targetWhId) as { id: number; name: string };
    const preQty = roundQty(
      Number(
        (
          db
            .prepare('SELECT COALESCE(SUM(qty_on_hand), 0) as qty FROM inventory WHERE warehouse_id = ? AND product_id = ?')
            .get(targetWhId, id) as { qty: number }
        ).qty || 0
      )
    );
    const previewDelta = mode === 'add' ? cleanQty : mode === 'deduct' ? -cleanQty : roundQty(cleanQty - preQty);
    const movementType = cleanReason
      ? `${previewDelta > 0 ? 'Stock Addition' : 'Stock Deduction'} (${cleanReason})`
      : previewDelta > 0
        ? 'Stock Addition'
        : 'Stock Deduction';
    const noteText =
      cleanNotes ||
      (mode === 'set'
        ? `Set quantity from ${preQty} to ${cleanQty} ${prod.unit}`
        : `${previewDelta > 0 ? 'Added' : 'Deducted'} ${Math.abs(previewDelta)} ${prod.unit} in Products catalog`);

    const adj = applyWarehouseStockChange({
      productId: id,
      productCode: prod.code,
      productUnit: prod.unit,
      productCost: Number(prod.cost_price || 0),
      warehouseId: targetWhId,
      warehouseName: wh.name,
      mode: mode as 'add' | 'deduct' | 'set',
      qty: cleanQty,
      movementType,
      referenceType: 'Product Catalog',
      referenceId: prod.code,
      notes: noteText,
      userId: req.authUser!.id,
    });

    if (adj.delta !== 0) {
      logAudit(
        req.authUser!,
        'Products',
        adj.delta > 0 ? 'Added Product Quantity' : 'Deducted Product Quantity',
        'Product',
        prod.code,
        `${prod.name}: ${adj.delta > 0 ? '+' : ''}${adj.delta} ${prod.unit} at ${wh.name} (${adj.previousWarehouseQty} -> ${adj.warehouseQty})${cleanReason ? ` · ${cleanReason}` : ''}`
      );
    }

    db.exec('COMMIT');
    res.json({
      ok: true,
      productId: id,
      warehouseId: targetWhId,
      warehouseName: wh.name,
      previousWarehouseQty: adj.previousWarehouseQty,
      warehouseQty: adj.warehouseQty,
      totalStock: adj.totalStock,
      delta: adj.delta,
      message:
        adj.delta === 0
          ? `No change needed for ${prod.name}. Current quantity is ${adj.warehouseQty} ${prod.unit}.`
          : `${adj.delta > 0 ? 'Added' : 'Deducted'} ${Math.abs(adj.delta)} ${prod.unit} ${adj.delta > 0 ? 'to' : 'from'} ${prod.name}. Total stock: ${adj.totalStock} ${prod.unit}.`,
    });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message || 'Failed to update product quantity.' });
  }
});

coreRouter.put('/products/:id', requireAuth, requirePermission('products', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid product ID.' });
    return;
  }
  const existing = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }

  const {
    name,
    categoryId,
    unit,
    costPrice,
    sellingPrice,
    taxRate,
    taxInclusive,
    reorderLevel,
    isWeightBased,
    isActive,
    barcode,
    imageUrl,
    clearImage,
    qty,
    warehouseId,
  } = req.body || {};

  if (name !== undefined && !String(name).trim()) {
    res.status(400).json({ error: 'Product name cannot be empty.' });
    return;
  }
  if (unit !== undefined && !String(unit).trim()) {
    res.status(400).json({ error: 'Unit cannot be empty.' });
    return;
  }
  if (costPrice !== undefined && costPrice !== null && costPrice !== '') {
    const parsedCost = Number(costPrice);
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      res.status(400).json({ error: 'Cost price must be a valid non-negative number.' });
      return;
    }
  }
  if (sellingPrice !== undefined && sellingPrice !== null && sellingPrice !== '') {
    const parsedSell = Number(sellingPrice);
    if (!Number.isFinite(parsedSell) || parsedSell < 0) {
      res.status(400).json({ error: 'Selling price must be a valid non-negative number.' });
      return;
    }
  }
  if (qty !== undefined && qty !== null && qty !== '') {
    const parsedQty = Number(qty);
    if (!Number.isFinite(parsedQty) || parsedQty < 0) {
      res.status(400).json({ error: 'Quantity must be a valid non-negative number.' });
      return;
    }
  }
  if (barcode) {
    const dup = db.prepare('SELECT id FROM products WHERE barcode = ? AND id != ?').get(String(barcode).trim(), id);
    if (dup) {
      res.status(400).json({ error: 'Barcode already assigned to another product.' });
      return;
    }
  }
  if (imageUrl && typeof imageUrl === 'string' && !imageUrl.startsWith('data:image/') && !imageUrl.startsWith('/src/assets/')) {
    res.status(400).json({ error: 'Invalid image source format.' });
    return;
  }

  const nextCost =
    costPrice !== undefined && costPrice !== null && costPrice !== ''
      ? roundMoney(Number(costPrice))
      : null;
  const nextSell =
    sellingPrice !== undefined && sellingPrice !== null && sellingPrice !== ''
      ? roundMoney(Number(sellingPrice))
      : null;
  const nextUnit = unit !== undefined ? String(unit).trim() : null;
  const nextName = name !== undefined ? String(name).trim() : null;
  const nextBarcode = barcode !== undefined && barcode !== '' ? String(barcode).trim() : null;

  db.exec('BEGIN');
  try {
    db.prepare(`
      UPDATE products SET
        name = COALESCE(?, name),
        category_id = COALESCE(?, category_id),
        unit = COALESCE(?, unit),
        cost_price = COALESCE(?, cost_price),
        selling_price = COALESCE(?, selling_price),
        tax_rate = COALESCE(?, tax_rate),
        tax_inclusive = COALESCE(?, tax_inclusive),
        reorder_level = COALESCE(?, reorder_level),
        is_weight_based = COALESCE(?, is_weight_based),
        is_active = COALESCE(?, is_active),
        barcode = COALESCE(?, barcode)
      WHERE id = ?
    `).run(
      nextName,
      categoryId ?? null,
      nextUnit,
      nextCost,
      nextSell,
      taxRate ?? null,
      taxInclusive ?? null,
      reorderLevel ?? null,
      isWeightBased ?? null,
      isActive ?? null,
      nextBarcode,
      id
    );

    if (clearImage) {
      db.prepare('UPDATE products SET image_url = NULL WHERE id = ?').run(id);
    } else if (imageUrl && typeof imageUrl === 'string') {
      db.prepare('UPDATE product_images SET is_primary = 0 WHERE product_id = ?').run(id);
      db.prepare('UPDATE products SET image_url = ? WHERE id = ?').run(imageUrl, id);
      db.prepare('INSERT INTO product_images (product_id, image_url, caption, is_primary) VALUES (?, ?, ?, 1)').run(id, imageUrl, 'Product photo');
    }

    const updatedProd = db.prepare('SELECT * FROM products WHERE id = ?').get(id) as any;

    let costPropagation = null;
    if (nextCost !== null) {
      costPropagation = propagateProductCostChange(id, nextCost, { updateInventoryBatches: true });
    }

    let stockAdjustment = null;
    if (qty !== undefined && qty !== null && qty !== '') {
      const targetWhId = resolveDefaultWarehouseId(updatedProd.product_type, req.authUser!.branch_id, warehouseId);
      if (!targetWhId) {
        throw new Error('Selected warehouse was not found or is inactive.');
      }
      const wh = db.prepare('SELECT id, name FROM warehouses WHERE id = ?').get(targetWhId) as { id: number; name: string };
      stockAdjustment = applyWarehouseStockChange({
        productId: id,
        productCode: updatedProd.code,
        productUnit: updatedProd.unit,
        productCost: Number(updatedProd.cost_price || 0),
        warehouseId: targetWhId,
        warehouseName: wh.name,
        mode: 'set',
        qty: Number(qty),
        movementType: 'Stock Edit',
        referenceType: 'Product Catalog',
        referenceId: updatedProd.code,
        notes: `Edited product quantity to ${roundQty(Number(qty))} ${updatedProd.unit}`,
        userId: req.authUser!.id,
      });
    }

    const auditParts: string[] = [];
    if (nextName && nextName !== existing.name) auditParts.push(`Name: ${existing.name} -> ${nextName}`);
    if (nextUnit && nextUnit !== existing.unit) auditParts.push(`Unit: ${existing.unit} -> ${nextUnit}`);
    if (nextCost !== null && nextCost !== Number(existing.cost_price || 0)) {
      auditParts.push(`Cost: ${existing.cost_price} -> ${nextCost} ETB`);
    }
    if (nextSell !== null && nextSell !== Number(existing.selling_price || 0)) {
      auditParts.push(`Price: ${existing.selling_price} -> ${nextSell} ETB`);
    }
    if (stockAdjustment && stockAdjustment.delta !== 0) {
      auditParts.push(`Qty: ${stockAdjustment.previousWarehouseQty} -> ${stockAdjustment.warehouseQty} ${updatedProd.unit}`);
    }
    if (costPropagation && (costPropagation.updatedRecipes > 0 || costPropagation.updatedInventoryRows > 0)) {
      auditParts.push(`Synced ${costPropagation.updatedInventoryRows} stock batch(es), ${costPropagation.updatedRecipes} recipe(s)`);
    }

    logAudit(
      req.authUser!,
      'Products',
      'Updated Product',
      'Product',
      updatedProd.code,
      auditParts.length > 0 ? auditParts.join(' · ') : updatedProd.name
    );

    db.exec('COMMIT');
    res.json({
      ...updatedProd,
      costPropagation,
      stockAdjustment,
    });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message || 'Failed to update product.' });
  }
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
coreRouter.get('/customers', requireAuth, (req, res) => {
  const user = req.authUser!;
  const canViewPortalSecrets =
    user.role_slug === 'owner' ||
    user.role_slug === 'developer' ||
    user.role_slug === 'general_manager' ||
    user.role_slug === 'head_of_sales' ||
    Boolean(user.permissions['customers']?.edit);

  const customers = db.prepare(`
    SELECT c.*,
           (SELECT COUNT(*) FROM pos_transactions t WHERE t.customer_id = c.id) as order_count,
           (SELECT COALESCE(SUM(t.total_amount), 0) FROM pos_transactions t WHERE t.customer_id = c.id AND t.status = 'Completed') as lifetime_spend,
           (SELECT COUNT(*) FROM credit_orders co WHERE co.customer_id = c.id AND co.delivery_status != 'Cancelled') as credit_order_count,
           (SELECT COALESCE(SUM(MAX(0, co.total_amount - co.paid_amount)), 0) FROM credit_orders co WHERE co.customer_id = c.id AND co.delivery_status NOT IN ('Delivered', 'Cancelled')) as pending_orders_total,
           (SELECT COALESCE(SUM(MAX(0, co.total_amount - co.paid_amount)), 0) FROM credit_orders co WHERE co.customer_id = c.id AND co.delivery_status != 'Cancelled') as unpaid_credit_total
    FROM customers c
    ORDER BY c.is_credit_client DESC, c.id ASC
  `).all() as any[];
  res.json(attachCustomerPortalMeta(customers, canViewPortalSecrets));
});

coreRouter.post('/customers', requireAuth, requirePermission('customers', 'create'), (req, res) => {
  const { name, customerType, tinNumber, contactPerson, phone, email, address, creditLimit, isCreditClient } = req.body || {};
  if (!name || !phone) {
    res.status(400).json({ error: 'Customer name and phone are required.' });
    return;
  }
  const code = `CUST-${Math.floor(100 + Math.random() * 900)}`;
  const creditFlag = isCreditClient || customerType === 'Credit Client' ? 1 : 0;
  const r = db.prepare(`
    INSERT INTO customers (code, name, customer_type, tin_number, contact_person, phone, email, address, credit_limit, is_credit_client, portal_enabled, profile_submitted_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CASE WHEN ? IS NOT NULL AND ? != '' THEN datetime('now') ELSE NULL END)
  `).run(
    code,
    name.trim(),
    customerType || (creditFlag ? 'Credit Client' : 'Retail'),
    tinNumber ? String(tinNumber).trim() : null,
    contactPerson ? String(contactPerson).trim() : null,
    phone.trim(),
    email || null,
    address || null,
    Number(creditLimit || 0),
    creditFlag,
    creditFlag,
    tinNumber ? String(tinNumber).trim() : null,
    phone.trim()
  );
  logAudit(req.authUser!, 'Customers', 'Created Customer', 'Customer', code, name);
  const created = db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(r.lastInsertRowid)) as any;
  res.json(attachCustomerPortalMeta([created], true)[0]);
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

// ---------------- BILINGUAL ERP USER MANUAL (PDF: EN & AM) ----------------
coreRouter.get('/manual/pdf', requireAuth, (_req, res) => {
  try {
    let pdfBuffer: Buffer | null = null;
    try {
      pdfBuffer = buildBilingualManualPdfBuffer();
    } catch {
      const candidates = [
        path.resolve(process.cwd(), 'public', 'FIKIR-ERP-User-Manual-EN-AM.pdf'),
        path.resolve(process.cwd(), 'dist', 'FIKIR-ERP-User-Manual-EN-AM.pdf'),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) {
          pdfBuffer = fs.readFileSync(candidate);
          break;
        }
      }
    }
    if (!pdfBuffer) {
      throw new Error('Bilingual manual PDF is not available.');
    }
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="FIKIR-ERP-User-Manual-EN-AM.pdf"');
    res.setHeader('Content-Length', String(pdfBuffer.length));
    res.send(pdfBuffer);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to generate bilingual manual PDF.' });
  }
});
