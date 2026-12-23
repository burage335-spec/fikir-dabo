import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/usePWAInstall.ts';
import { usePreferences } from '../i18n.tsx';

export function OfflineIndicator() {
  const isOnline = useOnlineStatus();
  const { t } = usePreferences();

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      className="fixed bottom-4 left-4 z-50 no-print flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#2A1D12] border border-[#B47B2B]/70 text-[#F5EFE6] text-xs font-medium shadow-lg"
    >
      <WifiOff className="w-4 h-4 text-[#E5B966] shrink-0" />
      <span>{t('Offline mode — reconnect to sync sales & data')}</span>
    </div>
  );
}
