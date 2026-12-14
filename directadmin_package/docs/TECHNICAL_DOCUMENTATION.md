# FIKIR Bakery & Pastry ERP — Technical Documentation

## 1. Architecture Overview
- **Pattern**: Modular MVC (`app/Config`, `app/Core`, `app/Controllers`, `app/Views`, `public_html/index.php`).
- **Database**: 33 normalized InnoDB tables with strict foreign key constraints, composite indexes, and ACID transactions (`PDO::beginTransaction()`).
- **Real-Time Accounting Integration**:
  - **POS Checkout**: Debits Cash (`1000`) / Bank (`1010`) / Telebirr (`1030`) / AR (`1100`); Credits Revenue (`4000`) and Ethiopian 15% VAT Payable (`2100`); Records COGS (`5000`) vs Inventory (`1200`).
  - **Goods Receiving (GRN)**: Debits Inventory (`1200`); Credits Accounts Payable (`2000`).
  - **Production Completion**: Consumes raw ingredients FIFO; Debits Production Wastage (`5100`) if spoilage occurs.
  - **Payroll Approval**: Debits Salaries Expense (`6000`); Credits Salaries Payable (`2200`) and Tax/Pension Withheld (`2100`).
- **Security Controls**:
  - `PASSWORD_ARGON2ID` / `scrypt` password hashing.
  - Prepared statements (`ATTR_EMULATE_PREPARES => false`) preventing SQL injection.
  - CSRF token verification (`hash_equals`) on all mutating POST requests.
  - Granular RBAC matrix with strict separation between IT Administration and financial approvals.
