<?php
declare(strict_types=1);

/**
 * FIKIR Bakery & Pastry ERP - Complete PHP 8.1 REST API Router for DirectAdmin MySQL
 */
require_once __DIR__ . '/../app/Config/Database.php';
require_once __DIR__ . '/../app/Core/Auth.php';
require_once __DIR__ . '/../app/Controllers/ErpControllers.php';

use FikirErp\Config\Database;
use FikirErp\Core\Auth;
use FikirErp\Controllers\ErpController;

header('Content-Type: application/json; charset=utf-8');
header('X-Content-Type-Options: nosniff');

$configPath = __DIR__ . '/../app/Config/config.php';
if (!file_exists($configPath)) {
    http_response_code(503);
    echo json_encode(['error' => 'ERP not installed yet. Visit /install.php first.']);
    exit;
}

$config = require $configPath;
date_default_timezone_set($config['app']['timezone'] ?? 'Africa/Addis_Ababa');
$pdo = Database::getConnection($config);
$erp = new ErpController($pdo, $config);

$endpoint = trim((string)($_GET['endpoint'] ?? ''), '/');
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$rawBody = file_get_contents('php://input');
$body = $rawBody ? (json_decode($rawBody, true) ?: []) : [];

function jsonOut(mixed $data, int $status = 200): never
{
    http_response_code($status);
    echo json_encode($data, JSON_UNESCAPED_UNICODE);
    exit;
}

function getBearerToken(): string
{
    $hdr = $_SERVER['HTTP_AUTHORIZATION'] ?? ($_SERVER['REDIRECT_HTTP_AUTHORIZATION'] ?? '');
    if ($hdr === '' && function_exists('getallheaders')) {
        $all = getallheaders();
        $hdr = $all['Authorization'] ?? ($all['authorization'] ?? '');
    }
    if (str_starts_with((string)$hdr, 'Bearer ')) {
        return trim(substr((string)$hdr, 7));
    }
    return trim((string)($_GET['token'] ?? ''));
}

function loadAuthUser(PDO $pdo, int $userId): ?array
{
    $stmt = $pdo->prepare('SELECT u.id, u.username, u.full_name, u.email, u.role_id, u.branch_id, u.department_id, u.is_active, r.slug AS role_slug, r.name AS role_name, b.name AS branch_name FROM users u JOIN roles r ON r.id = u.role_id JOIN branches b ON b.id = u.branch_id WHERE u.id = ?');
    $stmt->execute([$userId]);
    $row = $stmt->fetch();
    if (!$row || !(int)$row['is_active']) {
        return null;
    }
    $pStmt = $pdo->prepare('SELECT * FROM role_permissions WHERE role_id = ?');
    $pStmt->execute([$row['role_id']]);
    $perms = [];
    foreach ($pStmt->fetchAll() as $p) {
        $perms[$p['module']] = [
            'view' => (bool)$p['can_view'],
            'create' => (bool)$p['can_create'],
            'edit' => (bool)$p['can_edit'],
            'approve' => (bool)$p['can_approve'],
            'delete' => (bool)$p['can_delete'],
            'export' => (bool)$p['can_export'],
        ];
    }
    $row['permissions'] = $perms;
    return $row;
}

function requireApiAuth(PDO $pdo): array
{
    $token = getBearerToken();
    if ($token === '') {
        jsonOut(['error' => 'Authentication required'], 401);
    }
    $stmt = $pdo->prepare('SELECT user_id, expires_at FROM sessions WHERE token = ?');
    $stmt->execute([$token]);
    $sess = $stmt->fetch();
    if (!$sess || strtotime((string)$sess['expires_at']) < time()) {
        $pdo->prepare('DELETE FROM sessions WHERE token = ?')->execute([$token]);
        jsonOut(['error' => 'Invalid or expired session'], 401);
    }
    $user = loadAuthUser($pdo, (int)$sess['user_id']);
    if (!$user) {
        jsonOut(['error' => 'Account inactive'], 401);
    }
    return $user;
}

function requirePerm(array $user, string $module, string $action = 'view'): void
{
    if ($user['role_slug'] === 'owner') {
        return;
    }
    if ($user['role_slug'] === 'it_admin' && $action === 'approve' && in_array($module, ['accounting', 'payroll', 'expenses', 'purchasing'], true)) {
        jsonOut(['error' => 'IT Administrators cannot authorize financial or payroll transactions.'], 403);
    }
    if (empty($user['permissions'][$module][$action])) {
        jsonOut(['error' => "Permission denied: {$module}:{$action}"], 403);
    }
}

