import { Calendar } from 'lucide-react';
import { usePreferences } from '../i18n.tsx';

export type DateRangeMode = 'all' | 'day' | 'week' | 'month' | 'custom';

export interface DateRangeValue {
  mode: DateRangeMode;
  fromDate: string;
  toDate: string;
}

function toIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function computeDateRange(mode: DateRangeMode, anchorDate?: string): DateRangeValue {
  const now = anchorDate ? new Date(`${anchorDate}T00:00:00`) : new Date();
  if (mode === 'all') {
    return { mode: 'all', fromDate: '', toDate: '' };
  }
  if (mode === 'day') {
    const iso = toIsoDate(now);
    return { mode: 'day', fromDate: iso, toDate: iso };
  }
  if (mode === 'week') {
    const d = new Date(now);
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day; // Monday start
    d.setDate(d.getDate() + diff);
    const start = toIsoDate(d);
    const end = new Date(d);
    end.setDate(end.getDate() + 6);
    return { mode: 'week', fromDate: start, toDate: toIsoDate(end) };
  }
  if (mode === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { mode: 'month', fromDate: toIsoDate(start), toDate: toIsoDate(end) };
  }
  const iso = toIsoDate(now);
  return { mode: 'custom', fromDate: iso, toDate: iso };
}

export function isDateInRange(dateStr: string | null | undefined, range: DateRangeValue): boolean {
  if (range.mode === 'all' || (!range.fromDate && !range.toDate)) return true;
  if (!dateStr) return false;
  const clean = String(dateStr).slice(0, 10);
  if (range.fromDate && clean < range.fromDate) return false;
  if (range.toDate && clean > range.toDate) return false;
  return true;
}

interface DateRangeFilterBarProps {
  value: DateRangeValue;
  onChange: (next: DateRangeValue) => void;
  showAll?: boolean;
  className?: string;
}

export function DateRangeFilterBar({
  value,
  onChange,
  showAll = true,
  className = '',
}: DateRangeFilterBarProps) {
  const { t } = usePreferences();
  const modes: Array<{ key: DateRangeMode; label: string }> = [
    ...(showAll ? [{ key: 'all' as const, label: t('All Dates') }] : []),
    { key: 'day', label: t('Today') },
    { key: 'week', label: t('This Week') },
    { key: 'month', label: t('This Month') },
    { key: 'custom', label: t('Custom Range') },
  ];

  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F4EFE8] dark:bg-[#1B1512] border border-[#E8E2D9] dark:border-[#3A2C24]">
        {modes.map((m) => {
          const active = value.mode === m.key;
          return (
            <button
              key={m.key}
              type="button"
              onClick={() => onChange(m.key === 'custom' ? { ...value, mode: 'custom' } : computeDateRange(m.key))}
              className={`px-2.5 py-1 text-[11px] font-medium rounded-md whitespace-nowrap transition-colors cursor-pointer ${
                active
                  ? 'bg-[#4A2C1D] dark:bg-[#B47B2B] text-white'
                  : 'text-[#6B5E53] dark:text-[#B5A89B] hover:text-[#1F1713] dark:hover:text-[#F5EFE6]'
              }`}
            >
              {m.label}
            </button>
          );
        })}
      </div>

      {value.mode !== 'all' && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <Calendar className="w-3.5 h-3.5 text-[#B47B2B] shrink-0" />
          <input
            type="date"
            value={value.fromDate}
            onChange={(e) => onChange({ ...value, mode: value.mode === 'day' ? 'day' : 'custom', fromDate: e.target.value, toDate: value.mode === 'day' ? e.target.value : value.toDate })}
            className="px-2 py-1 text-[11px] rounded-lg border border-[#E8E2D9] dark:border-[#3A2C24] bg-white dark:bg-[#241C17] font-mono-num"
            aria-label={t('From Date')}
          />
          {value.mode !== 'day' && (
            <>
              <span className="text-[#8C7E72] text-[11px]">–</span>
              <input
                type="date"
                value={value.toDate}
                onChange={(e) => onChange({ ...value, mode: 'custom', toDate: e.target.value })}
                className="px-2 py-1 text-[11px] rounded-lg border border-[#E8E2D9] dark:border-[#3A2C24] bg-white dark:bg-[#241C17] font-mono-num"
                aria-label={t('To Date')}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}
