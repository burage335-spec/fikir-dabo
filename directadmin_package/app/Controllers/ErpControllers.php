<?php
declare(strict_types=1);

namespace FikirErp\Controllers;

use FikirErp\Core\Auth;
use PDO;
use Throwable;

final class ErpController
{
    public function __construct(private PDO $pdo, private array $config) {}

    public static function computeEthiopianIncomeTax(float $taxable): float
    {
        if ($taxable <= 2000) return 0.0;
        if ($taxable <= 4000) return max(0.0, $taxable * 0.15 - 300.0);
        if ($taxable <= 7000) return $taxable * 0.20 - 500.0;
        if ($taxable <= 10000) return $taxable * 0.25 - 850.0;
        if ($taxable <= 14000) return $taxable * 0.30 - 1350.0;
        return $taxable * 0.35 - 2050.0;
    }

    public function createNotification(string $title, string $message, string $severity, string $module): void
    {
        $stmt = $this->pdo->prepare('INSERT INTO notifications (title, message, severity, module) VALUES (?, ?, ?, ?)');
        $stmt->execute([$title, $message, $severity, $module]);
    }

    public function postJournalEntry(string $date, string $description, string $module, string $sourceId, ?int $branchId, int $userId, array $lines): int
    {
        $debit = array_sum(array_map(static fn(array $l): float => (float)($l['debit'] ?? 0), $lines));
        $credit = array_sum(array_map(static fn(array $l): float => (float)($l['credit'] ?? 0), $lines));
        if (abs($debit - $credit) > 0.05) {
            throw new \RuntimeException('Unbalanced accounting entry');
        }
        $ref = 'JE-' . date('His') . '-' . random_int(100, 999);
        $stmt = $this->pdo->prepare('INSERT INTO journal_entries (ref_no, entry_date, description, source_module, source_id, branch_id, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)');
        $stmt->execute([$ref, $date, $description, $module, $sourceId, $branchId, $userId]);
        $jeId = (int)$this->pdo->lastInsertId();

        $findAcc = $this->pdo->prepare('SELECT id, normal_balance FROM accounts WHERE code = ?');
        $insLine = $this->pdo->prepare('INSERT INTO journal_lines (journal_id, account_id, debit, credit, memo) VALUES (?, ?, ?, ?, ?)');
        $updBal = $this->pdo->prepare('UPDATE accounts SET balance = balance + ? WHERE id = ?');

        foreach ($lines as $l) {
            $findAcc->execute([(string)$l['accountCode']]);
            $acc = $findAcc->fetch();
            if (!$acc) {
                throw new \RuntimeException('Unknown GL account: ' . (string)$l['accountCode']);
            }
            $d = (float)($l['debit'] ?? 0);
            $c = (float)($l['credit'] ?? 0);
            $insLine->execute([$jeId, $acc['id'], $d, $c, $l['memo'] ?? $description]);
            $delta = $acc['normal_balance'] === 'Debit' ? ($d - $c) : ($c - $d);
            $updBal->execute([$delta, $acc['id']]);
        }
        return $jeId;
    }

