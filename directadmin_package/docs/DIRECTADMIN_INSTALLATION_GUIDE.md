# FIKIR Bakery & Pastry ERP — DirectAdmin Installation Guide (`fikirbakery.com`)

## 1. Hosting Environment
- **Main Domain**: `https://fikirbakery.com`
- **Control Panel**: DirectAdmin
- **PHP Version**: **PHP 8.1** (compatible with 8.1, 8.2, 8.3) with `pdo_mysql`, `mbstring`, `gd`, `json`, `openssl`
- **Database**: DirectAdmin MySQL / MariaDB

## 2. Step-by-Step Deployment on `fikirbakery.com`

### Step 1: Verify PHP 8.1 & Extensions in DirectAdmin
1. Log in to **DirectAdmin**.
2. Go to **Account Manager -> Domain Setup -> `fikirbakery.com`**.
3. Confirm PHP is set to **8.1** (and under **Select PHP Version / Extensions**, ensure `pdo_mysql` is enabled).
4. Under **Account Manager -> SSL Certificates**, enable **Let's Encrypt** for `fikirbakery.com`.

### Step 2: Create Your DirectAdmin MySQL Database
1. Go to **Account Manager -> MySQL Management -> Create New Database**.
2. Create your database (for example, `fikir_erp`) and database user.
3. Copy your exact **Database Name**, **Username**, and **Password** (DirectAdmin usually prefixes them with your hosting username, e.g. `myuser_fikir_erp`).

### Step 3: Download & Upload the Package
1. In the live FIKIR ERP preview, open **Backup & Restore** (or **IT Administration**) and click **Download DirectAdmin ZIP** (`fikir-bakery-erp-directadmin.zip`).
2. In DirectAdmin, open **System Info & Files -> File Manager**.
3. Navigate to `/domains/fikirbakery.com/`.
4. Extract `fikir-bakery-erp-directadmin.zip` there so:
   - `app/`, `database/`, `docs/`, and `storage/` sit in `/domains/fikirbakery.com/` (protected above `public_html`!)
   - `public_html/` contents (`index.html`, `assets/`, `src/`, `api.php`, `install.php`, `.htaccess`) sit inside `/domains/fikirbakery.com/public_html/`.
   *(Note: If you have an existing website in `public_html`, back it up before replacing `index.html` and `.htaccess`.)*

### Step 4: Run the Web Installer
1. Open **`https://fikirbakery.com/install.php`** in your browser.
2. Enter:
   - **MySQL Host**: `localhost`
   - **Database Name / Username / Password**: from Step 2
   - **ERP Domain URL**: `https://fikirbakery.com`
   - **Owner Account**: Username, Name, Email, and Password (min 8 chars)
3. Submit the form. The installer executes `database/install.sql`, seeds **Gonder sefer**, **Gilo adebabay**, and **Gambella**, and creates `app/Config/config.php`.
4. **Immediately delete `public_html/install.php`** from DirectAdmin File Manager once setup completes.

### Step 5: Directory Permissions & Automated Backups
- Set `/domains/fikirbakery.com/storage/backups` and `/domains/fikirbakery.com/storage/logs` to `0750`.
- Visit **`https://fikirbakery.com`** and sign in with your Owner account!
