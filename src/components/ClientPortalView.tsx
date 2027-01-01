import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  ClipboardList,
  Eye,
  EyeOff,
  Languages,
  LogOut,
  Minus,
  Moon,
  PackageCheck,
  Plus,
  Printer,
  ShoppingBag,
  Sun,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { usePreferences } from '../i18n.tsx';
import { formatETB } from '../types.ts';
import { downloadDeliveryHandoverPdf } from '../utils/deliveryHandoverPdf.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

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
  pending_order_total?: number;
  total_ordered?: number;
  total_paid?: number;
  total_remaining?: number;
  available_credit?: number;
  portal_username: string | null;
  profile_submitted_at: string | null;
  is_staff_admin?: boolean;
  staff_role?: string;
}

interface CreditClientOption {
  id: number;
  code: string;
  name: string;
  tin_number?: string | null;
  contact_person?: string | null;
  phone?: string | null;
}

interface CatalogProduct {
  id: number;
  code: string;
  name: string;
  unit: string;
  selling_price: number;
  image_url: string | null;
  category_name: string;
}

interface BranchItem {
  id: number;
  code: string;
  name: string;
  address: string;
}

interface CreditOrderLine {
  id: number;
  product_id: number;
  product_name: string;
  unit: string;
  qty: number;
  unit_price: number;
  line_total: number;
}

interface CreditOrderPayment {
  id: number;
  amount: number;
  payment_method: string;
  reference_no: string | null;
  recorded_by_name: string;
  paid_at: string;
}

interface CreditOrder {
  id: number;
  order_no: string;
  delivery_date: string;
  total_amount: number;
  paid_amount: number;
  remaining_amount: number;
  delivery_status: string;
  payment_status: string;
  notes: string | null;
  branch_name: string | null;
  customer_name?: string | null;
  customer_code?: string | null;
  tin_number?: string | null;
  contact_person?: string | null;
  customer_phone?: string | null;
  customer_address?: string | null;
  created_at: string;
  items: CreditOrderLine[];
  payments: CreditOrderPayment[];
}

type PortalTab = 'order' | 'orders' | 'payments' | 'profile';

const CLIENT_STORAGE_KEY = 'fikir_client_portal_token';

