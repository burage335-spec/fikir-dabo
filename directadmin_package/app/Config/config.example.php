<?php
declare(strict_types=1);

/**
 * FIKIR Bakery & Pastry ERP - Production Configuration Template
 * Rename this file to config.php and fill in your DirectAdmin MySQL credentials.
 */
return [
    'app' => [
        'name' => 'FIKIR Bakery & Pastry ERP',
        'url' => 'https://fikirbakery.com',
        'env' => 'production',
        'timezone' => 'Africa/Addis_Ababa',
        'currency' => 'ETB',
        'vat_rate' => 15.0,
        'session_lifetime_minutes' => 480,
    ],
    'db' => [
        'host' => 'localhost',
        'port' => 3306,
        'database' => 'da_user_fikir_erp',
        'username' => 'da_user_erp',
        'password' => 'REPLACE_WITH_STRONG_MYSQL_PASSWORD',
        'charset' => 'utf8mb4',
    ],
    'security' => [
        'csrf_token_name' => '_fikir_csrf',
        'max_upload_mb' => 5,
        'allowed_image_mimes' => ['image/jpeg', 'image/png', 'image/webp'],
    ],
    'paths' => [
        'uploads' => __DIR__ . '/../../public_html/uploads/products',
        'backups' => __DIR__ . '/../../storage/backups',
        'logs' => __DIR__ . '/../../storage/logs',
    ],
];
