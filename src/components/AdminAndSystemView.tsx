import React, { useEffect, useState } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { Plus, Download, Database, ShieldAlert, Check, ArchiveRestore, Cloud, RefreshCw, LogOut, Pencil } from 'lucide-react';
import { apiFetch, downloadProtectedFile } from '../api.ts';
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
import { formatETB, NAV_GROUPS, type AuthUser } from '../types.ts';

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
  const [uForm, setUForm] = useState({ username: '', fullName: '', email: '', password: '', roleId: '3', branchId: '1' });
  const [roleForm, setRoleForm] = useState({ name: '', description: '' });
  const [selectedRole, setSelectedRole] = useState<any>(null);
  const [backupNotes, setBackupNotes] = useState('');
  const [editingUserId, setEditingUserId] = useState<number | null>(null);
  const [editingEmail, setEditingEmail] = useState('');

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
    try {
      await apiFetch('/api/users', { method: 'POST', body: JSON.stringify(uForm) });
      setUForm({ username: '', fullName: '', email: '', password: '', roleId: '3', branchId: '1' });
      setOkMsg('Staff user account created.');
      await load();
    } catch (e: any) { setError(e.message); }
  };

  const toggleUserActive = async (u: any) => {
    await apiFetch(`/api/users/${u.id}`, { method: 'PUT', body: JSON.stringify({ isActive: u.is_active ? 0 : 1 }) });
    await load();
  };

  const saveUserEmail = async (uId: number) => {
    setError('');
    setOkMsg('');
    try {
      await apiFetch(`/api/users/${uId}`, { method: 'PUT', body: JSON.stringify({ email: editingEmail }) });
      setEditingUserId(null);
      setEditingEmail('');
      setOkMsg('Staff Google email updated.');
      await load();
    } catch (e: any) {
      setError(e.message);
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

  const allModuleIds = NAV_GROUPS.flatMap((g) => g.items);

  return (
    <div className="space-y-4">
      {error && <div className="p-3 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5]">{error}</div>}
      {okMsg && <div className="p-3 bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] rounded-lg text-xs text-[#15803D] dark:text-[#86EFAC]">{okMsg}</div>}

      {mode === 'branches' && (
        <div className="space-y-4">
          <form onSubmit={createBranch} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
            <input required placeholder="Code (BR-PIAS)" value={brForm.code} onChange={(e) => setBrForm({ ...brForm, code: e.target.value })} className="px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            <input required placeholder="Branch Name" value={brForm.name} onChange={(e) => setBrForm({ ...brForm, name: e.target.value })} className="sm:col-span-2 px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            <input required placeholder="Address" value={brForm.address} onChange={(e) => setBrForm({ ...brForm, address: e.target.value })} className="px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            <input placeholder="Manager" value={brForm.managerName} onChange={(e) => setBrForm({ ...brForm, managerName: e.target.value })} className="px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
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
          <form onSubmit={createUser} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 grid grid-cols-1 sm:grid-cols-6 gap-3 items-end">
            <input required placeholder={t('Username')} value={uForm.username} onChange={(e) => setUForm({ ...uForm, username: e.target.value })} className="px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            <input required placeholder={t('Full Name')} value={uForm.fullName} onChange={(e) => setUForm({ ...uForm, fullName: e.target.value })} className="px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            <input required type="email" placeholder="Email" value={uForm.email} onChange={(e) => setUForm({ ...uForm, email: e.target.value })} className="px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            <input required type="password" placeholder={t('Password')} value={uForm.password} onChange={(e) => setUForm({ ...uForm, password: e.target.value })} className="px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
            <select value={uForm.roleId} onChange={(e) => setUForm({ ...uForm, roleId: e.target.value })} className="px-2.5 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
              {roles.map((r) => <option key={r.id} value={r.id}>{t(r.name)}</option>)}
            </select>
            <button type="submit" className="px-3 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">{t('Create User')}</button>
          </form>
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F4EFE8] dark:bg-[#241C17] border-b border-[#E8E2D9] dark:border-[#332720]">
                <tr>
                  <th className="text-left px-4 py-3">{t('Username')}</th>
                  <th className="text-left px-4 py-3">{t('Full Name')}</th>
                  <th className="text-left px-4 py-3">{t('Role')}</th>
                  <th className="text-left px-4 py-3">{t('Branch')}</th>
                  <th className="text-left px-4 py-3">{t('Status')}</th>
                  <th className="text-right px-4 py-3">{t('Action')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                {users.map((u) => (
                  <tr key={u.id} className="hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]">
                    <td className="px-4 py-2.5 font-mono-num font-semibold">{u.username}</td>
                    <td className="px-4 py-2.5">
                      <div>{u.full_name}</div>
                      {editingUserId === u.id ? (
                        <div className="mt-1 flex items-center gap-1.5">
                          <input
                            type="email"
                            value={editingEmail}
                            onChange={(e) => setEditingEmail(e.target.value)}
                            className="px-2 py-1 text-[11px] border border-[#B47B2B] rounded bg-[#FAF8F5] dark:bg-[#241C17]"
                            placeholder="staff@gmail.com"
                          />
                          <button type="button" onClick={() => saveUserEmail(u.id)} className="px-2 py-1 text-[11px] bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded">
                            {t('Save')}
                          </button>
                          <button type="button" onClick={() => setEditingUserId(null)} className="px-2 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] rounded">
                            {t('Cancel')}
                          </button>
                        </div>
                      ) : (
                        <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] flex items-center gap-1.5">
                          <span>{u.email}</span>
                          <button
                            type="button"
                            onClick={() => { setEditingUserId(u.id); setEditingEmail(u.email || ''); }}
                            className="text-[#B47B2B] hover:underline inline-flex items-center gap-0.5"
                            title={t('Edit Google Email')}
                          >
                            <Pencil className="w-3 h-3" />
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-2.5">{t(u.role_name)}</td>
                    <td className="px-4 py-2.5 text-[#6B5E53] dark:text-[#B5A89B]">{u.branch_name}</td>
                    <td className="px-4 py-2.5 font-medium">{u.is_active ? t('Active') : t('Suspended')}</td>
                    <td className="px-4 py-2.5 text-right">
                      {u.username !== 'owner' && u.username !== 'developer' && (
                        <button onClick={() => toggleUserActive(u)} className="px-2.5 py-1 text-[11px] border border-[#E8E2D9] dark:border-[#332720] rounded">
                          {u.is_active ? t('Suspend') : t('Activate')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {mode === 'roles' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-4 space-y-4">
            <form onSubmit={createRole} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-2.5">
              <div className="text-xs font-semibold">{t('Create Custom Role')}</div>
              <input required placeholder="Role Name" value={roleForm.name} onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
              <input placeholder={t('Description')} value={roleForm.description} onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })} className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg" />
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
                  <div className="font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{n.severity} · {n.title} ({n.module})</div>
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
            <div>
              <label className="block text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Demo Quick-Access Switcher')}</label>
              <select value={settings.demo_mode_enabled || '1'} onChange={(e) => setSettings({ ...settings, demo_mode_enabled: e.target.value })} className="w-full px-3 py-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
                <option value="1">Enabled (Evaluation / Demo)</option>
                <option value="0">Disabled (Strict Password Only)</option>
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
