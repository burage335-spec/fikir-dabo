export type PageId =
  | 'dashboard'
  | 'pos'
  | 'sales'
  | 'credit_orders'
  | 'products'
  | 'categories'
  | 'product_images'
  | 'barcodes'
  | 'inventory'
  | 'warehouses'
  | 'stock_receiving'
  | 'stock_issuing'
  | 'stock_transfers'
  | 'stock_adjustments'
  | 'purchasing'
  | 'suppliers'
  | 'production'
  | 'recipes'
  | 'production_planning'
  | 'customers'
  | 'hr'
  | 'employees'
  | 'attendance'
  | 'leave'
  | 'payroll'
  | 'accounting'
  | 'expenses'
  | 'maintenance_expenses'
  | 'insurance_records'
  | 'financial_reports'
  | 'business_reports'
  | 'branches'
  | 'users'
  | 'roles'
  | 'notifications'
  | 'settings'
  | 'it_admin'
  | 'backup_restore'
  | 'audit_logs';

export interface PermissionSet {
  view: boolean;
  create: boolean;
  edit: boolean;
  approve: boolean;
  delete: boolean;
  export: boolean;
}

export interface AuthUser {
  id: number;
  username: string;
  full_name: string;
  email: string;
  role_id: number;
  role_slug: string;
  role_name: string;
  branch_id: number;
  branch_name: string;
  department_id: number | null;
  is_temp_password?: boolean;
  password_changed_at?: string | null;
  permissions: Record<string, PermissionSet>;
}

export interface NavGroup {
  group: string;
  items: { id: PageId; label: string }[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    group: 'Overview',
    items: [{ id: 'dashboard', label: 'Dashboard' }],
  },
  {
    group: 'Point of Sale & Sales',
    items: [
      { id: 'pos', label: 'Point of Sale' },
      { id: 'sales', label: 'Sales Management' },
      { id: 'credit_orders', label: 'Credit Orders' },
      { id: 'customers', label: 'Customers' },
    ],
  },
  {
    group: 'Catalog & Barcodes',
    items: [
      { id: 'products', label: 'Products' },
      { id: 'categories', label: 'Product Categories' },
      { id: 'product_images', label: 'Product Images' },
      { id: 'barcodes', label: 'Barcode Management' },
    ],
  },
  {
    group: 'Inventory & Purchasing',
    items: [
      { id: 'inventory', label: 'Inventory' },
      { id: 'warehouses', label: 'Warehouses' },
      { id: 'purchasing', label: 'Purchase Orders' },
      { id: 'stock_receiving', label: 'Receiving Orders (GRN)' },
      { id: 'stock_issuing', label: 'Issuing Orders' },
      { id: 'stock_transfers', label: 'Stock Transfers' },
      { id: 'stock_adjustments', label: 'Stock Adjustments' },
      { id: 'suppliers', label: 'Suppliers' },
    ],
  },
  {
    group: 'Bakery Production',
    items: [
      { id: 'production', label: 'Production' },
      { id: 'recipes', label: 'Recipes' },
      { id: 'production_planning', label: 'Production Planning' },
    ],
  },
  {
    group: 'Human Resources',
    items: [
      { id: 'hr', label: 'Human Resources' },
      { id: 'employees', label: 'Employees' },
      { id: 'attendance', label: 'Attendance' },
      { id: 'leave', label: 'Leave Management' },
      { id: 'payroll', label: 'Payroll' },
    ],
  },
  {
    group: 'Finance & Reports',
    items: [
      { id: 'accounting', label: 'Accounting' },
      { id: 'expenses', label: 'Expenses' },
      { id: 'maintenance_expenses', label: 'Maintenance Log' },
      { id: 'insurance_records', label: 'Insurance Records' },
      { id: 'financial_reports', label: 'Financial Reports' },
      { id: 'business_reports', label: 'Business Reports' },
    ],
  },
  {
    group: 'Administration',
    items: [
      { id: 'branches', label: 'Branch Management' },
      { id: 'users', label: 'User Management' },
      { id: 'roles', label: 'Roles & Permissions' },
      { id: 'notifications', label: 'Notifications' },
      { id: 'settings', label: 'System Settings' },
      { id: 'it_admin', label: 'IT Administration' },
      { id: 'backup_restore', label: 'Backup & Restore' },
      { id: 'audit_logs', label: 'Audit Logs' },
    ],
  },
];

export function hasModuleAccess(user: AuthUser, moduleId: PageId, action: keyof PermissionSet = 'view'): boolean {
  if (user.role_slug === 'owner' || user.role_slug === 'developer') return true;
  if (
    user.role_slug === 'it_admin' &&
    action === 'approve' &&
    ['accounting', 'payroll', 'expenses', 'maintenance_expenses', 'insurance_records', 'purchasing'].includes(moduleId)
  ) {
    return false;
  }
  const effectiveModule =
    moduleId === 'maintenance_expenses' || moduleId === 'insurance_records'
      ? (user.permissions?.[moduleId] ? moduleId : 'expenses')
      : moduleId;
  return Boolean(user.permissions?.[effectiveModule]?.[action]);
}

export function formatETB(amount: number | string | null | undefined): string {
  const num = Number(amount || 0);
  return `${num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ETB`;
}

export function exportRowsToCSV(filename: string, rows: Record<string, any>[]) {
  if (!rows || rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const csvLines = [
    headers.join(','),
    ...rows.map(r =>
      headers
        .map(h => {
          const val = r[h] == null ? '' : String(r[h]).replace(/"/g, '""');
          return `"${val}"`;
        })
        .join(',')
    ),
  ];
  const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
