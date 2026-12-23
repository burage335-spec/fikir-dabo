import React from 'react';
import { Download, Monitor, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall.ts';
import { usePreferences } from '../i18n.tsx';

interface PWAInstallButtonProps {
  variant?: 'header' | 'sidebar' | 'login';
  className?: string;
}

export function PWAInstallButton({ variant = 'header', className = '' }: PWAInstallButtonProps) {
  const { isInstalled, isIOS, showGuide, setShowGuide, promptInstall } = usePWAInstall();
  const { t } = usePreferences();

  if (isInstalled) {
    return null;
  }

  const buttonClasses =
    variant === 'sidebar'
      ? 'w-full px-3 py-2 rounded-lg text-xs font-medium bg-[#4A2C1D] hover:bg-[#382115] border border-[#B47B2B]/50 text-[#F5EFE6] flex items-center justify-center gap-2 transition-colors'
      : variant === 'login'
      ? 'px-3 py-1.5 text-xs font-medium bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap transition-colors'
      : 'px-2.5 py-1.5 text-xs font-medium bg-[#FAF8F5] dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#332720] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6] rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors';

  return (
    <>
      <button
        type="button"
        onClick={promptInstall}
        title={t('Install App')}
        aria-label={t('Install App')}
        className={`${buttonClasses} ${className}`}
      >
        <Download className={`w-3.5 h-3.5 ${variant === 'login' || variant === 'sidebar' ? 'text-[#E5B966]' : 'text-[#B47B2B]'}`} />
        <span className={variant === 'header' ? 'hidden xl:inline' : ''}>{t('Install App')}</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#332720] rounded-2xl p-6 shadow-2xl space-y-4 text-[#1F1713] dark:text-[#F5EFE6]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <img
                  src="/pwa-192x192.png"
                  alt="FIKIR ERP"
                  className="w-11 h-11 rounded-xl border border-[#E8E2D9] dark:border-[#332720] shrink-0"
                />
                <div>
                  <h3 className="text-base font-bold text-[#1F1713] dark:text-[#F5EFE6]">
                    {t('Install FIKIR ERP')}
                  </h3>
                  <p className="text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                    {t('Add to your phone or computer home screen')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1.5 rounded-lg text-[#6B5E53] hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]"
                aria-label={t('Close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <div className="p-3.5 rounded-xl bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] space-y-2.5 text-xs">
                <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966] flex items-center gap-1.5">
                  <Smartphone className="w-4 h-4 text-[#B47B2B]" />
                  <span>{t('Install on iOS')}</span>
                </div>
                <ol className="space-y-2 text-[#4A3E36] dark:text-[#D6CEC3]">
                  <li className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold text-[#4A2C1D] dark:text-[#E5B966]">1.</span>
                    <span>{t('Open this page in Safari and tap Share')}</span>
                    <Share className="w-3.5 h-3.5 text-[#B47B2B] inline" />
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="font-semibold text-[#4A2C1D] dark:text-[#E5B966]">2.</span>
                    <span>{t('Scroll down and tap "Add to Home Screen"')}</span>
                  </li>
                  <li className="flex items-start gap-1.5">
                    <span className="font-semibold text-[#4A2C1D] dark:text-[#E5B966]">3.</span>
                    <span>{t('Tap "Add" to place FIKIR ERP on your home screen')}</span>
                  </li>
                </ol>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div className="p-3.5 rounded-xl bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] space-y-1.5">
                  <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966] flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4 text-[#B47B2B]" />
                    <span>{t('Android (Chrome / Edge)')}</span>
                  </div>
                  <p className="text-[#4A3E36] dark:text-[#D6CEC3] leading-relaxed">
                    {t('Open this link in Chrome, tap the menu (⋮) in the top-right corner, then tap "Install app" or "Add to Home screen".')}
                  </p>
                </div>

                <div className="p-3.5 rounded-xl bg-[#FAF8F5] dark:bg-[#140F0D] border border-[#E8E2D9] dark:border-[#332720] space-y-1.5">
                  <div className="font-semibold text-[#4A2C1D] dark:text-[#E5B966] flex items-center gap-1.5">
                    <Monitor className="w-4 h-4 text-[#B47B2B]" />
                    <span>{t('Desktop (Chrome / Edge)')}</span>
                  </div>
                  <p className="text-[#4A3E36] dark:text-[#D6CEC3] leading-relaxed">
                    {t('Click the install icon in the browser address bar or open the browser menu and select "Install FIKIR ERP".')}
                  </p>
                </div>
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="px-4 py-2 text-xs font-medium bg-[#4A2C1D] hover:bg-[#382115] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white rounded-lg transition-colors"
              >
                {t('Got it')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
