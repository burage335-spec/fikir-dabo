import React, { useEffect, useState } from 'react';
import {
  Bell,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  KeyRound,
  Languages,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  ShoppingBag,
  Sun,
  X,
} from 'lucide-react';
import { apiFetch, downloadProtectedFile, setAuthToken } from './api.ts';
import { signOutFirebase } from './firebaseSync.ts';
import { usePreferences } from './i18n.tsx';
import { evaluatePasswordPolicy } from './passwordPolicy.ts';
import { hasModuleAccess, NAV_GROUPS, type AuthUser, type PageId } from './types.ts';
import { LoginScreen } from './components/LoginScreen.tsx';
import { ClientPortalView } from './components/ClientPortalView.tsx';
import { CreditOrdersView } from './components/CreditOrdersView.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { PosWorkspace } from './components/PosWorkspace.tsx';
import { SalesAndCustomersView } from './components/SalesAndCustomersView.tsx';
import { CatalogAndBarcodesView } from './components/CatalogAndBarcodesView.tsx';
import { InventoryAndPurchasingView } from './components/InventoryAndPurchasingView.tsx';
import { ProductionView } from './components/ProductionView.tsx';
import { HrAndPayrollView } from './components/HrAndPayrollView.tsx';
import { AccountingAndReportsView } from './components/AccountingAndReportsView.tsx';
import { AdminAndSystemView } from './components/AdminAndSystemView.tsx';
import { PWAInstallButton } from './components/PWAInstallButton.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';

