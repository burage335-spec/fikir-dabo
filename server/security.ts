import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';

export interface AuthUser {
  id: number;
  username: string;
  full_name: string;
  email: string;
  role_id: number;
  role_slug: string;
  role_name: string;
  branch_id: number;
  branch_name: string;
  department_id: number | null;
  is_temp_password: boolean;
  password_changed_at: string | null;
  permissions: Record<string, {
    view: boolean;
    create: boolean;
    edit: boolean;
    approve: boolean;
    delete: boolean;
    export: boolean;
  }>;
}

declare global {
  namespace Express {
    interface Request {
      authUser?: AuthUser;
      sessionToken?: string;
    }
  }
}

export function createSession(userId: number, ip?: string, userAgent?: string): string {
  const token = crypto.randomBytes(32).toString('hex');
  const timeoutRow = db.prepare("SELECT value FROM system_settings WHERE key = 'session_timeout_minutes'").get() as { value: string } | undefined;
  const minutes = Math.max(30, Number(timeoutRow?.value || 480));
  const expiresAt = new Date(Date.now() + minutes * 60 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, ip_address, user_agent, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    token,
    userId,
    ip || '127.0.0.1',
    userAgent || 'Browser',
    expiresAt
  );
  db.prepare("UPDATE users SET last_login = datetime('now') WHERE id = ?").run(userId);
  return token;
}

export function createHandoffCode(userId: number): string {
  const nowIso = new Date().toISOString();
  db.prepare('DELETE FROM auth_handoffs WHERE expires_at < ?').run(nowIso);
  const code = crypto.randomBytes(24).toString('hex');
  const expiresAt = new Date(Date.now() + 90 * 1000).toISOString();
  db.prepare('INSERT INTO auth_handoffs (code, user_id, expires_at) VALUES (?, ?, ?)').run(code, userId, expiresAt);
  return code;
}

export function consumeHandoffCode(rawCode: unknown): number | null {
  if (typeof rawCode !== 'string') return null;
  const code = rawCode.trim();
  if (!/^[a-f0-9]{48}$/i.test(code)) return null;
  const row = db.prepare('SELECT user_id, expires_at FROM auth_handoffs WHERE code = ?').get(code) as { user_id: number; expires_at: string } | undefined;
  db.prepare('DELETE FROM auth_handoffs WHERE code = ?').run(code);
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  return row.user_id;
}

export function loadUserById(userId: number): AuthUser | null {
  const row = db.prepare(`
    SELECT u.id, u.username, u.full_name, u.email, u.role_id, u.branch_id, u.department_id, u.is_active,
           u.is_temp_password, u.password_changed_at,
           r.slug as role_slug, r.name as role_name, b.name as branch_name
    FROM users u
    JOIN roles r ON r.id = u.role_id
    JOIN branches b ON b.id = u.branch_id
    WHERE u.id = ?
  `).get(userId) as any;
  if (!row || !row.is_active) return null;

  const permRows = db.prepare('SELECT * FROM role_permissions WHERE role_id = ?').all(row.role_id) as any[];
  const permissions: AuthUser['permissions'] = {};
  for (const p of permRows) {
    permissions[p.module] = {
      view: !!p.can_view,
      create: !!p.can_create,
      edit: !!p.can_edit,
      approve: !!p.can_approve,
      delete: !!p.can_delete,
      export: !!p.can_export,
    };
  }

  return {
    id: row.id,
    username: row.username,
    full_name: row.full_name,
    email: row.email,
    role_id: row.role_id,
    role_slug: row.role_slug,
    role_name: row.role_name,
    branch_id: row.branch_id,
    branch_name: row.branch_name,
    department_id: row.department_id,
    is_temp_password: Boolean(row.is_temp_password),
    password_changed_at: row.password_changed_at ?? null,
    permissions,
  };
}

export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const authHeader = req.headers.authorization || '';
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const queryToken = typeof req.query.token === 'string' ? req.query.token : '';
  const token = bearerToken || queryToken;

  if (!token) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  const sess = db.prepare('SELECT user_id, expires_at FROM sessions WHERE token = ?').get(token) as { user_id: number; expires_at: string } | undefined;
  if (!sess) {
    res.status(401).json({ error: 'Invalid or expired session' });
    return;
  }

  if (new Date(sess.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    res.status(401).json({ error: 'Session expired. Please sign in again.' });
    return;
  }

  const user = loadUserById(sess.user_id);
  if (!user) {
    res.status(401).json({ error: 'Account inactive or not found' });
    return;
  }

  req.authUser = user;
  req.sessionToken = token;
  next();
}

