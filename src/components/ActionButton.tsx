import React from 'react';
import {
  Plus,
  Save,
  Pencil,
  Trash2,
  Eye,
  CheckCircle2,
  XCircle,
  Send,
  Printer,
  FileDown,
  Search,
  Filter,
  Download,
  Truck,
  PackageCheck,
  Ban,
  ArrowLeft,
  RefreshCw,
} from 'lucide-react';

export type ActionKind =
  | 'add'
  | 'save'
  | 'edit'
  | 'delete'
  | 'view'
  | 'approve'
  | 'reject'
  | 'submit'
  | 'print'
  | 'pdf'
  | 'search'
  | 'filter'
  | 'export'
  | 'dispatch'
  | 'receive'
  | 'cancel'
  | 'back'
  | 'refresh';

const ACTION_CONFIG: Record<
  ActionKind,
  {
    icon: React.ComponentType<{ className?: string }>;
    variantClass: string;
  }
> = {
  add: {
    icon: Plus,
    variantClass:
      'bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white border border-transparent',
  },
  save: {
    icon: Save,
    variantClass:
      'bg-[#15803D] hover:bg-[#166534] dark:bg-[#16A34A] dark:hover:bg-[#15803D] text-white border border-transparent',
  },
  edit: {
    icon: Pencil,
    variantClass:
      'bg-white dark:bg-[#241C17] border border-[#D6CEC3] dark:border-[#3A2C24] text-[#4A2C1D] dark:text-[#E5B966] hover:border-[#B47B2B]',
  },
  delete: {
    icon: Trash2,
    variantClass:
      'bg-[#FEF2F2] hover:bg-[#FEE2E2] dark:bg-[#2B1414] dark:hover:bg-[#3A1A1A] border border-[#FECACA] dark:border-[#7F1D1D] text-[#B91C1C] dark:text-[#FCA5A5]',
  },
  view: {
    icon: Eye,
    variantClass:
      'bg-[#FAF8F5] hover:bg-[#F1ECE4] dark:bg-[#241C17] dark:hover:bg-[#2F241E] border border-[#E8E2D9] dark:border-[#3A2C24] text-[#1F1713] dark:text-[#F5EFE6]',
  },
  approve: {
    icon: CheckCircle2,
    variantClass:
      'bg-[#15803D] hover:bg-[#166534] dark:bg-[#16A34A] dark:hover:bg-[#15803D] text-white border border-transparent',
  },
  reject: {
    icon: XCircle,
    variantClass:
      'bg-[#B91C1C] hover:bg-[#991B1B] dark:bg-[#DC2626] dark:hover:bg-[#B91C1C] text-white border border-transparent',
  },
  submit: {
    icon: Send,
    variantClass:
      'bg-[#B47B2B] hover:bg-[#9C6820] text-white border border-transparent',
  },
  print: {
    icon: Printer,
    variantClass:
      'bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white border border-transparent',
  },
  pdf: {
    icon: FileDown,
    variantClass:
      'bg-white dark:bg-[#241C17] border border-[#B47B2B]/50 hover:border-[#B47B2B] text-[#7A5218] dark:text-[#E5B966] hover:bg-[#FDF8EE] dark:hover:bg-[#2D231A]',
  },
  search: {
    icon: Search,
    variantClass:
      'bg-[#4A2C1D] hover:bg-[#3A2216] dark:bg-[#B47B2B] dark:hover:bg-[#9C6820] text-white border border-transparent',
  },
  filter: {
    icon: Filter,
    variantClass:
      'bg-white dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6]',
  },
  export: {
    icon: Download,
    variantClass:
      'bg-white dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6]',
  },
  dispatch: {
    icon: Truck,
    variantClass:
      'bg-[#1D4ED8] hover:bg-[#1E40AF] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8] text-white border border-transparent',
  },
  receive: {
    icon: PackageCheck,
    variantClass:
      'bg-[#0F766E] hover:bg-[#115E59] dark:bg-[#0D9488] dark:hover:bg-[#0F766E] text-white border border-transparent',
  },
  cancel: {
    icon: Ban,
    variantClass:
      'bg-white dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] hover:border-[#6B5E53] text-[#6B5E53] dark:text-[#B5A89B]',
  },
  back: {
    icon: ArrowLeft,
    variantClass:
      'bg-white dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6]',
  },
  refresh: {
    icon: RefreshCw,
    variantClass:
      'bg-white dark:bg-[#241C17] border border-[#E8E2D9] dark:border-[#3A2C24] hover:border-[#B47B2B] text-[#1F1713] dark:text-[#F5EFE6]',
  },
};

export interface ActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  action: ActionKind;
  label?: string;
  size?: 'xs' | 'sm' | 'md';
  spinning?: boolean;
}

export function ActionButton({
  action,
  label,
  size = 'sm',
  spinning = false,
  className = '',
  children,
  type = 'button',
  ...rest
}: ActionButtonProps) {
  const cfg = ACTION_CONFIG[action];
  const Icon = cfg.icon;
  const sizeClass =
    size === 'xs'
      ? 'px-2.5 py-1 text-[11px] gap-1 min-h-[28px]'
      : size === 'md'
        ? 'px-4 py-2 text-sm gap-2 min-h-[40px]'
        : 'px-3 py-1.5 text-xs gap-1.5 min-h-[34px]';
  const iconSize = size === 'xs' ? 'w-3 h-3' : size === 'md' ? 'w-4 h-4' : 'w-3.5 h-3.5';

  return (
    <button
      type={type}
      className={`inline-flex items-center justify-center rounded-lg font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${sizeClass} ${cfg.variantClass} ${className}`}
      {...rest}
    >
      <Icon className={`${iconSize} shrink-0 ${spinning ? 'animate-spin' : ''}`} />
      {label ?? children}
    </button>
  );
}
