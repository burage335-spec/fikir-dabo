<?php
declare(strict_types=1);

namespace FikirErp\Core;

use PDO;

final class Auth
{
    public static function startSecureSession(int $timeoutMinutes = 480): void
    {
        if (session_status() === PHP_SESSION_NONE) {
            $secure = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off');
            session_set_cookie_params([
                'lifetime' => $timeoutMinutes * 60,
                'path' => '/',
                'httponly' => true,
                'secure' => $secure,
                'samesite' => 'Lax',
            ]);
            session_start();
        }

        if (isset($_SESSION['last_activity']) && (time() - (int)$_SESSION['last_activity']) > ($timeoutMinutes * 60)) {
            self::logout();
            return;
        }
        $_SESSION['last_activity'] = time();
    }

    public static function attempt(PDO $pdo, string $username, string $password): ?array
    {
        $stmt = $pdo->prepare('
            SELECT u.*, r.slug AS role_slug, r.name AS role_name, b.name AS branch_name
            FROM users u
            JOIN roles r ON r.id = u.role_id
            JOIN branches b ON b.id = u.branch_id
            WHERE u.username = :username AND u.is_active = 1
            LIMIT 1
        ');
        $stmt->execute(['username' => trim($username)]);
        $user = $stmt->fetch();

        $ip = $_SERVER['REMOTE_ADDR'] ?? '0.0.0.0';
        if (!$user || !password_verify($password, $user['password_hash'])) {
            $log = $pdo->prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 0, ?, ?)');
            $log->execute([$username, $user['id'] ?? null, $ip, 'Invalid credentials']);
            return null;
        }

        session_regenerate_id(true);
        unset($user['password_hash']);

        $permStmt = $pdo->prepare('SELECT * FROM role_permissions WHERE role_id = ?');
        $permStmt->execute([$user['role_id']]);
        $perms = [];
        foreach ($permStmt->fetchAll() as $p) {
            $perms[$p['module']] = [
                'view' => (bool)$p['can_view'],
                'create' => (bool)$p['can_create'],
                'edit' => (bool)$p['can_edit'],
                'approve' => (bool)$p['can_approve'],
                'delete' => (bool)$p['can_delete'],
                'export' => (bool)$p['can_export'],
            ];
        }
        $user['permissions'] = $perms;
        $_SESSION['user'] = $user;

        $pdo->prepare('UPDATE users SET last_login = NOW() WHERE id = ?')->execute([$user['id']]);
        $pdo->prepare('INSERT INTO login_history (username, user_id, success, ip_address, note) VALUES (?, ?, 1, ?, ?)')->execute([$user['username'], $user['id'], $ip, 'Authenticated']);
        self::audit($pdo, $user, 'Auth', 'User Signed In', 'User', (string)$user['id']);
        return $user;
    }

    public static function user(): ?array
    {
        return $_SESSION['user'] ?? null;
    }

    public static function can(string $module, string $action = 'view'): bool
    {
        $u = self::user();
        if (!$u) {
            return false;
        }
        if ($u['role_slug'] === 'owner') {
            return true;
        }
        // Strict separation: IT Admin cannot authorize financial or payroll transactions
        if ($u['role_slug'] === 'it_admin' && $action === 'approve' && in_array($module, ['accounting', 'payroll', 'expenses', 'purchasing'], true)) {
            return false;
        }
        return (bool)($u['permissions'][$module][$action] ?? false);
    }

    public static function audit(PDO $pdo, array $user, string $module, string $action, ?string $entityType = null, ?string $entityId = null, ?string $details = null): void
    {
        $stmt = $pdo->prepare('INSERT INTO audit_logs (user_id, username, module, action, entity_type, entity_id, details) VALUES (?, ?, ?, ?, ?, ?, ?)');
        $stmt->execute([$user['id'] ?? null, $user['username'] ?? 'system', $module, $action, $entityType, $entityId, $details]);
    }

    public static function logout(): void
    {
        $_SESSION = [];
        if (ini_get('session.use_cookies')) {
            $p = session_get_cookie_params();
            setcookie(session_name(), '', time() - 42000, $p['path'], $p['domain'], $p['secure'], $p['httponly']);
        }
        session_destroy();
    }
}

final class CSRF
{
    public static function token(): string
    {
        if (empty($_SESSION['_fikir_csrf'])) {
            $_SESSION['_fikir_csrf'] = bin2hex(random_bytes(32));
        }
        return $_SESSION['_fikir_csrf'];
    }

    public static function verify(?string $submitted): bool
    {
        if (empty($_SESSION['_fikir_csrf']) || empty($submitted)) {
            return false;
        }
        return hash_equals($_SESSION['_fikir_csrf'], $submitted);
    }
}