export function requirePermission(module: string, action: 'view' | 'create' | 'edit' | 'approve' | 'delete' | 'export' = 'view') {
  return (req: Request, res: Response, next: NextFunction) => {
    const user = req.authUser;
    if (!user) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }
    if (user.role_slug === 'owner' || user.role_slug === 'developer') {
      next();
      return;
    }
    // Enforce separation of IT Admin from business financial/payroll approvals
    if (user.role_slug === 'it_admin' && action === 'approve' && ['accounting', 'payroll', 'expenses', 'purchasing'].includes(module)) {
      res.status(403).json({ error: 'Security policy: IT Administrators cannot authorize financial or payroll transactions.' });
      return;
    }
    const perm = user.permissions[module];
    if (!perm || !perm[action]) {
      res.status(403).json({ error: `Permission denied: requires ${module}:${action}` });
      return;
    }
    next();
  };
}

export function logAudit(
  user: { id?: number | null; username: string },
  module: string,
  action: string,
  entityType?: string,
  entityId?: string | number | bigint,
  details?: string
) {
  db.prepare(`
    INSERT INTO audit_logs (user_id, username, module, action, entity_type, entity_id, details)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(user.id ?? null, user.username, module, action, entityType ?? null, entityId != null ? String(entityId) : null, details ?? null);
}

export function createNotification(
  title: string,
  message: string,
  severity: 'Info' | 'Warning' | 'Critical',
  module: string,
  targetRole: string | null = null
) {
  db.prepare('INSERT INTO notifications (title, message, severity, module, target_role) VALUES (?, ?, ?, ?, ?)').run(
    title,
    message,
    severity,
    module,
    targetRole
  );
}

export interface JournalLineInput {
  accountCode: string;
  debit: number;
  credit: number;
  memo?: string;
}

export function postJournalEntry(params: {
  date: string;
  description: string;
  sourceModule: string;
  sourceId: string;
  branchId?: number | null;
  createdBy?: number | null;
  lines: JournalLineInput[];
}): number {
  const totalDebit = params.lines.reduce((s, l) => s + Number(l.debit || 0), 0);
  const totalCredit = params.lines.reduce((s, l) => s + Number(l.credit || 0), 0);
  if (Math.abs(totalDebit - totalCredit) > 0.05) {
    throw new Error(`Unbalanced journal entry: Debit ${totalDebit.toFixed(2)} != Credit ${totalCredit.toFixed(2)}`);
  }

  const refNo = `JE-${Date.now().toString().slice(-6)}-${Math.floor(100 + Math.random() * 900)}`;
  const jeRes = db.prepare(`
    INSERT INTO journal_entries (ref_no, entry_date, description, source_module, source_id, branch_id, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(refNo, params.date, params.description, params.sourceModule, params.sourceId, params.branchId ?? null, params.createdBy ?? null);
  const journalId = Number(jeRes.lastInsertRowid);

  const findAcc = db.prepare('SELECT id, normal_balance FROM accounts WHERE code = ?');
  const insertLine = db.prepare('INSERT INTO journal_lines (journal_id, account_id, debit, credit, memo) VALUES (?, ?, ?, ?, ?)');
  const updateBal = db.prepare('UPDATE accounts SET balance = balance + ? WHERE id = ?');

  for (const line of params.lines) {
    if (line.debit === 0 && line.credit === 0) continue;
    const acc = findAcc.get(line.accountCode) as { id: number; normal_balance: string } | undefined;
    if (!acc) throw new Error(`Account code ${line.accountCode} not found`);
    insertLine.run(journalId, acc.id, Number(line.debit.toFixed(2)), Number(line.credit.toFixed(2)), line.memo || params.description);
    const delta = acc.normal_balance === 'Debit' ? (line.debit - line.credit) : (line.credit - line.debit);
    updateBal.run(Number(delta.toFixed(2)), acc.id);
  }

  return journalId;
}