    public function checkoutPos(array $payload, array $user): array
    {
        $items = $payload['items'] ?? [];
        if (!is_array($items) || count($items) === 0) {
            throw new \RuntimeException('Cart is empty.');
        }

        $branchId = (int)($payload['branchId'] ?? $user['branch_id']);
        $whId = (int)($payload['warehouseId'] ?? 1);
        $discount = max(0.0, (float)($payload['discountAmount'] ?? 0));
        $paymentMethod = (string)($payload['paymentMethod'] ?? 'Cash');
        $customerId = !empty($payload['customerId']) ? (int)$payload['customerId'] : 1;
        $splitDetails = $payload['splitDetails'] ?? ['method' => $paymentMethod];
        $authCode = (string)($payload['authCode'] ?? '');

        if ($discount > 500 && !in_array($user['role_slug'], ['owner', 'general_manager', 'supervisor'], true) && $authCode !== 'FIKIR-AUTH') {
            throw new \RuntimeException('Discounts above 500 ETB require Manager authorization code (FIKIR-AUTH).');
        }

        $this->pdo->beginTransaction();
        try {
            $subtotal = 0.0;
            $totalTax = 0.0;
            $totalCogs = 0.0;
            $prepared = [];

            $prodStmt = $this->pdo->prepare('SELECT * FROM products WHERE id = ?');
            $batchStmt = $this->pdo->prepare("SELECT * FROM inventory WHERE warehouse_id = ? AND product_id = ? AND qty_on_hand > 0 ORDER BY COALESCE(expiry_date, '9999-12-31') ASC, id ASC FOR UPDATE");
            $updInv = $this->pdo->prepare('UPDATE inventory SET qty_on_hand = qty_on_hand - ? WHERE id = ?');
            $insMov = $this->pdo->prepare("INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by) VALUES (?, ?, ?, 'POS Sale', ?, ?, 'POS', ?, ?, ?)");

            foreach ($items as $item) {
                $prodStmt->execute([(int)$item['productId']]);
                $prod = $prodStmt->fetch();
                if (!$prod) {
                    throw new \RuntimeException('Product not found.');
                }
                $qty = (float)($item['qty'] ?? 0);
                if ($qty <= 0) {
                    throw new \RuntimeException('Invalid quantity for ' . $prod['name']);
                }

                $batchStmt->execute([$whId, $prod['id']]);
                $batches = $batchStmt->fetchAll();
                $avail = array_sum(array_map(static fn(array $b): float => (float)$b['qty_on_hand'], $batches));
                if ($avail < $qty) {
                    throw new \RuntimeException("Insufficient stock for {$prod['name']}. Available: {$avail} {$prod['unit']}");
                }

                $rem = $qty;
                foreach ($batches as $b) {
                    if ($rem <= 0) break;
                    $deduct = min((float)$b['qty_on_hand'], $rem);
                    $updInv->execute([$deduct, $b['id']]);
                    $insMov->execute([$whId, $prod['id'], $b['batch_number'], -$deduct, $prod['cost_price'], 'POS', "Sold at Branch #{$branchId}", $user['id']]);
                    $rem -= $deduct;
                }

                $lineNet = (float)$prod['selling_price'] * $qty;
                $lineTax = round($lineNet * ((float)$prod['tax_rate'] / 100), 2);
                $subtotal += $lineNet;
                $totalTax += $lineTax;
                $totalCogs += (float)$prod['cost_price'] * $qty;

                $prepared[] = [
                    'productId' => (int)$prod['id'],
                    'name' => $prod['name'],
                    'qty' => $qty,
                    'unit' => $prod['unit'],
                    'unitPrice' => (float)$prod['selling_price'],
                    'unitCost' => (float)$prod['cost_price'],
                    'taxAmount' => $lineTax,
                    'lineTotal' => round($lineNet + $lineTax, 2),
                ];
            }

            $total = round(max(0.0, $subtotal - $discount + $totalTax), 2);
            $receiptNo = 'RCP-' . date('ymdHis') . '-' . random_int(10, 99);

            $shStmt = $this->pdo->prepare("SELECT id FROM pos_shifts WHERE branch_id = ? AND status = 'Open' ORDER BY id DESC LIMIT 1");
            $shStmt->execute([$branchId]);
            $activeShiftId = $shStmt->fetchColumn() ?: null;

            if ($paymentMethod === 'Credit' && $customerId <= 1) {
                throw new \RuntimeException('Credit sales require selecting a registered corporate or VIP customer.');
            }
            if ($paymentMethod === 'Credit' && $customerId > 1) {
                $cStmt = $this->pdo->prepare('SELECT * FROM customers WHERE id = ? FOR UPDATE');
                $cStmt->execute([$customerId]);
                $cust = $cStmt->fetch();
                if (!$cust) {
                    throw new \RuntimeException('Selected customer not found.');
                }
                if (((float)$cust['balance'] + $total) > (float)$cust['credit_limit']) {
                    throw new \RuntimeException("Credit limit exceeded for {$cust['name']}. Limit: {$cust['credit_limit']} ETB");
                }
                $this->pdo->prepare('UPDATE customers SET balance = balance + ? WHERE id = ?')->execute([$total, $customerId]);
            }
            if ($customerId > 1) {
                $pts = (int)floor($total / 100);
                if ($pts > 0) {
                    $this->pdo->prepare('UPDATE customers SET loyalty_points = loyalty_points + ? WHERE id = ?')->execute([$pts, $customerId]);
                }
            }

            $txStmt = $this->pdo->prepare("INSERT INTO pos_transactions (receipt_no, branch_id, warehouse_id, shift_id, cashier_id, customer_id, subtotal, discount_amount, tax_amount, total_amount, payment_method, payment_details, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Completed')");
            $txStmt->execute([
                $receiptNo, $branchId, $whId, $activeShiftId ? (int)$activeShiftId : null, (int)$user['id'], $customerId,
                round($subtotal, 2), $discount, round($totalTax, 2), $total, $paymentMethod,
                json_encode($splitDetails, JSON_UNESCAPED_UNICODE) ?: '{}'
            ]);
            $txId = (int)$this->pdo->lastInsertId();

            $itemIns = $this->pdo->prepare('INSERT INTO pos_transaction_items (transaction_id, product_id, qty, unit_price, unit_cost, tax_amount, line_total) VALUES (?, ?, ?, ?, ?, ?, ?)');
            foreach ($prepared as $pi) {
                $itemIns->execute([$txId, $pi['productId'], $pi['qty'], $pi['unitPrice'], $pi['unitCost'], $pi['taxAmount'], $pi['lineTotal']]);
            }

            $cashPart = $paymentMethod === 'Cash'
                ? $total
                : ($paymentMethod === 'Split' ? (float)($splitDetails['cash'] ?? 0) : 0.0);
            if ($activeShiftId && $cashPart > 0) {
                $this->pdo->prepare('UPDATE pos_shifts SET expected_cash = expected_cash + ? WHERE id = ?')->execute([$cashPart, (int)$activeShiftId]);
            }

            $debitAcc = match ($paymentMethod) {
                'Cash' => '1000',
                'Mobile (Telebirr)' => '1030',
                'Credit' => '1100',
                default => '1010',
            };
            $jeLines = [
                ['accountCode' => $debitAcc, 'debit' => $total, 'credit' => 0, 'memo' => "POS Receipt {$receiptNo}"],
                ['accountCode' => '4000', 'debit' => 0, 'credit' => round($subtotal - $discount, 2), 'memo' => 'Bakery & Patisserie Sales'],
                ['accountCode' => '2100', 'debit' => 0, 'credit' => round($totalTax, 2), 'memo' => '15% VAT Payable'],
            ];
            if ($totalCogs > 0) {
                $cogsRound = round($totalCogs, 2);
                $jeLines[] = ['accountCode' => '5000', 'debit' => $cogsRound, 'credit' => 0, 'memo' => "COGS {$receiptNo}"];
                $jeLines[] = ['accountCode' => '1200', 'debit' => 0, 'credit' => $cogsRound, 'memo' => 'Inventory relief'];
            }
            $this->postJournalEntry(date('Y-m-d'), "POS Sale {$receiptNo} ({$paymentMethod})", 'POS', $receiptNo, $branchId, (int)$user['id'], $jeLines);

            $remStmt = $this->pdo->prepare('SELECT COALESCE(SUM(i.qty_on_hand), 0) AS q, p.reorder_level FROM products p LEFT JOIN inventory i ON i.product_id = p.id WHERE p.id = ? GROUP BY p.id');
            foreach ($prepared as $pi) {
                $remStmt->execute([$pi['productId']]);
                $remRow = $remStmt->fetch();
                if ($remRow && (float)$remRow['q'] <= (float)$remRow['reorder_level']) {
                    $this->createNotification('Low Stock Alert', "{$pi['name']} dropped to {$remRow['q']} {$pi['unit']} (reorder level: {$remRow['reorder_level']}).", ((float)$remRow['q'] <= 0 ? 'Critical' : 'Warning'), 'Inventory');
                }
            }

            Auth::audit($this->pdo, $user, 'POS', 'Completed Sale', 'POSTransaction', $receiptNo, "Total {$total} ETB ({$paymentMethod})");
            $this->pdo->commit();

            $txRow = $this->pdo->prepare('SELECT * FROM pos_transactions WHERE id = ?');
            $txRow->execute([$txId]);
            return ['transaction' => $txRow->fetch(), 'items' => $prepared];
        } catch (Throwable $e) {
            if ($this->pdo->inTransaction()) {
                $this->pdo->rollBack();
            }
            throw $e;
        }
    }

