import React, { useEffect, useState } from 'react';
import { Lock, ArrowRight, ShieldCheck, Languages, Moon, Sun, Mail, UserPlus } from 'lucide-react';
import { apiFetch, setAuthToken } from '../api.ts';
import { signInWithGoogleForFirebase, formatFirebaseActionError } from '../firebaseSync.ts';
import { usePreferences } from '../i18n.tsx';
import type { AuthUser } from '../types.ts';

interface LoginScreenProps {
  onLogin: (user: AuthUser) => void;
}

interface DemoRole {
  slug: string;
  name: string;
  description: string;
  username: string;
  full_name: string;
  email: string;
}

export function LoginScreen({ onLogin }: LoginScreenProps) {
  const { lang, setLang, theme, toggleTheme, t } = usePreferences();
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirm, setRegConfirm] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [demoRoles, setDemoRoles] = useState<DemoRole[]>([]);
  const [demoEnabled, setDemoEnabled] = useState(false);

  useEffect(() => {
    apiFetch<{ enabled: boolean; roles: DemoRole[] }>('/api/auth/demo-roles')
      .then((res) => {
        setDemoEnabled(res.enabled);
        setDemoRoles(res.roles);
      })
      .catch(() => {});
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ identifier, password }),
      });
      setAuthToken(res.token);
      onLogin(res.user);
    } catch (err: any) {
      setError(err.message || 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (regPassword.length < 6) {
      setError(t('Password must be at least 6 characters.'));
      return;
    }
    if (regPassword !== regConfirm) {
      setError(t('Passwords do not match.'));
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          fullName: regName,
          email: regEmail,
          password: regPassword,
        }),
      });
      setAuthToken(res.token);
      onLogin(res.user);
    } catch (err: any) {
      setError(err.message || 'Registration failed');
    } finally {
      setLoading(false);
    }
  };

  const handleDemoSignIn = async (roleSlug: string) => {
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/demo-login', {
        method: 'POST',
        body: JSON.stringify({ roleSlug }),
      });
      setAuthToken(res.token);
      onLogin(res.user);
    } catch (err: any) {
      setError(err.message || 'Demo login failed');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError('');
    setLoading(true);
    try {
      const { idToken } = await signInWithGoogleForFirebase();
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/firebase-login', {
        method: 'POST',
        body: JSON.stringify({ idToken }),
      });
      setAuthToken(res.token);
      onLogin(res.user);
    } catch (err: unknown) {
      setError(formatFirebaseActionError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FAF8F5] dark:bg-[#120E0C] text-[#1F1713] dark:text-[#F5EFE6] flex flex-col lg:flex-row items-stretch transition-colors duration-150">
      {/* Left Brand Showcase */}
      <div className="relative lg:w-1/2 min-h-[320px] lg:min-h-screen bg-[#1C1410] overflow-hidden flex flex-col justify-between p-8 lg:p-14 text-white">
        <img
          src="/src/assets/images/bakery_hero_banner_1796897329705.jpg"
          alt="FIKIR Bakery and Pastry Atelier"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-55"
        />
        <div className="absolute inset-0 bg-gradient-to-t from-[#1C1410] via-[#1C1410]/65 to-[#1C1410]/40" />

        <div className="relative z-10">
          <div className="font-display text-3xl font-bold tracking-tight text-[#F5EFE6]">
            {t('FIKIR Bakery & Pastry')}
          </div>
          <p className="mt-1 text-sm text-[#D6CEC3]">
            {t('Gambella Flagship & Multi-Branch Enterprise Resource Planning')}
          </p>
        </div>

        <div className="relative z-10 max-w-xl mt-12">
          <h1 className="font-display text-3xl lg:text-4xl font-semibold leading-tight text-white [text-wrap:balance]">
            {t('Precision bakery operations from grain intake to counter receipt.')}
          </h1>
          <p className="mt-4 text-sm text-[#E8E2D9] leading-relaxed">
            {t('Unified POS, FIFO batch inventory, Code-128 & EAN-13 barcoding, recipe costing, Ethiopian payroll, double-entry accounting, and DirectAdmin MySQL deployment readiness.')}
          </p>
          <div className="mt-8 grid grid-cols-3 gap-6 border-t border-white/15 pt-6 text-xs">
            <div>
              <div className="font-mono-num text-xl font-semibold text-[#D9A441]">3</div>
              <div className="text-[#D6CEC3] mt-0.5">{t('Active Gambella Branches')}</div>
            </div>
            <div>
              <div className="font-mono-num text-xl font-semibold text-[#D9A441]">{demoRoles.length > 0 ? demoRoles.length : 12}</div>
              <div className="text-[#D6CEC3] mt-0.5">{t('RBAC Role Profiles')}</div>
            </div>
            <div>
              <div className="font-mono-num text-xl font-semibold text-[#D9A441]">35</div>
              <div className="text-[#D6CEC3] mt-0.5">{t('Integrated Modules')}</div>
            </div>
          </div>
        </div>
      </div>

      {/* Right Authentication & Demo Environment Panel */}
      <div className="lg:w-1/2 flex items-center justify-center p-6 sm:p-10 lg:p-14">
        <div className="w-full max-w-lg space-y-6">
          {/* Language & Dark Screen Mode Controls */}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <div className="inline-flex items-center p-1 bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-lg">
              <Languages className="w-3.5 h-3.5 text-[#B47B2B] mx-2 shrink-0" />
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  lang === 'en'
                    ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                    : 'text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
                }`}
              >
                English
              </button>
              <button
                type="button"
                onClick={() => setLang('am')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  lang === 'am'
                    ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                    : 'text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
                }`}
              >
                አማርኛ
              </button>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label="Toggle dark mode"
              className="px-3 py-1.5 text-xs font-medium bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-[#D9A441]" />
                  <span>{t('Light Mode')}</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-[#4A2C1D]" />
                  <span>{t('Dark Mode')}</span>
                </>
              )}
            </button>
          </div>

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-8">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-xl font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Sign in to FIKIR ERP')}</h2>
                <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B] mt-1">
                  {t('Sign in with your email, register a new staff email account, or continue with Google.')}
                </p>
              </div>
              <Lock className="w-5 h-5 text-[#B47B2B] shrink-0" />
            </div>

            {/* Sign In vs Register with Email Switcher */}
            <div className="mt-5 grid grid-cols-2 gap-1.5 p-1 bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] rounded-lg text-xs">
              <button
                type="button"
                onClick={() => { setAuthMode('signin'); setError(''); }}
                className={`py-2 px-3 rounded-md font-medium flex items-center justify-center gap-1.5 transition-colors ${
                  authMode === 'signin'
                    ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                    : 'text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
                }`}
              >
                <Mail className="w-3.5 h-3.5" /> {t('Sign In with Email')}
              </button>
              <button
                type="button"
                onClick={() => { setAuthMode('register'); setError(''); }}
                className={`py-2 px-3 rounded-md font-medium flex items-center justify-center gap-1.5 transition-colors ${
                  authMode === 'register'
                    ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                    : 'text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" /> {t('Register Email')}
              </button>
            </div>

            {error && (
              <div className="mt-4 p-3 rounded-lg bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
                {error}
              </div>
            )}

            {authMode === 'signin' ? (
              <form onSubmit={handleSubmit} className="mt-5 space-y-4">
                <div>
                  <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1.5">{t('Email or Username')}</label>
                  <input
                    type="text"
                    inputMode="email"
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg focus:outline-none focus:border-[#B47B2B]"
                    placeholder="e.g. burage335@gmail.com, sisay@fikirbakery.et"
                    required
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1.5">
                    {t('Password')} <span className="text-[#6B5E53] dark:text-[#B5A89B] font-normal">({t('Demo password: Fikir@2026')})</span>
                  </label>
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg focus:outline-none focus:border-[#B47B2B]"
                    placeholder={t('Enter password')}
                    required
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <span>{loading ? t('Authenticating...') : t('Sign In')}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            ) : (
              <form onSubmit={handleRegister} className="mt-5 space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">{t('Full Name')}</label>
                  <input
                    type="text"
                    required
                    value={regName}
                    onChange={(e) => setRegName(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg focus:outline-none focus:border-[#B47B2B]"
                    placeholder={t('Full Name')}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">{t('Email Address')}</label>
                  <input
                    type="email"
                    required
                    autoComplete="email"
                    value={regEmail}
                    onChange={(e) => setRegEmail(e.target.value)}
                    className="w-full px-3.5 py-2 text-sm bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg focus:outline-none focus:border-[#B47B2B]"
                    placeholder="name@example.com"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">{t('Password')}</label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={regPassword}
                      onChange={(e) => setRegPassword(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg focus:outline-none focus:border-[#B47B2B]"
                      placeholder={t('Min 6 characters')}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1">{t('Confirm Password')}</label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={regConfirm}
                      onChange={(e) => setRegConfirm(e.target.value)}
                      className="w-full px-3.5 py-2 text-sm bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg focus:outline-none focus:border-[#B47B2B]"
                      placeholder={t('Repeat password')}
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                >
                  <span>{loading ? t('Creating account...') : t('Create Account & Sign In')}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            )}

            <div className="my-4 flex items-center gap-3">
              <div className="h-px flex-1 bg-[#E8E2D9] dark:bg-[#332720]" />
              <span className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] uppercase tracking-wider">{t('or')}</span>
              <div className="h-px flex-1 bg-[#E8E2D9] dark:bg-[#332720]" />
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={handleGoogleSignIn}
              className="w-full py-2.5 px-4 bg-white dark:bg-[#241C17] hover:bg-[#FAF8F5] dark:hover:bg-[#2E241E] border border-[#E8E2D9] dark:border-[#3A2C24] text-[#1F1713] dark:text-[#F5EFE6] text-sm font-medium rounded-lg transition-colors flex items-center justify-center gap-2.5 disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#EA4335" d="M12 10.2v3.9h5.5c-.2 1.3-1.5 3.8-5.5 3.8-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.9 1.5l2.7-2.6C16.9 3.2 14.7 2.2 12 2.2 6.6 2.2 2.2 6.6 2.2 12s4.4 9.8 9.8 9.8c5.7 0 9.4-4 9.4-9.6 0-.6-.1-1.1-.2-2H12z" />
              </svg>
              <span>{t('Continue with Google')}</span>
            </button>
          </div>

          {demoEnabled && demoRoles.length > 0 && (
            <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-6">
              <div className="flex items-center justify-between mb-3 gap-2">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#B47B2B] shrink-0" />
                  <h3 className="text-sm font-semibold text-[#1F1713] dark:text-[#F5EFE6]">
                    {t('Demo Environment Quick-Access')}
                  </h3>
                </div>
                <span className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">{t('Click any role to test RBAC')}</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {demoRoles.map((r) => (
                  <button
                    key={r.slug}
                    type="button"
                    disabled={loading}
                    onClick={() => handleDemoSignIn(r.slug)}
                    className={`text-left px-3 py-2.5 rounded-lg border transition-colors ${
                      r.slug === 'developer'
                        ? 'border-[#B47B2B] bg-[#FDF8EF] dark:bg-[#241B12] hover:bg-[#FAF1DF] dark:hover:bg-[#2E2317]'
                        : 'border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]'
                    }`}
                  >
                    <div className="text-xs font-semibold text-[#1F1713] dark:text-[#F5EFE6] truncate">{t(r.name)}</div>
                    <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] truncate mt-0.5">
                      {r.full_name} · {r.email || r.username}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