try {
    // ---------------- PUBLIC ROUTES ----------------
    if ($endpoint === 'health') {
        jsonOut(['status' => 'ok', 'php' => PHP_VERSION, 'system' => 'FIKIR Bakery & Pastry ERP']);
    }

    if ($endpoint === 'auth/demo-roles') {
        $s = $pdo->query("SELECT setting_value FROM system_settings WHERE setting_key = 'demo_mode_enabled'")->fetchColumn();
        if ($s !== '1') {
            jsonOut(['enabled' => false, 'roles' => []]);
        }
        $roles = $pdo->query('SELECT r.slug, r.name, r.description, MIN(u.username) AS username, MIN(u.full_name) AS full_name FROM roles r JOIN users u ON u.role_id = r.id WHERE u.is_active = 1 GROUP BY r.id, r.slug, r.name, r.description ORDER BY r.id ASC')->fetchAll();
        jsonOut(['enabled' => true, 'roles' => $roles]);
    }

    if ($endpoint === 'auth/login' && $method === 'POST') {
        $username = trim((string)($body['username'] ?? ''));
        $password = (string)($body['password'] ?? '');
        $stmt = $pdo->prepare('SELECT id, username, password_hash, is_active FROM users WHERE username = ?');
        $stmt->execute([$username]);
        $u = $stmt->fetch();
        $ip = $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0';
        if (!$u || !(int)$u['is_active'] || !password_verify($password, (string)$u['password_hash'])) {
            $pdo->prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 0, ?, ?)')->execute([$username, $u['id'] ?? null, $ip, 'Invalid credentials']);
            jsonOut(['error' => 'Invalid username or password.'], 401);
        }
        $token = bin2hex(random_bytes(32));
        $exp = date('Y-m-d H:i:s', time() + 8 * 3600);
        $pdo->prepare('INSERT INTO sessions (token, user_id, ip_address, user_agent, expires_at) VALUES (?, ?, ?, ?, ?)')->execute([$token, $u['id'], $ip, substr((string)($_SERVER['HTTP_USER_AGENT'] ?? 'Browser'), 0, 200), $exp]);
        $pdo->prepare('UPDATE users SET last_login = NOW() WHERE id = ?')->execute([$u['id']]);
        $pdo->prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 1, ?, ?)')->execute([$u['username'], $u['id'], $ip, 'Password login']);
        $user = loadAuthUser($pdo, (int)$u['id']);
        Auth::audit($pdo, $user, 'Auth', 'User Signed In', 'User', (string)$u['id']);
        jsonOut(['token' => $token, 'user' => $user]);
    }

    if ($endpoint === 'auth/demo-login' && $method === 'POST') {
        $s = $pdo->query("SELECT setting_value FROM system_settings WHERE setting_key = 'demo_mode_enabled'")->fetchColumn();
        if ($s !== '1') {
            jsonOut(['error' => 'Demo quick-access is disabled by IT Administrator.'], 403);
        }
        $slug = (string)($body['roleSlug'] ?? 'owner');
        $stmt = $pdo->prepare('SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.slug = ? AND u.is_active = 1 LIMIT 1');
        $stmt->execute([$slug]);
        $uid = $stmt->fetchColumn();
        if (!$uid) {
            jsonOut(['error' => 'Demo user not found.'], 404);
        }
        $token = bin2hex(random_bytes(32));
        $exp = date('Y-m-d H:i:s', time() + 8 * 3600);
        $pdo->prepare('INSERT INTO sessions (token, user_id, ip_address, expires_at) VALUES (?, ?, ?, ?)')->execute([$token, $uid, $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0', $exp]);
        $user = loadAuthUser($pdo, (int)$uid);
        jsonOut(['token' => $token, 'user' => $user]);
    }

    // ---------------- PROTECTED ROUTES ----------------
    $user = requireApiAuth($pdo);

    if ($endpoint === 'auth/me') {
        jsonOut(['user' => $user]);
    }
    if ($endpoint === 'auth/logout' && $method === 'POST') {
        $pdo->prepare('DELETE FROM sessions WHERE token = ?')->execute([getBearerToken()]);
        Auth::audit($pdo, $user, 'Auth', 'User Signed Out');
        jsonOut(['ok' => true]);
    }
    if ($endpoint === 'auth/change-password' && $method === 'POST') {
        $curr = (string)($body['currentPassword'] ?? '');
        $next = (string)($body['newPassword'] ?? '');
        if (strlen($next) < 6) {
            jsonOut(['error' => 'New password must be at least 6 characters.'], 400);
        }
        $st = $pdo->prepare('SELECT password_hash FROM users WHERE id = ?');
        $st->execute([$user['id']]);
        $hash = (string)$st->fetchColumn();
        if ($curr !== '' && !password_verify($curr, $hash)) {
            jsonOut(['error' => 'Current password is incorrect.'], 400);
        }
        $pdo->prepare('UPDATE users SET password_hash = ? WHERE id = ?')->execute([password_hash($next, PASSWORD_DEFAULT), $user['id']]);
        Auth::audit($pdo, $user, 'Auth', 'Changed Password', 'User', (string)$user['id']);
        jsonOut(['ok' => true]);
    }

    // ---------------- DASHBOARD ----------------
    if ($endpoint === 'dashboard') {
        requirePerm($user, 'dashboard', 'view');
        $bId = (isset($_GET['branchId']) && $_GET['branchId'] !== 'all' && $_GET['branchId'] !== '') ? (int)$_GET['branchId'] : null;
        $dateFrom = !empty($_GET['dateFrom']) ? (string)$_GET['dateFrom'] : date('Y-m-d', strtotime('-14 days'));
        $dateTo = !empty($_GET['dateTo']) ? (string)$_GET['dateTo'] : date('Y-m-d');
        $bWhere = $bId ? ' AND branch_id = ' . $bId : '';

        $todayRow = $pdo->query("SELECT COALESCE(SUM(total_amount),0) AS total, COUNT(*) AS cnt FROM pos_transactions WHERE status='Completed' AND DATE(created_at)=CURDATE(){$bWhere}")->fetch();
        $monthRow = $pdo->query("SELECT COALESCE(SUM(total_amount),0) AS total, COALESCE(SUM(tax_amount),0) AS tax FROM pos_transactions WHERE status='Completed' AND DATE_FORMAT(created_at,'%Y-%m')=DATE_FORMAT(CURDATE(),'%Y-%m'){$bWhere}")->fetch();
        $cogs = (float)$pdo->query("SELECT COALESCE(SUM(i.qty * i.unit_cost),0) FROM pos_transaction_items i JOIN pos_transactions t ON t.id = i.transaction_id WHERE t.status='Completed' AND DATE_FORMAT(t.created_at,'%Y-%m')=DATE_FORMAT(CURDATE(),'%Y-%m')" . ($bId ? " AND t.branch_id={$bId}" : ''))->fetchColumn();
        $expTotal = (float)$pdo->query("SELECT COALESCE(SUM(amount),0) FROM expenses WHERE status='Approved'{$bWhere}")->fetchColumn();
        $grossProfit = ((float)$monthRow['total'] - (float)$monthRow['tax']) - $cogs;
        $netProfit = $grossProfit - $expTotal;
        $cashBank = (float)$pdo->query("SELECT COALESCE(SUM(balance),0) FROM accounts WHERE code IN ('1000','1010','1020','1030')")->fetchColumn();
        $pendPo = $pdo->query("SELECT COUNT(*) AS cnt, COALESCE(SUM(total_amount),0) AS total FROM purchase_orders WHERE status IN ('Pending Approval','Approved'){$bWhere}")->fetch();
        $invVal = (float)$pdo->query("SELECT COALESCE(SUM(inv.qty_on_hand * inv.unit_cost),0) FROM inventory inv JOIN warehouses w ON w.id = inv.warehouse_id WHERE inv.qty_on_hand > 0" . ($bId ? " AND w.branch_id={$bId}" : ''))->fetchColumn();
        $custBal = (float)$pdo->query("SELECT COALESCE(SUM(balance),0) FROM customers")->fetchColumn();
        $supBal = (float)$pdo->query("SELECT COALESCE(SUM(balance),0) FROM suppliers")->fetchColumn();

        $scStmt = $pdo->prepare("SELECT DATE(created_at) AS day, SUM(total_amount) AS revenue, COUNT(*) AS orders FROM pos_transactions WHERE status='Completed' AND DATE(created_at) BETWEEN ? AND ?{$bWhere} GROUP BY DATE(created_at) ORDER BY day ASC");
        $scStmt->execute([$dateFrom, $dateTo]);

        $todayKitchenRow = $pdo->query("SELECT COALESCE(SUM(total_cost),0) AS total, COUNT(*) AS cnt FROM kitchen_consumptions WHERE consumption_date = CURDATE(){$bWhere}")->fetch();
        $pkStmt = $pdo->prepare("SELECT COALESCE(SUM(total_cost),0) AS total, COUNT(*) AS cnt FROM kitchen_consumptions WHERE consumption_date BETWEEN ? AND ?{$bWhere}");
        $pkStmt->execute([$dateFrom, $dateTo]);
        $periodKitchenRow = $pkStmt->fetch();

        $dkStmt = $pdo->prepare("SELECT kc.id, kc.consumption_no, kc.consumption_date, kc.kitchen_section, kc.recorded_by_name, kc.total_cost, b.name AS branch_name, (SELECT COUNT(*) FROM kitchen_consumption_items kci WHERE kci.consumption_id = kc.id) AS item_count, (SELECT GROUP_CONCAT(CONCAT(p.name, ' (', kci.qty, ' ', kci.unit, ')') SEPARATOR ', ') FROM kitchen_consumption_items kci JOIN products p ON p.id = kci.product_id WHERE kci.consumption_id = kc.id) AS items_summary FROM kitchen_consumptions kc JOIN branches b ON b.id = kc.branch_id WHERE kc.consumption_date BETWEEN ? AND ?" . ($bId ? " AND kc.branch_id={$bId}" : '') . " ORDER BY kc.consumption_date DESC, kc.id DESC LIMIT 6");
        $dkStmt->execute([$dateFrom, $dateTo]);

        $kmStmt = $pdo->prepare("SELECT p.id, p.name AS product_name, kci.unit, SUM(kci.qty) AS total_qty, SUM(kci.line_total) AS total_cost FROM kitchen_consumption_items kci JOIN kitchen_consumptions kc ON kc.id = kci.consumption_id JOIN products p ON p.id = kci.product_id WHERE kc.consumption_date BETWEEN ? AND ?" . ($bId ? " AND kc.branch_id={$bId}" : '') . " GROUP BY p.id, p.name, kci.unit ORDER BY total_cost DESC LIMIT 6");
        $kmStmt->execute([$dateFrom, $dateTo]);

        $kdStmt = $pdo->prepare("SELECT consumption_date AS day, SUM(total_cost) AS total_cost, COUNT(*) AS entries FROM kitchen_consumptions WHERE consumption_date BETWEEN ? AND ?{$bWhere} GROUP BY consumption_date ORDER BY consumption_date ASC");
        $kdStmt->execute([$dateFrom, $dateTo]);

        jsonOut([
            'kpis' => [
                'todaySales' => (float)$todayRow['total'],
                'todayTransactions' => (int)$todayRow['cnt'],
                'monthSales' => (float)$monthRow['total'],
                'totalExpenses' => $expTotal,
                'grossProfit' => $grossProfit,
                'netProfit' => $netProfit,
                'cashBankBalance' => $cashBank,
                'pendingPurchasesCount' => (int)$pendPo['cnt'],
                'pendingPurchasesValue' => (float)$pendPo['total'],
                'inventoryValue' => $invVal,
                'customerBalances' => $custBal,
                'supplierBalances' => $supBal,
                'todayKitchenExpense' => (float)$todayKitchenRow['total'],
                'todayKitchenEntries' => (int)$todayKitchenRow['cnt'],
                'periodKitchenExpense' => (float)$periodKitchenRow['total'],
                'periodKitchenEntries' => (int)$periodKitchenRow['cnt'],
            ],
            'lowStockAlerts' => $pdo->query("SELECT p.id, p.code, p.name, p.unit, p.reorder_level, COALESCE(SUM(inv.qty_on_hand),0) AS qty_on_hand FROM products p LEFT JOIN inventory inv ON inv.product_id=p.id WHERE p.is_active=1 GROUP BY p.id, p.code, p.name, p.unit, p.reorder_level HAVING qty_on_hand <= p.reorder_level ORDER BY qty_on_hand ASC LIMIT 8")->fetchAll(),
            'expiringProducts' => $pdo->query("SELECT inv.id, p.name, p.code, inv.batch_number, inv.expiry_date, inv.qty_on_hand, p.unit, w.name AS warehouse_name FROM inventory inv JOIN products p ON p.id=inv.product_id JOIN warehouses w ON w.id=inv.warehouse_id WHERE inv.expiry_date IS NOT NULL AND inv.qty_on_hand > 0 AND inv.expiry_date <= DATE_ADD(CURDATE(), INTERVAL 15 DAY) ORDER BY inv.expiry_date ASC LIMIT 8")->fetchAll(),
            'dailyProduction' => $pdo->query("SELECT po.order_no, p.name AS product_name, po.planned_qty, po.actual_qty, po.wastage_qty, po.status FROM production_orders po JOIN products p ON p.id=po.product_id ORDER BY po.id DESC LIMIT 6")->fetchAll(),
            'bestSellers' => $pdo->query("SELECT p.id, p.name, p.code, p.image_url, SUM(i.qty) AS total_qty, SUM(i.line_total) AS total_revenue FROM pos_transaction_items i JOIN products p ON p.id=i.product_id JOIN pos_transactions t ON t.id=i.transaction_id WHERE t.status='Completed' GROUP BY p.id, p.name, p.code, p.image_url ORDER BY total_revenue DESC LIMIT 5")->fetchAll(),
            'attendanceSummary' => $pdo->query("SELECT status, COUNT(*) AS count FROM attendance WHERE work_date = CURDATE() GROUP BY status")->fetchAll(),
            'salesChart' => $scStmt->fetchAll(),
            'inventoryMovementChart' => $pdo->query("SELECT c.name AS category, COALESCE(SUM(inv.qty_on_hand * inv.unit_cost),0) AS value FROM categories c LEFT JOIN products p ON p.category_id=c.id LEFT JOIN inventory inv ON inv.product_id=p.id GROUP BY c.id, c.name ORDER BY value DESC")->fetchAll(),
            'recentTransactions' => $pdo->query("SELECT t.id, t.receipt_no, t.total_amount, t.payment_method, t.status, t.created_at, b.name AS branch_name, u.full_name AS cashier_name, COALESCE(c.name,'Walk-in Guest') AS customer_name FROM pos_transactions t JOIN branches b ON b.id=t.branch_id JOIN users u ON u.id=t.cashier_id LEFT JOIN customers c ON c.id=t.customer_id ORDER BY t.id DESC LIMIT 8")->fetchAll(),
            'dailyKitchenConsumptions' => $dkStmt->fetchAll(),
            'kitchenMaterialsSummary' => $kmStmt->fetchAll(),
            'kitchenExpenseByDay' => $kdStmt->fetchAll(),
        ]);
    }

    // ---------------- POS ----------------
    if ($endpoint === 'pos/catalog') {
        requirePerm($user, 'pos', 'view');
        $bId = (int)($_GET['branchId'] ?? $user['branch_id']);
        $whStmt = $pdo->prepare("SELECT id FROM warehouses WHERE branch_id = ? AND type LIKE '%Retail%' LIMIT 1");
        $whStmt->execute([$bId]);
        $whId = (int)($whStmt->fetchColumn() ?: 1);

        $pStmt = $pdo->prepare("SELECT p.*, c.name AS category_name, COALESCE((SELECT SUM(inv.qty_on_hand) FROM inventory inv WHERE inv.product_id=p.id AND inv.warehouse_id=?),0) AS branch_stock FROM products p JOIN categories c ON c.id=p.category_id WHERE p.is_active=1 AND p.product_type='Finished Good' ORDER BY c.id ASC, p.name ASC");
        $pStmt->execute([$whId]);
        $shStmt = $pdo->prepare("SELECT * FROM pos_shifts WHERE branch_id=? AND status='Open' ORDER BY id DESC LIMIT 1");
        $shStmt->execute([$bId]);

        jsonOut([
            'warehouseId' => $whId,
            'products' => $pStmt->fetchAll(),
            'categories' => $pdo->query("SELECT * FROM categories WHERE type='Finished Good' ORDER BY id ASC")->fetchAll(),
            'customers' => $pdo->query("SELECT * FROM customers WHERE is_active=1 ORDER BY id ASC")->fetchAll(),
            'activeShift' => $shStmt->fetch() ?: null,
        ]);
    }
    if ($endpoint === 'pos/shifts' && $method === 'GET') {
        requirePerm($user, 'pos', 'view');
        jsonOut($pdo->query("SELECT s.*, b.name AS branch_name, u.full_name AS cashier_name FROM pos_shifts s JOIN branches b ON b.id=s.branch_id JOIN users u ON u.id=s.cashier_id ORDER BY s.id DESC LIMIT 30")->fetchAll());
    }
    if ($endpoint === 'pos/shifts/open' && $method === 'POST') {
        requirePerm($user, 'pos', 'create');
        $bId = (int)($body['branchId'] ?? $user['branch_id']);
        $chk = $pdo->prepare("SELECT id FROM pos_shifts WHERE branch_id = ? AND status = 'Open'");
        $chk->execute([$bId]);
        if ($chk->fetch()) {
            jsonOut(['error' => 'An open POS shift already exists for this branch.'], 400);
        }
        $cash = (float)($body['openingCash'] ?? 0);
        $no = 'SHF-' . substr((string)time(), -6);
        $pdo->prepare("INSERT INTO pos_shifts (shift_no, branch_id, cashier_id, opening_cash, expected_cash, status, notes) VALUES (?, ?, ?, ?, ?, 'Open', ?)")
            ->execute([$no, $bId, $user['id'], $cash, $cash, (string)($body['notes'] ?? '')]);
        $sid = (int)$pdo->lastInsertId();
        Auth::audit($pdo, $user, 'POS', 'Opened POS Shift', 'POSShift', $no, "Opening cash: {$cash} ETB");
        $row = $pdo->prepare('SELECT * FROM pos_shifts WHERE id = ?');
        $row->execute([$sid]);
        jsonOut($row->fetch());
    }
    if (preg_match('#^pos/shifts/(\d+)/close$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'pos', 'edit');
        $id = (int)$m[1];
        $shSt = $pdo->prepare('SELECT * FROM pos_shifts WHERE id = ?');
        $shSt->execute([$id]);
        $shift = $shSt->fetch();
        if (!$shift || $shift['status'] !== 'Open') {
            jsonOut(['error' => 'Shift not found or already closed.'], 400);
        }
        $counted = (float)($body['countedCash'] ?? $shift['expected_cash']);
        $variance = round($counted - (float)$shift['expected_cash'], 2);
        $pdo->prepare("UPDATE pos_shifts SET status='Closed', closed_at=NOW(), counted_cash=?, variance=?, notes=COALESCE(?, notes) WHERE id=?")
            ->execute([$counted, $variance, $body['notes'] ?? null, $id]);
        Auth::audit($pdo, $user, 'POS', 'Closed POS Shift', 'POSShift', (string)$shift['shift_no']);
        $shSt->execute([$id]);
        jsonOut($shSt->fetch());
    }
    if ($endpoint === 'pos/checkout' && $method === 'POST') {
        requirePerm($user, 'pos', 'create');
        jsonOut($erp->checkoutPos($body, $user));
    }

    // ---------------- SALES & RETURNS ----------------
    if ($endpoint === 'sales' && $method === 'GET') {
        requirePerm($user, 'sales', 'view');
        $bFilter = (!empty($_GET['branchId']) && $_GET['branchId'] !== 'all') ? (int)$_GET['branchId'] : null;
        $wheres = ['1=1'];
        $args = [];
        if ($user['role_slug'] === 'pos_cashier') {
            $wheres[] = 't.cashier_id = ?';
            $args[] = $user['id'];
        }
        if ($bFilter) {
            $wheres[] = 't.branch_id = ?';
            $args[] = $bFilter;
        }
        $st = $pdo->prepare("SELECT t.*, b.name AS branch_name, u.full_name AS cashier_name, COALESCE(c.name,'Walk-in Guest') AS customer_name FROM pos_transactions t JOIN branches b ON b.id=t.branch_id JOIN users u ON u.id=t.cashier_id LEFT JOIN customers c ON c.id=t.customer_id WHERE " . implode(' AND ', $wheres) . ' ORDER BY t.id DESC LIMIT 100');
        $st->execute($args);
        $sales = $st->fetchAll();
        $itemSt = $pdo->prepare('SELECT i.*, p.name AS product_name, p.code AS product_code, p.unit FROM pos_transaction_items i JOIN products p ON p.id=i.product_id WHERE i.transaction_id = ?');
        foreach ($sales as &$s) {
            $itemSt->execute([$s['id']]);
            $s['items'] = $itemSt->fetchAll();
        }
        jsonOut($sales);
    }
    if (preg_match('#^sales/(\d+)/return$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'sales', 'approve');
        $txId = (int)$m[1];
        $reason = (string)($body['reason'] ?? 'Authorized return');
        $txSt = $pdo->prepare('SELECT * FROM pos_transactions WHERE id = ?');
        $txSt->execute([$txId]);
        $tx = $txSt->fetch();
        if (!$tx || $tx['status'] === 'Returned') {
            jsonOut(['error' => 'Transaction not found or already returned.'], 400);
        }
        $pdo->beginTransaction();
        $pdo->prepare("UPDATE pos_transactions SET status='Returned' WHERE id=?")->execute([$txId]);
        $itSt = $pdo->prepare('SELECT * FROM pos_transaction_items WHERE transaction_id = ?');
        $itSt->execute([$txId]);
        $invUp = $pdo->prepare("INSERT INTO inventory (warehouse_id, product_id, batch_number, qty_on_hand, unit_cost) VALUES (?, ?, 'RET-RESTOCK', ?, ?) ON DUPLICATE KEY UPDATE qty_on_hand = qty_on_hand + VALUES(qty_on_hand)");
        $movIn = $pdo->prepare("INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by) VALUES (?, ?, 'RET-RESTOCK', 'Sales Return', ?, ?, 'POSReturn', ?, ?, ?)");
        foreach ($itSt->fetchAll() as $item) {
            $invUp->execute([$tx['warehouse_id'], $item['product_id'], $item['qty'], $item['unit_cost']]);
            $movIn->execute([$tx['warehouse_id'], $item['product_id'], $item['qty'], $item['unit_cost'], $tx['receipt_no'], $reason, $user['id']]);
        }
        if ($tx['payment_method'] === 'Credit' && $tx['customer_id']) {
            $pdo->prepare('UPDATE customers SET balance = GREATEST(0, balance - ?) WHERE id = ?')->execute([$tx['total_amount'], $tx['customer_id']]);
        }
        $erp->postJournalEntry(date('Y-m-d'), "Sales Return & Refund {$tx['receipt_no']}", 'Sales', (string)$tx['receipt_no'], (int)$tx['branch_id'], (int)$user['id'], [
            ['accountCode' => '4100', 'debit' => round((float)$tx['subtotal'] - (float)$tx['discount_amount'], 2), 'credit' => 0, 'memo' => 'Sales Return'],
            ['accountCode' => '2100', 'debit' => (float)$tx['tax_amount'], 'credit' => 0, 'memo' => 'VAT Reversal'],
            ['accountCode' => $tx['payment_method'] === 'Credit' ? '1100' : '1000', 'debit' => 0, 'credit' => (float)$tx['total_amount'], 'memo' => 'Refund Issued'],
        ]);
        Auth::audit($pdo, $user, 'Sales', 'Processed Sales Return', 'POSTransaction', (string)$tx['receipt_no'], $reason);
        $pdo->commit();
        jsonOut(['ok' => true]);
    }

    // ---------------- CATEGORIES, PRODUCTS, IMAGES, BARCODES, CUSTOMERS ----------------
    if ($endpoint === 'categories' && $method === 'GET') {
        jsonOut($pdo->query('SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.category_id=c.id) AS product_count FROM categories c ORDER BY c.id ASC')->fetchAll());
    }
    if ($endpoint === 'categories' && $method === 'POST') {
        requirePerm($user, 'categories', 'create');
        $pdo->prepare('INSERT INTO categories (name, type, description) VALUES (?, ?, ?)')->execute([trim((string)$body['name']), $body['type'] ?? 'Finished Good', $body['description'] ?? '']);
        $cid = (int)$pdo->lastInsertId();
        Auth::audit($pdo, $user, 'Categories', 'Created Category', 'Category', (string)$cid, (string)$body['name']);
        $st = $pdo->prepare('SELECT * FROM categories WHERE id = ?');
        $st->execute([$cid]);
        jsonOut($st->fetch());
    }
    if (preg_match('#^categories/(\d+)$#', $endpoint, $m) && $method === 'DELETE') {
        requirePerm($user, 'categories', 'delete');
        $cid = (int)$m[1];
        $cSt = $pdo->prepare('SELECT * FROM categories WHERE id = ?');
        $cSt->execute([$cid]);
        $cat = $cSt->fetch();
        if (!$cat) {
            jsonOut(['error' => 'Category not found.'], 404);
        }
        $uSt = $pdo->prepare('SELECT COUNT(*) FROM products WHERE category_id = ?');
        $uSt->execute([$cid]);
        $used = (int)$uSt->fetchColumn();
        if ($used > 0) {
            jsonOut(['error' => "Cannot remove \"{$cat['name']}\" because {$used} product(s) are assigned to it. Reassign or remove those products first."], 400);
        }
        $pdo->prepare('DELETE FROM categories WHERE id = ?')->execute([$cid]);
        Auth::audit($pdo, $user, 'Categories', 'Deleted Category', 'Category', (string)$cid, (string)$cat['name']);
        jsonOut(['ok' => true, 'message' => "Category \"{$cat['name']}\" removed."]);
    }

    if ($endpoint === 'products' && $method === 'GET') {
        $prods = $pdo->query('SELECT p.*, c.name AS category_name, COALESCE((SELECT SUM(inv.qty_on_hand) FROM inventory inv WHERE inv.product_id=p.id),0) AS total_stock FROM products p JOIN categories c ON c.id=p.category_id ORDER BY p.id ASC')->fetchAll();
        $imgSt = $pdo->prepare('SELECT * FROM product_images WHERE product_id = ? ORDER BY is_primary DESC, id DESC');
        foreach ($prods as &$p) {
            $imgSt->execute([$p['id']]);
            $p['images'] = $imgSt->fetchAll();
        }
        jsonOut($prods);
    }
    if ($endpoint === 'products' && $method === 'POST') {
        requirePerm($user, 'products', 'create');
        $code = strtoupper(trim((string)($body['code'] ?? '')));
        $name = trim((string)($body['name'] ?? ''));
        $catId = (int)($body['categoryId'] ?? 0);
        if ($code === '' || $name === '' || !$catId) {
            jsonOut(['error' => 'Product code, name, and category are required.'], 400);
        }
        $bc = trim((string)($body['barcode'] ?? '')) ?: ('2001' . random_int(100000000, 999999999));
        $dup = $pdo->prepare('SELECT id FROM products WHERE code = ? OR barcode = ?');
        $dup->execute([$code, $bc]);
        if ($dup->fetch()) {
            jsonOut(['error' => 'Duplicate internal product code or barcode detected.'], 400);
        }
        $imgUrl = !empty($body['imageUrl']) ? (string)$body['imageUrl'] : null;
        $pdo->prepare('INSERT INTO products (code, barcode, barcode_format, name, category_id, product_type, unit, cost_price, selling_price, tax_rate, reorder_level, is_weight_based, image_url) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([
                $code, $bc, $body['barcodeFormat'] ?? 'EAN13', $name, $catId,
                $body['productType'] ?? 'Finished Good', $body['unit'] ?? 'pcs',
                (float)($body['costPrice'] ?? 0), (float)($body['sellingPrice'] ?? 0),
                (float)($body['taxRate'] ?? 15), (float)($body['reorderLevel'] ?? 10),
                !empty($body['isWeightBased']) ? 1 : 0, $imgUrl
            ]);
        $pid = (int)$pdo->lastInsertId();
        $pdo->prepare('INSERT INTO barcodes (product_id, barcode_value, format) VALUES (?, ?, ?)')->execute([$pid, $bc, $body['barcodeFormat'] ?? 'EAN13']);
        if ($imgUrl) {
            $pdo->prepare("INSERT INTO product_images (product_id, image_url, caption, is_primary) VALUES (?, ?, 'Primary photo', 1)")->execute([$pid, $imgUrl]);
        }
        Auth::audit($pdo, $user, 'Products', 'Created Product', 'Product', $code, $name);
        $st = $pdo->prepare('SELECT * FROM products WHERE id = ?');
        $st->execute([$pid]);
        jsonOut($st->fetch());
    }
    if (preg_match('#^products/(\d+)$#', $endpoint, $m) && $method === 'PUT') {
        requirePerm($user, 'products', 'edit');
        $id = (int)$m[1];
        if (!empty($body['barcode'])) {
            $dup = $pdo->prepare('SELECT id FROM products WHERE barcode = ? AND id != ?');
            $dup->execute([trim((string)$body['barcode']), $id]);
            if ($dup->fetch()) {
                jsonOut(['error' => 'Barcode already assigned to another product.'], 400);
            }
        }
        if (!empty($body['imageUrl']) && is_string($body['imageUrl']) && !str_starts_with($body['imageUrl'], 'data:image/') && !str_starts_with($body['imageUrl'], '/src/assets/')) {
            jsonOut(['error' => 'Invalid image source format.'], 400);
        }
        $pdo->prepare('UPDATE products SET name=COALESCE(?,name), category_id=COALESCE(?,category_id), unit=COALESCE(?,unit), cost_price=COALESCE(?,cost_price), selling_price=COALESCE(?,selling_price), tax_rate=COALESCE(?,tax_rate), reorder_level=COALESCE(?,reorder_level), is_weight_based=COALESCE(?,is_weight_based), is_active=COALESCE(?,is_active), barcode=COALESCE(?,barcode) WHERE id=?')
            ->execute([
                $body['name'] ?? null, isset($body['categoryId']) ? (int)$body['categoryId'] : null, $body['unit'] ?? null,
                isset($body['costPrice']) ? (float)$body['costPrice'] : null, isset($body['sellingPrice']) ? (float)$body['sellingPrice'] : null,
                isset($body['taxRate']) ? (float)$body['taxRate'] : null, isset($body['reorderLevel']) ? (float)$body['reorderLevel'] : null,
                isset($body['isWeightBased']) ? (int)$body['isWeightBased'] : null, isset($body['isActive']) ? (int)$body['isActive'] : null,
                $body['barcode'] ?? null, $id
            ]);
        if (!empty($body['clearImage'])) {
            $pdo->prepare('UPDATE products SET image_url = NULL WHERE id = ?')->execute([$id]);
        } elseif (!empty($body['imageUrl']) && is_string($body['imageUrl'])) {
            $pdo->prepare('UPDATE product_images SET is_primary = 0 WHERE product_id = ?')->execute([$id]);
            $pdo->prepare('UPDATE products SET image_url = ? WHERE id = ?')->execute([$body['imageUrl'], $id]);
            $pdo->prepare("INSERT INTO product_images (product_id, image_url, caption, is_primary) VALUES (?, ?, 'Product photo', 1)")->execute([$id, $body['imageUrl']]);
        }
        Auth::audit($pdo, $user, 'Products', 'Updated Product', 'Product', (string)$id);
        $st = $pdo->prepare('SELECT * FROM products WHERE id = ?');
        $st->execute([$id]);
        jsonOut($st->fetch());
    }
    if (preg_match('#^products/(\d+)$#', $endpoint, $m) && $method === 'DELETE') {
        requirePerm($user, 'products', 'delete');
        $id = (int)$m[1];
        $pSt = $pdo->prepare('SELECT * FROM products WHERE id = ?');
        $pSt->execute([$id]);
        $prod = $pSt->fetch();
        if (!$prod) {
            jsonOut(['error' => 'Product not found.'], 404);
        }
        $checks = [
            'SELECT COUNT(*) FROM pos_transaction_items WHERE product_id = ?',
            'SELECT COUNT(*) FROM purchase_order_items WHERE product_id = ?',
            'SELECT COUNT(*) FROM production_orders WHERE product_id = ?',
            'SELECT COUNT(*) FROM recipes WHERE product_id = ?',
            'SELECT COUNT(*) FROM recipe_ingredients WHERE ingredient_product_id = ?',
            'SELECT COUNT(*) FROM stock_movements WHERE product_id = ?',
            'SELECT COUNT(*) FROM stock_transfers WHERE product_id = ?',
            'SELECT COUNT(*) FROM stock_adjustments WHERE product_id = ?',
            'SELECT COUNT(*) FROM inventory WHERE product_id = ? AND qty_on_hand != 0',
        ];
        $refCount = 0;
        foreach ($checks as $sql) {
            $cSt = $pdo->prepare($sql);
            $cSt->execute([$id]);
            $refCount += (int)$cSt->fetchColumn();
        }
        $pdo->beginTransaction();
        if ($refCount > 0) {
            $pdo->prepare('UPDATE products SET is_active = 0 WHERE id = ?')->execute([$id]);
            Auth::audit($pdo, $user, 'Products', 'Archived Product', 'Product', (string)$prod['code'], (string)$prod['name']);
            $pdo->commit();
            jsonOut(['ok' => true, 'action' => 'archived', 'message' => "{$prod['name']} removed from active list (archived to preserve transaction history)."]);
        }
        $pdo->prepare('DELETE FROM inventory WHERE product_id = ?')->execute([$id]);
        $pdo->prepare('DELETE FROM barcodes WHERE product_id = ?')->execute([$id]);
        $pdo->prepare('DELETE FROM product_images WHERE product_id = ?')->execute([$id]);
        $pdo->prepare('DELETE FROM products WHERE id = ?')->execute([$id]);
        Auth::audit($pdo, $user, 'Products', 'Deleted Product', 'Product', (string)$prod['code'], (string)$prod['name']);
        $pdo->commit();
        jsonOut(['ok' => true, 'action' => 'deleted', 'message' => "{$prod['name']} permanently removed."]);
    }
    if (preg_match('#^products/(\d+)/images$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'product_images', 'create');
        $pid = (int)$m[1];
        $url = (string)($body['imageUrl'] ?? '');
        if ($url === '' || (!str_starts_with($url, 'data:image/') && !str_starts_with($url, '/src/assets/'))) {
            jsonOut(['error' => 'Valid image data URL or asset path is required.'], 400);
        }
        $setPrimary = ($body['setPrimary'] ?? true) !== false;
        if ($setPrimary) {
            $pdo->prepare('UPDATE product_images SET is_primary = 0 WHERE product_id = ?')->execute([$pid]);
            $pdo->prepare('UPDATE products SET image_url = ? WHERE id = ?')->execute([$url, $pid]);
        }
        $pdo->prepare('INSERT INTO product_images (product_id, image_url, caption, is_primary) VALUES (?, ?, ?, ?)')->execute([$pid, $url, $body['caption'] ?? 'Uploaded image', $setPrimary ? 1 : 0]);
        $imgId = (int)$pdo->lastInsertId();
        Auth::audit($pdo, $user, 'Product Images', 'Uploaded Product Image', 'Product', (string)$pid);
        $st = $pdo->prepare('SELECT * FROM product_images WHERE id = ?');
        $st->execute([$imgId]);
        jsonOut($st->fetch());
    }
    if (preg_match('#^products/(\d+)/images/(\d+)$#', $endpoint, $m) && $method === 'DELETE') {
        requirePerm($user, 'product_images', 'delete');
        $pid = (int)$m[1];
        $imgId = (int)$m[2];
        $pdo->prepare('DELETE FROM product_images WHERE id = ? AND product_id = ?')->execute([$imgId, $pid]);
        $next = $pdo->prepare('SELECT image_url FROM product_images WHERE product_id = ? ORDER BY is_primary DESC, id DESC LIMIT 1');
        $next->execute([$pid]);
        $nextUrl = $next->fetchColumn() ?: null;
        $pdo->prepare('UPDATE products SET image_url = ? WHERE id = ?')->execute([$nextUrl, $pid]);
        Auth::audit($pdo, $user, 'Product Images', 'Deleted Product Image', 'Product', (string)$pid);
        jsonOut(['ok' => true]);
    }

    if ($endpoint === 'barcodes' && $method === 'GET') {
        jsonOut($pdo->query('SELECT b.*, p.name AS product_name, p.code AS product_code, p.selling_price, p.unit, p.product_type FROM barcodes b JOIN products p ON p.id=b.product_id ORDER BY b.id DESC')->fetchAll());
    }
    if ($endpoint === 'barcodes/generate' && $method === 'POST') {
        requirePerm($user, 'barcodes', 'create');
        $pid = (int)($body['productId'] ?? 0);
        $pSt = $pdo->prepare('SELECT * FROM products WHERE id = ?');
        $pSt->execute([$pid]);
        $prod = $pSt->fetch();
        if (!$prod) {
            jsonOut(['error' => 'Product not found.'], 404);
        }
        $fmt = (string)($body['format'] ?? 'CODE128');
        $val = trim((string)($body['customValue'] ?? ''));
        if ($val === '') {
            if ($fmt === 'EAN13') {
                $base12 = '200' . str_pad((string)$prod['id'], 4, '0', STR_PAD_LEFT) . random_int(10000, 99999);
                $sum = 0;
                for ($i = 0; $i < 12; $i++) {
                    $sum += (int)$base12[$i] * ($i % 2 === 0 ? 1 : 3);
                }
                $val = $base12 . ((10 - ($sum % 10)) % 10);
            } else {
                $batchPart = !empty($body['batchNumber']) ? $body['batchNumber'] : substr((string)time(), -5);
                $val = "FKR-{$prod['code']}-{$batchPart}";
            }
        }
        $dup = $pdo->prepare('SELECT id FROM barcodes WHERE barcode_value = ?');
        $dup->execute([$val]);
        if ($dup->fetch()) {
            jsonOut(['error' => 'Duplicate barcode detected. Each label must be unique.'], 400);
        }
        $pdo->prepare('INSERT INTO barcodes (product_id, barcode_value, format, batch_number, expiry_date) VALUES (?, ?, ?, ?, ?)')->execute([$pid, $val, $fmt, $body['batchNumber'] ?: null, $body['expiryDate'] ?: null]);
        $bid = (int)$pdo->lastInsertId();
        Auth::audit($pdo, $user, 'Barcodes', 'Generated Barcode Label', 'Product', (string)$prod['code'], "{$fmt}: {$val}");
        $out = $pdo->prepare('SELECT b.*, p.name AS product_name, p.code AS product_code, p.selling_price FROM barcodes b JOIN products p ON p.id=b.product_id WHERE b.id = ?');
        $out->execute([$bid]);
        jsonOut($out->fetch());
    }

    if ($endpoint === 'customers' && $method === 'GET') {
        jsonOut($pdo->query("SELECT c.*, (SELECT COUNT(*) FROM pos_transactions t WHERE t.customer_id=c.id) AS order_count, (SELECT COALESCE(SUM(t.total_amount),0) FROM pos_transactions t WHERE t.customer_id=c.id AND t.status='Completed') AS lifetime_spend FROM customers c ORDER BY c.id ASC")->fetchAll());
    }
    if ($endpoint === 'customers' && $method === 'POST') {
        requirePerm($user, 'customers', 'create');
        if (empty($body['name']) || empty($body['phone'])) {
            jsonOut(['error' => 'Customer name and phone are required.'], 400);
        }
        $code = 'CUST-' . random_int(100, 999);
        $pdo->prepare('INSERT INTO customers (code, name, customer_type, phone, email, address, credit_limit) VALUES (?, ?, ?, ?, ?, ?, ?)')->execute([
            $code, trim((string)$body['name']), $body['customerType'] ?? 'Retail', trim((string)$body['phone']),
            $body['email'] ?: null, $body['address'] ?: null, (float)($body['creditLimit'] ?? 0)
        ]);
        $cid = (int)$pdo->lastInsertId();
        Auth::audit($pdo, $user, 'Customers', 'Created Customer', 'Customer', $code, (string)$body['name']);
        $st = $pdo->prepare('SELECT * FROM customers WHERE id = ?');
        $st->execute([$cid]);
        jsonOut($st->fetch());
    }
    if (preg_match('#^customers/(\d+)/payment$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'customers', 'edit');
        $cid = (int)$m[1];
        $amt = (float)($body['amount'] ?? 0);
        if ($amt <= 0) {
            jsonOut(['error' => 'Payment amount must be positive.'], 400);
        }
        $cSt = $pdo->prepare('SELECT * FROM customers WHERE id = ?');
        $cSt->execute([$cid]);
        $cust = $cSt->fetch();
        if (!$cust) {
            jsonOut(['error' => 'Customer not found.'], 404);
        }
        $pdo->beginTransaction();
        $pdo->prepare('UPDATE customers SET balance = GREATEST(0, balance - ?) WHERE id = ?')->execute([$amt, $cid]);
        $erp->postJournalEntry(date('Y-m-d'), "Customer AR Payment from {$cust['name']}", 'Customers', (string)$cust['code'], null, (int)$user['id'], [
            ['accountCode' => (string)($body['paymentAccountCode'] ?? '1010'), 'debit' => $amt, 'credit' => 0, 'memo' => "Payment from {$cust['name']}"],
            ['accountCode' => '1100', 'debit' => 0, 'credit' => $amt, 'memo' => 'Accounts Receivable Settlement'],
        ]);
        Auth::audit($pdo, $user, 'Customers', 'Recorded Customer Payment', 'Customer', (string)$cust['code'], "Amount: {$amt} ETB");
        $pdo->commit();
        $cSt->execute([$cid]);
        jsonOut($cSt->fetch());
    }

    // ---------------- BRANCHES & WAREHOUSES ----------------
    if ($endpoint === 'branches' && $method === 'GET') {
        jsonOut($pdo->query("SELECT b.*, COALESCE((SELECT SUM(t.total_amount) FROM pos_transactions t WHERE t.branch_id=b.id AND t.status='Completed'),0) AS total_sales, COALESCE((SELECT COUNT(*) FROM users u WHERE u.branch_id=b.id),0) AS staff_count FROM branches b ORDER BY b.id ASC")->fetchAll());
    }
    if ($endpoint === 'branches' && $method === 'POST') {
        requirePerm($user, 'branches', 'create');
        $code = strtoupper(trim((string)($body['code'] ?? '')));
        $name = trim((string)($body['name'] ?? ''));
        $address = trim((string)($body['address'] ?? ''));
        if ($code === '' || $name === '' || $address === '') {
            jsonOut(['error' => 'Branch code, name, and address are required.'], 400);
        }
        $pdo->beginTransaction();
        $pdo->prepare('INSERT INTO branches (code, name, address, phone, manager_name) VALUES (?, ?, ?, ?, ?)')->execute([$code, $name, $address, (string)($body['phone'] ?? ''), (string)($body['managerName'] ?? '')]);
        $bid = (int)$pdo->lastInsertId();
        $pdo->prepare('INSERT INTO warehouses (branch_id, code, name, type) VALUES (?, ?, ?, ?)')->execute([$bid, 'WH-' . $code, $name . ' Store', 'Retail & Finished']);
        Auth::audit($pdo, $user, 'Branches', 'Created Branch & Default Warehouse', 'Branch', $code, $name);
        $pdo->commit();
        $st = $pdo->prepare('SELECT * FROM branches WHERE id = ?');
        $st->execute([$bid]);
        jsonOut($st->fetch());
    }

    if ($endpoint === 'warehouses' && $method === 'GET') {
        jsonOut($pdo->query("SELECT w.*, b.name AS branch_name, COALESCE((SELECT SUM(inv.qty_on_hand*inv.unit_cost) FROM inventory inv WHERE inv.warehouse_id=w.id),0) AS total_valuation, COALESCE((SELECT COUNT(DISTINCT inv.product_id) FROM inventory inv WHERE inv.warehouse_id=w.id AND inv.qty_on_hand>0),0) AS sku_count FROM warehouses w JOIN branches b ON b.id=w.branch_id ORDER BY w.id ASC")->fetchAll());
    }
    if ($endpoint === 'warehouses' && $method === 'POST') {
        requirePerm($user, 'warehouses', 'create');
        $bId = (int)($body['branchId'] ?? 0);
        $code = strtoupper(trim((string)($body['code'] ?? '')));
        $name = trim((string)($body['name'] ?? ''));
        if (!$bId || $code === '' || $name === '') {
            jsonOut(['error' => 'Branch, code, and warehouse name are required.'], 400);
        }
        $pdo->prepare('INSERT INTO warehouses (branch_id, code, name, type) VALUES (?, ?, ?, ?)')->execute([$bId, $code, $name, $body['type'] ?? 'General']);
        $wid = (int)$pdo->lastInsertId();
        Auth::audit($pdo, $user, 'Warehouses', 'Created Warehouse', 'Warehouse', $code, $name);
        $st = $pdo->prepare('SELECT * FROM warehouses WHERE id = ?');
        $st->execute([$wid]);
        jsonOut($st->fetch());
    }

    // ---------------- INVENTORY, TRANSFERS & ADJUSTMENTS ----------------
    if ($endpoint === 'inventory' && $method === 'GET') {
        requirePerm($user, 'inventory', 'view');
        $whId = (!empty($_GET['warehouseId']) && $_GET['warehouseId'] !== 'all') ? (int)$_GET['warehouseId'] : null;
        $sql = "SELECT inv.*, p.code AS product_code, p.name AS product_name, p.unit, p.product_type, p.reorder_level, p.barcode, c.name AS category_name, w.name AS warehouse_name, w.branch_id, b.name AS branch_name FROM inventory inv JOIN products p ON p.id=inv.product_id JOIN categories c ON c.id=p.category_id JOIN warehouses w ON w.id=inv.warehouse_id JOIN branches b ON b.id=w.branch_id WHERE inv.qty_on_hand >= 0";
        $args = [];
        if ($whId) {
            $sql .= ' AND inv.warehouse_id = ?';
            $args[] = $whId;
        }
        $sql .= " ORDER BY COALESCE(inv.expiry_date, '9999-12-31') ASC, inv.id DESC";
        $st = $pdo->prepare($sql);
        $st->execute($args);
        jsonOut($st->fetchAll());
    }
    if ($endpoint === 'inventory/movements' && $method === 'GET') {
        requirePerm($user, 'inventory', 'view');
        jsonOut($pdo->query('SELECT m.*, p.name AS product_name, p.code AS product_code, p.unit, w.name AS warehouse_name, u.full_name AS user_name FROM stock_movements m JOIN products p ON p.id=m.product_id JOIN warehouses w ON w.id=m.warehouse_id LEFT JOIN users u ON u.id=m.created_by ORDER BY m.id DESC LIMIT 100')->fetchAll());
    }
    if ($endpoint === 'transfers' && $method === 'GET') {
        jsonOut($pdo->query('SELECT t.*, wf.name AS from_warehouse, wt.name AS to_warehouse, p.name AS product_name, p.code AS product_code, p.unit, u.full_name AS requested_by_name FROM stock_transfers t JOIN warehouses wf ON wf.id=t.from_warehouse_id JOIN warehouses wt ON wt.id=t.to_warehouse_id JOIN products p ON p.id=t.product_id LEFT JOIN users u ON u.id=t.requested_by ORDER BY t.id DESC')->fetchAll());
    }
    if ($endpoint === 'transfers' && $method === 'POST') {
        requirePerm($user, 'stock_transfers', 'create');
        $fromWh = (int)($body['fromWarehouseId'] ?? 0);
        $toWh = (int)($body['toWarehouseId'] ?? 0);
        $prodId = (int)($body['productId'] ?? 0);
        $qty = (float)($body['qty'] ?? 0);
        $batchNo = (string)($body['batchNumber'] ?: 'BATCH-001');
        if (!$fromWh || !$toWh || $fromWh === $toWh || !$prodId || $qty <= 0) {
            jsonOut(['error' => 'Valid source warehouse, destination warehouse, product, and positive quantity are required.'], 400);
        }
        $pdo->beginTransaction();
        $bSt = $pdo->prepare('SELECT * FROM inventory WHERE warehouse_id=? AND product_id=? AND batch_number=? FOR UPDATE');
        $bSt->execute([$fromWh, $prodId, $batchNo]);
        $batch = $bSt->fetch();
        if (!$batch || (float)$batch['qty_on_hand'] < $qty) {
            $pdo->rollBack();
            jsonOut(['error' => 'Insufficient stock in selected source batch.'], 400);
        }
        $pdo->prepare('UPDATE inventory SET qty_on_hand = qty_on_hand - ? WHERE id = ?')->execute([$qty, $batch['id']]);
        $trfNo = 'TRF-' . substr((string)time(), -6);
        $pdo->prepare("INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by) VALUES (?, ?, ?, 'Transfer Out', ?, ?, 'Transfer', ?, ?, ?)")
            ->execute([$fromWh, $prodId, $batch['batch_number'], -$qty, $batch['unit_cost'], $trfNo, (string)($body['notes'] ?? 'Inter-branch transfer dispatch'), $user['id']]);
        $pdo->prepare("INSERT INTO stock_transfers (transfer_no, from_warehouse_id, to_warehouse_id, product_id, batch_number, qty, status, notes, requested_by) VALUES (?, ?, ?, ?, ?, ?, 'In Transit', ?, ?)")
            ->execute([$trfNo, $fromWh, $toWh, $prodId, $batch['batch_number'], $qty, (string)($body['notes'] ?? ''), $user['id']]);
        $tid = (int)$pdo->lastInsertId();
        Auth::audit($pdo, $user, 'Stock Transfers', 'Dispatched Stock Transfer', 'StockTransfer', $trfNo, "Qty: {$qty}");
        $pdo->commit();
        $out = $pdo->prepare('SELECT * FROM stock_transfers WHERE id = ?');
        $out->execute([$tid]);
        jsonOut($out->fetch());
    }
    if (preg_match('#^transfers/(\d+)/receive$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'stock_transfers', 'edit');
        $id = (int)$m[1];
        $trSt = $pdo->prepare('SELECT * FROM stock_transfers WHERE id = ?');
        $trSt->execute([$id]);
        $tr = $trSt->fetch();
        if (!$tr || $tr['status'] !== 'In Transit') {
            jsonOut(['error' => 'Transfer not found or already received.'], 400);
        }
        $pdo->beginTransaction();
        $srcSt = $pdo->prepare('SELECT expiry_date, unit_cost FROM inventory WHERE warehouse_id=? AND product_id=? AND batch_number=?');
        $srcSt->execute([$tr['from_warehouse_id'], $tr['product_id'], $tr['batch_number']]);
        $src = $srcSt->fetch();
        $pCostSt = $pdo->prepare('SELECT cost_price FROM products WHERE id = ?');
        $pCostSt->execute([$tr['product_id']]);
        $unitCost = (float)($src['unit_cost'] ?? $pCostSt->fetchColumn());
        $pdo->prepare('INSERT INTO inventory (warehouse_id, product_id, batch_number, expiry_date, qty_on_hand, unit_cost) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE qty_on_hand = qty_on_hand + VALUES(qty_on_hand)')
            ->execute([$tr['to_warehouse_id'], $tr['product_id'], $tr['batch_number'], $src['expiry_date'] ?? null, $tr['qty'], $unitCost]);
        $pdo->prepare("INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by) VALUES (?, ?, ?, 'Transfer In', ?, ?, 'Transfer', ?, 'Received inter-branch transfer', ?)")
            ->execute([$tr['to_warehouse_id'], $tr['product_id'], $tr['batch_number'], $tr['qty'], $unitCost, $tr['transfer_no'], $user['id']]);
        $pdo->prepare("UPDATE stock_transfers SET status='Received', received_by=?, received_at=NOW() WHERE id=?")->execute([$user['id'], $id]);
        Auth::audit($pdo, $user, 'Stock Transfers', 'Received Stock Transfer', 'StockTransfer', (string)$tr['transfer_no']);
        $pdo->commit();
        jsonOut(['ok' => true]);
    }

    if ($endpoint === 'adjustments' && $method === 'GET') {
        jsonOut($pdo->query('SELECT a.*, p.name AS product_name, p.code AS product_code, p.unit, w.name AS warehouse_name, u.full_name AS requested_by_name FROM stock_adjustments a JOIN products p ON p.id=a.product_id JOIN warehouses w ON w.id=a.warehouse_id LEFT JOIN users u ON u.id=a.requested_by ORDER BY a.id DESC')->fetchAll());
    }
    if ($endpoint === 'adjustments' && $method === 'POST') {
        requirePerm($user, 'stock_adjustments', 'create');
        $whId = (int)($body['warehouseId'] ?? 0);
        $prodId = (int)($body['productId'] ?? 0);
        $reason = trim((string)($body['reason'] ?? ''));
        $delta = (float)($body['qtyChange'] ?? 0);
        if (!$whId || !$prodId || $reason === '' || $delta == 0.0) {
            jsonOut(['error' => 'Warehouse, product, reason, and non-zero quantity change are required.'], 400);
        }
        $adjNo = 'ADJ-' . substr((string)time(), -6);
        $pdo->prepare("INSERT INTO stock_adjustments (adjustment_no, warehouse_id, product_id, batch_number, reason, qty_change, status, notes, requested_by) VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?, ?)")
            ->execute([$adjNo, $whId, $prodId, $body['batchNumber'] ?: 'BATCH-001', $reason, $delta, (string)($body['notes'] ?? ''), $user['id']]);
        $aid = (int)$pdo->lastInsertId();
        if (abs($delta) >= 20) {
            $erp->createNotification('Unusual Stock Adjustment', "{$adjNo}: Adjustment of {$delta} units ({$reason}) requires approval.", 'Warning', 'Inventory');
        }
        Auth::audit($pdo, $user, 'Stock Adjustments', 'Submitted Stock Adjustment', 'StockAdjustment', $adjNo, "Delta: {$delta}, Reason: {$reason}");
        $out = $pdo->prepare('SELECT * FROM stock_adjustments WHERE id = ?');
        $out->execute([$aid]);
        jsonOut($out->fetch());
    }
    if (preg_match('#^adjustments/(\d+)/approve$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'stock_adjustments', 'approve');
        $id = (int)$m[1];
        $aSt = $pdo->prepare('SELECT * FROM stock_adjustments WHERE id = ?');
        $aSt->execute([$id]);
        $adj = $aSt->fetch();
        if (!$adj || $adj['status'] !== 'Pending') {
            jsonOut(['error' => 'Adjustment not found or already processed.'], 400);
        }
        $pdo->beginTransaction();
        $pSt = $pdo->prepare('SELECT cost_price, name FROM products WHERE id = ?');
        $pSt->execute([$adj['product_id']]);
        $prod = $pSt->fetch();
        $exSt = $pdo->prepare('SELECT * FROM inventory WHERE warehouse_id=? AND product_id=? AND batch_number=?');
        $exSt->execute([$adj['warehouse_id'], $adj['product_id'], $adj['batch_number']]);
        $existing = $exSt->fetch();
        if ($existing) {
            $nextQty = max(0.0, (float)$existing['qty_on_hand'] + (float)$adj['qty_change']);
            $pdo->prepare('UPDATE inventory SET qty_on_hand = ? WHERE id = ?')->execute([$nextQty, $existing['id']]);
        } elseif ((float)$adj['qty_change'] > 0) {
            $pdo->prepare('INSERT INTO inventory (warehouse_id, product_id, batch_number, qty_on_hand, unit_cost) VALUES (?, ?, ?, ?, ?)')->execute([$adj['warehouse_id'], $adj['product_id'], $adj['batch_number'], $adj['qty_change'], $prod['cost_price']]);
        }
        $pdo->prepare("INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, 'Adjustment', ?, ?, ?)")
            ->execute([$adj['warehouse_id'], $adj['product_id'], $adj['batch_number'], "Adjustment ({$adj['reason']})", $adj['qty_change'], $prod['cost_price'], $adj['adjustment_no'], $adj['notes'], $user['id']]);
        $val = round(abs((float)$adj['qty_change']) * (float)$prod['cost_price'], 2);
        if ($val > 0 && (float)$adj['qty_change'] < 0) {
            $erp->postJournalEntry(date('Y-m-d'), "Inventory Write-Off {$adj['adjustment_no']}: {$prod['name']}", 'Inventory', (string)$adj['adjustment_no'], null, (int)$user['id'], [
                ['accountCode' => '5100', 'debit' => $val, 'credit' => 0, 'memo' => (string)$adj['reason']],
                ['accountCode' => '1200', 'debit' => 0, 'credit' => $val, 'memo' => 'Stock adjustment reduction'],
            ]);
        }
        $pdo->prepare("UPDATE stock_adjustments SET status='Approved', approved_by=? WHERE id=?")->execute([$user['id'], $id]);
        Auth::audit($pdo, $user, 'Stock Adjustments', 'Approved Stock Adjustment', 'StockAdjustment', (string)$adj['adjustment_no']);
        $pdo->commit();
        jsonOut(['ok' => true]);
    }

    // ---------------- SUPPLIERS, PURCHASING & GRNs ----------------
    if ($endpoint === 'suppliers' && $method === 'GET') {
        jsonOut($pdo->query('SELECT s.*, (SELECT COUNT(*) FROM purchase_orders po WHERE po.supplier_id=s.id) AS po_count, (SELECT COALESCE(SUM(po.total_amount),0) FROM purchase_orders po WHERE po.supplier_id=s.id) AS total_ordered FROM suppliers s ORDER BY s.id ASC')->fetchAll());
    }
    if ($endpoint === 'suppliers' && $method === 'POST') {
        requirePerm($user, 'suppliers', 'create');
        if (empty($body['name']) || empty($body['contactPerson']) || empty($body['phone'])) {
            jsonOut(['error' => 'Supplier name, contact person, and phone are required.'], 400);
        }
        $code = 'SUP-' . random_int(100, 999);
        $pdo->prepare('INSERT INTO suppliers (code, name, contact_person, phone, email, address, tin_number, payment_terms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$code, trim((string)$body['name']), trim((string)$body['contactPerson']), trim((string)$body['phone']), $body['email'] ?: null, $body['address'] ?: null, $body['tinNumber'] ?: null, $body['paymentTerms'] ?: 'Net 30']);
        $sid = (int)$pdo->lastInsertId();
        Auth::audit($pdo, $user, 'Suppliers', 'Created Supplier', 'Supplier', $code, (string)$body['name']);
        $st = $pdo->prepare('SELECT * FROM suppliers WHERE id = ?');
        $st->execute([$sid]);
        jsonOut($st->fetch());
    }
    if ($endpoint === 'purchase-orders' && $method === 'GET') {
        $pos = $pdo->query('SELECT po.*, s.name AS supplier_name, s.phone AS supplier_phone, s.tin_number AS supplier_tin, s.address AS supplier_address, b.name AS branch_name, b.address AS branch_address, b.phone AS branch_phone, w.name AS warehouse_name, u.full_name AS created_by_name, u2.full_name AS approved_by_name FROM purchase_orders po JOIN suppliers s ON s.id=po.supplier_id JOIN branches b ON b.id=po.branch_id JOIN warehouses w ON w.id=po.warehouse_id LEFT JOIN users u ON u.id=po.created_by LEFT JOIN users u2 ON u2.id=po.approved_by ORDER BY po.id DESC')->fetchAll();
        $itSt = $pdo->prepare('SELECT i.*, p.name AS product_name, p.code AS product_code, p.unit FROM purchase_order_items i JOIN products p ON p.id=i.product_id WHERE i.po_id = ?');
        foreach ($pos as &$p) {
            $itSt->execute([$p['id']]);
            $p['items'] = $itSt->fetchAll();
        }
        jsonOut($pos);
    }
    if ($endpoint === 'purchase-orders' && $method === 'POST') {
        requirePerm($user, 'purchasing', 'create');
        $items = $body['items'] ?? [];
        if (empty($body['supplierId']) || empty($body['warehouseId']) || !is_array($items) || count($items) === 0) {
            jsonOut(['error' => 'Supplier, warehouse, and at least one line item are required.'], 400);
        }
        $pdo->beginTransaction();
        $sub = 0.0;
        $tax = 0.0;
        foreach ($items as $it) {
            $ls = (float)$it['qtyOrdered'] * (float)$it['unitCost'];
            $lt = $ls * ((float)($it['taxRate'] ?? 15) / 100);
            $sub += $ls;
            $tax += $lt;
        }
        $tot = round($sub + $tax, 2);
        $poNo = 'PO-' . date('Y') . '-' . random_int(200, 999);
        $pdo->prepare("INSERT INTO purchase_orders (po_number, supplier_id, branch_id, warehouse_id, order_date, expected_date, status, subtotal, tax_amount, total_amount, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, 'Pending Approval', ?, ?, ?, ?, ?)")
            ->execute([$poNo, (int)$body['supplierId'], (int)($body['branchId'] ?? 1), (int)$body['warehouseId'], date('Y-m-d'), $body['expectedDate'] ?: null, round($sub, 2), round($tax, 2), $tot, (string)($body['notes'] ?? ''), $user['id']]);
        $poId = (int)$pdo->lastInsertId();
        $ins = $pdo->prepare('INSERT INTO purchase_order_items (po_id, product_id, qty_ordered, unit_cost, tax_rate) VALUES (?, ?, ?, ?, ?)');
        foreach ($items as $it) {
            $ins->execute([$poId, (int)$it['productId'], (float)$it['qtyOrdered'], (float)$it['unitCost'], (float)($it['taxRate'] ?? 15)]);
        }
        $erp->createNotification('Purchase Order Pending Approval', "{$poNo} ({$tot} ETB) requires approval.", 'Warning', 'Purchasing');
        Auth::audit($pdo, $user, 'Purchasing', 'Created Purchase Order', 'PurchaseOrder', $poNo, "Total: {$tot} ETB");
        $pdo->commit();
        $out = $pdo->prepare('SELECT * FROM purchase_orders WHERE id = ?');
        $out->execute([$poId]);
        jsonOut($out->fetch());
    }
    if (preg_match('#^purchase-orders/(\d+)/approve$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'purchasing', 'approve');
        $id = (int)$m[1];
        $st = $pdo->prepare('SELECT * FROM purchase_orders WHERE id = ?');
        $st->execute([$id]);
        $po = $st->fetch();
        if (!$po || $po['status'] !== 'Pending Approval') {
            jsonOut(['error' => 'Purchase order not found or already processed.'], 400);
        }
        $pdo->prepare("UPDATE purchase_orders SET status='Approved', approved_by=? WHERE id=?")->execute([$user['id'], $id]);
        Auth::audit($pdo, $user, 'Purchasing', 'Approved Purchase Order', 'PurchaseOrder', (string)$po['po_number']);
        jsonOut(['ok' => true]);
    }
    if (preg_match('#^purchase-orders/(\d+)/receive$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'stock_receiving', 'create');
        $poId = (int)$m[1];
        $st = $pdo->prepare('SELECT * FROM purchase_orders WHERE id = ?');
        $st->execute([$poId]);
        $po = $st->fetch();
        if (!$po || !in_array($po['status'], ['Approved', 'Partially Received'], true)) {
            jsonOut(['error' => 'Purchase order must be Approved before goods receiving.'], 400);
        }
        $pdo->beginTransaction();
        $itSt = $pdo->prepare('SELECT * FROM purchase_order_items WHERE po_id = ?');
        $itSt->execute([$poId]);
        $grnNo = 'GRN-' . date('Y') . '-' . random_int(100, 999);
        $batchPrefix = (string)($body['batchPrefix'] ?: 'BATCH');
        $expDate = $body['expiryDate'] ?: null;
        $labels = [];
        foreach ($itSt->fetchAll() as $item) {
            $qty = (float)$item['qty_ordered'] - (float)$item['qty_received'];
            if ($qty <= 0) continue;
            $batchNo = "{$batchPrefix}-{$po['id']}-{$item['product_id']}";
            $pdo->prepare('INSERT INTO inventory (warehouse_id, product_id, batch_number, expiry_date, qty_on_hand, unit_cost) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE qty_on_hand = qty_on_hand + VALUES(qty_on_hand), unit_cost = VALUES(unit_cost), expiry_date = COALESCE(VALUES(expiry_date), expiry_date)')
                ->execute([$po['warehouse_id'], $item['product_id'], $batchNo, $expDate, $qty, $item['unit_cost']]);
            $pdo->prepare("INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by) VALUES (?, ?, ?, 'GRN Receive', ?, ?, 'GRN', ?, ?, ?)")
                ->execute([$po['warehouse_id'], $item['product_id'], $batchNo, $qty, $item['unit_cost'], $grnNo, (string)($body['notes'] ?: "Received from {$po['po_number']}"), $user['id']]);
            $pdo->prepare('UPDATE products SET cost_price = ? WHERE id = ?')->execute([$item['unit_cost'], $item['product_id']]);
            $pdo->prepare('UPDATE purchase_order_items SET qty_received = qty_ordered WHERE id = ?')->execute([$item['id']]);
            if (($body['generateBarcodes'] ?? true) !== false) {
                $pSt = $pdo->prepare('SELECT code, name FROM products WHERE id = ?');
                $pSt->execute([$item['product_id']]);
                $prod = $pSt->fetch();
                $barVal = "FKR-{$prod['code']}-{$batchNo}";
                $pdo->prepare("INSERT IGNORE INTO barcodes (product_id, barcode_value, format, batch_number, expiry_date) VALUES (?, ?, 'CODE128', ?, ?)")->execute([$item['product_id'], $barVal, $batchNo, $expDate]);
                $labels[] = ['productName' => $prod['name'], 'barcode' => $barVal, 'batchNumber' => $batchNo];
            }
        }
        $pdo->prepare('INSERT INTO goods_received_notes (grn_number, po_id, supplier_id, warehouse_id, received_date, total_value, received_by, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$grnNo, $poId, $po['supplier_id'], $po['warehouse_id'], date('Y-m-d'), $po['total_amount'], $user['id'], (string)($body['notes'] ?? '')]);
        $grnId = (int)$pdo->lastInsertId();
        $invNo = 'SINV-' . substr((string)time(), -5);
        $pdo->prepare("INSERT INTO supplier_invoices (invoice_no, supplier_id, grn_id, invoice_date, due_date, total_amount, paid_amount, status) VALUES (?, ?, ?, ?, ?, ?, 0, 'Unpaid')")
            ->execute([$invNo, $po['supplier_id'], $grnId, date('Y-m-d'), date('Y-m-d', strtotime('+30 days')), $po['total_amount']]);
        $pdo->prepare('UPDATE suppliers SET balance = balance + ? WHERE id = ?')->execute([$po['total_amount'], $po['supplier_id']]);
        $pdo->prepare("UPDATE purchase_orders SET status='Received' WHERE id=?")->execute([$poId]);
        $erp->postJournalEntry(date('Y-m-d'), "Goods Received {$grnNo} ({$po['po_number']})", 'Purchasing', $grnNo, (int)$po['branch_id'], (int)$user['id'], [
            ['accountCode' => '1200', 'debit' => (float)$po['total_amount'], 'credit' => 0, 'memo' => "Inventory received ({$grnNo})"],
            ['accountCode' => '2000', 'debit' => 0, 'credit' => (float)$po['total_amount'], 'memo' => "Accounts Payable ({$invNo})"],
        ]);
        Auth::audit($pdo, $user, 'Stock Receiving', 'Received Goods (GRN)', 'GRN', $grnNo, "PO: {$po['po_number']}");
        $pdo->commit();
        jsonOut(['ok' => true, 'grnNumber' => $grnNo, 'generatedLabels' => $labels]);
    }
    if ($endpoint === 'grns/direct' && $method === 'POST') {
        requirePerm($user, 'stock_receiving', 'create');
        $items = $body['items'] ?? [];
        $supId = (int)($body['supplierId'] ?? 0);
        $whId = (int)($body['warehouseId'] ?? 0);
        $bId = (int)($body['branchId'] ?? 1);
        $recDate = (string)($body['receivedDate'] ?: date('Y-m-d'));
        if (!$supId || !$whId || !is_array($items) || count($items) === 0) {
            jsonOut(['error' => 'Supplier, warehouse, and at least one received item are required.'], 400);
        }
        $pdo->beginTransaction();
        $sub = 0.0;
        $tax = 0.0;
        foreach ($items as $it) {
            $qty = (float)($it['qtyReceived'] ?? 0);
            $cost = (float)($it['unitCost'] ?? 0);
            if ($qty <= 0) {
                $pdo->rollBack();
                jsonOut(['error' => 'Received quantity must be positive for all line items.'], 400);
            }
            $ls = $qty * $cost;
            $lt = $ls * ((float)($it['taxRate'] ?? 15) / 100);
            $sub += $ls;
            $tax += $lt;
        }
        $tot = round($sub + $tax, 2);
        $suffix = random_int(100, 999) . substr((string)time(), -2);
        $poNo = 'PO-DIR-' . $suffix;
        $grnNo = 'GRN-' . date('Y') . '-' . $suffix;
        $pdo->prepare("INSERT INTO purchase_orders (po_number, supplier_id, branch_id, warehouse_id, order_date, expected_date, status, subtotal, tax_amount, total_amount, notes, created_by, approved_by) VALUES (?, ?, ?, ?, ?, ?, 'Received', ?, ?, ?, ?, ?, ?)")
            ->execute([$poNo, $supId, $bId, $whId, $recDate, $recDate, round($sub, 2), round($tax, 2), $tot, (string)($body['notes'] ?: 'Direct Receiving Order'), $user['id'], $user['id']]);
        $poId = (int)$pdo->lastInsertId();
        $insPoi = $pdo->prepare('INSERT INTO purchase_order_items (po_id, product_id, qty_ordered, qty_received, unit_cost, tax_rate) VALUES (?, ?, ?, ?, ?, ?)');
        $batchPrefix = (string)($body['batchPrefix'] ?: 'GRN');
        $expDate = $body['expiryDate'] ?: null;
        foreach ($items as $it) {
            $pid = (int)$it['productId'];
            $qty = (float)$it['qtyReceived'];
            $cost = (float)$it['unitCost'];
            $tr = (float)($it['taxRate'] ?? 15);
            $insPoi->execute([$poId, $pid, $qty, $qty, $cost, $tr]);
            $batchNo = "{$batchPrefix}-{$poId}-{$pid}";
            $pdo->prepare('INSERT INTO inventory (warehouse_id, product_id, batch_number, expiry_date, qty_on_hand, unit_cost) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE qty_on_hand = qty_on_hand + VALUES(qty_on_hand), unit_cost = VALUES(unit_cost), expiry_date = COALESCE(VALUES(expiry_date), expiry_date)')
                ->execute([$whId, $pid, $batchNo, $expDate, $qty, $cost]);
            $pdo->prepare("INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by) VALUES (?, ?, ?, 'GRN Receive', ?, ?, 'GRN', ?, ?, ?)")
                ->execute([$whId, $pid, $batchNo, $qty, $cost, $grnNo, (string)($body['notes'] ?: 'Direct receiving order'), $user['id']]);
            $pdo->prepare('UPDATE products SET cost_price = ? WHERE id = ?')->execute([$cost, $pid]);
            if (($body['generateBarcodes'] ?? true) !== false) {
                $pSt = $pdo->prepare('SELECT code FROM products WHERE id = ?');
                $pSt->execute([$pid]);
                $prod = $pSt->fetch();
                if ($prod) {
                    $barVal = "FKR-{$prod['code']}-{$batchNo}";
                    $pdo->prepare("INSERT IGNORE INTO barcodes (product_id, barcode_value, format, batch_number, expiry_date) VALUES (?, ?, 'CODE128', ?, ?)")->execute([$pid, $barVal, $batchNo, $expDate]);
                }
            }
        }
        $pdo->prepare('INSERT INTO goods_received_notes (grn_number, po_id, supplier_id, warehouse_id, received_date, total_value, received_by, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$grnNo, $poId, $supId, $whId, $recDate, $tot, $user['id'], (string)($body['notes'] ?? '')]);
        $grnId = (int)$pdo->lastInsertId();
        $invNo = 'SINV-' . substr((string)time(), -5);
        $pdo->prepare("INSERT INTO supplier_invoices (invoice_no, supplier_id, grn_id, invoice_date, due_date, total_amount, paid_amount, status) VALUES (?, ?, ?, ?, ?, ?, 0, 'Unpaid')")
            ->execute([$invNo, $supId, $grnId, $recDate, date('Y-m-d', strtotime('+30 days')), $tot]);
        $pdo->prepare('UPDATE suppliers SET balance = balance + ? WHERE id = ?')->execute([$tot, $supId]);
        $erp->postJournalEntry($recDate, "Direct Receiving Order {$grnNo}", 'Purchasing', $grnNo, $bId, (int)$user['id'], [
            ['accountCode' => '1200', 'debit' => $tot, 'credit' => 0, 'memo' => "Inventory received ({$grnNo})"],
            ['accountCode' => '2000', 'debit' => 0, 'credit' => $tot, 'memo' => "Accounts Payable ({$invNo})"],
        ]);
        Auth::audit($pdo, $user, 'Stock Receiving', 'Created Direct Receiving Order', 'GRN', $grnNo, "Total: {$tot} ETB");
        $pdo->commit();
        jsonOut(['ok' => true, 'grnNumber' => $grnNo, 'poNumber' => $poNo]);
    }
    if ($endpoint === 'grns' && $method === 'GET') {
        $grns = $pdo->query('SELECT g.*, po.po_number, po.order_date, po.subtotal, po.tax_amount, po.total_amount, po.branch_id, b.name AS branch_name, b.address AS branch_address, b.phone AS branch_phone, s.name AS supplier_name, s.phone AS supplier_phone, s.tin_number AS supplier_tin, w.name AS warehouse_name, u.full_name AS received_by_name, u2.full_name AS approved_by_name FROM goods_received_notes g JOIN purchase_orders po ON po.id=g.po_id JOIN branches b ON b.id=po.branch_id JOIN suppliers s ON s.id=g.supplier_id JOIN warehouses w ON w.id=g.warehouse_id LEFT JOIN users u ON u.id=g.received_by LEFT JOIN users u2 ON u2.id=po.approved_by ORDER BY g.id DESC')->fetchAll();
        $itSt = $pdo->prepare('SELECT i.*, p.name AS product_name, p.code AS product_code, p.unit, (SELECT sm.batch_number FROM stock_movements sm WHERE sm.reference_id = ? AND sm.product_id = i.product_id LIMIT 1) AS batch_number FROM purchase_order_items i JOIN products p ON p.id=i.product_id WHERE i.po_id = ?');
        foreach ($grns as &$g) {
            $itSt->execute([$g['grn_number'], $g['po_id']]);
            $g['items'] = $itSt->fetchAll();
        }
        jsonOut($grns);
    }

    // ---------------- STOCK ISSUING ORDERS (SIV) ----------------
    if ($endpoint === 'issue-orders' && $method === 'GET') {
        $orders = $pdo->query('SELECT io.*, b.name AS branch_name, b.address AS branch_address, b.phone AS branch_phone, w.name AS warehouse_name, u1.full_name AS requested_by_name, u2.full_name AS approved_by_name FROM stock_issue_orders io JOIN branches b ON b.id=io.branch_id JOIN warehouses w ON w.id=io.warehouse_id LEFT JOIN users u1 ON u1.id=io.requested_by LEFT JOIN users u2 ON u2.id=io.approved_by ORDER BY io.id DESC')->fetchAll();
        $itSt = $pdo->prepare('SELECT ii.*, p.name AS product_name, p.code AS product_code, p.unit FROM stock_issue_items ii JOIN products p ON p.id=ii.product_id WHERE ii.issue_id = ?');
        foreach ($orders as &$o) {
            $itSt->execute([$o['id']]);
            $o['items'] = $itSt->fetchAll();
        }
        jsonOut($orders);
    }
    if ($endpoint === 'issue-orders' && $method === 'POST') {
        requirePerm($user, 'stock_issuing', 'create');
        $whId = (int)($body['warehouseId'] ?? 0);
        $bId = (int)($body['branchId'] ?? 1);
        $dept = trim((string)($body['departmentName'] ?? ''));
        $rec = trim((string)($body['recipientName'] ?? ''));
        $dateStr = (string)($body['issueDate'] ?: date('Y-m-d'));
        $items = $body['items'] ?? [];
        if (!$whId || $dept === '' || $rec === '' || !is_array($items) || count($items) === 0) {
            jsonOut(['error' => 'Warehouse, department, recipient, and at least one item are required.'], 400);
        }
        $pdo->beginTransaction();
        $totCost = 0.0;
        $prep = [];
        foreach ($items as $it) {
            $pid = (int)($it['productId'] ?? 0);
            $qty = (float)($it['qty'] ?? 0);
            if (!$pid || $qty <= 0) {
                $pdo->rollBack();
                jsonOut(['error' => 'All issuing items must have a valid product and positive quantity.'], 400);
            }
            $pSt = $pdo->prepare('SELECT id, name, cost_price, unit FROM products WHERE id = ?');
            $pSt->execute([$pid]);
            $prod = $pSt->fetch();
            if (!$prod) {
                $pdo->rollBack();
                jsonOut(['error' => "Product ID {$pid} not found."], 404);
            }
            $aSt = $pdo->prepare('SELECT COALESCE(SUM(qty_on_hand),0) FROM inventory WHERE warehouse_id = ? AND product_id = ?');
            $aSt->execute([$whId, $pid]);
            $avail = (float)$aSt->fetchColumn();
            if ($avail < $qty) {
                $pdo->rollBack();
                jsonOut(['error' => "Insufficient stock for {$prod['name']}. Available: {$avail} {$prod['unit']}"], 400);
            }
            $uc = (float)$prod['cost_price'];
            $lt = round($qty * $uc, 2);
            $totCost += $lt;
            $prep[] = ['productId' => $pid, 'batchNumber' => trim((string)($it['batchNumber'] ?? '')) ?: 'AUTO-FIFO', 'qty' => $qty, 'unitCost' => $uc, 'lineTotal' => $lt];
        }
        $issNo = 'ISS-' . date('Y') . '-' . random_int(310, 999);
        $pdo->prepare("INSERT INTO stock_issue_orders (issue_number, branch_id, warehouse_id, department_name, recipient_name, issue_date, status, total_cost, notes, requested_by) VALUES (?, ?, ?, ?, ?, ?, 'Pending Approval', ?, ?, ?)")
            ->execute([$issNo, $bId, $whId, $dept, $rec, $dateStr, round($totCost, 2), (string)($body['notes'] ?? ''), $user['id']]);
        $issId = (int)$pdo->lastInsertId();
        $insItem = $pdo->prepare('INSERT INTO stock_issue_items (issue_id, product_id, batch_number, qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?)');
        foreach ($prep as $p) {
            $insItem->execute([$issId, $p['productId'], $p['batchNumber'], $p['qty'], $p['unitCost'], $p['lineTotal']]);
        }
        $erp->createNotification('Stock Issuing Order Pending Approval', "{$issNo} for {$dept} ({$totCost} ETB) awaits approval.", 'Info', 'Inventory');
        Auth::audit($pdo, $user, 'Stock Issuing', 'Created Issuing Order', 'StockIssueOrder', $issNo, "{$dept} -> {$rec}");
        $pdo->commit();
        $out = $pdo->prepare('SELECT * FROM stock_issue_orders WHERE id = ?');
        $out->execute([$issId]);
        jsonOut($out->fetch());
    }
    if (preg_match('#^issue-orders/(\d+)/approve$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'stock_issuing', 'approve');
        $id = (int)$m[1];
        $st = $pdo->prepare('SELECT * FROM stock_issue_orders WHERE id = ?');
        $st->execute([$id]);
        $ord = $st->fetch();
        if (!$ord || $ord['status'] !== 'Pending Approval') {
            jsonOut(['error' => 'Issuing order not found or already issued.'], 400);
        }
        $pdo->beginTransaction();
        $itSt = $pdo->prepare('SELECT * FROM stock_issue_items WHERE issue_id = ?');
        $itSt->execute([$id]);
        foreach ($itSt->fetchAll() as $item) {
            $pSt = $pdo->prepare('SELECT name, unit FROM products WHERE id = ?');
            $pSt->execute([$item['product_id']]);
            $prod = $pSt->fetch();
            $bSt = $pdo->prepare("SELECT * FROM inventory WHERE warehouse_id=? AND product_id=? AND qty_on_hand > 0 ORDER BY CASE WHEN batch_number=? THEN 0 ELSE 1 END, COALESCE(expiry_date, '9999-12-31') ASC, id ASC FOR UPDATE");
            $bSt->execute([$ord['warehouse_id'], $item['product_id'], $item['batch_number'] ?? '']);
            $batches = $bSt->fetchAll();
            $avail = 0.0;
            foreach ($batches as $b) $avail += (float)$b['qty_on_hand'];
            if ($avail < (float)$item['qty']) {
                $pdo->rollBack();
                jsonOut(['error' => "Insufficient stock for {$prod['name']}. Available: {$avail} {$prod['unit']}"], 400);
            }
            $rem = (float)$item['qty'];
            foreach ($batches as $batch) {
                if ($rem <= 0) break;
                $deduct = min((float)$batch['qty_on_hand'], $rem);
                $pdo->prepare('UPDATE inventory SET qty_on_hand = qty_on_hand - ? WHERE id = ?')->execute([$deduct, $batch['id']]);
                $pdo->prepare("INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by) VALUES (?, ?, ?, 'Stock Issue', ?, ?, 'IssueOrder', ?, ?, ?)")
                    ->execute([$ord['warehouse_id'], $item['product_id'], $batch['batch_number'], -$deduct, $batch['unit_cost'], $ord['issue_number'], "Issued to {$ord['department_name']} ({$ord['recipient_name']})", $user['id']]);
                $rem -= $deduct;
            }
        }
        $pdo->prepare("UPDATE stock_issue_orders SET status='Issued', approved_by=?, issued_at=NOW() WHERE id=?")->execute([$user['id'], $id]);
        Auth::audit($pdo, $user, 'Stock Issuing', 'Approved & Issued Stock Order', 'StockIssueOrder', (string)$ord['issue_number'], "Dept: {$ord['department_name']}");
        $pdo->commit();
        jsonOut(['ok' => true]);
    }
    if ($endpoint === 'supplier-invoices' && $method === 'GET') {
        jsonOut($pdo->query('SELECT si.*, s.name AS supplier_name FROM supplier_invoices si JOIN suppliers s ON s.id=si.supplier_id ORDER BY si.id DESC')->fetchAll());
    }
    if ($endpoint === 'supplier-payments' && $method === 'POST') {
        requirePerm($user, 'accounting', 'create');
        $invId = (int)($body['invoiceId'] ?? 0);
        $amt = (float)($body['amount'] ?? 0);
        $st = $pdo->prepare('SELECT * FROM supplier_invoices WHERE id = ?');
        $st->execute([$invId]);
        $inv = $st->fetch();
        if (!$inv || $amt <= 0) {
            jsonOut(['error' => 'Valid invoice and positive payment amount required.'], 400);
        }
        $sSt = $pdo->prepare('SELECT * FROM suppliers WHERE id = ?');
        $sSt->execute([$inv['supplier_id']]);
        $sup = $sSt->fetch();
        $pdo->beginTransaction();
        $newPaid = min((float)$inv['total_amount'], (float)$inv['paid_amount'] + $amt);
        $nextStatus = $newPaid >= (float)$inv['total_amount'] ? 'Paid' : 'Partial';
        $pdo->prepare('UPDATE supplier_invoices SET paid_amount=?, status=? WHERE id=?')->execute([$newPaid, $nextStatus, $invId]);
        $pdo->prepare('UPDATE suppliers SET balance = GREATEST(0, balance - ?) WHERE id = ?')->execute([$amt, $inv['supplier_id']]);
        $erp->postJournalEntry(date('Y-m-d'), "Supplier Payment {$inv['invoice_no']} ({$sup['name']})", 'Purchasing', (string)$inv['invoice_no'], null, (int)$user['id'], [
            ['accountCode' => '2000', 'debit' => $amt, 'credit' => 0, 'memo' => "Payable settlement {$inv['invoice_no']}"],
            ['accountCode' => (string)($body['paymentAccountCode'] ?? '1010'), 'debit' => 0, 'credit' => $amt, 'memo' => "Payment to {$sup['name']}"],
        ]);
        Auth::audit($pdo, $user, 'Purchasing', 'Paid Supplier Invoice', 'SupplierInvoice', (string)$inv['invoice_no'], "Amount: {$amt} ETB");
        $pdo->commit();
        jsonOut(['ok' => true]);
    }

    // ---------------- RECIPES & PRODUCTION ----------------
    if ($endpoint === 'recipes' && $method === 'GET') {
        $recs = $pdo->query('SELECT r.*, p.name AS product_name, p.code AS product_code, p.selling_price FROM recipes r JOIN products p ON p.id=r.product_id ORDER BY r.id ASC')->fetchAll();
        $ingSt = $pdo->prepare('SELECT ri.*, p.name AS ingredient_name, p.code AS ingredient_code, p.cost_price, p.unit AS stock_unit FROM recipe_ingredients ri JOIN products p ON p.id=ri.ingredient_product_id WHERE ri.recipe_id = ?');
        $verSt = $pdo->prepare('SELECT * FROM recipe_versions WHERE recipe_id = ? ORDER BY version DESC');
        foreach ($recs as &$r) {
            $ingSt->execute([$r['id']]);
            $r['ingredients'] = $ingSt->fetchAll();
            $verSt->execute([$r['id']]);
            $r['versions'] = $verSt->fetchAll();
        }
        jsonOut($recs);
    }
    if ($endpoint === 'recipes' && $method === 'POST') {
        requirePerm($user, 'recipes', 'create');
        $ings = $body['ingredients'] ?? [];
        if (empty($body['productId']) || empty($body['name']) || !is_array($ings) || count($ings) === 0) {
            jsonOut(['error' => 'Product, recipe name, and ingredients are required.'], 400);
        }
        $pdo->beginTransaction();
        $totalCost = 0.0;
        $pSt = $pdo->prepare('SELECT cost_price FROM products WHERE id = ?');
        foreach ($ings as $ing) {
            $pSt->execute([(int)$ing['ingredientProductId']]);
            $totalCost += (float)$pSt->fetchColumn() * (float)$ing['qty'];
        }
        $y = max(1.0, (float)($body['expectedYield'] ?? 1));
        $unitCost = round($totalCost / $y, 2);
        $code = 'REC-' . substr((string)time(), -5);
        $pdo->prepare('INSERT INTO recipes (code, product_id, name, version, expected_yield, yield_unit, prep_time_min, bake_time_min, instructions, total_ingredient_cost, unit_cost) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$code, (int)$body['productId'], trim((string)$body['name']), $y, $body['yieldUnit'] ?? 'pcs', (int)($body['prepTimeMin'] ?? 30), (int)($body['bakeTimeMin'] ?? 25), (string)($body['instructions'] ?? ''), round($totalCost, 2), $unitCost]);
        $recId = (int)$pdo->lastInsertId();
        $insIng = $pdo->prepare('INSERT INTO recipe_ingredients (recipe_id, ingredient_product_id, qty, unit) VALUES (?, ?, ?, ?)');
        foreach ($ings as $ing) {
            $insIng->execute([$recId, (int)$ing['ingredientProductId'], (float)$ing['qty'], $ing['unit'] ?? 'kg']);
        }
        $pdo->prepare('INSERT INTO recipe_versions (recipe_id, version, snapshot_json, changed_by) VALUES (?, 1, ?, ?)')->execute([$recId, json_encode(['expected_yield' => $y, 'unit_cost' => $unitCost, 'ingredients' => $ings]), $user['full_name']]);
        $pdo->prepare('UPDATE products SET cost_price = ? WHERE id = ?')->execute([$unitCost, (int)$body['productId']]);
        Auth::audit($pdo, $user, 'Recipes', 'Created Recipe', 'Recipe', $code, (string)$body['name']);
        $pdo->commit();
        $out = $pdo->prepare('SELECT * FROM recipes WHERE id = ?');
        $out->execute([$recId]);
        jsonOut($out->fetch());
    }
    if ($endpoint === 'production-orders' && $method === 'GET') {
        jsonOut($pdo->query('SELECT po.*, r.name AS recipe_name, r.expected_yield, r.unit_cost, p.name AS product_name, p.code AS product_code, p.unit, b.name AS branch_name, w.name AS warehouse_name FROM production_orders po JOIN recipes r ON r.id=po.recipe_id JOIN products p ON p.id=po.product_id JOIN branches b ON b.id=po.branch_id JOIN warehouses w ON w.id=po.warehouse_id ORDER BY po.id DESC')->fetchAll());
    }
    if ($endpoint === 'production-orders' && $method === 'POST') {
        requirePerm($user, 'production', 'create');
        $rSt = $pdo->prepare('SELECT * FROM recipes WHERE id = ?');
        $rSt->execute([(int)($body['recipeId'] ?? 0)]);
        $recipe = $rSt->fetch();
        $planned = (float)($body['plannedQty'] ?? 0);
        if (!$recipe || $planned <= 0) {
            jsonOut(['error' => 'Valid recipe and positive planned quantity are required.'], 400);
        }
        $orderNo = 'PRD-' . date('Y') . '-' . random_int(500, 999);
        $estCost = round($planned * (float)$recipe['unit_cost'], 2);
        $pdo->prepare("INSERT INTO production_orders (order_no, recipe_id, product_id, branch_id, warehouse_id, planned_qty, scheduled_date, assigned_staff, status, total_cost, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Planned', ?, ?, ?)")
            ->execute([$orderNo, $recipe['id'], $recipe['product_id'], (int)($body['branchId'] ?? 1), (int)($body['warehouseId'] ?? 1), $planned, $body['scheduledDate'] ?: date('Y-m-d'), $body['assignedStaff'] ?: 'Bakery Shift Team', $estCost, (string)($body['notes'] ?? ''), $user['id']]);
        $pid = (int)$pdo->lastInsertId();
        Auth::audit($pdo, $user, 'Production', 'Scheduled Production Order', 'ProductionOrder', $orderNo, "Planned: {$planned}");
        $out = $pdo->prepare('SELECT * FROM production_orders WHERE id = ?');
        $out->execute([$pid]);
        jsonOut($out->fetch());
    }
    if (preg_match('#^production-orders/(\d+)/start$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'production', 'edit');
        $pdo->prepare("UPDATE production_orders SET status='In Progress' WHERE id=? AND status='Planned'")->execute([(int)$m[1]]);
        jsonOut(['ok' => true]);
    }
    if (preg_match('#^production-orders/(\d+)/complete$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'production', 'approve');
        $id = (int)$m[1];
        $poSt = $pdo->prepare('SELECT * FROM production_orders WHERE id = ?');
        $poSt->execute([$id]);
        $po = $poSt->fetch();
        if (!$po || $po['status'] === 'Completed') {
            jsonOut(['error' => 'Production order not found or already completed.'], 400);
        }
        $rSt = $pdo->prepare('SELECT * FROM recipes WHERE id = ?');
        $rSt->execute([$po['recipe_id']]);
        $recipe = $rSt->fetch();
        $iSt = $pdo->prepare('SELECT * FROM recipe_ingredients WHERE recipe_id = ?');
        $iSt->execute([$recipe['id']]);
        $ings = $iSt->fetchAll();

        $actual = (float)($body['actualQty'] ?? $po['planned_qty']);
        $wastage = max(0.0, (float)($body['wastageQty'] ?? 0));
        $rawWh = (int)($body['rawWarehouseId'] ?? 2);
        $scale = (float)$po['planned_qty'] / max(1.0, (float)$recipe['expected_yield']);

        $pdo->beginTransaction();
        $actualIngCost = 0.0;
        $bSt = $pdo->prepare("SELECT * FROM inventory WHERE warehouse_id=? AND product_id=? AND qty_on_hand>0 ORDER BY COALESCE(expiry_date, '9999-12-31') ASC, id ASC FOR UPDATE");
        $pSt = $pdo->prepare('SELECT name, cost_price FROM products WHERE id = ?');
        foreach ($ings as $ing) {
            $reqQty = round((float)$ing['qty'] * $scale, 3);
            $bSt->execute([$rawWh, $ing['ingredient_product_id']]);
            $batches = $bSt->fetchAll();
            $pSt->execute([$ing['ingredient_product_id']]);
            $prod = $pSt->fetch();
            $avail = array_sum(array_map(static fn(array $b): float => (float)$b['qty_on_hand'], $batches));
            if ($avail < $reqQty) {
                $pdo->rollBack();
                jsonOut(['error' => "Insufficient raw ingredient: {$prod['name']}. Required {$reqQty}, Available {$avail}"], 400);
            }
            $rem = $reqQty;
            foreach ($batches as $b) {
                if ($rem <= 0) break;
                $deduct = min((float)$b['qty_on_hand'], $rem);
                $pdo->prepare('UPDATE inventory SET qty_on_hand = qty_on_hand - ? WHERE id = ?')->execute([$deduct, $b['id']]);
                $pdo->prepare("INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by) VALUES (?, ?, ?, 'Production Consume', ?, ?, 'Production', ?, ?, ?)")
                    ->execute([$rawWh, $ing['ingredient_product_id'], $b['batch_number'], -$deduct, $b['unit_cost'], $po['order_no'], "Consumed for {$po['order_no']}", $user['id']]);
                $actualIngCost += $deduct * (float)$b['unit_cost'];
                $rem -= $deduct;
            }
        }
        $expDate = date('Y-m-d', strtotime('+' . (int)($body['expiryDays'] ?? 3) . ' days'));
        $finBatch = 'PROD-' . $po['order_no'];
        $uCost = $actual > 0 ? round($actualIngCost / $actual, 2) : (float)$recipe['unit_cost'];
        $pdo->prepare('INSERT INTO inventory (warehouse_id, product_id, batch_number, expiry_date, qty_on_hand, unit_cost) VALUES (?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE qty_on_hand = qty_on_hand + VALUES(qty_on_hand)')
            ->execute([$po['warehouse_id'], $po['product_id'], $finBatch, $expDate, $actual, $uCost]);
        $pdo->prepare("INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by) VALUES (?, ?, ?, 'Production Output', ?, ?, 'Production', ?, ?, ?)")
            ->execute([$po['warehouse_id'], $po['product_id'], $finBatch, $actual, $uCost, $po['order_no'], "Finished batch produced ({$wastage} wasted)", $user['id']]);
        $wastageCost = round($wastage * (float)$recipe['unit_cost'], 2);
        $pdo->prepare("UPDATE production_orders SET status='Completed', actual_qty=?, wastage_qty=?, total_cost=?, completed_at=NOW() WHERE id=?")
            ->execute([$actual, $wastage, round($actualIngCost, 2), $id]);
        if ($wastageCost > 0) {
            $erp->postJournalEntry(date('Y-m-d'), "Production Wastage {$po['order_no']}", 'Production', (string)$po['order_no'], (int)$po['branch_id'], (int)$user['id'], [
                ['accountCode' => '5100', 'debit' => $wastageCost, 'credit' => 0, 'memo' => "Spoilage {$wastage} units"],
                ['accountCode' => '1200', 'debit' => 0, 'credit' => $wastageCost, 'memo' => 'Ingredient wastage relief'],
            ]);
        }
        Auth::audit($pdo, $user, 'Production', 'Completed Production Order', 'ProductionOrder', (string)$po['order_no'], "Actual: {$actual}, Wastage: {$wastage}");
        $pdo->commit();
        jsonOut(['ok' => true, 'actualQty' => $actual, 'wastageQty' => $wastage, 'totalCost' => round($actualIngCost, 2)]);
    }
    if ($endpoint === 'kitchen-consumptions' && $method === 'GET') {
        requirePerm($user, 'production', 'view');
        $where = ['1=1'];
        $params = [];
        if (!empty($_GET['branchId']) && $_GET['branchId'] !== 'all') {
            $where[] = 'kc.branch_id = ?';
            $params[] = (int)$_GET['branchId'];
        }
        if (!empty($_GET['dateFrom'])) {
            $where[] = 'kc.consumption_date >= ?';
            $params[] = substr((string)$_GET['dateFrom'], 0, 10);
        }
        if (!empty($_GET['dateTo'])) {
            $where[] = 'kc.consumption_date <= ?';
            $params[] = substr((string)$_GET['dateTo'], 0, 10);
        }
        $st = $pdo->prepare('SELECT kc.*, b.name AS branch_name, w.name AS warehouse_name, u.full_name AS created_by_name FROM kitchen_consumptions kc JOIN branches b ON b.id=kc.branch_id JOIN warehouses w ON w.id=kc.warehouse_id LEFT JOIN users u ON u.id=kc.created_by WHERE ' . implode(' AND ', $where) . ' ORDER BY kc.consumption_date DESC, kc.id DESC');
        $st->execute($params);
        $rows = $st->fetchAll();
        $itSt = $pdo->prepare('SELECT kci.*, p.name AS product_name, p.code AS product_code, p.product_type FROM kitchen_consumption_items kci JOIN products p ON p.id=kci.product_id WHERE kci.consumption_id=? ORDER BY kci.id ASC');
        foreach ($rows as &$r) {
            $itSt->execute([$r['id']]);
            $r['items'] = $itSt->fetchAll();
        }
        jsonOut($rows);
    }
    if ($endpoint === 'kitchen-consumptions' && $method === 'POST') {
        requirePerm($user, 'production', 'create');
        $whId = (int)($body['warehouseId'] ?? 0);
        $dateStr = substr((string)($body['consumptionDate'] ?? date('Y-m-d')), 0, 10);
        $items = $body['items'] ?? [];
        if ($whId <= 0 || !$dateStr || !is_array($items) || count($items) === 0) {
            jsonOut(['error' => 'Store, consumption date, and at least one material item are required.'], 400);
        }
        $whSt = $pdo->prepare('SELECT id, branch_id FROM warehouses WHERE id = ?');
        $whSt->execute([$whId]);
        $whRow = $whSt->fetch();
        if (!$whRow) {
            jsonOut(['error' => 'Selected raw material store was not found.'], 400);
        }
        $bId = (int)($body['branchId'] ?? $whRow['branch_id'] ?? 1);
        $section = trim((string)($body['kitchenSection'] ?? 'Main Bakery Kitchen'));
        $recorder = trim((string)($body['recordedByName'] ?? $user['full_name']));
        $shouldDeduct = ($body['deductStock'] ?? true) !== false && ($body['deductStock'] ?? 1) !== 0;
        $consumptionNo = 'KTC-' . substr($dateStr, 0, 4) . '-' . random_int(1000, 9999);

        $pdo->beginTransaction();
        $totalCost = 0.0;
        $prepared = [];
        $pSt = $pdo->prepare('SELECT id, name, unit, cost_price FROM products WHERE id = ?');
        $bSt = $pdo->prepare("SELECT * FROM inventory WHERE warehouse_id=? AND product_id=? AND qty_on_hand>0 ORDER BY COALESCE(expiry_date, '9999-12-31') ASC, id ASC FOR UPDATE");

        foreach ($items as $it) {
            $prodId = (int)($it['productId'] ?? 0);
            $qty = (float)($it['qty'] ?? 0);
            if ($prodId <= 0 || $qty <= 0) {
                $pdo->rollBack();
                jsonOut(['error' => 'Every consumed material row must have a valid item and positive quantity.'], 400);
            }
            $pSt->execute([$prodId]);
            $prod = $pSt->fetch();
            if (!$prod) {
                $pdo->rollBack();
                jsonOut(['error' => "Product ID {$prodId} not found."], 400);
            }
            $unitLabel = trim((string)($it['unit'] ?? $prod['unit'] ?? 'kg'));
            $effUnitCost = (float)($it['unitCost'] ?? 0) > 0 ? (float)$it['unitCost'] : (float)$prod['cost_price'];
            $lineTotal = 0.0;

            if ($shouldDeduct) {
                $bSt->execute([$whId, $prodId]);
                $batches = $bSt->fetchAll();
                $avail = array_sum(array_map(static fn(array $b): float => (float)$b['qty_on_hand'], $batches));
                if ($avail < $qty) {
                    $pdo->rollBack();
                    jsonOut(['error' => "Insufficient stock in selected store for {$prod['name']}. Available: {$avail} {$prod['unit']}."], 400);
                }
                $rem = $qty;
                foreach ($batches as $b) {
                    if ($rem <= 0) break;
                    $deduct = min((float)$b['qty_on_hand'], $rem);
                    $pdo->prepare('UPDATE inventory SET qty_on_hand = qty_on_hand - ? WHERE id = ?')->execute([$deduct, $b['id']]);
                    $bCost = (float)($b['unit_cost'] ?: $effUnitCost);
                    $pdo->prepare("INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by) VALUES (?, ?, ?, 'Kitchen Consumption', ?, ?, 'KitchenConsumption', ?, ?, ?)")
                        ->execute([$whId, $prodId, $b['batch_number'], -$deduct, $bCost, $consumptionNo, "{$section} ({$dateStr})", $user['id']]);
                    $lineTotal += $deduct * $bCost;
                    $rem -= $deduct;
                }
                $lineTotal = round($lineTotal, 2);
                $effUnitCost = round($lineTotal / $qty, 2);
            } else {
                $lineTotal = round($qty * $effUnitCost, 2);
            }
            $totalCost += $lineTotal;
            $prepared[] = ['productId' => $prodId, 'qty' => $qty, 'unit' => $unitLabel, 'unitCost' => $effUnitCost, 'lineTotal' => $lineTotal, 'notes' => trim((string)($it['notes'] ?? ''))];
        }

        $totalCost = round($totalCost, 2);
        $pdo->prepare('INSERT INTO kitchen_consumptions (consumption_no, branch_id, warehouse_id, consumption_date, kitchen_section, recorded_by_name, total_cost, deduct_stock, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$consumptionNo, $bId, $whId, $dateStr, $section, $recorder, $totalCost, $shouldDeduct ? 1 : 0, trim((string)($body['notes'] ?? '')), $user['id']]);
        $kcId = (int)$pdo->lastInsertId();

        $insIt = $pdo->prepare('INSERT INTO kitchen_consumption_items (consumption_id, product_id, qty, unit, unit_cost, line_total, notes) VALUES (?, ?, ?, ?, ?, ?, ?)');
        foreach ($prepared as $p) {
            $insIt->execute([$kcId, $p['productId'], $p['qty'], $p['unit'], $p['unitCost'], $p['lineTotal'], $p['notes']]);
        }

        if ($shouldDeduct && $totalCost > 0) {
            $has5200 = $pdo->query("SELECT id FROM accounts WHERE code='5200'")->fetch();
            $expCode = $has5200 ? '5200' : '5100';
            $erp->postJournalEntry($dateStr, "Daily Kitchen Consumption {$consumptionNo} ({$section})", 'Production', $consumptionNo, $bId, (int)$user['id'], [
                ['accountCode' => $expCode, 'debit' => $totalCost, 'credit' => 0, 'memo' => "{$section} daily materials used"],
                ['accountCode' => '1200', 'debit' => 0, 'credit' => $totalCost, 'memo' => 'Raw kitchen stock consumed'],
            ]);
        }
        Auth::audit($pdo, $user, 'Production', 'Logged Daily Kitchen Consumption', 'KitchenConsumption', $consumptionNo, "{$section} · {$totalCost} ETB");
        $pdo->commit();

        $outSt = $pdo->prepare('SELECT kc.*, b.name AS branch_name, w.name AS warehouse_name, u.full_name AS created_by_name FROM kitchen_consumptions kc JOIN branches b ON b.id=kc.branch_id JOIN warehouses w ON w.id=kc.warehouse_id LEFT JOIN users u ON u.id=kc.created_by WHERE kc.id=?');
        $outSt->execute([$kcId]);
        $out = $outSt->fetch();
        $itSt = $pdo->prepare('SELECT kci.*, p.name AS product_name, p.code AS product_code, p.product_type FROM kitchen_consumption_items kci JOIN products p ON p.id=kci.product_id WHERE kci.consumption_id=?');
        $itSt->execute([$kcId]);
        $out['items'] = $itSt->fetchAll();
        jsonOut($out, 201);
    }
    if (preg_match('#^kitchen-consumptions/(\d+)$#', $endpoint, $m) && $method === 'DELETE') {
        requirePerm($user, 'production', 'delete');
        $id = (int)$m[1];
        $st = $pdo->prepare('SELECT * FROM kitchen_consumptions WHERE id = ?');
        $st->execute([$id]);
        $ex = $st->fetch();
        if (!$ex) {
            jsonOut(['error' => 'Kitchen consumption record not found.'], 404);
        }
        $pdo->prepare('DELETE FROM kitchen_consumptions WHERE id = ?')->execute([$id]);
        Auth::audit($pdo, $user, 'Production', 'Deleted Kitchen Consumption Log', 'KitchenConsumption', (string)$ex['consumption_no'], (string)$ex['consumption_date']);
        jsonOut(['ok' => true]);
    }

    // ---------------- HR, ATTENDANCE, LEAVE & PAYROLL ----------------
    if ($endpoint === 'departments') {
        jsonOut($pdo->query('SELECT * FROM departments ORDER BY id ASC')->fetchAll());
    }
    if ($endpoint === 'employees' && $method === 'GET') {
        requirePerm($user, 'employees', 'view');
        jsonOut($pdo->query("SELECT e.*, d.name AS department_name, b.name AS branch_name, (SELECT COUNT(*) FROM leave_requests lr WHERE lr.employee_id=e.id AND lr.status='Pending') AS pending_leaves FROM employees e JOIN departments d ON d.id=e.department_id JOIN branches b ON b.id=e.branch_id ORDER BY e.id ASC")->fetchAll());
    }
    if ($endpoint === 'employees' && $method === 'POST') {
        requirePerm($user, 'employees', 'create');
        if (empty($body['fullName']) || empty($body['phone']) || empty($body['departmentId']) || empty($body['branchId']) || empty($body['position'])) {
            jsonOut(['error' => 'Full name, phone, department, branch, and position are required.'], 400);
        }
        $code = 'EMP-' . random_int(100, 999);
        $pdo->prepare('INSERT INTO employees (emp_code, id_number, full_name, phone, email, address, emergency_contact, department_id, branch_id, position, hire_date, contract_type, basic_salary, housing_allowance, transport_allowance, bank_name, bank_account_number, photo_url, cv_data_url, cv_filename) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
            ->execute([$code, !empty($body['idNumber']) ? trim((string)$body['idNumber']) : null, trim((string)$body['fullName']), trim((string)$body['phone']), !empty($body['email']) ? $body['email'] : null, !empty($body['address']) ? $body['address'] : null, !empty($body['emergencyContact']) ? $body['emergencyContact'] : null, (int)$body['departmentId'], (int)$body['branchId'], trim((string)$body['position']), !empty($body['hireDate']) ? $body['hireDate'] : date('Y-m-d'), !empty($body['contractType']) ? $body['contractType'] : 'Permanent', (float)($body['basicSalary'] ?? 0), (float)($body['housingAllowance'] ?? 0), (float)($body['transportAllowance'] ?? 0), !empty($body['bankName']) ? trim((string)$body['bankName']) : null, !empty($body['bankAccountNumber']) ? trim((string)$body['bankAccountNumber']) : null, !empty($body['photoUrl']) ? $body['photoUrl'] : null, !empty($body['cvDataUrl']) ? $body['cvDataUrl'] : null, !empty($body['cvFilename']) ? $body['cvFilename'] : null]);
        $eid = (int)$pdo->lastInsertId();
        Auth::audit($pdo, $user, 'HR', 'Hired Employee', 'Employee', $code, (string)$body['fullName']);
        $st = $pdo->prepare("SELECT e.*, d.name AS department_name, b.name AS branch_name, (SELECT COUNT(*) FROM leave_requests lr WHERE lr.employee_id=e.id AND lr.status='Pending') AS pending_leaves FROM employees e JOIN departments d ON d.id=e.department_id JOIN branches b ON b.id=e.branch_id WHERE e.id = ?");
        $st->execute([$eid]);
        jsonOut($st->fetch());
    }
    if (preg_match('#^employees/(\d+)$#', $endpoint, $m) && $method === 'PUT') {
        requirePerm($user, 'employees', 'edit');
        $eid = (int)$m[1];
        $st = $pdo->prepare('SELECT * FROM employees WHERE id = ?');
        $st->execute([$eid]);
        $ex = $st->fetch();
        if (!$ex) {
            jsonOut(['error' => 'Employee not found.'], 404);
        }
        $pdo->prepare('UPDATE employees SET id_number=?, full_name=?, phone=?, email=?, address=?, emergency_contact=?, department_id=?, branch_id=?, position=?, hire_date=?, contract_type=?, basic_salary=?, housing_allowance=?, transport_allowance=?, bank_name=?, bank_account_number=?, photo_url=?, cv_data_url=?, cv_filename=? WHERE id=?')
            ->execute([
                array_key_exists('idNumber', $body) ? ($body['idNumber'] ? trim((string)$body['idNumber']) : null) : ($ex['id_number'] ?? null),
                !empty($body['fullName']) ? trim((string)$body['fullName']) : $ex['full_name'],
                !empty($body['phone']) ? trim((string)$body['phone']) : $ex['phone'],
                array_key_exists('email', $body) ? ($body['email'] ?: null) : $ex['email'],
                array_key_exists('address', $body) ? ($body['address'] ?: null) : $ex['address'],
                array_key_exists('emergencyContact', $body) ? ($body['emergencyContact'] ?: null) : $ex['emergency_contact'],
                !empty($body['departmentId']) ? (int)$body['departmentId'] : (int)$ex['department_id'],
                !empty($body['branchId']) ? (int)$body['branchId'] : (int)$ex['branch_id'],
                !empty($body['position']) ? trim((string)$body['position']) : $ex['position'],
                !empty($body['hireDate']) ? $body['hireDate'] : $ex['hire_date'],
                !empty($body['contractType']) ? $body['contractType'] : $ex['contract_type'],
                array_key_exists('basicSalary', $body) ? (float)$body['basicSalary'] : (float)$ex['basic_salary'],
                array_key_exists('housingAllowance', $body) ? (float)$body['housingAllowance'] : (float)$ex['housing_allowance'],
                array_key_exists('transportAllowance', $body) ? (float)$body['transportAllowance'] : (float)$ex['transport_allowance'],
                array_key_exists('bankName', $body) ? ($body['bankName'] ? trim((string)$body['bankName']) : null) : ($ex['bank_name'] ?? null),
                array_key_exists('bankAccountNumber', $body) ? ($body['bankAccountNumber'] ? trim((string)$body['bankAccountNumber']) : null) : ($ex['bank_account_number'] ?? null),
                array_key_exists('photoUrl', $body) ? ($body['photoUrl'] ?: null) : $ex['photo_url'],
                array_key_exists('cvDataUrl', $body) ? ($body['cvDataUrl'] ?: null) : $ex['cv_data_url'],
                array_key_exists('cvFilename', $body) ? ($body['cvFilename'] ?: null) : $ex['cv_filename'],
                $eid,
            ]);
        Auth::audit($pdo, $user, 'HR', 'Updated Employee Profile', 'Employee', (string)$ex['emp_code'], (string)($body['fullName'] ?? $ex['full_name']));
        $out = $pdo->prepare("SELECT e.*, d.name AS department_name, b.name AS branch_name, (SELECT COUNT(*) FROM leave_requests lr WHERE lr.employee_id=e.id AND lr.status='Pending') AS pending_leaves FROM employees e JOIN departments d ON d.id=e.department_id JOIN branches b ON b.id=e.branch_id WHERE e.id = ?");
        $out->execute([$eid]);
        jsonOut($out->fetch());
    }
    if ($endpoint === 'hr-records' && $method === 'GET') {
        requirePerm($user, 'hr', 'view');
        jsonOut($pdo->query('SELECT hr.*, e.full_name, e.emp_code FROM hr_records hr JOIN employees e ON e.id=hr.employee_id ORDER BY hr.id DESC')->fetchAll());
    }
    if ($endpoint === 'hr-records' && $method === 'POST') {
        requirePerm($user, 'hr', 'create');
        $pdo->prepare('INSERT INTO hr_records (employee_id, record_type, title, record_date, score_or_outcome, notes) VALUES (?, ?, ?, ?, ?, ?)')->execute([(int)$body['employeeId'], $body['recordType'] ?? 'Performance', $body['title'] ?? '', $body['recordDate'] ?: date('Y-m-d'), $body['scoreOrOutcome'] ?? '', $body['notes'] ?? '']);
        $id = (int)$pdo->lastInsertId();
        $st = $pdo->prepare('SELECT * FROM hr_records WHERE id = ?');
        $st->execute([$id]);
        jsonOut($st->fetch());
    }
    if ($endpoint === 'attendance' && $method === 'GET') {
        $d = !empty($_GET['date']) ? (string)$_GET['date'] : date('Y-m-d');
        $st = $pdo->prepare('SELECT a.*, e.full_name, e.emp_code, e.position, d.name AS department_name FROM attendance a JOIN employees e ON e.id=a.employee_id JOIN departments d ON d.id=e.department_id WHERE a.work_date=? ORDER BY e.id ASC');
        $st->execute([$d]);
        jsonOut($st->fetchAll());
    }
    if ($endpoint === 'attendance' && $method === 'POST') {
        requirePerm($user, 'attendance', 'create');
        $d = $body['workDate'] ?: date('Y-m-d');
        $pdo->prepare('INSERT INTO attendance (employee_id, work_date, clock_in, clock_out, status, late_minutes, overtime_hours, shift_name) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE clock_in=COALESCE(VALUES(clock_in), clock_in), clock_out=COALESCE(VALUES(clock_out), clock_out), status=VALUES(status), late_minutes=VALUES(late_minutes), overtime_hours=VALUES(overtime_hours)')
            ->execute([(int)$body['employeeId'], $d, $body['clockIn'] ?: null, $body['clockOut'] ?: null, $body['status'] ?? 'Present', (int)($body['lateMinutes'] ?? 0), (float)($body['overtimeHours'] ?? 0), $body['shiftName'] ?? 'Morning Shift']);
        Auth::audit($pdo, $user, 'Attendance', 'Recorded Attendance', 'Employee', (string)$body['employeeId'], $d);
        jsonOut(['ok' => true]);
    }
    if ($endpoint === 'leave-requests' && $method === 'GET') {
        jsonOut($pdo->query('SELECT l.*, e.full_name, e.emp_code, e.leave_balance, d.name AS department_name FROM leave_requests l JOIN employees e ON e.id=l.employee_id JOIN departments d ON d.id=e.department_id ORDER BY l.id DESC')->fetchAll());
    }
    if ($endpoint === 'leave-requests' && $method === 'POST') {
        requirePerm($user, 'leave', 'create');
        if (empty($body['employeeId']) || empty($body['startDate']) || empty($body['endDate']) || empty($body['reason'])) {
            jsonOut(['error' => 'Employee, start date, end date, and reason are required.'], 400);
        }
        $pdo->prepare("INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, days_count, reason, status) VALUES (?, ?, ?, ?, ?, ?, 'Pending')")
            ->execute([(int)$body['employeeId'], $body['leaveType'] ?? 'Annual Leave', $body['startDate'], $body['endDate'], max(1, (int)($body['daysCount'] ?? 1)), trim((string)$body['reason'])]);
        $id = (int)$pdo->lastInsertId();
        $st = $pdo->prepare('SELECT l.*, e.full_name, e.emp_code, e.leave_balance, d.name AS department_name FROM leave_requests l JOIN employees e ON e.id=l.employee_id JOIN departments d ON d.id=e.department_id WHERE l.id = ?');
        $st->execute([$id]);
        jsonOut($st->fetch());
    }
    if (preg_match('#^leave-requests/(\d+)/decide$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'leave', 'approve');
        $id = (int)$m[1];
        $st = $pdo->prepare('SELECT * FROM leave_requests WHERE id = ?');
        $st->execute([$id]);
        $lr = $st->fetch();
        if (!$lr || $lr['status'] !== 'Pending') {
            jsonOut(['error' => 'Leave request not found or already decided.'], 400);
        }
        $next = ($body['decision'] ?? '') === 'Approved' ? 'Approved' : 'Rejected';
        $pdo->prepare('UPDATE leave_requests SET status=?, approved_by=? WHERE id=?')->execute([$next, $user['id'], $id]);
        if ($next === 'Approved' && $lr['leave_type'] === 'Annual Leave') {
            $pdo->prepare('UPDATE employees SET leave_balance = GREATEST(0, leave_balance - ?) WHERE id = ?')->execute([$lr['days_count'], $lr['employee_id']]);
        }
        jsonOut(['ok' => true]);
    }
    if ($endpoint === 'payroll' && $method === 'GET') {
        requirePerm($user, 'payroll', 'view');
        $runs = $pdo->query('SELECT pr.*, b.name AS branch_name, u.full_name AS created_by_name FROM payroll_runs pr LEFT JOIN branches b ON b.id=pr.branch_id LEFT JOIN users u ON u.id=pr.created_by ORDER BY pr.id DESC')->fetchAll();
        $itSt = $pdo->prepare('SELECT pi.*, e.full_name, e.emp_code, e.id_number, e.bank_name, e.bank_account_number, e.position, d.name AS department_name FROM payroll_items pi JOIN employees e ON e.id=pi.employee_id JOIN departments d ON d.id=e.department_id WHERE pi.payroll_id = ?');
        foreach ($runs as &$r) {
            $itSt->execute([$r['id']]);
            $r['items'] = $itSt->fetchAll();
        }
        jsonOut($runs);
    }
    if ($endpoint === 'payroll' && $method === 'POST') {
        requirePerm($user, 'payroll', 'create');
        $period = (string)($body['periodMonth'] ?: date('Y-m'));
        $bId = !empty($body['branchId']) ? (int)$body['branchId'] : null;
        $empSql = "SELECT * FROM employees WHERE status='Active'" . ($bId ? ' AND branch_id = ?' : '');
        $eSt = $pdo->prepare($empSql);
        $eSt->execute($bId ? [$bId] : []);
        $emps = $eSt->fetchAll();
        if (count($emps) === 0) {
            jsonOut(['error' => 'No active employees found for payroll run.'], 400);
        }
        $pdo->beginTransaction();
        $payNo = "PAY-{$period}-" . random_int(10, 89);
        $pdo->prepare("INSERT INTO payroll_runs (payroll_no, period_month, branch_id, status, created_by) VALUES (?, ?, ?, 'Draft', ?)")->execute([$payNo, $period, $bId, $user['id']]);
        $pid = (int)$pdo->lastInsertId();
        $totGross = 0.0;
        $totDed = 0.0;
        $totNet = 0.0;
        $otSt = $pdo->prepare("SELECT COALESCE(SUM(overtime_hours),0) FROM attendance WHERE employee_id=? AND DATE_FORMAT(work_date,'%Y-%m')=?");
        $insItem = $pdo->prepare('INSERT INTO payroll_items (payroll_id, employee_id, basic_salary, allowances, overtime_pay, bonuses, tax_deduction, pension_deduction, advances, net_salary) VALUES (?, ?, ?, ?, ?, 0, ?, ?, 0, ?)');
        foreach ($emps as $e) {
            $allow = (float)$e['housing_allowance'] + (float)$e['transport_allowance'];
            $otSt->execute([$e['id'], $period]);
            $otHrs = (float)$otSt->fetchColumn();
            $otPay = round(((float)$e['basic_salary'] / 160.0) * 1.5 * $otHrs, 2);
            $gross = (float)$e['basic_salary'] + $allow + $otPay;
            $tax = round(ErpController::computeEthiopianIncomeTax((float)$e['basic_salary'] + $otPay + (float)$e['housing_allowance']), 2);
            $pension = round((float)$e['basic_salary'] * 0.07, 2);
            $net = round($gross - $tax - $pension, 2);
            $totGross += $gross;
            $totDed += $tax + $pension;
            $totNet += $net;
            $insItem->execute([$pid, $e['id'], $e['basic_salary'], $allow, $otPay, $tax, $pension, $net]);
        }
        $pdo->prepare('UPDATE payroll_runs SET total_gross=?, total_deductions=?, total_net=? WHERE id=?')->execute([round($totGross, 2), round($totDed, 2), round($totNet, 2), $pid]);
        Auth::audit($pdo, $user, 'Payroll', 'Generated Monthly Payroll', 'PayrollRun', $payNo, "Net: {$totNet} ETB");
        $pdo->commit();
        $out = $pdo->prepare('SELECT * FROM payroll_runs WHERE id = ?');
        $out->execute([$pid]);
        jsonOut($out->fetch());
    }
    if (preg_match('#^payroll/(\d+)/approve$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'payroll', 'approve');
        $id = (int)$m[1];
        $st = $pdo->prepare('SELECT * FROM payroll_runs WHERE id = ?');
        $st->execute([$id]);
        $pr = $st->fetch();
        if (!$pr || $pr['status'] === 'Approved') {
            jsonOut(['error' => 'Payroll run not found or already approved.'], 400);
        }
        $pdo->beginTransaction();
        $pdo->prepare("UPDATE payroll_runs SET status='Approved', approved_by=? WHERE id=?")->execute([$user['id'], $id]);
        $erp->postJournalEntry(date('Y-m-d'), "Payroll Approval {$pr['payroll_no']} ({$pr['period_month']})", 'Payroll', (string)$pr['payroll_no'], $pr['branch_id'] ? (int)$pr['branch_id'] : null, (int)$user['id'], [
            ['accountCode' => '6000', 'debit' => (float)$pr['total_gross'], 'credit' => 0, 'memo' => "Gross Salaries ({$pr['period_month']})"],
            ['accountCode' => '2200', 'debit' => 0, 'credit' => (float)$pr['total_net'], 'memo' => 'Net Salaries Payable'],
            ['accountCode' => '2100', 'debit' => 0, 'credit' => (float)$pr['total_deductions'], 'memo' => 'Income Tax & Pension Withheld'],
        ]);
        Auth::audit($pdo, $user, 'Payroll', 'Approved & Posted Payroll', 'PayrollRun', (string)$pr['payroll_no']);
        $pdo->commit();
        jsonOut(['ok' => true]);
    }

    // ---------------- ACCOUNTING, EXPENSES & REPORTS ----------------
    if ($endpoint === 'accounting/accounts' && $method === 'GET') {
        requirePerm($user, 'accounting', 'view');
        jsonOut($pdo->query('SELECT * FROM accounts ORDER BY code ASC')->fetchAll());
    }
    if ($endpoint === 'accounting/accounts' && $method === 'POST') {
        requirePerm($user, 'accounting', 'create');
        $code = trim((string)($body['code'] ?? ''));
        $name = trim((string)($body['name'] ?? ''));
        $type = (string)($body['accountType'] ?? '');
        if ($code === '' || $name === '' || $type === '') {
            jsonOut(['error' => 'Account code, name, and type are required.'], 400);
        }
        $nb = $body['normalBalance'] ?: (in_array($type, ['Asset', 'Expense'], true) ? 'Debit' : 'Credit');
        $pdo->prepare('INSERT INTO accounts (code, name, account_type, normal_balance, balance) VALUES (?, ?, ?, ?, 0)')->execute([$code, $name, $type, $nb]);
        $id = (int)$pdo->lastInsertId();
        $st = $pdo->prepare('SELECT * FROM accounts WHERE id = ?');
        $st->execute([$id]);
        jsonOut($st->fetch());
    }
    if ($endpoint === 'accounting/journal-entries' && $method === 'GET') {
        requirePerm($user, 'accounting', 'view');
        $entries = $pdo->query('SELECT je.*, u.full_name AS created_by_name, b.name AS branch_name FROM journal_entries je LEFT JOIN users u ON u.id=je.created_by LEFT JOIN branches b ON b.id=je.branch_id ORDER BY je.id DESC LIMIT 60')->fetchAll();
        $lSt = $pdo->prepare('SELECT jl.*, a.code AS account_code, a.name AS account_name FROM journal_lines jl JOIN accounts a ON a.id=jl.account_id WHERE jl.journal_id = ?');
        foreach ($entries as &$e) {
            $lSt->execute([$e['id']]);
            $e['lines'] = $lSt->fetchAll();
        }
        jsonOut($entries);
    }
    if ($endpoint === 'accounting/journal-entries' && $method === 'POST') {
        requirePerm($user, 'accounting', 'create');
        $lines = $body['lines'] ?? [];
        if (empty($body['description']) || !is_array($lines) || count($lines) < 2) {
            jsonOut(['error' => 'Description and at least 2 balanced journal lines are required.'], 400);
        }
        $pdo->beginTransaction();
        $jid = $erp->postJournalEntry($body['entryDate'] ?: date('Y-m-d'), (string)$body['description'], 'Manual Journal', 'MAN', !empty($body['branchId']) ? (int)$body['branchId'] : null, (int)$user['id'], $lines);
        Auth::audit($pdo, $user, 'Accounting', 'Posted Journal Entry', 'JournalEntry', (string)$jid, (string)$body['description']);
        $pdo->commit();
        jsonOut(['ok' => true, 'id' => $jid]);
    }
    if ($endpoint === 'accounting/statements') {
        requirePerm($user, 'financial_reports', 'view');
        $accs = $pdo->query('SELECT * FROM accounts ORDER BY code ASC')->fetchAll();
        $rev = array_values(array_filter($accs, static fn($a) => $a['account_type'] === 'Revenue'));
        $exp = array_values(array_filter($accs, static fn($a) => $a['account_type'] === 'Expense'));
        $ast = array_values(array_filter($accs, static fn($a) => $a['account_type'] === 'Asset'));
        $lib = array_values(array_filter($accs, static fn($a) => $a['account_type'] === 'Liability'));
        $eq = array_values(array_filter($accs, static fn($a) => $a['account_type'] === 'Equity'));
        $totRev = array_sum(array_map(static fn($a) => $a['normal_balance'] === 'Credit' ? (float)$a['balance'] : -(float)$a['balance'], $rev));
        $totExp = array_sum(array_map(static fn($a) => (float)$a['balance'], $exp));
        $netProfit = $totRev - $totExp;
        $cashBal = (float)$pdo->query("SELECT COALESCE(SUM(balance),0) FROM accounts WHERE code IN ('1000','1010','1020','1030')")->fetchColumn();
        jsonOut([
            'profitAndLoss' => ['revenue' => $rev, 'expenses' => $exp, 'totalRevenue' => $totRev, 'totalExpenses' => $totExp, 'netProfit' => $netProfit],
            'balanceSheet' => ['assets' => $ast, 'liabilities' => $lib, 'equity' => $eq, 'totalAssets' => array_sum(array_map(static fn($a) => (float)$a['balance'], $ast)), 'totalLiabilities' => array_sum(array_map(static fn($a) => (float)$a['balance'], $lib)), 'totalEquity' => array_sum(array_map(static fn($a) => (float)$a['balance'], $eq)) + $netProfit],
            'cashFlow' => ['cashAndBankTotal' => $cashBal, 'operatingInflows' => $totRev, 'operatingOutflows' => $totExp, 'netOperatingCashFlow' => $netProfit],
        ]);
    }
    if ($endpoint === 'permanent-expenses' && $method === 'GET') {
        requirePerm($user, 'expenses', 'view');
        jsonOut($pdo->query('SELECT pe.*, b.name AS branch_name FROM permanent_expenses pe JOIN branches b ON b.id=pe.branch_id ORDER BY pe.is_active DESC, pe.due_day ASC, pe.id ASC')->fetchAll());
    }
    if ($endpoint === 'permanent-expenses' && $method === 'POST') {
        requirePerm($user, 'expenses', 'create');
        $amt = (float)($body['defaultAmount'] ?? 0);
        if (empty($body['category']) || empty($body['title']) || $amt <= 0) {
            jsonOut(['error' => 'Category, title, and positive amount are required.'], 400);
        }
        $dueDay = max(1, min(31, (int)($body['dueDay'] ?? 1)));
        $pdo->prepare('INSERT INTO permanent_expenses (branch_id, category, title, default_amount, frequency, payment_account_code, due_day, notes, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)')
            ->execute([(int)($body['branchId'] ?? 1), trim((string)$body['category']), trim((string)$body['title']), $amt, (string)($body['frequency'] ?? 'Monthly'), (string)($body['paymentAccountCode'] ?? '1000'), $dueDay, !empty($body['notes']) ? trim((string)$body['notes']) : null]);
        $pid = (int)$pdo->lastInsertId();
        Auth::audit($pdo, $user, 'Expenses', 'Added Permanent Expense Schedule', 'PermanentExpense', (string)$pid, (string)$body['title']);
        $st = $pdo->prepare('SELECT pe.*, b.name AS branch_name FROM permanent_expenses pe JOIN branches b ON b.id=pe.branch_id WHERE pe.id = ?');
        $st->execute([$pid]);
        jsonOut($st->fetch());
    }
    if (preg_match('#^permanent-expenses/(\d+)$#', $endpoint, $m) && $method === 'PUT') {
        requirePerm($user, 'expenses', 'edit');
        $id = (int)$m[1];
        $st = $pdo->prepare('SELECT * FROM permanent_expenses WHERE id = ?');
        $st->execute([$id]);
        $ex = $st->fetch();
        if (!$ex) {
            jsonOut(['error' => 'Permanent expense schedule not found.'], 404);
        }
        $pdo->prepare('UPDATE permanent_expenses SET branch_id=?, category=?, title=?, default_amount=?, frequency=?, payment_account_code=?, due_day=?, notes=?, is_active=? WHERE id=?')
            ->execute([
                !empty($body['branchId']) ? (int)$body['branchId'] : (int)$ex['branch_id'],
                !empty($body['category']) ? trim((string)$body['category']) : $ex['category'],
                !empty($body['title']) ? trim((string)$body['title']) : $ex['title'],
                array_key_exists('defaultAmount', $body) ? (float)$body['defaultAmount'] : (float)$ex['default_amount'],
                !empty($body['frequency']) ? (string)$body['frequency'] : $ex['frequency'],
                !empty($body['paymentAccountCode']) ? (string)$body['paymentAccountCode'] : $ex['payment_account_code'],
                array_key_exists('dueDay', $body) ? max(1, min(31, (int)$body['dueDay'])) : (int)$ex['due_day'],
                array_key_exists('notes', $body) ? ($body['notes'] ? trim((string)$body['notes']) : null) : $ex['notes'],
                array_key_exists('isActive', $body) ? ($body['isActive'] ? 1 : 0) : (int)$ex['is_active'],
                $id,
            ]);
        $out = $pdo->prepare('SELECT pe.*, b.name AS branch_name FROM permanent_expenses pe JOIN branches b ON b.id=pe.branch_id WHERE pe.id = ?');
        $out->execute([$id]);
        jsonOut($out->fetch());
    }
    if (preg_match('#^permanent-expenses/(\d+)$#', $endpoint, $m) && $method === 'DELETE') {
        requirePerm($user, 'expenses', 'delete');
        $id = (int)$m[1];
        $pdo->prepare('DELETE FROM permanent_expenses WHERE id = ?')->execute([$id]);
        jsonOut(['ok' => true]);
    }
    if (preg_match('#^permanent-expenses/(\d+)/post$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'expenses', 'create');
        $id = (int)$m[1];
        $st = $pdo->prepare('SELECT * FROM permanent_expenses WHERE id = ?');
        $st->execute([$id]);
        $pe = $st->fetch();
        if (!$pe) {
            jsonOut(['error' => 'Permanent expense schedule not found.'], 404);
        }
        $amt = (float)($body['amount'] ?? $pe['default_amount']);
        if ($amt <= 0) {
            jsonOut(['error' => 'Amount must be greater than zero.'], 400);
        }
        $postDate = !empty($body['expenseDate']) ? (string)$body['expenseDate'] : date('Y-m-d');
        $no = 'EXP-' . date('Y') . '-' . random_int(300, 999);
        $desc = !empty($body['description']) ? trim((string)$body['description']) : "{$pe['title']} ({$pe['frequency']} Permanent Expense)";
        $pdo->prepare("INSERT INTO expenses (expense_no, branch_id, category, expense_type, description, amount, payment_account_code, expense_date, status, created_by) VALUES (?, ?, ?, 'Permanent', ?, ?, ?, ?, 'Pending', ?)")
            ->execute([$no, (int)$pe['branch_id'], (string)$pe['category'], $desc, $amt, (string)($pe['payment_account_code'] ?: '1000'), $postDate, $user['id']]);
        $eid = (int)$pdo->lastInsertId();
        $pdo->prepare('UPDATE permanent_expenses SET last_posted_date = ? WHERE id = ?')->execute([$postDate, $id]);
        Auth::audit($pdo, $user, 'Expenses', 'Posted Permanent Expense', 'Expense', $no, "{$pe['category']} · {$amt} ETB");
        $out = $pdo->prepare('SELECT * FROM expenses WHERE id = ?');
        $out->execute([$eid]);
        jsonOut($out->fetch());
    }
    if ($endpoint === 'expenses' && $method === 'GET') {
        requirePerm($user, 'expenses', 'view');
        jsonOut($pdo->query('SELECT ex.*, b.name AS branch_name, u.full_name AS created_by_name FROM expenses ex JOIN branches b ON b.id=ex.branch_id LEFT JOIN users u ON u.id=ex.created_by ORDER BY ex.id DESC')->fetchAll());
    }
    if ($endpoint === 'expenses' && $method === 'POST') {
        requirePerm($user, 'expenses', 'create');
        $amt = (float)($body['amount'] ?? 0);
        if (empty($body['category']) || empty($body['description']) || $amt <= 0) {
            jsonOut(['error' => 'Category, description, and positive amount are required.'], 400);
        }
        $no = 'EXP-' . date('Y') . '-' . random_int(300, 999);
        $expType = (($body['expenseType'] ?? '') === 'Permanent') ? 'Permanent' : 'One-Off';
        $pdo->prepare("INSERT INTO expenses (expense_no, branch_id, category, expense_type, description, amount, payment_account_code, expense_date, status, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Pending', ?)")
            ->execute([$no, (int)($body['branchId'] ?? 1), (string)$body['category'], $expType, (string)$body['description'], $amt, (string)($body['paymentAccountCode'] ?? '1000'), $body['expenseDate'] ?: date('Y-m-d'), $user['id']]);
        $eid = (int)$pdo->lastInsertId();
        Auth::audit($pdo, $user, 'Expenses', 'Logged Expense', 'Expense', $no, "{$amt} ETB");
        $st = $pdo->prepare('SELECT * FROM expenses WHERE id = ?');
        $st->execute([$eid]);
        jsonOut($st->fetch());
    }
    if (preg_match('#^expenses/(\d+)/approve$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'expenses', 'approve');
        $id = (int)$m[1];
        $st = $pdo->prepare('SELECT * FROM expenses WHERE id = ?');
        $st->execute([$id]);
        $ex = $st->fetch();
        if (!$ex || $ex['status'] === 'Approved') {
            jsonOut(['error' => 'Expense not found or already approved.'], 400);
        }
        $pdo->beginTransaction();
        $pdo->prepare("UPDATE expenses SET status='Approved', approved_by=? WHERE id=?")->execute([$user['id'], $id]);
        $catLow = strtolower((string)$ex['category']);
        if (str_contains($catLow, 'payroll') || str_contains($catLow, 'salary')) {
            $expAcc = '6000';
        } elseif (str_contains($catLow, 'rent') || str_contains($catLow, 'lease')) {
            $expAcc = '6100';
        } elseif (str_contains($catLow, 'fuel') || str_contains($catLow, 'firewood') || str_contains($catLow, 'charcoal')) {
            $expAcc = $pdo->query("SELECT id FROM accounts WHERE code='6210'")->fetch() ? '6210' : '6200';
        } elseif (str_contains($catLow, 'electric') || str_contains($catLow, 'water') || str_contains($catLow, 'telecom') || str_contains($catLow, 'utilities') || str_contains($catLow, 'maintenance')) {
            $expAcc = '6200';
        } elseif (str_contains($catLow, 'meal')) {
            $expAcc = $pdo->query("SELECT id FROM accounts WHERE code='6310'")->fetch() ? '6310' : '6300';
        } else {
            $expAcc = '6300';
        }
        $erp->postJournalEntry((string)$ex['expense_date'], "Expense {$ex['expense_no']}: {$ex['description']}", 'Expenses', (string)$ex['expense_no'], (int)$ex['branch_id'], (int)$user['id'], [
            ['accountCode' => $expAcc, 'debit' => (float)$ex['amount'], 'credit' => 0, 'memo' => (string)$ex['category']],
            ['accountCode' => (string)($ex['payment_account_code'] ?: '1000'), 'debit' => 0, 'credit' => (float)$ex['amount'], 'memo' => 'Cash/Bank Disbursement'],
        ]);
        Auth::audit($pdo, $user, 'Expenses', 'Approved Expense', 'Expense', (string)$ex['expense_no']);
        $pdo->commit();
        jsonOut(['ok' => true]);
    }

    if (preg_match('#^reports/([a-z0-9_]+)$#', $endpoint, $m)) {
        $type = $m[1];
        $bId = (!empty($_GET['branchId']) && $_GET['branchId'] !== 'all') ? (int)$_GET['branchId'] : null;
        $bWhere = $bId ? ' AND t.branch_id = ' . $bId : '';
        if ($type === 'sales_by_product') {
            jsonOut($pdo->query("SELECT p.code, p.name, c.name AS category, SUM(i.qty) AS qty_sold, SUM(i.line_total) AS gross_revenue, SUM(i.qty*i.unit_cost) AS total_cost, SUM(i.line_total - i.tax_amount - (i.qty*i.unit_cost)) AS gross_profit FROM pos_transaction_items i JOIN products p ON p.id=i.product_id JOIN categories c ON c.id=p.category_id JOIN pos_transactions t ON t.id=i.transaction_id WHERE t.status='Completed'{$bWhere} GROUP BY p.id, p.code, p.name, c.name ORDER BY gross_revenue DESC")->fetchAll());
        }
        if ($type === 'sales_by_branch') {
            jsonOut($pdo->query("SELECT b.code, b.name AS branch_name, COUNT(t.id) AS transactions, COALESCE(SUM(t.subtotal - t.discount_amount),0) AS net_sales, COALESCE(SUM(t.tax_amount),0) AS vat_collected, COALESCE(SUM(t.total_amount),0) AS total_sales FROM branches b LEFT JOIN pos_transactions t ON t.branch_id=b.id AND t.status='Completed' GROUP BY b.id, b.code, b.name ORDER BY total_sales DESC")->fetchAll());
        }
        if ($type === 'sales_by_cashier') {
            jsonOut($pdo->query("SELECT u.full_name AS cashier, b.name AS branch_name, COUNT(t.id) AS transactions, SUM(t.total_amount) AS total_sales FROM pos_transactions t JOIN users u ON u.id=t.cashier_id JOIN branches b ON b.id=t.branch_id WHERE t.status='Completed'{$bWhere} GROUP BY u.id, u.full_name, b.name ORDER BY total_sales DESC")->fetchAll());
        }
        if ($type === 'inventory_valuation') {
            jsonOut($pdo->query('SELECT w.name AS warehouse, p.code, p.name AS product_name, p.product_type, inv.batch_number, inv.expiry_date, inv.qty_on_hand, p.unit, inv.unit_cost, ROUND(inv.qty_on_hand*inv.unit_cost, 2) AS valuation FROM inventory inv JOIN warehouses w ON w.id=inv.warehouse_id JOIN products p ON p.id=inv.product_id WHERE inv.qty_on_hand > 0 ORDER BY valuation DESC')->fetchAll());
        }
        if ($type === 'production_cost') {
            jsonOut($pdo->query('SELECT po.order_no, po.scheduled_date, p.name AS product_name, po.planned_qty, po.actual_qty, po.wastage_qty, po.total_cost, po.status, po.assigned_staff FROM production_orders po JOIN products p ON p.id=po.product_id ORDER BY po.id DESC')->fetchAll());
        }
        if ($type === 'supplier_performance') {
            jsonOut($pdo->query('SELECT s.code, s.name, s.rating, s.payment_terms, s.balance AS outstanding_payable, COUNT(po.id) AS total_orders, COALESCE(SUM(po.total_amount),0) AS total_spend FROM suppliers s LEFT JOIN purchase_orders po ON po.supplier_id=s.id GROUP BY s.id, s.code, s.name, s.rating, s.payment_terms, s.balance ORDER BY total_spend DESC')->fetchAll());
        }
        jsonOut([]);
    }

    // ---------------- USERS, ROLES, NOTIFICATIONS, SETTINGS, AUDIT & BACKUPS ----------------
    if ($endpoint === 'users' && $method === 'GET') {
        requirePerm($user, 'users', 'view');
        jsonOut($pdo->query('SELECT u.id, u.username, u.full_name, u.email, u.role_id, u.branch_id, u.department_id, u.is_active, u.last_login, r.name AS role_name, r.slug AS role_slug, b.name AS branch_name, d.name AS department_name FROM users u JOIN roles r ON r.id=u.role_id JOIN branches b ON b.id=u.branch_id LEFT JOIN departments d ON d.id=u.department_id ORDER BY u.id ASC')->fetchAll());
    }
    if ($endpoint === 'users' && $method === 'POST') {
        requirePerm($user, 'users', 'create');
        if (empty($body['username']) || empty($body['fullName']) || empty($body['email']) || empty($body['password']) || empty($body['roleId'])) {
            jsonOut(['error' => 'Username, full name, email, password, and role are required.'], 400);
        }
        $pdo->prepare('INSERT INTO users (username, full_name, email, password_hash, role_id, branch_id, department_id) VALUES (?, ?, ?, ?, ?, ?, ?)')
            ->execute([trim((string)$body['username']), trim((string)$body['fullName']), trim((string)$body['email']), password_hash((string)$body['password'], PASSWORD_DEFAULT), (int)$body['roleId'], (int)($body['branchId'] ?? 1), !empty($body['departmentId']) ? (int)$body['departmentId'] : null]);
        $uid = (int)$pdo->lastInsertId();
        Auth::audit($pdo, $user, 'Users', 'Created User Account', 'User', (string)$body['username']);
        jsonOut(['id' => $uid]);
    }
    if (preg_match('#^users/(\d+)$#', $endpoint, $m) && $method === 'PUT') {
        requirePerm($user, 'users', 'edit');
        $id = (int)$m[1];
        $pdo->prepare('UPDATE users SET role_id=COALESCE(?,role_id), branch_id=COALESCE(?,branch_id), is_active=COALESCE(?,is_active) WHERE id=?')
            ->execute([isset($body['roleId']) ? (int)$body['roleId'] : null, isset($body['branchId']) ? (int)$body['branchId'] : null, isset($body['isActive']) ? (int)$body['isActive'] : null, $id]);
        if (!empty($body['newPassword']) && strlen((string)$body['newPassword']) >= 6) {
            $pdo->prepare('UPDATE users SET password_hash=? WHERE id=?')->execute([password_hash((string)$body['newPassword'], PASSWORD_DEFAULT), $id]);
        }
        Auth::audit($pdo, $user, 'Users', 'Updated User Account', 'User', (string)$id);
        jsonOut(['ok' => true]);
    }

    if ($endpoint === 'roles' && $method === 'GET') {
        requirePerm($user, 'roles', 'view');
        $roles = $pdo->query('SELECT * FROM roles ORDER BY id ASC')->fetchAll();
        $pSt = $pdo->prepare('SELECT * FROM role_permissions WHERE role_id = ?');
        foreach ($roles as &$r) {
            $pSt->execute([$r['id']]);
            $r['permissions'] = $pSt->fetchAll();
        }
        jsonOut($roles);
    }
    if ($endpoint === 'roles' && $method === 'POST') {
        requirePerm($user, 'roles', 'create');
        $name = trim((string)($body['name'] ?? ''));
        if ($name === '') {
            jsonOut(['error' => 'Role name is required.'], 400);
        }
        $slug = trim(preg_replace('/[^a-z0-9]+/', '_', strtolower($name)) ?? '', '_');
        $pdo->prepare('INSERT INTO roles (slug, name, description, is_system) VALUES (?, ?, ?, 0)')->execute([$slug, $name, $body['description'] ?? 'Custom role']);
        $rid = (int)$pdo->lastInsertId();
        $ins = $pdo->prepare('INSERT INTO role_permissions (role_id, module, can_view, can_create, can_edit, can_approve, can_delete, can_export) VALUES (?, ?, 1, 1, 1, 0, 0, 1)');
        foreach (($body['modules'] ?? ['dashboard']) as $mod) {
            $ins->execute([$rid, $mod]);
        }
        Auth::audit($pdo, $user, 'Roles', 'Created Custom Role', 'Role', $slug, $name);
        jsonOut(['id' => $rid, 'slug' => $slug]);
    }
    if (preg_match('#^roles/(\d+)/permissions$#', $endpoint, $m) && $method === 'PUT') {
        requirePerm($user, 'roles', 'edit');
        $rid = (int)$m[1];
        $perms = $body['permissions'] ?? [];
        if (!is_array($perms)) {
            jsonOut(['error' => 'Permissions array is required.'], 400);
        }
        $pdo->beginTransaction();
        $pdo->prepare('DELETE FROM role_permissions WHERE role_id = ?')->execute([$rid]);
        $ins = $pdo->prepare('INSERT INTO role_permissions (role_id, module, can_view, can_create, can_edit, can_approve, can_delete, can_export) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
        foreach ($perms as $p) {
            $ins->execute([$rid, $p['module'], !empty($p['can_view']) ? 1 : 0, !empty($p['can_create']) ? 1 : 0, !empty($p['can_edit']) ? 1 : 0, !empty($p['can_approve']) ? 1 : 0, !empty($p['can_delete']) ? 1 : 0, !empty($p['can_export']) ? 1 : 0]);
        }
        Auth::audit($pdo, $user, 'Roles', 'Updated Role Permissions', 'Role', (string)$rid);
        $pdo->commit();
        jsonOut(['ok' => true]);
    }

    if ($endpoint === 'notifications' && $method === 'GET') {
        jsonOut($pdo->query('SELECT * FROM notifications ORDER BY is_read ASC, id DESC LIMIT 40')->fetchAll());
    }
    if (preg_match('#^notifications/(\d+)/read$#', $endpoint, $m) && $method === 'POST') {
        $pdo->prepare('UPDATE notifications SET is_read = 1 WHERE id = ?')->execute([(int)$m[1]]);
        jsonOut(['ok' => true]);
    }
    if ($endpoint === 'notifications/read-all' && $method === 'POST') {
        $pdo->exec('UPDATE notifications SET is_read = 1');
        jsonOut(['ok' => true]);
    }

    if ($endpoint === 'settings' && $method === 'GET') {
        $rows = $pdo->query('SELECT setting_key, setting_value FROM system_settings')->fetchAll();
        $out = [];
        foreach ($rows as $r) {
            $out[$r['setting_key']] = $r['setting_value'];
        }
        jsonOut($out);
    }
    if ($endpoint === 'settings' && $method === 'PUT') {
        requirePerm($user, 'settings', 'edit');
        $up = $pdo->prepare('INSERT INTO system_settings (setting_key, setting_value) VALUES (?, ?) ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)');
        foreach ($body as $k => $v) {
            $up->execute([(string)$k, (string)$v]);
        }
        Auth::audit($pdo, $user, 'Settings', 'Updated System Configuration');
        jsonOut(['ok' => true]);
    }

    if ($endpoint === 'audit-logs') {
        requirePerm($user, 'audit_logs', 'view');
        jsonOut($pdo->query('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 150')->fetchAll());
    }
    if ($endpoint === 'login-history') {
        requirePerm($user, 'it_admin', 'view');
        jsonOut($pdo->query('SELECT * FROM login_history ORDER BY id DESC LIMIT 100')->fetchAll());
    }

    if ($endpoint === 'backups' && $method === 'GET') {
        requirePerm($user, 'backup_restore', 'view');
        jsonOut($pdo->query('SELECT * FROM backups ORDER BY id DESC')->fetchAll());
    }
    if ($endpoint === 'backups/create' && $method === 'POST') {
        requirePerm($user, 'backup_restore', 'create');
        $file = $erp->exportSqlBackup($user);
        $st = $pdo->query('SELECT * FROM backups ORDER BY id DESC LIMIT 1');
        jsonOut($st->fetch() ?: ['filename' => basename($file), 'size_bytes' => filesize($file)]);
    }
    if (preg_match('#^backups/(\d+)/download$#', $endpoint, $m) && $method === 'GET') {
        requirePerm($user, 'backup_restore', 'export');
        $st = $pdo->prepare('SELECT * FROM backups WHERE id = ?');
        $st->execute([(int)$m[1]]);
        $row = $st->fetch();
        if (!$row) {
            jsonOut(['error' => 'Backup not found.'], 404);
        }
        $backupDir = realpath((string)$config['paths']['backups']);
        $filePath = $backupDir ? ($backupDir . DIRECTORY_SEPARATOR . basename((string)$row['filename'])) : '';
        if (!$backupDir || !file_exists($filePath)) {
            jsonOut(['error' => 'Backup file missing on disk.'], 404);
        }
        header('Content-Type: application/sql');
        header('Content-Disposition: attachment; filename="' . basename($filePath) . '"');
        header('Content-Length: ' . filesize($filePath));
        readfile($filePath);
        exit;
    }
    if (preg_match('#^backups/(\d+)/restore$#', $endpoint, $m) && $method === 'POST') {
        requirePerm($user, 'backup_restore', 'approve');
        $st = $pdo->prepare('SELECT * FROM backups WHERE id = ?');
        $st->execute([(int)$m[1]]);
        $row = $st->fetch();
        if (!$row) {
            jsonOut(['error' => 'Backup record not found.'], 404);
        }
        $backupDir = realpath((string)$config['paths']['backups']);
        $filePath = $backupDir ? ($backupDir . DIRECTORY_SEPARATOR . basename((string)$row['filename'])) : '';
        if (!$backupDir || !file_exists($filePath)) {
            jsonOut(['error' => 'Backup file missing on disk.'], 404);
        }
        Auth::audit($pdo, $user, 'Backup & Restore', 'Verified & Triggered Restore Point', 'Backup', (string)$row['filename']);
        jsonOut(['ok' => true, 'message' => "Restore point {$row['filename']} verified (" . filesize($filePath) . ' bytes).']);
    }
    if ($endpoint === 'directadmin/package') {
        jsonOut(['error' => 'This instance is already running directly on DirectAdmin PHP 8.1 + MySQL. Use Create Database Snapshot above to export your SQL database.'], 400);
    }

    jsonOut(['error' => 'Endpoint not found: ' . $endpoint], 404);
} catch (Throwable $e) {
    if ($pdo->inTransaction()) {
        $pdo->rollBack();
    }
    jsonOut(['error' => $e->getMessage()], 400);
}
