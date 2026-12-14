<?php
declare(strict_types=1);

/**
 * FIKIR Bakery & Pastry ERP - DirectAdmin First-Time Web Installer (PHP 8.1+)
 * Delete this file immediately after completing installation!
 */
$configDir = __DIR__ . '/../app/Config';
$configTarget = $configDir . '/config.php';
$schemaPath = __DIR__ . '/../database/install.sql';
$error = null;
$success = null;

if ($_SERVER['REQUEST_METHOD'] === 'POST') {
    $host = trim((string)($_POST['db_host'] ?? 'localhost'));
    $name = trim((string)($_POST['db_name'] ?? ''));
    $user = trim((string)($_POST['db_user'] ?? ''));
    $pass = (string)($_POST['db_pass'] ?? '');
    $appUrl = rtrim(trim((string)($_POST['app_url'] ?? 'https://fikirbakery.com')), '/');
    $ownerUser = trim((string)($_POST['owner_username'] ?? 'owner'));
    $ownerName = trim((string)($_POST['owner_name'] ?? 'Fikirte Alemu'));
    $ownerEmail = trim((string)($_POST['owner_email'] ?? 'owner@fikirbakery.et'));
    $ownerPass = (string)($_POST['owner_password'] ?? '');

    if (strlen($ownerPass) < 8) {
        $error = 'Owner password must be at least 8 characters.';
    } elseif (!is_writable($configDir)) {
        $error = 'Directory app/Config is not writable. Set permissions to 0755 in DirectAdmin File Manager.';
    } else {
        try {
            $pdo = new PDO("mysql:host={$host};dbname={$name};charset=utf8mb4", $user, $pass, [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
            ]);

            if (file_exists($schemaPath)) {
                $sql = file_get_contents($schemaPath);
                if ($sql !== false) {
                    $pdo->exec($sql);
                }
            }

            $brStmt = $pdo->prepare('INSERT IGNORE INTO branches (id, code, name, address, phone, manager_name, is_main) VALUES (?, ?, ?, ?, ?, ?, ?)');
            $brStmt->execute([1, 'BR-GOND', 'Gonder sefer', 'Gonder Sefer, Gambella', '+251 47 551 4210', $ownerName, 1]);
            $brStmt->execute([2, 'BR-GILO', 'Gilo adebabay', 'Gilo Adebabay, Gambella', '+251 47 551 1904', 'Tigist Hailu', 0]);
            $brStmt->execute([3, 'BR-GAMB', 'Gambella', 'Main Road, Gambella', '+251 47 551 8831', 'Yohannes Tadesse', 0]);

            $pdo->exec("INSERT IGNORE INTO warehouses (id, branch_id, code, name, type) VALUES
              (1, 1, 'WH-GOND-MAIN', 'Gonder sefer Central Finished & Retail Store', 'Retail & Finished'),
              (2, 1, 'WH-GOND-RAW', 'Gonder sefer Cold Room & Dry Ingredients Store', 'Raw Materials'),
              (3, 2, 'WH-GILO-MAIN', 'Gilo adebabay Boutique Store', 'Retail & Finished'),
              (4, 3, 'WH-GAMB-MAIN', 'Gambella Bakehouse Store', 'Retail & Finished')");

            $pdo->exec("INSERT IGNORE INTO departments (id, code, name, supervisor_name) VALUES
              (1, 'DEPT-MGT', 'Executive Management', 'Fikirte Alemu'),
              (2, 'DEPT-BAK', 'Artisan Bread Production', 'Samuel Girma'),
              (3, 'DEPT-PAT', 'Patisserie & Celebration Cakes', 'Mekdes Tesfaye'),
              (4, 'DEPT-POS', 'Retail & Point of Sale', 'Sara Kebede'),
              (5, 'DEPT-PUR', 'Purchasing & Logistics', 'Abebe Tsegaye'),
              (6, 'DEPT-FIN', 'Finance & Accounting', 'Hanna Solomon'),
              (7, 'DEPT-HR', 'Human Resources', 'Rahel Mekonnen'),
              (8, 'DEPT-IT', 'IT & Systems Administration', 'Bereket Desta')");

            $pdo->exec("INSERT IGNORE INTO categories (id, name, type, description) VALUES
              (1, 'Viennoiserie & Pastries', 'Finished Good', 'Croissants, brioche, cinnamon rolls'),
              (2, 'Artisan Breads', 'Finished Good', 'Sourdough loaves and baguettes'),
              (3, 'Celebration Cakes', 'Finished Good', 'Signature entremets and ganache cakes'),
              (4, 'Fine Patisserie & Tarts', 'Finished Good', 'Berry tarts and patisserie'),
              (5, 'Raw Baking Ingredients', 'Raw Material', 'Flour, butter, chocolate, sugar, dairy'),
              (6, 'Packaging & Boxes', 'Packaging', 'Cake boxes and pastry bags'),
              (7, 'Bakery Consumables', 'Consumables', 'Parchment rolls and supplies')");

            $allModules = [
                'dashboard', 'pos', 'sales', 'products', 'categories', 'product_images', 'barcodes',
                'inventory', 'warehouses', 'stock_receiving', 'stock_issuing', 'stock_transfers', 'stock_adjustments',
                'purchasing', 'suppliers', 'production', 'recipes', 'production_planning', 'customers',
                'hr', 'employees', 'attendance', 'leave', 'payroll', 'accounting', 'expenses',
                'financial_reports', 'business_reports', 'branches', 'users', 'roles',
                'notifications', 'settings', 'it_admin', 'backup_restore', 'audit_logs',
            ];
            $roleMap = [
                'owner' => $allModules,
                'general_manager' => array_values(array_diff($allModules, ['it_admin', 'backup_restore', 'roles'])),
                'pos_cashier' => ['pos', 'sales', 'customers', 'notifications'],
                'inventory_manager' => ['dashboard', 'products', 'categories', 'product_images', 'barcodes', 'inventory', 'warehouses', 'stock_receiving', 'stock_issuing', 'stock_transfers', 'stock_adjustments', 'notifications', 'business_reports'],
                'purchasing_officer' => ['dashboard', 'purchasing', 'suppliers', 'stock_receiving', 'inventory', 'products', 'barcodes', 'notifications', 'business_reports'],
                'production_manager' => ['dashboard', 'production', 'recipes', 'production_planning', 'inventory', 'stock_issuing', 'products', 'notifications', 'business_reports'],
                'hr_manager' => ['dashboard', 'hr', 'employees', 'attendance', 'leave', 'payroll', 'notifications', 'business_reports'],
                'accountant' => ['dashboard', 'accounting', 'expenses', 'financial_reports', 'business_reports', 'sales', 'purchasing', 'suppliers', 'customers', 'payroll', 'notifications'],
                'supervisor' => ['dashboard', 'production', 'production_planning', 'attendance', 'leave', 'inventory', 'stock_issuing', 'notifications'],
                'it_admin' => ['dashboard', 'users', 'roles', 'branches', 'settings', 'it_admin', 'backup_restore', 'audit_logs', 'notifications', 'barcodes', 'products', 'product_images'],
                'expense_payroll_officer' => ['dashboard', 'expenses', 'payroll', 'employees', 'attendance', 'accounting', 'financial_reports', 'business_reports', 'production', 'notifications'],
            ];
            $insPerm = $pdo->prepare('INSERT IGNORE INTO role_permissions (role_id, module, can_view, can_create, can_edit, can_approve, can_delete, can_export) VALUES (?, ?, 1, 1, 1, ?, ?, 1)');
            $roleRows = $pdo->query('SELECT id, slug FROM roles')->fetchAll(PDO::FETCH_ASSOC);
            foreach ($roleRows as $rr) {
                $slug = (string)$rr['slug'];
                $allowed = $roleMap[$slug] ?? [];
                foreach ($allowed as $mod) {
                    $isItRestricted = ($slug === 'it_admin' && in_array($mod, ['accounting', 'payroll', 'expenses', 'purchasing'], true));
                    $canApprove = ($isItRestricted || (!in_array($slug, ['owner', 'general_manager', 'hr_manager', 'accountant', 'inventory_manager', 'production_manager', 'it_admin'], true) && !($slug === 'expense_payroll_officer' && $mod === 'expenses'))) ? 0 : 1;
                    $canDelete = in_array($slug, ['owner', 'it_admin', 'general_manager'], true) ? 1 : 0;
                    $insPerm->execute([(int)$rr['id'], $mod, $canApprove, $canDelete]);
                }
            }

            $hash = password_hash($ownerPass, PASSWORD_DEFAULT);
            $stmt = $pdo->prepare('INSERT INTO users (username, full_name, email, password_hash, role_id, branch_id, department_id) VALUES (?, ?, ?, ?, 1, 1, 1) ON DUPLICATE KEY UPDATE password_hash = VALUES(password_hash), full_name = VALUES(full_name), email = VALUES(email)');
            $stmt->execute([$ownerUser, $ownerName, $ownerEmail, $hash]);

            foreach ([__DIR__ . '/uploads/products', __DIR__ . '/../storage/backups', __DIR__ . '/../storage/logs'] as $dir) {
                if (!is_dir($dir)) {
                    @mkdir($dir, 0750, true);
                }
            }

            $configContent = "<?php\nreturn " . var_export([
                'app' => ['name' => 'FIKIR Bakery & Pastry ERP', 'url' => $appUrl, 'env' => 'production', 'timezone' => 'Africa/Addis_Ababa', 'currency' => 'ETB', 'vat_rate' => 15.0, 'session_lifetime_minutes' => 480],
                'db' => ['host' => $host, 'port' => 3306, 'database' => $name, 'username' => $user, 'password' => $pass, 'charset' => 'utf8mb4'],
                'security' => ['csrf_token_name' => '_fikir_csrf', 'max_upload_mb' => 5, 'allowed_image_mimes' => ['image/jpeg', 'image/png', 'image/webp']],
                'paths' => ['uploads' => __DIR__ . '/uploads/products', 'backups' => __DIR__ . '/../storage/backups', 'logs' => __DIR__ . '/../storage/logs'],
            ], true) . ";\n";
            file_put_contents($configTarget, $configContent);
            $success = 'Installation completed! Delete public_html/install.php now and open your ERP.';
        } catch (Throwable $e) {
            $error = 'Installation error: ' . $e->getMessage();
        }
    }
}
?><!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Install FIKIR Bakery &amp; Pastry ERP</title>
<link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet"></head>
<body class="bg-light py-5">
<div class="container" style="max-width:600px;">
  <div class="card shadow-sm border-0 p-4">
    <h3 class="fw-bold mb-1">FIKIR Bakery &amp; Pastry ERP Installer</h3>
    <p class="text-muted small mb-4">DirectAdmin MySQL &amp; Super Admin Setup (PHP <?= PHP_VERSION ?>)</p>
    <?php if ($error): ?><div class="alert alert-danger"><?= htmlspecialchars($error) ?></div><?php endif; ?>
    <?php if ($success): ?><div class="alert alert-success"><?= htmlspecialchars($success) ?> <a href="/" class="fw-bold">Open ERP</a></div><?php endif; ?>
    <form method="POST">
      <div class="row g-3">
        <div class="col-md-6"><label class="form-label small">MySQL Host</label><input name="db_host" value="localhost" class="form-control" required></div>
        <div class="col-md-6"><label class="form-label small">Database Name</label><input name="db_name" placeholder="dauser_fikir" class="form-control" required></div>
        <div class="col-md-6"><label class="form-label small">MySQL Username</label><input name="db_user" class="form-control" required></div>
        <div class="col-md-6"><label class="form-label small">MySQL Password</label><input type="password" name="db_pass" class="form-control" required></div>
        <div class="col-12"><label class="form-label small">ERP Domain URL</label><input name="app_url" value="https://fikirbakery.com" class="form-control" required></div>
        <hr class="my-2">
        <div class="col-md-6"><label class="form-label small">Owner Username</label><input name="owner_username" value="owner" class="form-control" required></div>
        <div class="col-md-6"><label class="form-label small">Owner Full Name</label><input name="owner_name" value="Fikirte Alemu" class="form-control" required></div>
        <div class="col-md-6"><label class="form-label small">Owner Email</label><input type="email" name="owner_email" value="owner@fikirbakery.et" class="form-control" required></div>
        <div class="col-md-6"><label class="form-label small">Owner Password (min 8 chars)</label><input type="password" name="owner_password" class="form-control" required></div>
      </div>
      <button class="btn btn-dark w-100 mt-4">Install Database &amp; Create Admin Account</button>
    </form>
  </div>
</div>
</body>
</html>
