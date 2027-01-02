import { useEffect, useState } from 'react';
import { apiFetch } from '../api.ts';
import { usePreferences } from '../i18n.tsx';

export interface DropdownOptionRow {
  id: number;
  list_key: string;
  value: string;
  label_en: string;
  label_am: string;
  sort_order: number;
  is_active: number;
}

export function useDropdownOptions(listKey: string, fallback: Array<{ value: string; labelEn: string; labelAm?: string }> = []) {
  const { lang } = usePreferences();
  const [rows, setRows] = useState<DropdownOptionRow[]>([]);

  useEffect(() => {
    let active = true;
    apiFetch(`/api/dropdown-options?listKey=${encodeURIComponent(listKey)}`)
      .then((res) => {
        if (active && Array.isArray(res)) setRows(res);
      })
      .catch(() => {
        // Keep fallback options if offline or unauthorized
      });
    return () => {
      active = false;
    };
  }, [listKey]);

  const options =
    rows.length > 0
      ? rows.map((r) => ({
          value: r.value,
          label: lang === 'am' && r.label_am ? r.label_am : r.label_en,
          labelEn: r.label_en,
          labelAm: r.label_am,
        }))
      : fallback.map((f) => ({
          value: f.value,
          label: lang === 'am' && f.labelAm ? f.labelAm : f.labelEn,
          labelEn: f.labelEn,
          labelAm: f.labelAm || '',
        }));

  return { options, rows };
}