export function ClientPortalView() {
  const { lang, setLang, theme, toggleTheme, t } = usePreferences();
  const [clientToken, setClientToken] = useState<string>(() => {
    try {
      return sessionStorage.getItem(CLIENT_STORAGE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [client, setClient] = useState<ClientProfile | null>(null);
  const [booting, setBooting] = useState<boolean>(Boolean(clientToken));

  // Login form state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [authError, setAuthError] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  // Authenticated portal state
  const [tab, setTab] = useState<PortalTab>('order');
  const [products, setProducts] = useState<CatalogProduct[]>([]);
  const [branches, setBranches] = useState<BranchItem[]>([]);
  const [creditClients, setCreditClients] = useState<CreditClientOption[]>([]);
  const [selectedClientId, setSelectedClientId] = useState('');
  const [orders, setOrders] = useState<CreditOrder[]>([]);
  const [cart, setCart] = useState<Record<number, string>>({});
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [deliveryDate, setDeliveryDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [branchId, setBranchId] = useState('');
  const [orderNotes, setOrderNotes] = useState('');
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [orderError, setOrderError] = useState('');
  const [orderSuccess, setOrderSuccess] = useState('');

  // Profile form state
  const [profileForm, setProfileForm] = useState({
    tinNumber: '',
    contactPerson: '',
    phone: '',
    email: '',
    address: '',
  });
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');

  const saveToken = (token: string) => {
    setClientToken(token);
    try {
      if (token) sessionStorage.setItem(CLIENT_STORAGE_KEY, token);
      else sessionStorage.removeItem(CLIENT_STORAGE_KEY);
    } catch {
      // ignore storage failure
    }
  };

  const clientFetch = async <T = any>(path: string, options: RequestInit = {}, overrideToken?: string): Promise<T> => {
    const activeToken = overrideToken ?? clientToken;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...((options.headers as Record<string, string>) || {}),
    };
    if (activeToken) headers.Authorization = `Bearer ${activeToken}`;
    const res = await fetch(path, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 401 && activeToken) {
        saveToken('');
        setClient(null);
      }
      throw new Error(data?.error || `Request failed (${res.status})`);
    }
    return data as T;
  };

  const syncProfileForm = (profile: ClientProfile) => {
    setProfileForm({
      tinNumber: profile.tin_number || '',
      contactPerson: profile.contact_person || '',
      phone: profile.phone || '',
      email: profile.email || '',
      address: profile.address || '',
    });
  };

  const loadPortalData = async (tokenOverride?: string) => {
    const [me, catalog, myOrders] = await Promise.all([
      clientFetch<ClientProfile>('/api/client-portal/me', {}, tokenOverride),
      clientFetch<{ products: CatalogProduct[]; branches: BranchItem[]; creditClients?: CreditClientOption[] }>(
        '/api/client-portal/catalog',
        {},
        tokenOverride
      ),
      clientFetch<CreditOrder[]>('/api/client-portal/orders', {}, tokenOverride),
    ]);
    setClient(me);
    syncProfileForm(me);
    setProducts(Array.isArray(catalog?.products) ? catalog.products : []);
    const branchList = Array.isArray(catalog?.branches) ? catalog.branches : [];
    setBranches(branchList);
    setBranchId((prev) => prev || (branchList[0] ? String(branchList[0].id) : ''));
    const cList = Array.isArray(catalog?.creditClients) ? catalog.creditClients : [];
    setCreditClients(cList);
    if (cList.length > 0) {
      setSelectedClientId((prev) => prev || String(cList[0].id));
    }
    setOrders(Array.isArray(myOrders) ? myOrders : []);
    if (!me.is_staff_admin && (!me.tin_number || !me.contact_person || !me.phone)) {
      setTab('profile');
    }
  };

  useEffect(() => {
    if (!clientToken) {
      setBooting(false);
      return;
    }
    setBooting(true);
    loadPortalData(clientToken)
      .catch(() => {
        saveToken('');
        setClient(null);
      })
      .finally(() => setBooting(false));
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setAuthError('');
    setSigningIn(true);
    try {
      const res = await fetch('/api/client-portal/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: username.trim(), password }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.token || !data?.client) {
        throw new Error(data?.error || 'Invalid client portal username or password.');
      }
      saveToken(data.token);
      setUsername('');
      setPassword('');
      await loadPortalData(data.token);
    } catch (err: any) {
      setAuthError(err?.message || 'Sign in failed.');
    } finally {
      setSigningIn(false);
    }
  };

  const handleLogout = async () => {
    try {
      if (clientToken) {
        await fetch('/api/client-portal/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${clientToken}` },
        });
      }
    } catch {
      // ignore
    }
    saveToken('');
    setClient(null);
    setOrders([]);
    setProducts([]);
    setCreditClients([]);
    setSelectedClientId('');
    setCart({});
    setOrderSuccess('');
    setOrderError('');
    setProfileSuccess('');
    setProfileError('');
  };

  const categories = useMemo(() => {
    const names = Array.from(new Set(products.map((p) => p.category_name).filter(Boolean)));
    return ['All', ...names];
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (selectedCategory !== 'All' && p.category_name !== selectedCategory) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.code.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [products, search, selectedCategory]);

  const selectedItems = useMemo(() => {
    return products
      .map((p) => {
        const qty = Number(cart[p.id] || 0);
        if (!Number.isFinite(qty) || qty <= 0) return null;
        return { product: p, qty, lineTotal: Number((qty * Number(p.selling_price || 0)).toFixed(2)) };
      })
      .filter(Boolean) as Array<{ product: CatalogProduct; qty: number; lineTotal: number }>;
  }, [products, cart]);

  const cartTotal = useMemo(() => selectedItems.reduce((s, item) => s + item.lineTotal, 0), [selectedItems]);
  const cartUnits = useMemo(() => selectedItems.reduce((s, item) => s + item.qty, 0), [selectedItems]);

  const updateCartQty = (productId: number, raw: string) => {
    setCart((prev) => {
      const next = { ...prev };
      if (!raw || Number(raw) <= 0) delete next[productId];
      else next[productId] = raw;
      return next;
    });
  };

  const stepCartQty = (productId: number, delta: number) => {
    const current = Number(cart[productId] || 0);
    const updated = Math.max(0, Number((current + delta).toFixed(2)));
    updateCartQty(productId, updated > 0 ? String(updated) : '');
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setOrderError('');
    setOrderSuccess('');
    if (selectedItems.length === 0) {
      setOrderError('Please select at least one finished good item before submitting.');
      return;
    }
    if (client?.is_staff_admin && !selectedClientId) {
      setOrderError('Please select a B2B credit client before submitting this order.');
      return;
    }
    setSubmittingOrder(true);
    try {
      const created = await clientFetch<CreditOrder>('/api/client-portal/orders', {
        method: 'POST',
        body: JSON.stringify({
          customerId: client?.is_staff_admin ? Number(selectedClientId) : undefined,
          branchId: branchId ? Number(branchId) : null,
          deliveryDate,
          notes: orderNotes,
          items: selectedItems.map((it) => ({ productId: it.product.id, qty: it.qty })),
        }),
      });
      setCart({});
      setOrderNotes('');
      setOrderSuccess(`Order ${created.order_no} submitted for production (${formatETB(created.total_amount)}). Delivery date: ${created.delivery_date}.`);
      await loadPortalData();
      setTab('orders');
    } catch (err: any) {
      setOrderError(err?.message || 'Unable to submit order.');
    } finally {
      setSubmittingOrder(false);
    }
  };

  const handlePrintOrderPdf = (o: CreditOrder) => {
    downloadDeliveryHandoverPdf({
      kind: 'CREDIT_CLIENT',
      docNumber: o.order_no || `ORD-${o.id}`,
      date: o.delivery_date || new Date().toISOString().slice(0, 10),
      status: o.delivery_status || 'Pending',
      originName: o.branch_name || 'Central Bakery Dispatch',
      destinationTitle: o.customer_name || client?.name || 'B2B Client',
      destinationCode: o.customer_code || client?.code || undefined,
      destinationSub: (o.tin_number || client?.tin_number) ? `TIN ${o.tin_number || client?.tin_number}` : undefined,
      destinationContact: o.contact_person || client?.contact_person || undefined,
      destinationPhone: o.customer_phone || client?.phone || undefined,
      destinationAddress: o.customer_address || client?.address || undefined,
      notes: o.notes || undefined,
      totalAmount: Number(o.total_amount || 0),
      items: (o.items || []).map((it) => ({
        description: it.product_name,
        unit: it.unit || 'pcs',
        qtyDispatched: Number(it.qty || 0),
        unitPrice: Number(it.unit_price || 0),
        lineTotal: Number(it.line_total || 0),
      })),
    });
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError('');
    setProfileSuccess('');
    setSavingProfile(true);
    try {
      const updated = await clientFetch<ClientProfile>('/api/client-portal/profile', {
        method: 'PUT',
        body: JSON.stringify({
          tinNumber: profileForm.tinNumber,
          contactPerson: profileForm.contactPerson,
          phone: profileForm.phone,
          email: profileForm.email,
          address: profileForm.address,
        }),
      });
      setClient((prev) => (prev ? { ...prev, ...updated } : updated));
      syncProfileForm(updated);
      setProfileSuccess('Company profile saved and submitted to the FIKIR Sales team.');
      await loadPortalData();
    } catch (err: any) {
      setProfileError(err?.message || 'Failed to save profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const profileComplete = Boolean(client?.tin_number && client?.contact_person && client?.phone);

  const deliveryBadgeClass = (status: string) => {
    if (status === 'Delivered') return 'bg-[#DCFCE7] text-[#15803D] dark:bg-[#112618] dark:text-[#86EFAC]';
    if (status === 'Ready for Delivery') return 'bg-[#DBEAFE] text-[#1D4ED8] dark:bg-[#172554] dark:text-[#93C5FD]';
    if (status === 'Confirmed / In Production') return 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#2A2110] dark:text-[#FDE68A]';
    if (status === 'Cancelled') return 'bg-[#FEE2E2] text-[#B91C1C] dark:bg-[#2B1414] dark:text-[#FCA5A5]';
    return 'bg-[#F3EFEA] text-[#4A2C1D] dark:bg-[#2A201A] dark:text-[#E5B966]';
  };

  const paymentBadgeClass = (status: string) => {
    if (status === 'Paid') return 'bg-[#DCFCE7] text-[#15803D] dark:bg-[#112618] dark:text-[#86EFAC]';
    if (status === 'Partial') return 'bg-[#FEF3C7] text-[#92400E] dark:bg-[#2A2110] dark:text-[#FDE68A]';
    return 'bg-[#FEE2E2] text-[#B91C1C] dark:bg-[#2B1414] dark:text-[#FCA5A5]';
  };

  if (booting) {
    return (
      <div className="min-h-screen bg-[#FAF8F5] dark:bg-[#120E0C] text-[#1F1713] dark:text-[#F5EFE6] flex items-center justify-center p-6">
        <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl px-8 py-6 text-center space-y-2">
          <div className="font-display text-xl font-bold text-[#4A2C1D] dark:text-[#D9A441]">FIKIR Bakery &amp; Pastry</div>
          <div className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">Loading Client Ordering Portal...</div>
        </div>
      </div>
    );
  }

  if (!client) {
    return (
      <div className="min-h-screen bg-[#FAF8F5] dark:bg-[#120E0C] text-[#1F1713] dark:text-[#F5EFE6] flex flex-col justify-between">
        <header className="px-6 py-4 flex items-center justify-between border-b border-[#E8E2D9] dark:border-[#332720] bg-white dark:bg-[#1B1512]">
          <div>
            <div className="font-display text-lg font-bold text-[#4A2C1D] dark:text-[#D9A441]">FIKIR Bakery &amp; Pastry</div>
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">B2B Credit Client Ordering Portal</div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setLang(lang === 'en' ? 'am' : 'en')}
              className="px-2.5 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] rounded-lg inline-flex items-center gap-1.5"
            >
              <Languages className="w-3.5 h-3.5 text-[#B47B2B]" />
              {lang === 'en' ? 'አማርኛ' : 'English'}
            </button>
            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4 text-[#D9A441]" /> : <Moon className="w-4 h-4 text-[#4A2C1D]" />}
            </button>
            <PWAInstallButton variant="login" />
            <a
              href="/"
              className="px-3 py-1.5 text-xs font-medium border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Staff ERP Login
            </a>
          </div>
        </header>

        <main className="flex-1 flex items-center justify-center p-6">
          <div className="w-full max-w-md bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-2xl p-8 space-y-5 shadow-sm">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#4A2C1D] dark:bg-[#B47B2B] text-white flex items-center justify-center shrink-0">
                <Building2 className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-lg font-semibold text-[#1F1713] dark:text-[#F5EFE6]">B2B Client Portal Sign In</h1>
                <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                  Submit your TIN profile &amp; place finished goods orders directly for bakery production.
                </p>
              </div>
            </div>

            {authError && (
              <div className="p-3 rounded-lg bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
                {authError}
              </div>
            )}

            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">Portal Username</label>
                <input
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="e.g. abnet.hotel"
                  className="w-full px-3.5 py-2.5 text-sm bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] rounded-lg focus:outline-none focus:border-[#B47B2B] font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">Password</label>
                <div className="relative">
                  <input
                    type={showPw ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter portal password"
                    className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] rounded-lg focus:outline-none focus:border-[#B47B2B] font-mono-num"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPw((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#6B5E53]"
                    aria-label={showPw ? 'Hide password' : 'Show password'}
                  >
                    {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <button
                type="submit"
                disabled={signingIn}
                className="w-full py-2.5 bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white text-sm font-medium rounded-lg transition-colors disabled:opacity-60"
              >
                {signingIn ? 'Signing in...' : 'Sign In to Client Portal'}
              </button>
            </form>

            <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] text-center">
              <strong>Owner &amp; Developer</strong> can sign in with the exact same ERP username &amp; password.
              <br />
              Need client portal access or a password reset? Contact FIKIR Head of Sales.
            </p>
          </div>
        </main>

        <footer className="py-3 text-center text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
          FIKIR Bakery &amp; Pastry · Credit Client Ordering System
        </footer>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF8F5] dark:bg-[#120E0C] text-[#1F1713] dark:text-[#F5EFE6]">
      {/* Portal Top Bar */}
      <header className="sticky top-0 z-30 bg-white dark:bg-[#1B1512] border-b border-[#E8E2D9] dark:border-[#332720] px-4 lg:px-8 py-3">
        <div className="max-w-[1280px] mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-[#4A2C1D] dark:bg-[#B47B2B] text-white flex items-center justify-center shrink-0">
              <ShoppingBag className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-[#1F1713] dark:text-[#F5EFE6] truncate">
                {client.name}
              </div>
              <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] truncate">
                {client.is_staff_admin
                  ? `FIKIR B2B Portal · Staff Admin Access (${client.staff_role || 'admin'}) · All Clients`
                  : `FIKIR Credit Portal · ${client.code} ${client.tin_number ? `· TIN: ${client.tin_number}` : '· TIN Pending'}`}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-lg border border-[#E8E2D9] dark:border-[#332720]"
              aria-label="Toggle theme"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4 text-[#D9A441]" /> : <Moon className="w-4 h-4 text-[#4A2C1D]" />}
            </button>
            <PWAInstallButton variant="header" />
            <a
              href="/"
              className="hidden sm:inline-flex px-3 py-1.5 text-xs border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] rounded-lg items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> {t('Staff Login')}
            </a>
            <button
              type="button"
              onClick={handleLogout}
              className="px-3 py-1.5 text-xs font-medium bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg inline-flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1280px] mx-auto p-4 lg:p-6 space-y-5">
        {/* Account KPI Summary */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Total Ordered</div>
            <div className="font-mono-num text-base font-bold text-[#1F1713] dark:text-[#F5EFE6] mt-1">
              {formatETB(client.total_ordered ?? orders.filter((o) => o.delivery_status !== 'Cancelled').reduce((s, o) => s + Number(o.total_amount || 0), 0))}
            </div>
            <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5 font-mono-num">
              {client.is_staff_admin
                ? `${creditClients.length} B2B credit clients`
                : `Limit: ${Number(client.credit_limit || 0) > 0 ? formatETB(client.credit_limit) : 'No Limit'}`}
            </div>
          </div>
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Total Paid</div>
            <div className="font-mono-num text-base font-bold text-[#15803D] dark:text-[#4ADE80] mt-1">
              {formatETB(client.total_paid ?? orders.filter((o) => o.delivery_status !== 'Cancelled').reduce((s, o) => s + Number(o.paid_amount || 0), 0))}
            </div>
            <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">
              Verified payments received
            </div>
          </div>
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Amount to Pay (Remaining)</div>
            <div className="font-mono-num text-base font-bold text-[#B91C1C] dark:text-[#FCA5A5] mt-1">
              {formatETB(client.total_remaining ?? orders.filter((o) => o.delivery_status !== 'Cancelled').reduce((s, o) => s + Number(o.remaining_amount || 0), 0))}
            </div>
            <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5 font-mono-num">
              Delivered AR: {formatETB(client.balance)}
            </div>
          </div>
          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4">
            <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
              {client.is_staff_admin ? 'Pending Orders Total' : 'Available Credit'}
            </div>
            <div className="font-mono-num text-base font-bold text-[#4A2C1D] dark:text-[#D9A441] mt-1">
              {client.is_staff_admin
                ? formatETB(client.pending_order_total || 0)
                : Number(client.credit_limit || 0) > 0
                  ? formatETB(client.available_credit ?? Math.max(0, client.credit_limit - client.balance))
                  : 'No Limit'}
            </div>
            <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B] mt-0.5 font-mono-num">
              {client.is_staff_admin ? `${orders.length} total orders` : `Pending: ${formatETB(client.pending_order_total || 0)}`}
            </div>
          </div>
        </div>

        {/* Incomplete Profile Banner */}
        {!client.is_staff_admin && !profileComplete && (
          <div className="bg-[#FFFBEB] dark:bg-[#2A2110] border border-[#FDE68A] dark:border-[#78350F] rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-[#92400E] dark:text-[#FDE68A]">
              Please submit your company <strong>TIN Number</strong>, <strong>Contact Person</strong>, and <strong>Phone Number</strong> to complete your credit client profile.
            </div>
            <button
              type="button"
              onClick={() => setTab('profile')}
              className="px-3 py-1.5 text-xs font-semibold bg-[#4A2C1D] dark:bg-[#B47B2B] text-white rounded-lg"
            >
              Complete Profile Form
            </button>
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="flex flex-wrap gap-2 border-b border-[#E8E2D9] dark:border-[#332720] pb-2">
          <button
            type="button"
            onClick={() => setTab('order')}
            className={`px-4 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-2 ${
              tab === 'order'
                ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                : 'bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] text-[#4A2C1D] dark:text-[#E5B966]'
            }`}
          >
            <PackageCheck className="w-4 h-4" /> Order Finished Goods {cartUnits > 0 ? `(${cartUnits})` : ''}
          </button>
          <button
            type="button"
            onClick={() => setTab('orders')}
            className={`px-4 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-2 ${
              tab === 'orders'
                ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                : 'bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] text-[#4A2C1D] dark:text-[#E5B966]'
            }`}
          >
            <ClipboardList className="w-4 h-4" /> {client.is_staff_admin ? 'All B2B Orders' : 'My Orders & Status'} ({orders.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('payments')}
            className={`px-4 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-2 ${
              tab === 'payments'
                ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                : 'bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] text-[#4A2C1D] dark:text-[#E5B966]'
            }`}
          >
            <Wallet className="w-4 h-4" /> Payments &amp; Balance
          </button>
          {!client.is_staff_admin && (
            <button
              type="button"
              onClick={() => setTab('profile')}
              className={`px-4 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-2 ${
                tab === 'profile'
                  ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                  : 'bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] text-[#4A2C1D] dark:text-[#E5B966]'
              }`}
            >
              <UserCheck className="w-4 h-4" /> Company Profile {profileComplete ? '✓' : '!'}
            </button>
          )}
        </div>

        {/* Tab 1: Place Credit Order */}
        {tab === 'order' && (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
            <div className="lg:col-span-2 space-y-4">
              <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-3">
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search bread, pastry, cakes..."
                  className="flex-1 min-w-[180px] px-3 py-1.5 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                />
                <div className="flex flex-wrap gap-1.5">
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-lg border ${
                        selectedCategory === cat
                          ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white border-[#4A2C1D] dark:border-[#B47B2B]'
                          : 'bg-[#FAF8F5] dark:bg-[#241C17] border-[#E8E2D9] dark:border-[#332720]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {filteredProducts.length === 0 ? (
                <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-8 text-center text-xs text-[#6B5E53]">
                  No finished goods matched your filter.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {filteredProducts.map((p) => {
                    const qtyVal = cart[p.id] || '';
                    const qtyNum = Number(qtyVal || 0);
                    return (
                      <div
                        key={p.id}
                        className={`bg-white dark:bg-[#1B1512] border rounded-xl p-3.5 flex items-center justify-between gap-3 transition-colors ${
                          qtyNum > 0
                            ? 'border-[#B47B2B] bg-[#FFFDF8] dark:bg-[#221A14]'
                            : 'border-[#E8E2D9] dark:border-[#332720]'
                        }`}
                      >
                        <div className="min-w-0">
                          <div className="text-[10px] text-[#B47B2B] dark:text-[#E5B966] font-medium">{p.category_name}</div>
                          <div className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6] truncate">{p.name}</div>
                          <div className="text-xs font-mono-num text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">
                            {formatETB(p.selling_price)} / {p.unit}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => stepCartQty(p.id, -1)}
                            className="w-7 h-7 rounded-lg border border-[#E8E2D9] dark:border-[#332720] flex items-center justify-center hover:border-[#B47B2B]"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <input
                            type="number"
                            min="0"
                            step="1"
                            value={qtyVal}
                            placeholder="0"
                            onChange={(e) => updateCartQty(p.id, e.target.value)}
                            className="w-14 text-center py-1 text-xs font-mono-num bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                          />
                          <button
                            type="button"
                            onClick={() => stepCartQty(p.id, 1)}
                            className="w-7 h-7 rounded-lg bg-[#4A2C1D] dark:bg-[#B47B2B] text-white flex items-center justify-center"
                            aria-label="Increase quantity"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Order Summary Checkout Panel */}
            <form onSubmit={handleSubmitOrder} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-5 space-y-4 lg:sticky lg:top-20">
              <div>
                <h2 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">Your Credit Order</h2>
                <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                  Submitted orders go directly to Production Demand so bakers prepare the exact quantity.
                </p>
              </div>

              {orderError && (
                <div className="p-2.5 rounded-lg bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
                  {orderError}
                </div>
              )}
              {orderSuccess && (
                <div className="p-2.5 rounded-lg bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] text-xs text-[#15803D] dark:text-[#86EFAC]">
                  {orderSuccess}
                </div>
              )}

              <div className="space-y-2 max-h-56 overflow-y-auto border-y border-[#F1ECE4] dark:border-[#2A201A] py-3">
                {selectedItems.length === 0 ? (
                  <div className="text-xs text-[#6B5E53] dark:text-[#B5A89B] text-center py-4">
                    Select quantities from the catalog to build your order.
                  </div>
                ) : (
                  selectedItems.map(({ product, qty, lineTotal }) => (
                    <div key={product.id} className="flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-medium truncate">{product.name}</div>
                        <div className="text-[10px] text-[#6B5E53] dark:text-[#B5A89B] font-mono-num">
                          {qty} {product.unit} × {formatETB(product.selling_price)}
                        </div>
                      </div>
                      <div className="font-mono-num font-semibold shrink-0">{formatETB(lineTotal)}</div>
                    </div>
                  ))
                )}
              </div>

              <div className="flex items-center justify-between text-sm font-bold">
                <span>Order Total ({cartUnits} units)</span>
                <span className="font-mono-num text-[#4A2C1D] dark:text-[#D9A441]">{formatETB(cartTotal)}</span>
              </div>

              <div className="space-y-2.5">
                {client.is_staff_admin && (
                  <div>
                    <label className="block text-[11px] font-semibold text-[#4A2C1D] dark:text-[#E5B966] mb-1">
                      Select B2B Credit Client *
                    </label>
                    <select
                      required
                      value={selectedClientId}
                      onChange={(e) => setSelectedClientId(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#B47B2B] rounded-lg"
                    >
                      {creditClients.length === 0 ? (
                        <option value="">No B2B credit clients available</option>
                      ) : (
                        creditClients.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name} ({c.code})
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Requested Delivery Date</label>
                  <input
                    type="date"
                    required
                    value={deliveryDate}
                    onChange={(e) => setDeliveryDate(e.target.value)}
                    className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  />
                </div>
                {branches.length > 0 && (
                  <div>
                    <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Fulfillment Branch / POS Station</label>
                    <select
                      value={branchId}
                      onChange={(e) => setBranchId(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                    >
                      {branches.map((b) => (
                        <option key={b.id} value={b.id}>{b.name}</option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label className="block text-[11px] text-[#6B5E53] dark:text-[#B5A89B] mb-1">Delivery Notes (optional)</label>
                  <textarea
                    rows={2}
                    value={orderNotes}
                    onChange={(e) => setOrderNotes(e.target.value)}
                    placeholder="Morning delivery time, packaging instructions..."
                    className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={submittingOrder || selectedItems.length === 0}
                className="w-full py-2.5 bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white text-xs font-semibold rounded-lg disabled:opacity-50"
              >
                {submittingOrder ? 'Submitting Order...' : 'Submit Credit Order to Production'}
              </button>
            </form>
          </div>
        )}

        {/* Tab 2: My Orders & Status */}
        {tab === 'orders' && (
          <div className="space-y-3">
            {orderSuccess && (
              <div className="p-3 rounded-xl bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] text-xs text-[#15803D] dark:text-[#86EFAC]">
                {orderSuccess}
              </div>
            )}
            {orders.length === 0 ? (
              <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-10 text-center text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                You have not placed any credit orders yet. Switch to &ldquo;Order Finished Goods&rdquo; to submit your first order.
              </div>
            ) : (
              orders.map((o) => (
                <div key={o.id} className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-4 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="font-mono-num text-sm font-bold text-[#1F1713] dark:text-[#F5EFE6]">{o.order_no}</div>
                      {o.customer_name && (
                        <div className="text-xs font-semibold text-[#4A2C1D] dark:text-[#E5B966]">
                          {o.customer_name}{o.customer_code ? ` (${o.customer_code})` : ''}
                        </div>
                      )}
                      <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                        Delivery Date: <span className="font-mono-num font-semibold">{o.delivery_date}</span>
                        {o.branch_name ? ` · ${o.branch_name}` : ''}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                      <span className={`px-2.5 py-1 rounded-full ${deliveryBadgeClass(o.delivery_status)}`}>{o.delivery_status}</span>
                      <span className={`px-2.5 py-1 rounded-full ${paymentBadgeClass(o.payment_status)}`}>{o.payment_status}</span>
                      <button
                        type="button"
                        onClick={() => handlePrintOrderPdf(o)}
                        className="px-2.5 py-1 rounded-lg border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] inline-flex items-center gap-1 font-medium"
                        title="Download printable Delivery & Receiver Sign-Off PDF"
                      >
                        <Printer className="w-3 h-3" /> Delivery Sign-Off PDF
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 border-t border-[#F1ECE4] dark:border-[#2A201A] pt-3">
                    <div className="space-y-1 text-xs">
                      <div className="text-[11px] font-semibold text-[#4A2C1D] dark:text-[#E5B966]">Items Ordered</div>
                      {(o.items || []).map((it) => (
                        <div key={it.id} className="flex justify-between font-mono-num">
                          <span>{it.product_name} × {it.qty} {it.unit}</span>
                          <span>{formatETB(it.line_total)}</span>
                        </div>
                      ))}
                      {o.notes && <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] pt-1">Note: {o.notes}</div>}
                    </div>

                    <div className="space-y-1 text-xs md:text-right">
                      <div className="text-[11px] font-semibold text-[#4A2C1D] dark:text-[#E5B966]">Payment Summary</div>
                      <div className="font-mono-num">Total: <span className="font-bold">{formatETB(o.total_amount)}</span></div>
                      <div className="font-mono-num text-[#15803D] dark:text-[#4ADE80]">Paid: {formatETB(o.paid_amount)}</div>
                      <div className="font-mono-num text-[#B91C1C] dark:text-[#FCA5A5]">Remaining: {formatETB(o.remaining_amount)}</div>
                      {(o.payments || []).length > 0 && (
                        <div className="pt-2 mt-2 border-t border-[#F1ECE4] dark:border-[#2A201A] space-y-1 text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                          <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966]">Payment History</div>
                          {(o.payments || []).map((pm) => (
                            <div key={pm.id} className="font-mono-num">
                              {pm.paid_at.slice(0, 10)} · {formatETB(pm.amount)} ({pm.payment_method}{pm.reference_no ? ` · ${pm.reference_no}` : ''})
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 3: Payments & Balance Ledger */}
        {tab === 'payments' && (() => {
          const allPayments = orders
            .flatMap((o) =>
              (o.payments || []).map((pm) => ({
                ...pm,
                order_no: o.order_no,
                delivery_date: o.delivery_date,
                order_total: o.total_amount,
              }))
            )
            .sort((a, b) => String(b.paid_at).localeCompare(String(a.paid_at)));
          const activeOrders = orders.filter((o) => o.delivery_status !== 'Cancelled');
          const sumOrdered = activeOrders.reduce((s, o) => s + Number(o.total_amount || 0), 0);
          const sumPaid = activeOrders.reduce((s, o) => s + Number(o.paid_amount || 0), 0);
          const sumRemaining = activeOrders.reduce((s, o) => s + Number(o.remaining_amount || 0), 0);

          return (
            <div className="space-y-4">
              {/* Balance per Order */}
              <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
                <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720]">
                  <h2 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">Order Balances (What You Need to Pay)</h2>
                  <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">Breakdown of each order&apos;s total, amount paid, and remaining balance.</p>
                </div>
                <table className="w-full text-xs">
                  <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966]">
                    <tr>
                      <th className="text-left px-4 py-2.5 font-semibold">Order #</th>
                      <th className="text-left px-4 py-2.5 font-semibold">Delivery Date</th>
                      <th className="text-left px-4 py-2.5 font-semibold">Delivery</th>
                      <th className="text-left px-4 py-2.5 font-semibold">Payment Status</th>
                      <th className="text-right px-4 py-2.5 font-semibold">Order Total</th>
                      <th className="text-right px-4 py-2.5 font-semibold">Paid</th>
                      <th className="text-right px-4 py-2.5 font-semibold">Remaining to Pay</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                    {activeOrders.length === 0 ? (
                      <tr>
                        <td colSpan={7} className="px-4 py-6 text-center text-[#6B5E53]">No active orders yet.</td>
                      </tr>
                    ) : (
                      activeOrders.map((o) => (
                        <tr key={o.id}>
                          <td className="px-4 py-2.5 font-mono-num font-semibold">{o.order_no}</td>
                          <td className="px-4 py-2.5 font-mono-num">{o.delivery_date}</td>
                          <td className="px-4 py-2.5">{o.delivery_status}</td>
                          <td className="px-4 py-2.5">
                            <span className={`px-2 py-0.5 rounded-full text-[11px] font-semibold ${paymentBadgeClass(o.payment_status)}`}>
                              {o.payment_status}
                            </span>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono-num">{formatETB(o.total_amount)}</td>
                          <td className="px-4 py-2.5 text-right font-mono-num text-[#15803D] dark:text-[#4ADE80]">{formatETB(o.paid_amount)}</td>
                          <td className="px-4 py-2.5 text-right font-mono-num font-bold text-[#B91C1C] dark:text-[#FCA5A5]">{formatETB(o.remaining_amount)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  {activeOrders.length > 0 && (
                    <tfoot className="bg-[#FAF8F5] dark:bg-[#241C17] border-t border-[#E8E2D9] dark:border-[#332720] font-bold">
                      <tr>
                        <td colSpan={4} className="px-4 py-2.5">TOTAL ({activeOrders.length} orders)</td>
                        <td className="px-4 py-2.5 text-right font-mono-num">{formatETB(sumOrdered)}</td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-[#15803D] dark:text-[#4ADE80]">{formatETB(sumPaid)}</td>
                        <td className="px-4 py-2.5 text-right font-mono-num text-[#B91C1C] dark:text-[#FCA5A5]">{formatETB(sumRemaining)}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>

              {/* Payments Made History */}
              <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl overflow-x-auto">
                <div className="px-4 py-3 border-b border-[#E8E2D9] dark:border-[#332720]">
                  <h2 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">Payments You Have Paid (History)</h2>
                  <p className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">All confirmed payments recorded by FIKIR Sales / Finance.</p>
                </div>
                <table className="w-full text-xs">
                  <thead className="bg-[#F4EFE8] dark:bg-[#241C17] text-[#4A2C1D] dark:text-[#E5B966]">
                    <tr>
                      <th className="text-left px-4 py-2.5 font-semibold">Date</th>
                      <th className="text-left px-4 py-2.5 font-semibold">Order #</th>
                      <th className="text-left px-4 py-2.5 font-semibold">Method</th>
                      <th className="text-left px-4 py-2.5 font-semibold">Reference #</th>
                      <th className="text-left px-4 py-2.5 font-semibold">Recorded By</th>
                      <th className="text-right px-4 py-2.5 font-semibold">Amount Paid</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1ECE4] dark:divide-[#2A201A]">
                    {allPayments.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="px-4 py-6 text-center text-[#6B5E53]">No payments have been recorded yet.</td>
                      </tr>
                    ) : (
                      allPayments.map((pm) => (
                        <tr key={pm.id}>
                          <td className="px-4 py-2.5 font-mono-num">{pm.paid_at}</td>
                          <td className="px-4 py-2.5 font-mono-num font-semibold">{pm.order_no}</td>
                          <td className="px-4 py-2.5">{pm.payment_method}</td>
                          <td className="px-4 py-2.5 font-mono-num">{pm.reference_no || '—'}</td>
                          <td className="px-4 py-2.5">{pm.recorded_by_name}</td>
                          <td className="px-4 py-2.5 text-right font-mono-num font-bold text-[#15803D] dark:text-[#4ADE80]">{formatETB(pm.amount)}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })()}

        {/* Tab 4: Company Profile Submission Form */}
        {tab === 'profile' && (
          <div className="max-w-2xl bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#1F1713] dark:text-[#F5EFE6]">Company Profile Submission Form</h2>
                <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B] mt-0.5">
                  Keep your official TIN number, authorized contact person, and phone number up to date for invoicing and delivery coordination.
                </p>
              </div>
              {client.profile_submitted_at && (
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#DCFCE7] text-[#15803D] dark:bg-[#112618] dark:text-[#86EFAC] text-[11px] font-semibold shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5" /> Submitted
                </span>
              )}
            </div>

            {profileError && (
              <div className="p-3 rounded-lg bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
                {profileError}
              </div>
            )}
            {profileSuccess && (
              <div className="p-3 rounded-lg bg-[#F0FDF4] dark:bg-[#112618] border border-[#BBF7D0] dark:border-[#166534] text-xs text-[#15803D] dark:text-[#86EFAC]">
                {profileSuccess}
              </div>
            )}

            <form onSubmit={handleSaveProfile} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">Business / Institution Name</label>
                  <input
                    type="text"
                    readOnly
                    value={client.name}
                    className="w-full px-3 py-2 text-xs bg-[#F4EFE8] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg opacity-80"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">TIN Number *</label>
                  <input
                    type="text"
                    required
                    value={profileForm.tinNumber}
                    onChange={(e) => setProfileForm({ ...profileForm, tinNumber: e.target.value })}
                    placeholder="e.g. 0012345678"
                    className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">Contact Person Name *</label>
                  <input
                    type="text"
                    required
                    value={profileForm.contactPerson}
                    onChange={(e) => setProfileForm({ ...profileForm, contactPerson: e.target.value })}
                    placeholder="Full name of authorized buyer"
                    className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">Contact Person Phone *</label>
                  <input
                    type="tel"
                    required
                    value={profileForm.phone}
                    onChange={(e) => setProfileForm({ ...profileForm, phone: e.target.value })}
                    placeholder="+251 9..."
                    className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg font-mono-num"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">Email Address (optional)</label>
                  <input
                    type="email"
                    value={profileForm.email}
                    onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
                    placeholder="procurement@company.com"
                    className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">Delivery Address (optional)</label>
                  <input
                    type="text"
                    value={profileForm.address}
                    onChange={(e) => setProfileForm({ ...profileForm, address: e.target.value })}
                    placeholder="Subcity, Kebele, Landmark"
                    className="w-full px-3 py-2 text-xs bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] rounded-lg"
                  />
                </div>
              </div>

              {client.profile_submitted_at && (
                <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B]">
                  Last submitted: <span className="font-mono-num">{client.profile_submitted_at}</span>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingProfile}
                  className="px-5 py-2.5 bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white text-xs font-semibold rounded-lg disabled:opacity-60"
                >
                  {savingProfile ? 'Saving Profile...' : 'Submit Company Profile'}
                </button>
              </div>
            </form>
          </div>
        )}
      </main>
    </div>
  );
}
