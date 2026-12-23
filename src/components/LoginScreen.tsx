import React, { useState } from 'react';
import { Lock, ArrowRight, Languages, Moon, Sun, KeyRound, Eye, EyeOff, Building2 } from 'lucide-react';
import { apiFetch, setAuthToken } from '../api.ts';
import { usePreferences } from '../i18n.tsx';
import type { AuthUser } from '../types.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';

interface LoginScreenProps {
  onLogin: (user: AuthUser) => void;
  portalOnly?: boolean;
  externalError?: string;
}

export function LoginScreen({ onLogin, portalOnly = false, externalError = '' }: LoginScreenProps) {
  const { lang, setLang, theme, toggleTheme, t } = usePreferences();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState(externalError);
  const [loading, setLoading] = useState(false);
  const [portalLaunch, setPortalLaunch] = useState<{ name: string; role: string; url: string } | null>(null);

  const isCompactEmbed = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('embed') === '1';

  const completeLogin = (res: { token: string; user: AuthUser; handoffCode?: string } | null | undefined) => {
    if (!res || typeof res !== 'object' || !res.user) {
      setError(t('Sign in failed: server returned an empty or invalid login response.'));
      return;
    }
    if (portalOnly && res.handoffCode) {
      const targetUrl = `${window.location.origin}/?handoff=${encodeURIComponent(res.handoffCode)}`;
      setPortalLaunch({ name: res.user.full_name, role: res.user.role_name, url: targetUrl });
      try {
        if (window.top && window.top !== window.self) {
          window.top.location.href = targetUrl;
        } else {
          window.location.href = targetUrl;
        }
      } catch {
        // Cross-origin iframe top navigation blocked by host; user can click the launch button
      }
      return;
    }
    if (!res.token) {
      setError(t('Sign in failed: missing session token from server response.'));
      return;
    }
    setAuthToken(res.token);
    onLogin(res.user);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const cleanUser = username.trim();
    if (!cleanUser || !password) {
      setError(t('Username and password are required.'));
      return;
    }
    if (cleanUser.includes('@')) {
      setError(t('Email login is disabled. Sign in with your system-generated username and password.'));
      return;
    }
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser; handoffCode?: string }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: cleanUser, password, issueHandoff: portalOnly }),
      });
      completeLogin(res);
    } catch (err: any) {
      setError(err.message || 'Sign in failed');
    } finally {
      setLoading(false);
    }
  };

  if (portalLaunch) {
    return (
      <div className="min-h-screen bg-[#FAF8F5] dark:bg-[#120E0C] text-[#1F1713] dark:text-[#F5EFE6] flex items-center justify-center p-6">
        <div className="w-full max-w-md bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-8 text-center space-y-4">
          <div className="font-display text-2xl font-bold text-[#4A2C1D] dark:text-[#D9A441]">
            {t('FIKIR Bakery & Pastry')}
          </div>
          <p className="text-sm font-medium">{t('Signed in as')} {portalLaunch.name}</p>
          <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
            {t(portalLaunch.role)} · {t('Click below if your ERP workspace did not open automatically.')}
          </p>
          <a
            href={portalLaunch.url}
            target="_top"
            rel="noopener noreferrer"
            className="w-full py-2.5 px-4 bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white text-sm font-medium rounded-lg transition-colors inline-flex items-center justify-center gap-2"
          >
            <span>{t('Open FIKIR ERP Workspace')}</span>
            <ArrowRight className="w-4 h-4" />
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#FAF8F5] dark:bg-[#120E0C] text-[#1F1713] dark:text-[#F5EFE6] flex flex-col lg:flex-row items-stretch transition-colors duration-150">
      {/* Left Brand Showcase (hidden in compact WordPress embed mode) */}
      {!isCompactEmbed && (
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
              <div className="font-mono-num text-xl font-semibold text-[#D9A441]">12</div>
              <div className="text-[#D6CEC3] mt-0.5">{t('RBAC Role Profiles')}</div>
            </div>
            <div>
              <div className="font-mono-num text-xl font-semibold text-[#D9A441]">37</div>
              <div className="text-[#D6CEC3] mt-0.5">{t('Integrated Modules')}</div>
            </div>
          </div>
        </div>
      </div>
      )}

      {/* Right System Username & Password Authentication Panel */}
      <div className={`${isCompactEmbed ? 'w-full' : 'lg:w-1/2'} flex items-center justify-center p-6 sm:p-10 lg:p-14`}>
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

            <PWAInstallButton variant="login" />
          </div>

          <div className="bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-xl p-8">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-xl font-semibold text-[#1F1713] dark:text-[#F5EFE6]">{t('Sign in to FIKIR ERP')}</h2>
                <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B] mt-1">
                  {t('Enter your system-generated username and password issued from User Management.')}
                </p>
              </div>
              <Lock className="w-5 h-5 text-[#B47B2B] shrink-0" />
            </div>

            <div className="mt-4 px-3 py-2 rounded-lg bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] flex items-center gap-2 text-[11px] text-[#4A2C1D] dark:text-[#E5B966]">
              <KeyRound className="w-3.5 h-3.5 text-[#B47B2B] shrink-0" />
              <span>{t('System Username & Password Access Only')}</span>
            </div>

            {error && (
              <div className="mt-4 p-3 rounded-lg bg-[#FEF2F2] dark:bg-[#2B1414] border border-[#FECACA] dark:border-[#7F1D1D] text-xs text-[#B91C1C] dark:text-[#FCA5A5]">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1.5">{t('Username')}</label>
                <input
                  type="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="w-full px-3.5 py-2.5 text-sm bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg focus:outline-none focus:border-[#B47B2B] font-mono-num"
                  placeholder={t('Enter your username')}
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#4A2C1D] dark:text-[#E5B966] mb-1.5">
                  {t('Password')}
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    className="w-full pl-3.5 pr-10 py-2.5 text-sm bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg focus:outline-none focus:border-[#B47B2B] font-mono-num"
                    placeholder={t('Enter password')}
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#6B5E53] hover:text-[#4A2C1D] dark:text-[#B5A89B] dark:hover:text-[#E5B966]"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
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

            <div className="mt-5 pt-4 border-t border-[#E8E2D9] dark:border-[#332720] text-center">
              <a
                href="/client-portal"
                className="w-full py-2 px-4 bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#4A2C1D] dark:text-[#E5B966] text-xs font-medium rounded-lg transition-colors inline-flex items-center justify-center gap-2"
              >
                <Building2 className="w-3.5 h-3.5 text-[#B47B2B]" />
                <span>{t('B2B Client Ordering Portal')}</span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
