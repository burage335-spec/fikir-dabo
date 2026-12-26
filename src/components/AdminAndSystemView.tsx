import React, { useEffect, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { Plus, Download, Database, ShieldAlert, Check, ArchiveRestore, Cloud, RefreshCw, LogOut, Copy, Globe, KeyRound, UserCheck, X, Search, Eye, EyeOff } from 'lucide-react';
import { apiFetch, downloadProtectedFile } from '../api.ts';
import { firebaseConfig } from '../firebase.ts';
import {
  formatFirebaseActionError,
  loadFirestoreWorkspaceStatus,
  pushErpSnapshotToFirestore,
  signInWithGoogleForFirebase,
  signOutFirebase,
  subscribeFirebaseAuth,
  type CloudSyncExportPayload,
  type FirestoreCloudSnapshotItem,
  type FirestoreWorkspaceStatus,
} from '../firebaseSync.ts';
import { usePreferences } from '../i18n.tsx';
import { evaluatePasswordPolicy } from '../passwordPolicy.ts';
import { exportRowsToCSV, formatETB, NAV_GROUPS, type AuthUser } from '../types.ts';

type Mode = 'branches' | 'users' | 'roles' | 'notifications' | 'settings' | 'it_admin' | 'backup_restore' | 'audit_logs';

export function AdminAndSystemView({ mode, user, onNotificationsChanged }: { mode: Mode; user: AuthUser; onNotificationsChanged?: () => void }) {
  const { t } = usePreferences();
  const [branches, setBranches] = useState<any[]>([]);
  const [users, setUsers] = useState<any[]>([]);
  const [roles, setRoles] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loginHistory, setLoginHistory] = useState<any[]>([]);
  const [backups, setBackups] = useState<any[]>([]);
  const [error, setError] = useState('');
  const [okMsg, setOkMsg] = useState('');

  const [brForm, setBrForm] = useState({ code: '', name: '', address: '', phone: '', managerName: '' });
  const [uForm, setUForm] = useState({ username: '', fullName: '', password: '', roleId: '3', branchId: '1', autoGenerate: true });
  const [roleForm, setRoleForm] = useState({ name: '', description: '' });
  const [selectedRole, setSelectedRole] = useState<any>(null);
  const [backupNotes, setBackupNotes] = useState('');
  const [userSearch, setUserSearch] = useState('');
  const [showPasswords, setShowPasswords] = useState(true);
  const [bulkIncludeEmployees, setBulkIncludeEmployees] = useState(false);
  const [bulkIncludePrivileged, setBulkIncludePrivileged] = useState(false);
  const [bulkRegenUsernames, setBulkRegenUsernames] = useState(false);
  const [credBusy, setCredBusy] = useState(false);
  const [resetConfirm, setResetConfirm] = useState(false);
  const [resetBusy, setResetBusy] = useState(false);
  const [generatedCreds, setGeneratedCreds] = useState<Array<{
    id: number;
    username: string;
    full_name: string;
    role_name: string;
    branch_name: string;
    password: string;
    isNewAccount?: boolean;
  }> | null>(null);
  const [credModalTitle, setCredModalTitle] = useState('');

  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [cloudSummary, setCloudSummary] = useState<FirestoreWorkspaceStatus | null>(null);
  const [cloudSnapshots, setCloudSnapshots] = useState<FirestoreCloudSnapshotItem[]>([]);
  const [cloudNotes, setCloudNotes] = useState('');
  const [cloudBusy, setCloudBusy] = useState(false);
  const [cloudError, setCloudError] = useState('');

  const load = async () => {
    setBranches(await apiFetch('/api/branches'));
    if (mode === 'users') {
      const [uList, rList] = await Promise.all([apiFetch('/api/users'), apiFetch('/api/roles')]);
      setUsers(uList);
      setRoles(rList);
    }
    if (mode === 'roles') {
      const rList = await apiFetch('/api/roles');
      setRoles(rList);
      if (!selectedRole && rList.length > 0) setSelectedRole(rList[0]);
    }
    if (mode === 'notifications') setNotifications(await apiFetch('/api/notifications'));
    if (mode === 'settings') setSettings(await apiFetch('/api/settings'));
    if (mode === 'audit_logs') setAuditLogs(await apiFetch('/api/audit-logs'));
    if (mode === 'it_admin') {
      const [lh, bks] = await Promise.all([apiFetch('/api/login-history'), apiFetch('/api/backups')]);
      setLoginHistory(lh);
      setBackups(bks);
    }
    if (mode === 'backup_restore') {
      setBackups(await apiFetch('/api/backups'));
    }
  };

  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [mode]);

  useEffect(() => {
    return subscribeFirebaseAuth((fbUser) => {
      setFirebaseUser(fbUser);
      if (!fbUser) {
        setCloudSummary(null);
        setCloudSnapshots([]);
      }
    });
  }, []);

  const refreshCloudStatus = async () => {
    if (!firebaseUser) return;
    setCloudBusy(true);
    setCloudError('');
    try {
      const data = await loadFirestoreWorkspaceStatus();
      setCloudSummary(data.summary);
      setCloudSnapshots(data.snapshots);
    } catch (err: unknown) {
      setCloudError(formatFirebaseActionError(err));
    } finally {
      setCloudBusy(false);
    }
  };

  useEffect(() => {
    if (firebaseUser && (mode === 'backup_restore' || mode === 'it_admin')) {
      refreshCloudStatus();
    }
  }, [firebaseUser, mode]);

  const handleConnectGoogleCloud = async () => {
    setCloudBusy(true);
    setCloudError('');
    setOkMsg('');
    try {
      await signInWithGoogleForFirebase();
      setOkMsg('Google account connected to Firebase.');
    } catch (err: unknown) {
      setCloudError(formatFirebaseActionError(err));
    } finally {
      setCloudBusy(false);
    }
  };

  const handleDisconnectGoogleCloud = async () => {
    setCloudBusy(true);
    setCloudError('');
    try {
      await signOutFirebase();
      setCloudSummary(null);
      setCloudSnapshots([]);
    } catch (err: unknown) {
      setCloudError(formatFirebaseActionError(err));
    } finally {
      setCloudBusy(false);
    }
  };

  const handleSyncToFirestore = async (e: React.FormEvent) => {
    e.preventDefault();
    setCloudBusy(true);
    setCloudError('');
    setOkMsg('');
    try {
      const payload = await apiFetch<CloudSyncExportPayload>('/api/cloud-sync/export');
      const result = await pushErpSnapshotToFirestore(payload, cloudNotes.trim() || `Synced by ${user.full_name}`);
      setCloudNotes('');
      setOkMsg(`Synced ${result.syncedItems} ERP records to Firestore snapshot ${result.snapshotId}.`);
      const data = await loadFirestoreWorkspaceStatus();
      setCloudSummary(data.summary);
      setCloudSnapshots(data.snapshots);
    } catch (err: unknown) {
      setCloudError(formatFirebaseActionError(err));
    } finally {
      setCloudBusy(false);
    }
  };

  const createBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/branches', { method: 'POST', body: JSON.stringify(brForm) });
      setBrForm({ code: '', name: '', address: '', phone: '', managerName: '' });
      setOkMsg('Branch and retail warehouse created.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    if (uForm.password) {
      const check = evaluatePasswordPolicy(uForm.password);
      if (!check.valid) {
        setError(check.error || 'Password does not meet security requirements.');
        return;
      }
    }
    try {
      const created = await apiFetch<any>('/api/users', {
        method: 'POST',
        body: JSON.stringify({
          username: uForm.username.trim() || undefined,
          fullName: uForm.fullName.trim(),
          password: uForm.password || undefined,
          roleId: Number(uForm.roleId),
          branchId: Number(uForm.branchId || 1),
          autoGenerate: uForm.autoGenerate || !uForm.password,
        }),
      });
      setUForm({ username: '', fullName: '', password: '', roleId: '3', branchId: '1', autoGenerate: true });
      if (created.generatedPassword) {
        setCredModalTitle(`New User Account Generated · ${created.full_name}`);
        setGeneratedCreds([{
          id: created.id,
          username: created.username,
          full_name: created.full_name,
          role_name: created.role_name,
          branch_name: created.branch_name,
          password: created.generatedPassword,
          isNewAccount: true,
        }]);
      }
      setOkMsg(`User account "${created.username}" created.`);
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const toggleUserActive = async (u: any) => {
    await apiFetch(`/api/users/${u.id}`, { method: 'PUT', body: JSON.stringify({ isActive: u.is_active ? 0 : 1 }) });
    await load();
  };

  const generateSingleCredentials = async (u: any) => {
    setError(''); setOkMsg(''); setCredBusy(true);
    try {
      const res = await apiFetch<any>(`/api/users/${u.id}/generate-credentials`, {
        method: 'POST',
        body: JSON.stringify({ regenerateUsername: false }),
      });
      setCredModalTitle(`System Credentials Generated · ${res.full_name}`);
      setGeneratedCreds([res]);
      setOkMsg(`Generated new password for username "${res.username}".`);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setCredBusy(false);
    }
  };

  const generateAllCredentials = async () => {
    setError(''); setOkMsg(''); setCredBusy(true);
    try {
      const res = await apiFetch<{ createdCount: number; updatedCount: number; credentials: any[] }>('/api/users/generate-all-credentials', {
        method: 'POST',
        body: JSON.stringify({
          includeEmployees: bulkIncludeEmployees,
          includePrivileged: bulkIncludePrivileged,
          regenerateUsernames: bulkRegenUsernames,
        }),
      });
      setCredModalTitle(`Generated Credentials for ${res.credentials.length} Users (${res.createdCount} New Staff + ${res.updatedCount} Updated)`);
      setGeneratedCreds(res.credentials);
      setOkMsg(`Provisioned ${res.createdCount} new user accounts and generated passwords for ${res.updatedCount} existing accounts.`);
      await load();
    } catch (e: any) {
      setError(e.message);
    } finally {
      setCredBusy(false);
    }
  };

  const createRole = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/roles', { method: 'POST', body: JSON.stringify({ ...roleForm, modules: ['dashboard', 'pos'] }) });
    setRoleForm({ name: '', description: '' });
    await load();
  };

  const toggleRolePermission = async (modId: string, field: 'can_view' | 'can_create' | 'can_edit' | 'can_approve') => {
    if (!selectedRole) return;
    const existing = selectedRole.permissions || [];
    const idx = existing.findIndex((p: any) => p.module === modId);
    const updated = [...existing];
    if (idx >= 0) {
      updated[idx] = { ...updated[idx], [field]: updated[idx][field] ? 0 : 1 };
    } else {
      updated.push({ module: modId, can_view: 1, can_create: 0, can_edit: 0, can_approve: 0, can_delete: 0, can_export: 0, [field]: 1 });
    }
    setSelectedRole({ ...selectedRole, permissions: updated });
    await apiFetch(`/api/roles/${selectedRole.id}/permissions`, { method: 'PUT', body: JSON.stringify({ permissions: updated }) });
    setOkMsg(`Updated ${selectedRole.name} permission for ${modId}.`);
  };

  const saveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/settings', { method: 'PUT', body: JSON.stringify(settings) });
    setOkMsg('System settings saved.');
  };

  const createBackup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setOkMsg('');
    try {
      await apiFetch('/api/backups/create', { method: 'POST', body: JSON.stringify({ notes: backupNotes }) });
      setBackupNotes('');
      setOkMsg('Database backup snapshot created.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const downloadDirectAdminZip = async () => {
    setError('');
    try {
      await downloadProtectedFile('/api/directadmin/package', 'fikir-bakery-erp-directadmin.zip');
      setOkMsg('Downloaded complete DirectAdmin PHP 8.1+ & MySQL deployment ZIP package.');
    } catch (e: any) { setError(e.message); }
  };

  const sharedAppUrl = 'https://ais-pre-z2bedx6ghaob5k3w75xtqr-955361579419.europe-west2.run.app';
  const erpBaseUrl =
    typeof window !== 'undefined' && !window.location.hostname.startsWith('ais-dev-')
      ? window.location.origin
      : sharedAppUrl;
  const wordpressIframeSnippet = `<iframe src="${erpBaseUrl}/login?embed=1" title="FIKIR Bakery Staff Login" style="width:100%;min-height:640px;border:0;border-radius:12px;" allow="popup"></iframe>`;
  const wordpressHtmlSnippet = `<!-- WordPress Custom HTML Block for fikitbakery.com (Username & Password Login Only) -->
<div id="fikir-wp-login" style="max-width:440px;margin:24px auto;padding:28px;background:#fff;border:1px solid #e8e2d9;border-radius:12px;font-family:system-ui,sans-serif;color:#1f1713;box-shadow:0 4px 20px rgba(28,20,16,.06);">
  <div style="font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#b47b2b;margin-bottom:4px;">FIKIR Bakery &amp; Pastry</div>
  <h2 style="margin:0 0 6px;font-size:20px;color:#4a2c1d;">Staff ERP Login</h2>
  <p style="margin:0 0 18px;font-size:13px;color:#6b5e53;">Sign in with your system-generated username and password to launch the ERP workspace.</p>
  <div id="fikir-login-err" style="display:none;margin-bottom:12px;padding:10px;border-radius:8px;background:#fef2f2;color:#b91c1c;font-size:12px;"></div>
  <form id="fikir-user-form" style="display:grid;gap:12px;">
    <input id="fikir-username" type="text" required autocomplete="username" placeholder="Username (e.g. abebe.bikila)" style="padding:10px 12px;border:1px solid #e8e2d9;border-radius:8px;font-size:14px;width:100%;box-sizing:border-box;" />
    <input id="fikir-pass" type="password" required autocomplete="current-password" placeholder="Password" style="padding:10px 12px;border:1px solid #e8e2d9;border-radius:8px;font-size:14px;width:100%;box-sizing:border-box;" />
    <button type="submit" style="padding:11px;border:0;border-radius:8px;background:#4a2c1d;color:#fff;font-weight:600;cursor:pointer;">Sign In to FIKIR ERP</button>
  </form>
  <div style="margin-top:14px;text-align:center;font-size:12px;color:#6b5e53;">
    Or <a href="${erpBaseUrl}/login" target="_blank" rel="noopener noreferrer" style="color:#b47b2b;font-weight:600;">open direct ERP login window</a>
  </div>
</div>
<script>
  (function () {
    var ERP_URL = '${erpBaseUrl}';
    var errBox = document.getElementById('fikir-login-err');
    var showErr = function (m) { errBox.textContent = m; errBox.style.display = 'block'; };
    document.getElementById('fikir-user-form').addEventListener('submit', async function (e) {
      e.preventDefault(); errBox.style.display = 'none';
      var username = document.getElementById('fikir-username').value.trim();
      var password = document.getElementById('fikir-pass').value;
      try {
        var r = await fetch(ERP_URL + '/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: username, password: password, issueHandoff: true })
        });
        var ct = r.headers.get('content-type') || '';
        if (!ct.includes('application/json')) { window.location.href = ERP_URL + '/login'; return; }
        var d = await r.json();
        if (!r.ok) throw new Error(d.error || 'Sign in failed');
        window.location.href = ERP_URL + '/?handoff=' + encodeURIComponent(d.handoffCode);
      } catch (err) {
        if (err && err.name === 'TypeError') { window.location.href = ERP_URL + '/login'; return; }
        showErr(err.message);
      }
    });
  })();
</script>`;

  const copySnippet = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setOkMsg(`${label} copied to clipboard.`);
    } catch {
      setError('Clipboard permission denied. Please select and copy manually.');
    }
  };

  const allModuleIds = NAV_GROUPS.flatMap((g) => g.items);

  return (
    <div className="space-y-4">
      {error && <div className="p-3 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5]">{error}</div>}
      {okMsg && <div className="p-3 bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] rounded-lg text-xs text-[#15803D] dark:text-[#86EFAC]">{okMsg}</div>}

      {mode === 'branches' && (
        <div className="space-y-4">
          <form onSubmit={createBranch} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Branch Code')}</label>
              <input required placeholder="e.g. BR-PIAS" value={brForm.code} onChange={(e) => setBrForm({ ...brForm, code: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Branch Name')}</label>
              <input required placeholder="e.g. Gambella Main Branch" value={brForm.name} onChange={(e) => setBrForm({ ...brForm, name: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Address')}</label>
              <input required placeholder="City / street" value={brForm.address} onChange={(e) => setBrForm({ ...brForm, address: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Manager')}</label>
              <input placeholder="Manager name" value={brForm.managerName} onChange={(e) => setBrForm({ ...brForm, managerName: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <button type="submit" className="px-3 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg flex items-center justify-center gap-1">
              <Plus className="w-3.5 h-3.5" /> {t('Add Branch')}
            </button>
          </form>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {branches.map((b) => (
              <div key={b.id} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-2">
                <div className="text-xs text-[#B47B2B] dark:text-[#E5B966] font-mono-num">{b.code} {b.is_main ? '· Main Flagship' : ''}</div>
                <div className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{b.name}</div>
                <div className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{b.address}</div>
                <div className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">Manager: {b.manager_name} · {b.phone}</div>
                <div className="pt-3 border-t border-[#F1ECE4] dark:border-[#2A201A] flex justify-between text-xs">
                  <span>{t('Staff')}: <strong className="font-mono-num">{b.staff_count}</strong></span>
                  <span>Sales: <strong className="font-mono-num text-[#4A2C1D] dark:text-[#E5B966]">{formatETB(b.total_sales)}</strong></span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {mode === 'users' && (
        <div className="space-y-4">
          {/* System Username & Password Generator Banner */}
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-xl bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] text-[#B47B2B]">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                    {t('System Username & Password Generator')}
                  </h2>
                  <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">
                    {t('Email sign-in is disabled. Generate unique system usernames and random passwords for every user and employee, then download or copy their login sheet.')}
                  </p>
                  <p className="text-[11px] text-[#4A2C1D] dark:text-[#E5B966] mt-1 font-medium">
                    {t('Password Policy: Min 8 characters · Uppercase (A-Z) · Lowercase (a-z) · Number (0-9) · Special (!@#$%&*-_?)')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={credBusy}
                onClick={generateAllCredentials}
                className="px-4 py-2.5 text-xs font-semibold bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-2 disabled:opacity-60"
              >
                <UserCheck className="w-4 h-4" />
                {credBusy ? t('Generating Credentials...') : t('Generate Username & Password for All Users')}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-4 pt-2 border-t border-[#F1ECE4] dark:border-[#2A201A] text-xs text-[#4A3E35] dark:text-[#D6CEC3]">
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bulkIncludeEmployees}
                  onChange={(e) => setBulkIncludeEmployees(e.target.checked)}
                  className="accent-[#4A2C1D]"
                />
                <span>{t('Also create login accounts for all active employees without a user login')}</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bulkRegenUsernames}
                  onChange={(e) => setBulkRegenUsernames(e.target.checked)}
                  className="accent-[#4A2C1D]"
                />
                <span>{t('Standardize staff usernames (first.last)')}</span>
              </label>
              <label className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={bulkIncludePrivileged}
                  onChange={(e) => setBulkIncludePrivileged(e.target.checked)}
                  className="accent-[#4A2C1D]"
                />
                <span>{t('Also reset Owner & Developer passwords')}</span>
              </label>
            </div>
          </div>

          {/* Create Single User Form (Auto Username & Password Optional) */}
          <form onSubmit={createUser} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
            <div>
              <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Full Name')} *</label>
              <input required placeholder="e.g. Abebe Bikila" value={uForm.fullName} onChange={(e) => setUForm({ ...uForm, fullName: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div>
              <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Username')} (auto if blank)</label>
              <input placeholder="Auto-generated" value={uForm.username} onChange={(e) => setUForm({ ...uForm, username: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
            </div>
            <div>
              <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Password')} (auto if blank)</label>
              <input type="text" placeholder="Auto-generated" value={uForm.password} onChange={(e) => setUForm({ ...uForm, password: e.target.value, autoGenerate: !e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
            </div>
            <div>
              <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Role')}</label>
              <select value={uForm.roleId} onChange={(e) => setUForm({ ...uForm, roleId: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                {roles.map((r) => <option key={r.id} value={r.id}>{t(r.name)}</option>)}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Branch')}</label>
              <select value={uForm.branchId} onChange={(e) => setUForm({ ...uForm, branchId: e.target.value })} className="w-full px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <button type="submit" className="px-3 py-2 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">{t('Create User')}</button>
          </form>

          {/* Users Directory Table */}
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] bg-[#FAF8F5] dark:bg-[#241C17] flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                {t('System Users')} ({users.length})
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowPasswords((v) => !v)}
                  className="px-2.5 py-1.5 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5"
                >
                  {showPasswords ? <EyeOff className="w-3.5 h-3.5 text-[#B47B2B]" /> : <Eye className="w-3.5 h-3.5 text-[#B47B2B]" />}
                  <span>{showPasswords ? t('Hide Passwords') : t('Show Passwords')}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToCSV(
                      `fikir-all-user-credentials-${new Date().toISOString().slice(0, 10)}.csv`,
                      users.map((u) => ({
                        FullName: u.full_name,
                        Username: u.username,
                        Password: u.visible_password || '',
                        PasswordStatus: u.is_temp_password ? 'Temporary' : 'User Changed',
                        Role: u.role_name,
                        Branch: u.branch_name,
                        Department: u.department_name || '',
                        AccountStatus: u.is_active ? 'Active' : 'Suspended',
                      }))
                    )
                  }
                  className="px-2.5 py-1.5 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> {t('Export All Credentials CSV')}
                </button>
                <div className="relative w-60">
                  <Search className="w-3.5 h-3.5 text-[#6B5E53] dark:text-[#B5A89B] absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    placeholder="Filter username, name, role..."
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  />
                </div>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
                  <tr>
                    <th className="text-left px-4 py-3">{t('Username')}</th>
                    <th className="text-left px-4 py-3">{t('Password')}</th>
                    <th className="text-left px-4 py-3">{t('Full Name')}</th>
                    <th className="text-left px-4 py-3">{t('Role')}</th>
                    <th className="text-left px-4 py-3">{t('Branch')}</th>
                    <th className="text-left px-4 py-3">{t('Status')}</th>
                    <th className="text-right px-4 py-3">{t('Actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {users
                    .filter((u) => {
                      const q = userSearch.trim().toLowerCase();
                      if (!q) return true;
                      return `${u.username} ${u.full_name} ${u.role_name} ${u.branch_name}`.toLowerCase().includes(q);
                    })
                    .map((u) => (
                      <tr key={u.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                        <td className="px-4 py-2.5">
                          <div className="inline-flex items-center gap-1.5">
                            <span className="font-mono-num font-semibold text-[#4A2C1D] dark:text-[#E5B966] select-all">{u.username}</span>
                            <button
                              type="button"
                              onClick={() => copySnippet(u.username, `Username ${u.username}`)}
                              className="p-1 text-[#6B5E53] hover:text-[#4A2C1D] dark:text-[#B5A89B] dark:hover:text-[#E5B966]"
                              title="Copy username"
                            >
                              <Copy className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {u.visible_password ? (
                              <>
                                <span className="font-mono-num font-semibold text-[#1F1713] dark:text-[#F5EFE6] select-all">
                                  {showPasswords ? u.visible_password : '••••••••••'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => copySnippet(u.visible_password, `Password for ${u.username}`)}
                                  className="p-1 text-[#6B5E53] hover:text-[#15803D] dark:text-[#B5A89B] dark:hover:text-[#4ADE80]"
                                  title="Copy password"
                                >
                                  <Copy className="w-3 h-3" />
                                </button>
                              </>
                            ) : (
                              <span className="text-[#6B5E53] dark:text-[#B5A89B] italic">Click Generate</span>
                            )}
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-medium rounded border ${
                                u.is_temp_password
                                  ? 'bg-[#FFFBEB] dark:bg-[#2A2110] text-[#B45309] dark:text-[#FBBF24] border-[#FDE68A] dark:border-[#78350F]'
                                  : 'bg-[#F0FDF4] dark:bg-[#112618] text-[#15803D] dark:text-[#86EFAC] border-[#BBF7D0] dark:border-[#166534]'
                              }`}
                            >
                              {u.is_temp_password ? t('Temporary') : t('Changed')}
                            </span>
                          </div>
                        </td>
                        <td className="px-4 py-2.5">
                          <div className="font-medium text-[#1F1713] dark:text-[#F5EFE6]">{u.full_name}</div>
                          {u.department_name && (
                            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{u.department_name}</div>
                          )}
                        </td>
                        <td className="px-4 py-2.5">{t(u.role_name)}</td>
                        <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{u.branch_name}</td>
                        <td className="px-4 py-2.5 font-medium">
                          <span className={u.is_active ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#B91C1C] dark:text-[#F87171]'}>
                            {u.is_active ? t('Active') : t('Suspended')}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={credBusy}
                              onClick={() => generateSingleCredentials(u)}
                              className="px-2.5 py-1 text-[11px] bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] rounded inline-flex items-center gap-1"
                              title="Generate new temporary password for this user"
                            >
                              <KeyRound className="w-3 h-3" /> {t('Generate Password')}
                            </button>
                            {u.username !== 'owner' && u.username !== 'developer' && (
                              <button onClick={() => toggleUserActive(u)} className="px-2.5 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] rounded">
                                {u.is_active ? t('Suspend') : t('Activate')}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* One-Time Generated Credentials Sheet Modal */}
          {generatedCreds && (
            <div className="fixed inset-0 bg-black/55 z-50 flex items-center justify-center p-4 overflow-y-auto">
              <div className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden my-4">
                <div className="px-5 py-4 border-b border-[#E8E2D9] dark:border-[#332720] bg-[#FAF8F5] dark:bg-[#241C17] flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{credModalTitle}</h3>
                    <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">
                      Share each staff member&apos;s username and temporary password. Authorized User Management viewers can also inspect or export current passwords anytime in the table below.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const text = generatedCreds
                          .map((c) => `${c.full_name} | Username: ${c.username} | Password: ${c.password} | ${c.role_name} (${c.branch_name})`)
                          .join('\n');
                        copySnippet(text, 'Credential list');
                      }}
                      className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Copy className="w-3.5 h-3.5" /> {t('Copy All')}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        exportRowsToCSV(
                          `fikir-user-credentials-${new Date().toISOString().slice(0, 10)}.csv`,
                          generatedCreds.map((c) => ({
                            FullName: c.full_name,
                            Username: c.username,
                            Password: c.password,
                            Role: c.role_name,
                            Branch: c.branch_name,
                            AccountType: c.isNewAccount ? 'New Account' : 'Password Reset',
                          }))
                        )
                      }
                      className="px-3 py-1.5 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" /> {t('Download Credentials CSV')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setGeneratedCreds(null)}
                      className="p-1.5 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                      aria-label="Close"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="overflow-y-auto flex-1">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F4EFE8] dark:bg-[#241C17] sticky top-0 border-b border-[#E8E2D9] dark:border-[#332720]">
                      <tr>
                        <th className="text-left px-4 py-2.5">{t('Full Name')}</th>
                        <th className="text-left px-4 py-2.5">{t('Username')}</th>
                        <th className="text-left px-4 py-2.5">{t('Password')}</th>
                        <th className="text-left px-4 py-2.5">{t('Role')} / {t('Branch')}</th>
                        <th className="text-right px-4 py-2.5">{t('Copy')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                      {generatedCreds.map((c) => (
                        <tr key={`${c.id}-${c.username}`} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                          <td className="px-4 py-2 font-medium">
                            {c.full_name}
                            {c.isNewAccount && (
                              <span className="ml-2 px-1.5 py-0.5 text-[10px] rounded bg-[#F0FDF4] dark:bg-[#112618] text-[#15803D] dark:text-[#86EFAC] border border-[#BBF7D0] dark:border-[#166534]">
                                New
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2 font-mono-num font-bold text-[#4A2C1D] dark:text-[#E5B966]">{c.username}</td>
                          <td className="px-4 py-2 font-mono-num font-bold text-[#15803D] dark:text-[#4ADE80] select-all">{c.password}</td>
                          <td className="px-4 py-2 text-[#6B5E53] dark:text-[#B5A89B]">{c.role_name} · {c.branch_name}</td>
                          <td className="px-4 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => copySnippet(`Username: ${c.username}\nPassword: ${c.password}`, c.username)}
                              className="px-2 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded inline-flex items-center gap-1"
                            >
                              <Copy className="w-3 h-3" /> {t('Copy')}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'roles' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 space-y-4">
            <form onSubmit={createRole} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-2.5">
              <div className="text-xs font-semibold">{t('Create Custom Role')}</div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Role Name')}</label>
                <input required placeholder="e.g. Shift Supervisor" value={roleForm.name} onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Description')}</label>
                <input placeholder="What this role can access" value={roleForm.description} onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              </div>
              <button type="submit" className="w-full py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">{t('Add Role')}</button>
            </form>
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
              {roles.map((r) => (
                <button
                  key={r.id}
                  onClick={() => setSelectedRole(r)}
                  className={`w-full text-left px-4 py-3 text-xs transition-colors ${
                    selectedRole?.id === r.id
                      ? 'bg-[#FAF8F5] dark:bg-[#241C17] font-semibold text-[#4A2C1D] dark:text-[#E5B966]'
                      : 'hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]'
                  }`}
                >
                  <div>{t(r.name)}</div>
                  <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] font-normal mt-0.5">{r.description}</div>
                </button>
              ))}
            </div>
          </div>

          <div className="lg:col-span-8 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720] flex items-center justify-between">
              <span className="text-sm font-semibold">{t('Permission Matrix')} · {selectedRole ? t(selectedRole.name) : ''}</span>
              {selectedRole?.slug === 'it_admin' && (
                <span className="text-[11px] text-[#B45309] dark:text-[#FBBF24] flex items-center gap-1">
                  <ShieldAlert className="w-3.5 h-3.5" /> Financial &amp; payroll approvals locked by policy
                </span>
              )}
            </div>
            <div className="max-h-[540px] overflow-y-auto">
              <table className="w-full text-xs">
                <thead className="bg-[#F4EFE8] dark:bg-[#241C17] sticky top-0">
                  <tr>
                    <th className="text-left px-4 py-2.5">{t('Module')}</th>
                    <th className="text-center px-3 py-2.5">{t('View')}</th>
                    <th className="text-center px-3 py-2.5">{t('Create')}</th>
                    <th className="text-center px-3 py-2.5">{t('Edit')}</th>
                    <th className="text-center px-3 py-2.5">{t('Approve')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                  {allModuleIds.map((m) => {
                    const p = (selectedRole?.permissions || []).find((x: any) => x.module === m.id) || {};
                    return (
                      <tr key={m.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                        <td className="px-4 py-2 font-medium">{t(m.label)}</td>
                        {(['can_view', 'can_create', 'can_edit', 'can_approve'] as const).map((col) => (
                          <td key={col} className="px-3 py-2 text-center">
                            <input
                              type="checkbox"
                              checked={Boolean(p[col])}
                              onChange={() => toggleRolePermission(m.id, col)}
                              className="accent-[#4A2C1D]"
                            />
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {mode === 'notifications' && (
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between border-b border-[#E8E2D9] dark:border-[#332720] pb-3">
            <h2 className="text-base font-semibold">{t('System Alerts & Operational Notifications')}</h2>
            <button
              onClick={async () => {
                await apiFetch('/api/notifications/read-all', { method: 'POST' });
                await load();
                onNotificationsChanged?.();
              }}
              className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
            >
              {t('Mark All Read')}
            </button>
          </div>
          <div className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A] text-xs">
            {notifications.map((n) => (
              <div key={n.id} className={`py-3 flex items-start justify-between gap-4 ${n.is_read ? 'opacity-65' : ''}`}>
                <div>
                  <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                    {n.severity} · {n.title} ({n.module})
                    {n.created_at && <span className="ml-2 font-normal text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{n.created_at}</span>}
                  </div>
                  <div className="text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">{n.message}</div>
                </div>
                {!n.is_read && (
                  <button
                    onClick={async () => {
                      await apiFetch(`/api/notifications/${n.id}/read`, { method: 'POST' });
                      await load();
                      onNotificationsChanged?.();
                    }}
                    className="px-2.5 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] rounded inline-flex items-center gap-1"
                  >
                    <Check className="w-3 h-3" /> Read
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {mode === 'settings' && (
        <form onSubmit={saveSettings} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-6 max-w-2xl space-y-4">
          <h2 className="text-base font-semibold">{t('Bakery Shop Info & Tax Configuration')}</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Bakery / Company Name')}</label>
              <input value={settings.company_name || ''} onChange={(e) => setSettings({ ...settings, company_name: e.target.value })} className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div>
              <label className="block text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Ethiopian TIN Number')}</label>
              <input value={settings.company_tin || ''} onChange={(e) => setSettings({ ...settings, company_tin: e.target.value })} className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
            </div>
            <div>
              <label className="block text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Shop Telephone')}</label>
              <input value={settings.company_phone || ''} onChange={(e) => setSettings({ ...settings, company_phone: e.target.value })} className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
            </div>
            <div>
              <label className="block text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Shop Email')}</label>
              <input type="email" value={settings.company_email || ''} onChange={(e) => setSettings({ ...settings, company_email: e.target.value })} className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div className="sm:col-span-2">
              <label className="block text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Shop Address & Branches (PDF Header)')}</label>
              <input value={settings.company_address || ''} onChange={(e) => setSettings({ ...settings, company_address: e.target.value })} className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div>
              <label className="block text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Default Currency')}</label>
              <input value={settings.currency || 'ETB'} onChange={(e) => setSettings({ ...settings, currency: e.target.value })} className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            </div>
            <div>
              <label className="block text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Standard VAT Rate (%)')}</label>
              <input type="number" value={settings.vat_rate || '15'} onChange={(e) => setSettings({ ...settings, vat_rate: e.target.value })} className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num" />
            </div>
            <div>
              <label className="block text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Inventory Costing Method')}</label>
              <select value={settings.costing_method || 'FIFO'} onChange={(e) => setSettings({ ...settings, costing_method: e.target.value })} className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                <option value="FIFO">FIFO (First-In, First-Out)</option>
                <option value="WEIGHTED_AVG">Weighted Average</option>
              </select>
            </div>
          </div>
          <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">{t('Save Configuration')}</button>
        </form>
      )}

      {(mode === 'backup_restore' || mode === 'it_admin') && (
        <div className="space-y-5">
          {/* DirectAdmin Deployment Card */}
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('DirectAdmin PHP 8.1+ & MySQL Deployment Package')}</h2>
              <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">
                Includes complete MVC PHP source code, MySQL install.sql schema, .htaccess, config template, web installer, and all 4 manuals ready for public_html.
              </p>
            </div>
            <button
              onClick={downloadDirectAdminZip}
              className="px-4 py-2.5 text-xs font-semibold bg-[#B47B2B] hover:bg-[#9C6820] text-white rounded-lg flex items-center gap-2"
            >
              <Download className="w-4 h-4" /> {t('Download DirectAdmin ZIP')}
            </button>
          </div>

          {/* Firebase Cloud Sync (Firestore Backup) */}
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720]">
                  <Cloud className="w-5 h-5 text-[#B47B2B]" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Firebase Cloud Sync (Firestore)')}</h2>
                  <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">
                    {t('Back up catalog SKUs, standing expenses, branch counts, and valuation summaries to Firestore')} · <span className="font-mono-num">khaki-collector-5r8gb</span>
                  </p>
                </div>
              </div>

              {!firebaseUser ? (
                <button
                  type="button"
                  disabled={cloudBusy}
                  onClick={handleConnectGoogleCloud}
                  className="px-4 py-2 text-xs font-semibold bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-2 disabled:opacity-60"
                >
                  <Cloud className="w-3.5 h-3.5" />
                  {t('Connect Google Account')}
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2.5 py-1.5 text-xs rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] text-[#1F1713] dark:text-[#F5EFE6]">
                    {firebaseUser.email}
                  </span>
                  <button
                    type="button"
                    disabled={cloudBusy}
                    onClick={refreshCloudStatus}
                    className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5 disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${cloudBusy ? 'animate-spin' : ''}`} />
                    {t('Refresh Cloud Status')}
                  </button>
                  <button
                    type="button"
                    disabled={cloudBusy}
                    onClick={handleDisconnectGoogleCloud}
                    className="px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B91C1C] text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#B91C1C] rounded-lg inline-flex items-center gap-1.5"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    {t('Disconnect')}
                  </button>
                </div>
              )}
            </div>

            {cloudError && (
              <div className="p-3 rounded-lg bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
                {cloudError}
              </div>
            )}

            {firebaseUser && (
              <>
                <form onSubmit={handleSyncToFirestore} className="flex flex-wrap items-center gap-3 pt-1">
                  <input
                    type="text"
                    value={cloudNotes}
                    onChange={(e) => setCloudNotes(e.target.value)}
                    placeholder={t('Cloud sync note (e.g. End-of-day Gambella backup)')}
                    className="flex-1 min-w-[220px] px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  />
                  <button
                    type="submit"
                    disabled={cloudBusy}
                    className="px-4 py-2 text-xs font-semibold bg-[#B47B2B] hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-2 disabled:opacity-60"
                  >
                    <Cloud className="w-3.5 h-3.5" />
                    {cloudBusy ? t('Syncing...') : t('Sync ERP Data to Firestore')}
                  </button>
                </form>

                {cloudSummary && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                    <div className="p-3 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720]">
                      <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Branches / Products')}</div>
                      <div className="text-sm font-semibold font-mono-num mt-0.5">{cloudSummary.branchCount} / {cloudSummary.productCount}</div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720]">
                      <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Active Staff')}</div>
                      <div className="text-sm font-semibold font-mono-num mt-0.5">{cloudSummary.employeeCount}</div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720]">
                      <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Cloud Inventory Valuation')}</div>
                      <div className="text-sm font-semibold font-mono-num mt-0.5">{formatETB(cloudSummary.totalInventoryValue)}</div>
                    </div>
                    <div className="p-3 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720]">
                      <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t('Last Cloud Sync')}</div>
                      <div className="text-xs font-mono-num mt-1 truncate">{cloudSummary.syncedAtIso ? cloudSummary.syncedAtIso.slice(0, 16).replace('T', ' ') : '—'}</div>
                    </div>
                  </div>
                )}

                {cloudSnapshots.length > 0 && (
                  <div className="border border-[#E8E2D9] dark:border-[#332720] rounded-lg overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
                        <tr>
                          <th className="text-left px-3 py-2">{t('Firestore Snapshot')}</th>
                          <th className="text-left px-3 py-2">{t('Notes')}</th>
                          <th className="text-right px-3 py-2">{t('SKUs / Staff')}</th>
                          <th className="text-right px-3 py-2">{t('Inventory Value')}</th>
                          <th className="text-left px-3 py-2">{t('Synced By')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                        {cloudSnapshots.map((s) => (
                          <tr key={s.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                            <td className="px-3 py-2 font-mono-num font-semibold">{s.snapshotName}</td>
                            <td className="px-3 py-2 text-[#6B5E53] dark:text-[#B5A89B]">{s.notes || '—'}</td>
                            <td className="px-3 py-2 text-right font-mono-num">{s.productCount} / {s.employeeCount}</td>
                            <td className="px-3 py-2 text-right font-mono-num">{formatETB(Number(s.totalInventoryValue || 0))}</td>
                            <td className="px-3 py-2 text-[#6B5E53] dark:text-[#B5A89B]">{s.createdByEmail}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>

          {/* WordPress Login Portal (fikitbakery.com) & Firebase Database Map */}
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="p-2 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720]">
                  <Globe className="w-5 h-5 text-[#B47B2B]" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                    {t('WordPress Login Portal (fikitbakery.com) & Firebase Architecture')}
                  </h2>
                  <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">
                    Host only the login screen on WordPress while keeping all 35 ERP modules secured on your backend &amp; Firebase/Cloud SQL databases.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => copySnippet(wordpressHtmlSnippet, 'WordPress Custom HTML Block')}
                  className="px-3 py-1.5 text-xs font-medium bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" /> {t('Copy WordPress HTML')}
                </button>
                <button
                  type="button"
                  onClick={() => copySnippet(wordpressIframeSnippet, 'WordPress Login Iframe')}
                  className="px-3 py-1.5 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5"
                >
                  <Copy className="w-3.5 h-3.5" /> {t('Copy /login Embed')}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="p-3.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] space-y-1.5">
                <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">Firebase Project &amp; Firestore Collections</div>
                <div className="text-[#6B5E53] dark:text-[#B5A89B] font-mono-num">Project: {firebaseConfig.projectId}</div>
                <div className="text-[#6B5E53] dark:text-[#B5A89B] font-mono-num break-all">DB ID: {firebaseConfig.firestoreDatabaseId}</div>
                <ul className="list-disc pl-4 pt-1 space-y-0.5 text-[#6B5E53] dark:text-[#B5A89B] font-mono-num">
                  <li>/admins/{'{uid}'} — role directory</li>
                  <li>/erpWorkspaces/{'{uid}'} — company &amp; totals</li>
                  <li>/erpWorkspaces/{'{uid}'}/snapshots/{'{id}'}</li>
                  <li>/erpWorkspaces/{'{uid}'}/catalog/{'{itemId}'}</li>
                  <li>/erpWorkspaces/{'{uid}'}/expenses/{'{id}'}</li>
                </ul>
              </div>
              <div className="p-3.5 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] space-y-1.5">
                <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">Domain Setup for fikitbakery.com &amp; Vercel</div>
                <ol className="list-decimal pl-4 space-y-1 text-[#6B5E53] dark:text-[#B5A89B]">
                  <li>In Firebase Console → Authentication → Settings → <strong>Authorized domains</strong>, add <span className="font-mono-num">fikir-bakeryerp.vercel.app</span>, <span className="font-mono-num">fikitbakery.com</span>, and <span className="font-mono-num">www.fikitbakery.com</span>.</li>
                  <li>Use <strong>Copy WordPress HTML</strong> inside a WordPress <strong>Custom HTML</strong> block on <span className="font-mono-num">fikitbakery.com/login</span> (AI Studio preview URLs block external iframes, whereas the Custom HTML block renders directly on your WordPress page).</li>
                  <li>Signing in redirects to the full ERP workspace without exposing any ERP modules on WordPress.</li>
                </ol>
              </div>
            </div>
          </div>

          <form onSubmit={createBackup} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 flex flex-wrap items-center gap-3">
            <Database className="w-4 h-4 text-[#4A2C1D] dark:text-[#E5B966]" />
            <input
              placeholder="Snapshot note (e.g. Pre-payroll backup)"
              value={backupNotes}
              onChange={(e) => setBackupNotes(e.target.value)}
              className="flex-1 min-w-[220px] px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
            />
            <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">{t('Create Database Snapshot')}</button>
          </form>

          {['owner', 'developer'].includes(user.role_slug) && (
            <div className="bg-[#FFFBEB] dark:bg-[#231B12] border border-[#FDE68A] dark:border-[#78350F] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-[#92400E] dark:text-[#FDE68A]">{t('Clean-Slate Trial Reset (Zero All Operational Numbers & Dates)')}</h3>
                <p className="text-[11px] text-[#78350F] dark:text-[#E5C98E] mt-0.5">
                  {t('Clears all sales, purchases, stock quantities, expenses, payrolls, and journal entries to 0.00 while preserving your 16 user logins, branches, products, recipes, and staff roster.')}
                </p>
              </div>
              {!resetConfirm ? (
                <button
                  type="button"
                  onClick={() => setResetConfirm(true)}
                  className="px-3.5 py-2 text-xs font-semibold bg-[#B91C1C] hover:bg-[#991B1B] text-white rounded-lg shrink-0"
                >
                  {t('Reset Trial to Zero')}
                </button>
              ) : (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={resetBusy}
                    onClick={async () => {
                      setError(''); setOkMsg(''); setResetBusy(true);
                      try {
                        const r = await apiFetch<{ message: string }>('/api/backups/reset-trial', { method: 'POST' });
                        setOkMsg(r.message);
                        setResetConfirm(false);
                        await load();
                      } catch (e: any) {
                        setError(e.message);
                      } finally {
                        setResetBusy(false);
                      }
                    }}
                    className="px-3.5 py-2 text-xs font-semibold bg-[#B91C1C] text-white rounded-lg disabled:opacity-60"
                  >
                    {resetBusy ? t('Resetting...') : t('Confirm Zero Reset')}
                  </button>
                  <button
                    type="button"
                    disabled={resetBusy}
                    onClick={() => setResetConfirm(false)}
                    className="px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] bg-white dark:bg-[#1B1512] rounded-lg"
                  >
                    {t('Cancel')}
                  </button>
                </div>
              )}
            </div>
          )}

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
                <tr>
                  <th className="text-left px-4 py-3">{t('Backup Filename')}</th>
                  <th className="text-left px-4 py-3">{t('Created By / Notes')}</th>
                  <th className="text-right px-4 py-3">{t('Size')}</th>
                  <th className="text-left px-4 py-3">{t('Timestamp')}</th>
                  <th className="text-right px-4 py-3">{t('Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                {backups.map((b) => (
                  <tr key={b.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                    <td className="px-4 py-2.5 font-mono-num font-semibold">{b.filename}</td>
                    <td className="px-4 py-2.5">{b.created_by} · {b.notes}</td>
                    <td className="px-4 py-2.5 text-right font-mono-num">{Math.round(b.size_bytes / 1024)} KB</td>
                    <td className="px-4 py-2.5 font-mono-num">{b.created_at}</td>
                    <td className="px-4 py-2.5 text-right space-x-2">
                      <button
                        onClick={() => downloadProtectedFile(`/api/backups/${b.id}/download`, b.filename)}
                        className="px-2.5 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] rounded"
                      >
                        {t('Download')}
                      </button>
                      <button
                        onClick={async () => {
                          const r = await apiFetch(`/api/backups/${b.id}/restore`, { method: 'POST' });
                          setOkMsg(r.message);
                        }}
                        className="px-2.5 py-1 text-[11px] bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded inline-flex items-center gap-1"
                      >
                        <ArchiveRestore className="w-3 h-3" /> {t('Verify & Restore')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {mode === 'it_admin' && (
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-3">
              <h3 className="text-sm font-semibold">{t('Recent Authentication & Security Login History')}</h3>
              <div className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A] text-xs max-h-64 overflow-y-auto">
                {loginHistory.map((lh) => (
                  <div key={lh.id} className="py-2 flex items-center justify-between">
                    <div>
                      <span className="font-mono-num font-semibold">{lh.username}</span> · {lh.note} ({lh.ip_address})
                    </div>
                    <span className={lh.success ? 'text-[#15803D] dark:text-[#4ADE80] font-medium' : 'text-[#B91C1C] dark:text-[#F87171] font-medium'}>
                      {lh.success ? 'Success' : 'Failed'} · {lh.created_at}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'audit_logs' && (
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
              <tr>
                <th className="text-left px-4 py-3">{t('Timestamp')}</th>
                <th className="text-left px-4 py-3">{t('User')}</th>
                <th className="text-left px-4 py-3">{t('Module')}</th>
                <th className="text-left px-4 py-3">{t('Action')}</th>
                <th className="text-left px-4 py-3">{t('Details')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
              {auditLogs.map((a) => (
                <tr key={a.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                  <td className="px-4 py-2 font-mono-num text-[#6B5E53] dark:text-[#B5A89B]">{a.created_at}</td>
                  <td className="px-4 py-2 font-mono-num font-semibold">{a.username}</td>
                  <td className="px-4 py-2">{a.module}</td>
                  <td className="px-4 py-2 font-medium">{a.action}</td>
                  <td className="px-4 py-2 text-[#6B5E53] dark:text-[#B5A89B]">{a.entity_type} {a.entity_id} {a.details ? `· ${a.details}` : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