    public function exportSqlBackup(array $user): string
    {
        $backupDir = $this->config['paths']['backups'];
        if (!is_dir($backupDir)) {
            mkdir($backupDir, 0750, true);
        }
        $filename = 'fikir-erp-mysql-' . date('Y-m-d_H-i-s') . '.sql';
        $fullPath = $backupDir . DIRECTORY_SEPARATOR . $filename;

        $tables = $this->pdo->query('SHOW TABLES')->fetchAll(PDO::FETCH_COLUMN);
        $sql = "-- FIKIR Bakery & Pastry ERP SQL Backup\n-- Generated: " . date('c') . "\nSET FOREIGN_KEY_CHECKS=0;\n\n";
        foreach ($tables as $table) {
            $create = $this->pdo->query("SHOW CREATE TABLE `{$table}`")->fetch();
            $sql .= "DROP TABLE IF EXISTS `{$table}`;\n" . $create['Create Table'] . ";\n\n";
            $rows = $this->pdo->query("SELECT * FROM `{$table}`")->fetchAll(PDO::FETCH_ASSOC);
            foreach ($rows as $row) {
                $cols = implode('`,`', array_keys($row));
                $vals = implode(',', array_map(fn($v) => $v === null ? 'NULL' : $this->pdo->quote((string)$v), array_values($row)));
                $sql .= "INSERT INTO `{$table}` (`{$cols}`) VALUES ({$vals});\n";
            }
            $sql .= "\n";
        }
        $sql .= "SET FOREIGN_KEY_CHECKS=1;\n";
        file_put_contents($fullPath, $sql);

        $this->pdo->prepare('INSERT INTO backups (filename, size_bytes, created_by, notes) VALUES (?, ?, ?, ?)')
            ->execute([$filename, filesize($fullPath), $user['full_name'], 'Pure PHP PDO MySQL Dump']);
        Auth::audit($this->pdo, $user, 'Backup & Restore', 'Created SQL Backup', 'Backup', $filename);
        return $fullPath;
    }
}