export default function App() {
  const { lang, toggleLang, theme, toggleTheme, t } = usePreferences();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [activePage, setActivePage] = useState<PageId>('dashboard');
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [globalQuery, setGlobalQuery] = useState('');
  const [mobileQuery, setMobileQuery] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);
  const [nowText, setNowText] = useState('');
  const [showPwModal, setShowPwModal] = useState(false);
  const [pwForm, setPwForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
  const [pwMsg, setPwMsg] = useState('');
  const [pwErr, setPwErr] = useState('');
  const [dismissTempBanner, setDismissTempBanner] = useState(false);
  const [handoffLoading, setHandoffLoading] = useState(false);
  const [handoffError, setHandoffError] = useState('');
  const [downloadingManual, setDownloadingManual] = useState(false);

  const isClientPortal =
    typeof window !== 'undefined' &&
    (window.location.pathname === '/client-portal' ||
      window.location.pathname === '/client-portal/' ||
      new URLSearchParams(window.location.search).get('portal') === 'client');

  const isLoginPortal =
    typeof window !== 'undefined' &&
    (window.location.pathname === '/login' ||
      window.location.pathname === '/login/' ||
      new URLSearchParams(window.location.search).get('portal') === 'login');

  useEffect(() => {
    if (isClientPortal || isLoginPortal || typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    const code = url.searchParams.get('handoff');
    if (!code) return;
    url.searchParams.delete('handoff');
    window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
    setHandoffLoading(true);
    apiFetch<{ token: string; user: AuthUser }>('/api/auth/handoff-exchange', {
      method: 'POST',
      body: JSON.stringify({ code }),
    })
      .then((res) => {
        if (!res || !res.token || !res.user) {
          throw new Error('Portal sign-in response was incomplete.');
        }
        setAuthToken(res.token);
        setUser(res.user);
      })
      .catch((err: any) => {
        setHandoffError(err?.message || 'Portal sign-in link expired. Please sign in again.');
      })
      .finally(() => setHandoffLoading(false));
  }, [isClientPortal, isLoginPortal]);

  const refreshNotifications = async () => {
    try {
      const list = await apiFetch<any[]>('/api/notifications');
      setUnreadCount(list.filter((n) => !n.is_read).length);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const tick = () => {
      setNowText(
        new Date().toLocaleString('en-US', {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      );
    };
    tick();
    const tmr = setInterval(tick, 30000);
    return () => clearInterval(tmr);
  }, []);

  useEffect(() => {
    if (user) {
      setDismissTempBanner(false);
      refreshNotifications();
      // Land Cashier directly on POS if they don't have Dashboard access
      if (!hasModuleAccess(user, 'dashboard')) {
        setActivePage('pos');
      } else {
        setActivePage('dashboard');
      }
      const nTimer = setInterval(() => {
        refreshNotifications();
      }, 30000);
      return () => clearInterval(nTimer);
    }
  }, [user?.id]);

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    await signOutFirebase().catch(() => {});
    setMobileMenuOpen(false);
    setAuthToken(null);
    setUser(null);
  };

  const handleDownloadManual = async () => {
    if (downloadingManual) return;
    setDownloadingManual(true);
    try {
      await downloadProtectedFile('/api/manual/pdf', 'FIKIR-ERP-User-Manual-EN-AM.pdf');
    } catch {
      // ignore download error
    } finally {
      setDownloadingManual(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwErr('');
    setPwMsg('');
    if (!pwForm.currentPassword.trim()) {
      setPwErr(t('Last / current password is required.'));
      return;
    }
    const policy = evaluatePasswordPolicy(pwForm.newPassword);
    if (!policy.valid) {
      setPwErr(t(policy.error || 'Password does not meet complexity requirements.'));
      return;
    }
    if (pwForm.newPassword === pwForm.currentPassword) {
      setPwErr(t('New password must be different from your last password.'));
      return;
    }
    if (pwForm.newPassword !== pwForm.confirmPassword) {
      setPwErr(t('New passwords do not match.'));
      return;
    }
    try {
      const res = await apiFetch<{ ok: boolean; is_temp_password?: boolean; password_changed_at?: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({
          currentPassword: pwForm.currentPassword,
          newPassword: pwForm.newPassword,
        }),
      });
      setUser((prev) =>
        prev
          ? {
              ...prev,
              is_temp_password: false,
              password_changed_at: res.password_changed_at ?? new Date().toISOString(),
            }
          : prev
      );
      setPwMsg(t('Password updated successfully. Owner, General Manager & Developer have been notified.'));
      setPwForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      refreshNotifications();
    } catch (err: any) {
      setPwErr(err.message);
    }
  };

  if (isClientPortal) {
    return (
      <>
        <ClientPortalView />
        <OfflineIndicator />
      </>
    );
  }

  if (handoffLoading) {
    return (
      <div className="min-h-screen bg-[#FAF8F5] dark:bg-[#120E0C] text-[#1F1713] dark:text-[#F5EFE6] flex items-center justify-center p-6">
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl px-8 py-6 text-center space-y-2">
          <div className="font-display text-xl font-bold text-[#4A2C1D] dark:text-[#D9A441]">{t('FIKIR Bakery & Pastry')}</div>
          <div className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('Completing secure portal sign-in...')}</div>
        </div>
        <OfflineIndicator />
      </div>
    );
  }

  if (isLoginPortal || !user) {
    return (
      <>
        <LoginScreen onLogin={setUser} portalOnly={isLoginPortal} externalError={handoffError} />
        <OfflineIndicator />
      </>
    );
  }

  const authorizedGroups = NAV_GROUPS.map((g) => ({
    ...g,
    items: g.items.filter((it) => hasModuleAccess(user, it.id, 'view')),
  })).filter((g) => g.items.length > 0);

  const matchesItemQuery = (label: string, q: string) => {
    const query = q.trim().toLowerCase();
    if (!query) return true;
    return label.toLowerCase().includes(query) || t(label).toLowerCase().includes(query);
  };

  const mobileFilteredGroups = authorizedGroups
    .map((g) => ({
      ...g,
      items: mobileQuery.trim()
        ? g.items.filter((it) => matchesItemQuery(it.label, mobileQuery))
        : g.items,
    }))
    .filter((g) => g.items.length > 0);

  const allAuthorizedItems = authorizedGroups.flatMap((g) => g.items);
  const searchMatches =
    globalQuery.trim().length > 0
      ? allAuthorizedItems.filter((it) => matchesItemQuery(it.label, globalQuery))
      : [];

  const activeRawLabel = allAuthorizedItems.find((i) => i.id === activePage)?.label || 'Workspace';
  const activeLabel = t(activeRawLabel);

  const renderPage = () => {
    switch (activePage) {
      case 'dashboard':
        return <DashboardView onNavigate={setActivePage} userName={user.full_name} />;
      case 'pos':
        return <PosWorkspace user={user} />;
      case 'credit_orders':
        return <CreditOrdersView user={user} />;
      case 'sales':
      case 'customers':
        return <SalesAndCustomersView mode={activePage} user={user} />;
      case 'products':
      case 'categories':
      case 'product_images':
      case 'barcodes':
        return <CatalogAndBarcodesView mode={activePage} user={user} />;
      case 'inventory':
      case 'warehouses':
      case 'stock_receiving':
      case 'stock_issuing':
      case 'stock_transfers':
      case 'stock_adjustments':
      case 'purchasing':
      case 'suppliers':
        return <InventoryAndPurchasingView mode={activePage} user={user} onNavigate={setActivePage} />;
      case 'production':
      case 'recipes':
      case 'production_planning':
        return <ProductionView mode={activePage} user={user} />;
      case 'hr':
      case 'employees':
      case 'attendance':
      case 'leave':
      case 'payroll':
        return <HrAndPayrollView mode={activePage} user={user} />;
      case 'accounting':
      case 'expenses':
      case 'maintenance_expenses':
      case 'insurance_records':
      case 'financial_reports':
      case 'business_reports':
        return <AccountingAndReportsView mode={activePage} user={user} />;
      case 'branches':
      case 'users':
      case 'roles':
      case 'notifications':
      case 'settings':
      case 'it_admin':
      case 'backup_restore':
      case 'audit_logs':
        return <AdminAndSystemView mode={activePage} user={user} onNotificationsChanged={refreshNotifications} />;
      default:
        return <DashboardView onNavigate={setActivePage} userName={user.full_name} />;
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F5] dark:bg-[#120E0C] text-[#1F1713] dark:text-[#F5EFE6] flex transition-colors duration-150">
      {/* Desktop Collapsible Left Sidebar */}
      <aside
        className={`hidden lg:flex flex-col bg-[#1C1410] dark:bg-[#0D0A09] text-[#F5EFE6] border-r border-[#2E211B] dark:border-[#241C17] transition-all duration-200 no-print shrink-0 ${
          sidebarCollapsed ? 'w-[72px]' : 'w-[264px]'
        }`}
      >
        <div className="h-16 px-4 border-b border-[#2E211B] dark:border-[#241C17] flex items-center justify-between">
          {!sidebarCollapsed && (
            <div className="min-w-0">
              <div className="font-display text-lg font-bold tracking-tight text-[#D9A441] truncate">
                {t('FIKIR ERP')}
              </div>
              <div className="text-[11px] text-[#A89B8E] truncate">{t('Bakery & Pastry')}</div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setSidebarCollapsed((s) => !s)}
            className="p-1.5 rounded-lg hover:bg-[#2E211B] text-[#D6CEC3]"
            aria-label="Toggle sidebar"
          >
            {sidebarCollapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
          {authorizedGroups.map((g) => (
            <div key={g.group}>
              {!sidebarCollapsed && (
                <div className="px-2.5 mb-1.5 text-[11px] font-semibold text-[#A89B8E]">{t(g.group)}</div>
              )}
              <div className="space-y-0.5">
                {g.items.map((item) => {
                  const active = activePage === item.id;
                  const labelText = t(item.label);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setActivePage(item.id)}
                      title={labelText}
                      className={`w-full text-left px-2.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap truncate ${
                        active
                          ? 'bg-[#B47B2B] text-white'
                          : 'text-[#E8E2D9] hover:bg-[#2E211B] hover:text-white'
                      }`}
                    >
                      {sidebarCollapsed ? labelText.slice(0, 3) : labelText}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </nav>

        <div className="p-3 border-t border-[#2E211B] dark:border-[#241C17] space-y-1">
          <button
            type="button"
            onClick={() => { setPwErr(''); setPwMsg(''); setShowPwModal(true); }}
            title={t('Change Password')}
            className="w-full px-3 py-2 rounded-lg text-xs font-medium text-[#D6CEC3] hover:bg-[#2E211B] flex items-center justify-center gap-2"
          >
            <KeyRound className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>{t('Change Password')}</span>}
          </button>
          <button
            type="button"
            onClick={handleLogout}
            title={t('Sign Out / Switch Role')}
            className="w-full px-3 py-2 rounded-lg text-xs font-medium text-[#E8E2D9] hover:bg-[#2E211B] flex items-center justify-center gap-2"
          >
            <LogOut className="w-4 h-4 shrink-0" />
            {!sidebarCollapsed && <span>{t('Sign Out')}</span>}
          </button>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-72 bg-[#1C1410] dark:bg-[#0D0A09] text-[#F5EFE6] h-full flex flex-col">
            <div className="p-4 border-b border-[#2E211B] space-y-3 shrink-0">
              <div className="flex items-center justify-between">
                <div>
                  <span className="font-display text-lg font-bold text-[#D9A441]">{t('FIKIR ERP')}</span>
                  <div className="text-[11px] text-[#A89B8E]">{user.full_name} · {t(user.role_name)}</div>
                </div>
                <button type="button" onClick={() => setMobileMenuOpen(false)} aria-label="Close menu"><X className="w-5 h-5" /></button>
              </div>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#A89B8E] absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={mobileQuery}
                  onChange={(e) => setMobileQuery(e.target.value)}
                  placeholder={`${t('Modules')} (${allAuthorizedItems.length})...`}
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#2A1F19] border border-[#3B2C24] rounded-lg text-[#F5EFE6] placeholder-[#A89B8E] focus:outline-none focus:border-[#D9A441]"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {mobileFilteredGroups.map((g) => (
                <div key={g.group} className="space-y-1">
                  <div className="text-[11px] font-semibold text-[#A89B8E] px-2">{t(g.group)}</div>
                  {g.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => { setActivePage(item.id); setMobileMenuOpen(false); }}
                      className={`w-full text-left px-3 py-2 rounded-lg text-xs ${activePage === item.id ? 'bg-[#B47B2B] text-white font-medium' : 'text-[#E8E2D9] hover:bg-[#2E211B]'}`}
                    >
                      {t(item.label)}
                    </button>
                  ))}
                </div>
              ))}
            </div>

            <div className="p-3 border-t border-[#2E211B] space-y-1.5 shrink-0">
              <div className="grid grid-cols-2 gap-1.5 pb-1">
                <button
                  type="button"
                  onClick={toggleLang}
                  className="px-2.5 py-2 rounded-lg text-xs font-medium bg-[#2E211B] text-[#F5EFE6] flex items-center justify-center gap-1.5"
                >
                  <Languages className="w-3.5 h-3.5 text-[#D9A441]" />
                  <span>{lang === 'en' ? 'አማርኛ' : 'English'}</span>
                </button>
                <button
                  type="button"
                  onClick={toggleTheme}
                  className="px-2.5 py-2 rounded-lg text-xs font-medium bg-[#2E211B] text-[#F5EFE6] flex items-center justify-center gap-1.5"
                >
                  {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-[#D9A441]" /> : <Moon className="w-3.5 h-3.5 text-[#D9A441]" />}
                  <span>{theme === 'dark' ? t('Light') : t('Dark')}</span>
                </button>
              </div>
              <PWAInstallButton variant="sidebar" />
              <button
                type="button"
                onClick={handleDownloadManual}
                disabled={downloadingManual}
                className="w-full px-3 py-2 rounded-lg text-xs font-medium text-[#D6CEC3] hover:bg-[#2E211B] flex items-center justify-center gap-2 disabled:opacity-60"
              >
                <BookOpen className="w-4 h-4 text-[#D9A441]" /> {downloadingManual ? t('Downloading Manual...') : t('Manual (PDF)')}
              </button>
              <button
                type="button"
                onClick={() => { setMobileMenuOpen(false); setPwErr(''); setPwMsg(''); setShowPwModal(true); }}
                className="w-full px-3 py-2 rounded-lg text-xs font-medium text-[#D6CEC3] hover:bg-[#2E211B] flex items-center justify-center gap-2"
              >
                <KeyRound className="w-4 h-4" /> {t('Change Password')}
              </button>
              <button
                type="button"
                onClick={handleLogout}
                className="w-full px-3 py-2 rounded-lg text-xs font-medium bg-[#2E211B] text-[#F5EFE6] hover:bg-[#3B2C24] flex items-center justify-center gap-2"
              >
                <LogOut className="w-4 h-4" /> {t('Sign Out / Switch Role')}
              </button>
            </div>
          </div>
          <div className="flex-1 bg-black/50" onClick={() => setMobileMenuOpen(false)} />
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Navigation Bar */}
        <header className="h-16 bg-white dark:bg-[#1B1512] border-b border-[#E8E2D9] dark:border-[#332720] px-4 lg:px-6 flex items-center justify-between gap-3 no-print sticky top-0 z-30 transition-colors">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden px-2.5 py-2 rounded-lg border border-[#E8E2D9] dark:border-[#332720] flex items-center gap-1.5 text-xs font-medium hover:border-[#B47B2B]"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
              <span className="hidden xs:inline">{t('Modules')}</span>
            </button>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6] truncate">{activeLabel}</div>
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] truncate">
                {user.branch_name} · {nowText}
              </div>
            </div>
          </div>

          <div className="hidden md:block relative w-60">
            <Search className="w-3.5 h-3.5 text-[#6B5E53] dark:text-[#B5A89B] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={globalQuery}
              onChange={(e) => setGlobalQuery(e.target.value)}
              placeholder={t('Jump to module...')}
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg focus:outline-none focus:border-[#B47B2B]"
            />
            {searchMatches.length > 0 && (
              <div className="absolute left-0 right-0 mt-1 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg shadow-lg max-h-56 overflow-y-auto z-40">
                {searchMatches.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => { setActivePage(m.id); setGlobalQuery(''); }}
                    className="w-full text-left px-3 py-2 text-xs hover:bg-[#FAF8F5] dark:hover:bg-[#241C17] border-b border-[#F1ECE4] dark:border-[#2A201A] last:border-0"
                  >
                    {t(m.label)}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Amharic / English Language Toggle */}
            <button
              type="button"
              onClick={toggleLang}
              title={lang === 'en' ? 'Switch to Amharic (አማርኛ)' : 'Switch to English'}
              className="px-2.5 py-1.5 text-xs font-medium bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Languages className="w-3.5 h-3.5 text-[#B47B2B]" />
              <span>{lang === 'en' ? 'አማርኛ' : 'EN'}</span>
            </button>

            {/* Bilingual Manual (PDF) Download */}
            <button
              type="button"
              onClick={handleDownloadManual}
              disabled={downloadingManual}
              title={t('Manual (PDF)')}
              className="px-2.5 py-1.5 text-xs font-medium bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-60"
            >
              <BookOpen className="w-3.5 h-3.5 text-[#B47B2B]" />
              <span className="hidden xl:inline">{downloadingManual ? t('Downloading Manual...') : t('Manual (PDF)')}</span>
            </button>

            {/* Install App (PWA) */}
            <PWAInstallButton variant="header" />

            {/* Dark / Light Screen Mode Toggle */}
            <button
              type="button"
              onClick={toggleTheme}
              title={theme === 'dark' ? t('Light Mode') : t('Dark Mode')}
              aria-label={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="p-2 rounded-lg bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#D9A441] shrink-0"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {hasModuleAccess(user, 'pos') && (
              <button
                type="button"
                onClick={() => setActivePage('pos')}
                className="px-3 py-1.5 text-xs font-medium bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg flex items-center gap-1.5 whitespace-nowrap"
              >
                <ShoppingBag className="w-3.5 h-3.5" /> {t('Open POS')}
              </button>
            )}
            {hasModuleAccess(user, 'production', 'create') && (
              <button
                type="button"
                onClick={() => setActivePage('production')}
                className="hidden sm:flex px-3 py-1.5 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg items-center gap-1 whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" /> {t('New Bake')}
              </button>
            )}
            {hasModuleAccess(user, 'notifications') && (
              <button
                type="button"
                onClick={() => setActivePage('notifications')}
                className="relative p-2 rounded-lg border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B]"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4 text-[#4A2C1D] dark:text-[#E5B966]" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 px-1 min-w-[16px] h-4 rounded-full bg-[#B91C1C] text-white text-[10px] font-mono-num flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>
            )}
            <button
              type="button"
              onClick={() => { setPwErr(''); setPwMsg(''); setShowPwModal(true); }}
              className="px-2.5 py-1.5 text-xs font-medium bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              title={t('Change Password')}
            >
              <KeyRound className="w-3.5 h-3.5 text-[#B47B2B]" />
              <span className="hidden sm:inline">{t('Change Password')}</span>
            </button>
            <button
              type="button"
              onClick={() => { setPwErr(''); setPwMsg(''); setShowPwModal(true); }}
              className="hidden md:block text-right pl-2 border-l border-[#E8E2D9] dark:border-[#332720] hover:opacity-80"
              title={t('Change Password')}
            >
              <div className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{user.full_name}</div>
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">{t(user.role_name)}</div>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="p-2 rounded-lg border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B91C1C] text-[#4A2C1D] dark:text-[#E5B966] hover:text-[#B91C1C]"
              title={t('Sign Out / Switch Role')}
              aria-label="Sign Out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Mobile/Tablet Quick Module Strip */}
        <div className="lg:hidden bg-white dark:bg-[#1B1512] border-b border-[#E8E2D9] dark:border-[#332720] px-3 py-2 flex items-center gap-1.5 overflow-x-auto no-print">
          {allAuthorizedItems.slice(0, 12).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActivePage(item.id)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap border ${
                activePage === item.id
                  ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white border-[#4A2C1D] dark:border-[#B47B2B]'
                  : 'bg-[#FAF8F5] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966] border-[#E8E2D9] dark:border-[#332720]'
              }`}
            >
              {t(item.label)}
            </button>
          ))}
          {allAuthorizedItems.length > 12 && (
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="px-2.5 py-1 rounded-lg text-[11px] font-medium whitespace-nowrap bg-[#B47B2B] text-white"
            >
              {allAuthorizedItems.length} {t('Modules')} →
            </button>
          )}
        </div>

        {/* Active Module Viewport */}
        <main className="flex-1 p-4 lg:p-6 max-w-[1440px] w-full mx-auto space-y-4">
          {user.is_temp_password && !dismissTempBanner && (
            <div className="no-print bg-[#FFFBEB] dark:bg-[#2A2110] border border-[#FDE68A] dark:border-[#78350F] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-xs text-[#92400E] dark:text-[#FDE68A]">
                <KeyRound className="w-4 h-4 shrink-0 text-[#B45309] dark:text-[#FBBF24]" />
                <span>
                  {t('You are currently using a temporary password. You can set your own personal password anytime using your last password.')}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => { setPwErr(''); setPwMsg(''); setShowPwModal(true); }}
                  className="px-3 py-1.5 text-xs font-semibold bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg"
                >
                  {t('Change Password Now')}
                </button>
                <button
                  type="button"
                  onClick={() => setDismissTempBanner(true)}
                  className="p-1 text-[#92400E] dark:text-[#FDE68A] hover:opacity-75"
                  aria-label="Dismiss"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
          {renderPage()}
        </main>
      </div>

      {/* Change Password Modal */}
      {showPwModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4 no-print">
          <form onSubmit={handleChangePassword} className="bg-white dark:bg-[#1B1512] rounded-xl border border-[#E8E2D9] dark:border-[#332720] p-6 w-full max-w-sm space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{t('Change Password')} · {user.username}</h3>
              <button type="button" onClick={() => setShowPwModal(false)}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
              {t('Enter your last password to set a new personal password. Owner, General Manager, and Developer will be notified.')}
            </p>
            {pwErr && <div className="p-2.5 bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] rounded-lg text-xs text-[#B91C1C] dark:text-[#FCA5A5]">{pwErr}</div>}
            {pwMsg && <div className="p-2.5 bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] rounded-lg text-xs text-[#15803D] dark:text-[#86EFAC]">{pwMsg}</div>}
            <div>
              <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Last / Current Password')}</label>
              <input
                type="password"
                required
                placeholder={t('Enter your last password')}
                value={pwForm.currentPassword}
                onChange={(e) => setPwForm({ ...pwForm, currentPassword: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#3A2C24] rounded-lg"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('New Password (min 8 characters)')}</label>
              <input
                type="password"
                required
                minLength={8}
                placeholder={t('New Password (min 8 characters)')}
                value={pwForm.newPassword}
                onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#3A2C24] rounded-lg"
              />
              {(() => {
                const st = evaluatePasswordPolicy(pwForm.newPassword);
                const rules = [
                  { ok: st.minLength, label: t('Minimum 8 characters') },
                  { ok: st.hasUppercase, label: t('Uppercase letter (A-Z)') },
                  { ok: st.hasLowercase, label: t('Lowercase letter (a-z)') },
                  { ok: st.hasNumeric, label: t('Numeric digit (0-9)') },
                  { ok: st.hasSpecial, label: t('Special character (!@#$%&*-_?)') },
                ];
                return (
                  <div className="mt-2 grid grid-cols-1 gap-1 text-[11px]">
                    {rules.map((r) => (
                      <div key={r.label} className={r.ok ? 'text-[#15803D] dark:text-[#4ADE80]' : 'text-[#6B5E53] dark:text-[#B5A89B]'}>
                        {r.ok ? '✓' : '○'} {r.label}
                      </div>
                    ))}
                  </div>
                );
              })()}
            </div>
            <div>
              <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">{t('Confirm New Password')}</label>
              <input
                type="password"
                required
                minLength={8}
                placeholder={t('Confirm New Password')}
                value={pwForm.confirmPassword}
                onChange={(e) => setPwForm({ ...pwForm, confirmPassword: e.target.value })}
                className="w-full px-3 py-2 text-xs border border-[#E8E2D9] dark:border-[#3A2C24] rounded-lg"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setShowPwModal(false)} className="px-4 py-2 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg">{t('Close')}</button>
              <button type="submit" className="px-4 py-2 text-xs bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg">{t('Update Password')}</button>
            </div>
          </form>
        </div>
      )}
      <OfflineIndicator />
    </div>
  );
}
