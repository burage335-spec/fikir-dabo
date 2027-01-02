import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search, Check, X } from 'lucide-react';
import { usePreferences } from '../i18n.tsx';

export interface SearchableOption {
  value: string;
  label: string;
  sublabel?: string;
  keywords?: string;
  disabled?: boolean;
}

interface SearchableSelectProps {
  options: SearchableOption[];
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  className?: string;
  allowClear?: boolean;
  id?: string;
}

export function SearchableSelect({
  options,
  value,
  onChange,
  placeholder,
  searchPlaceholder,
  disabled = false,
  className = '',
  allowClear = false,
  id,
}: SearchableSelectProps) {
  const { t } = usePreferences();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIdx, setHighlightIdx] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(
    () => options.find((o) => String(o.value) === String(value)),
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => {
      const hay = `${o.label} ${o.sublabel || ''} ${o.keywords || ''} ${o.value}`.toLowerCase();
      return hay.includes(q);
    });
  }, [options, query]);

  useEffect(() => {
    if (!open) return;
    setHighlightIdx(0);
    setTimeout(() => inputRef.current?.focus(), 20);
    const onOutside = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [open]);

  const handleSelect = (opt: SearchableOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      setQuery('');
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIdx((i) => Math.min(filtered.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && filtered[highlightIdx]) {
      e.preventDefault();
      handleSelect(filtered[highlightIdx]);
    }
  };

  return (
    <div ref={wrapRef} className={`relative ${className}`}>
      <button
        id={id}
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((v) => !v)}
        onKeyDown={handleKeyDown}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="w-full min-h-[38px] px-3 py-1.5 text-left text-xs rounded-lg border border-[#E8E2D9] dark:border-[#3A2C24] bg-white dark:bg-[#241C17] text-[#1F1713] dark:text-[#F5EFE6] hover:border-[#B47B2B] focus:outline-none focus:ring-2 focus:ring-[#B47B2B]/30 flex items-center justify-between gap-2 disabled:opacity-50"
      >
        <span className={`truncate ${selected ? '' : 'text-[#8C7E72]'}`}>
          {selected ? selected.label : placeholder || t('Select an option...')}
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {allowClear && selected && !disabled && (
            <span
              role="button"
              tabIndex={-1}
              aria-label="Clear selection"
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              className="p-0.5 rounded hover:bg-[#F1ECE4] dark:hover:bg-[#3A2C24] text-[#6B5E53]"
            >
              <X className="w-3 h-3" />
            </span>
          )}
          <ChevronDown className={`w-3.5 h-3.5 text-[#6B5E53] transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {open && (
        <div className="absolute left-0 right-0 mt-1 z-50 bg-white dark:bg-[#1B1512] border border-[#D6CEC3] dark:border-[#3A2C24] rounded-lg shadow-xl overflow-hidden">
          <div className="p-2 border-b border-[#F1ECE4] dark:border-[#2C221C] flex items-center gap-2 bg-[#FAF8F5] dark:bg-[#140F0D]">
            <Search className="w-3.5 h-3.5 text-[#8C7E72] shrink-0" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setHighlightIdx(0);
              }}
              onKeyDown={handleKeyDown}
              placeholder={searchPlaceholder || t('Type to search...')}
              className="w-full text-xs bg-transparent border-0 outline-none text-[#1F1713] dark:text-[#F5EFE6] placeholder:text-[#8C7E72]"
            />
          </div>
          <ul role="listbox" className="max-h-60 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <li className="px-3 py-3 text-center text-xs text-[#6B5E53] dark:text-[#B5A89B]">
                {t('No matching options found')}
              </li>
            ) : (
              filtered.map((opt, idx) => {
                const isSelected = String(opt.value) === String(value);
                const isHi = idx === highlightIdx;
                return (
                  <li
                    key={`${opt.value}-${idx}`}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setHighlightIdx(idx)}
                    onClick={() => handleSelect(opt)}
                    className={`px-3 py-2 text-xs flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      opt.disabled
                        ? 'opacity-45 cursor-not-allowed'
                        : isHi
                          ? 'bg-[#F4EFE8] dark:bg-[#2A201A]'
                          : 'hover:bg-[#FAF8F5] dark:hover:bg-[#241C17]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className={`truncate ${isSelected ? 'font-semibold text-[#4A2C1D] dark:text-[#E5B966]' : 'text-[#1F1713] dark:text-[#F5EFE6]'}`}>
                        {opt.label}
                      </div>
                      {opt.sublabel && (
                        <div className="text-[11px] text-[#6B5E53] dark:text-[#B5A89B] truncate">{opt.sublabel}</div>
                      )}
                    </div>
                    {isSelected && <Check className="w-3.5 h-3.5 text-[#B47B2B] shrink-0" />}
                  </li>
                );
              })
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
