import { Router } from 'express';
import { db } from './db.ts';
import { requireAuth, requirePermission, logAudit, createNotification, postJournalEntry } from './security.ts';
import {
  roundQty,
  roundMoney,
  resolveDefaultWarehouseId,
  propagateProductCostChange,
  applyWarehouseStockChange,
} from './productUtils.ts';

export const opsRouter = Router();

// ---------------- WAREHOUSES & INVENTORY ----------------
opsRouter.get('/warehouses', requireAuth, (_req, res) => {
  const rows = db.prepare(`
    SELECT w.*, b.name as branch_name,
           COALESCE((SELECT SUM(inv.qty_on_hand * inv.unit_cost) FROM inventory inv WHERE inv.warehouse_id = w.id), 0) as total_valuation,
           COALESCE((SELECT COUNT(DISTINCT inv.product_id) FROM inventory inv WHERE inv.warehouse_id = w.id AND inv.qty_on_hand > 0), 0) as sku_count
    FROM warehouses w
    JOIN branches b ON b.id = w.branch_id
    ORDER BY w.id ASC
  `).all();
  res.json(rows);
});

opsRouter.post('/warehouses', requireAuth, requirePermission('warehouses', 'create'), (req, res) => {
  const { branchId, code, name, type } = req.body || {};
  if (!branchId || !code || !name) {
    res.status(400).json({ error: 'Branch, code, and warehouse name are required.' });
    return;
  }
  const r = db.prepare('INSERT INTO warehouses (branch_id, code, name, type) VALUES (?, ?, ?, ?)').run(
    Number(branchId), code.trim().toUpperCase(), name.trim(), type || 'General'
  );
  logAudit(req.authUser!, 'Warehouses', 'Created Warehouse', 'Warehouse', code, name);
  res.json(db.prepare('SELECT * FROM warehouses WHERE id = ?').get(Number(r.lastInsertRowid)));
});

opsRouter.get('/inventory', requireAuth, requirePermission('inventory', 'view'), (req, res) => {
  const warehouseId = req.query.warehouseId && req.query.warehouseId !== 'all' ? Number(req.query.warehouseId) : null;
  const materialsOnly = req.query.materialsOnly === '1' || req.query.materialsOnly === 'true';
  const clauses: string[] = ['inv.qty_on_hand >= 0'];
  const params: any[] = [];
  if (warehouseId) {
    clauses.push('inv.warehouse_id = ?');
    params.push(warehouseId);
  }
  if (materialsOnly) {
    clauses.push("p.product_type IN ('Raw Material', 'Packaging', 'Consumables')");
  }
  const orderSql = materialsOnly
    ? 'LOWER(p.name) ASC, COALESCE(inv.expiry_date, \'9999-12-31\') ASC, inv.id DESC'
    : 'COALESCE(inv.expiry_date, \'9999-12-31\') ASC, inv.id DESC';
  const rows = db.prepare(`
    SELECT inv.*, p.code as product_code, p.name as product_name, p.unit, p.product_type, p.reorder_level, p.barcode,
           c.name as category_name, w.name as warehouse_name, w.branch_id, b.name as branch_name
    FROM inventory inv
    JOIN products p ON p.id = inv.product_id
    JOIN categories c ON c.id = p.category_id
    JOIN warehouses w ON w.id = inv.warehouse_id
    JOIN branches b ON b.id = w.branch_id
    WHERE ${clauses.join(' AND ')}
    ORDER BY ${orderSql}
  `).all(...params);
  res.json(rows);
});

opsRouter.get('/inventory/movements', requireAuth, requirePermission('inventory', 'view'), (_req, res) => {
  const rows = db.prepare(`
    SELECT m.*, p.name as product_name, p.code as product_code, p.unit, w.name as warehouse_name, u.full_name as user_name
    FROM stock_movements m
    JOIN products p ON p.id = m.product_id
    JOIN warehouses w ON w.id = m.warehouse_id
    LEFT JOIN users u ON u.id = m.created_by
    ORDER BY m.id DESC LIMIT 100
  `).all();
  res.json(rows);
});

// ---------------- STOCK TRANSFERS ----------------
opsRouter.get('/transfers', requireAuth, (_req, res) => {
  const rows = db.prepare(`
    SELECT t.*, wf.name as from_warehouse, wt.name as to_warehouse, p.name as product_name, p.code as product_code, p.unit,
           u.full_name as requested_by_name
    FROM stock_transfers t
    JOIN warehouses wf ON wf.id = t.from_warehouse_id
    JOIN warehouses wt ON wt.id = t.to_warehouse_id
    JOIN products p ON p.id = t.product_id
    LEFT JOIN users u ON u.id = t.requested_by
    ORDER BY t.id DESC
  `).all();
  res.json(rows);
});

opsRouter.post('/transfers', requireAuth, requirePermission('stock_transfers', 'create'), (req, res) => {
  const { fromWarehouseId, toWarehouseId, productId, batchNumber, qty, notes } = req.body || {};
  const fromWh = Number(fromWarehouseId);
  const toWh = Number(toWarehouseId);
  const prodId = Number(productId);
  const transferQty = Number(qty);
  if (!fromWh || !toWh || fromWh === toWh || !prodId || transferQty <= 0) {
    res.status(400).json({ error: 'Valid source warehouse, destination warehouse, product, and positive quantity are required.' });
    return;
  }

  db.exec('BEGIN');
  try {
    const batch = db.prepare('SELECT * FROM inventory WHERE warehouse_id = ? AND product_id = ? AND batch_number = ?').get(fromWh, prodId, batchNumber || 'BATCH-001') as any;
    if (!batch || batch.qty_on_hand < transferQty) {
      throw new Error('Insufficient stock in selected source batch.');
    }
    db.prepare('UPDATE inventory SET qty_on_hand = qty_on_hand - ? WHERE id = ?').run(transferQty, batch.id);
    const transferNo = `TRF-${Date.now().toString().slice(-6)}`;
    db.prepare(`
      INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by)
      VALUES (?, ?, ?, 'Transfer Out', ?, ?, 'Transfer', ?, ?, ?)
    `).run(fromWh, prodId, batch.batch_number, -transferQty, batch.unit_cost, transferNo, notes || 'Inter-branch transfer dispatch', req.authUser!.id);

    const r = db.prepare(`
      INSERT INTO stock_transfers (transfer_no, from_warehouse_id, to_warehouse_id, product_id, batch_number, qty, status, notes, requested_by)
      VALUES (?, ?, ?, ?, ?, ?, 'In Transit', ?, ?)
    `).run(transferNo, fromWh, toWh, prodId, batch.batch_number, transferQty, notes || '', req.authUser!.id);

    logAudit(req.authUser!, 'Stock Transfers', 'Dispatched Stock Transfer', 'StockTransfer', transferNo, `Qty: ${transferQty}`);
    db.exec('COMMIT');
    res.json(db.prepare('SELECT * FROM stock_transfers WHERE id = ?').get(Number(r.lastInsertRowid)));
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

opsRouter.post('/transfers/:id/receive', requireAuth, requirePermission('stock_transfers', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  const tr = db.prepare('SELECT * FROM stock_transfers WHERE id = ?').get(id) as any;
  if (!tr || tr.status !== 'In Transit') {
    res.status(400).json({ error: 'Transfer not found or already received.' });
    return;
  }
  db.exec('BEGIN');
  try {
    const src = db.prepare('SELECT expiry_date, unit_cost FROM inventory WHERE warehouse_id = ? AND product_id = ? AND batch_number = ?').get(tr.from_warehouse_id, tr.product_id, tr.batch_number) as any;
    const prod = db.prepare('SELECT cost_price FROM products WHERE id = ?').get(tr.product_id) as { cost_price: number };
    const unitCost = src?.unit_cost ?? prod.cost_price;

    db.prepare(`
      INSERT INTO inventory (warehouse_id, product_id, batch_number, expiry_date, qty_on_hand, unit_cost)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(warehouse_id, product_id, batch_number) DO UPDATE SET qty_on_hand = qty_on_hand + excluded.qty_on_hand
    `).run(tr.to_warehouse_id, tr.product_id, tr.batch_number, src?.expiry_date || null, tr.qty, unitCost);

    db.prepare(`
      INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by)
      VALUES (?, ?, ?, 'Transfer In', ?, ?, 'Transfer', ?, 'Received inter-branch transfer', ?)
    `).run(tr.to_warehouse_id, tr.product_id, tr.batch_number, tr.qty, unitCost, tr.transfer_no, req.authUser!.id);

    db.prepare("UPDATE stock_transfers SET status = 'Received', received_by = ?, received_at = datetime('now') WHERE id = ?").run(req.authUser!.id, id);
    logAudit(req.authUser!, 'Stock Transfers', 'Received Stock Transfer', 'StockTransfer', tr.transfer_no);
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

// ---------------- STOCK ADJUSTMENTS ----------------
opsRouter.get('/adjustments', requireAuth, (_req, res) => {
  res.json(db.prepare(`
    SELECT a.*, p.name as product_name, p.code as product_code, p.unit, w.name as warehouse_name,
           u.full_name as requested_by_name
    FROM stock_adjustments a
    JOIN products p ON p.id = a.product_id
    JOIN warehouses w ON w.id = a.warehouse_id
    LEFT JOIN users u ON u.id = a.requested_by
    ORDER BY a.id DESC
  `).all());
});

opsRouter.post('/adjustments', requireAuth, requirePermission('stock_adjustments', 'create'), (req, res) => {
  const { warehouseId, productId, batchNumber, reason, qtyChange, notes } = req.body || {};
  const delta = Number(qtyChange);
  if (!warehouseId || !productId || !reason || delta === 0) {
    res.status(400).json({ error: 'Warehouse, product, reason, and non-zero quantity change are required.' });
    return;
  }
  const adjNo = `ADJ-${Date.now().toString().slice(-6)}`;
  const r = db.prepare(`
    INSERT INTO stock_adjustments (adjustment_no, warehouse_id, product_id, batch_number, reason, qty_change, status, notes, requested_by)
    VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?, ?)
  `).run(adjNo, Number(warehouseId), Number(productId), batchNumber || 'BATCH-001', reason, delta, notes || '', req.authUser!.id);

  if (Math.abs(delta) >= 20) {
    createNotification('Unusual Stock Adjustment', `${adjNo}: Adjustment of ${delta} units (${reason}) requires approval.`, 'Warning', 'Inventory');
  }
  logAudit(req.authUser!, 'Stock Adjustments', 'Submitted Stock Adjustment', 'StockAdjustment', adjNo, `Delta: ${delta}, Reason: ${reason}`);
  res.json(db.prepare('SELECT * FROM stock_adjustments WHERE id = ?').get(Number(r.lastInsertRowid)));
});

opsRouter.post('/adjustments/:id/approve', requireAuth, requirePermission('stock_adjustments', 'approve'), (req, res) => {
  const id = Number(req.params.id);
  const adj = db.prepare('SELECT * FROM stock_adjustments WHERE id = ?').get(id) as any;
  if (!adj || adj.status !== 'Pending') {
    res.status(400).json({ error: 'Adjustment not found or already processed.' });
    return;
  }
  db.exec('BEGIN');
  try {
    const prod = db.prepare('SELECT cost_price, name FROM products WHERE id = ?').get(adj.product_id) as { cost_price: number; name: string };
    const existing = db.prepare('SELECT * FROM inventory WHERE warehouse_id = ? AND product_id = ? AND batch_number = ?').get(adj.warehouse_id, adj.product_id, adj.batch_number) as any;
    if (existing) {
      const nextQty = Math.max(0, existing.qty_on_hand + adj.qty_change);
      db.prepare('UPDATE inventory SET qty_on_hand = ? WHERE id = ?').run(nextQty, existing.id);
    } else if (adj.qty_change > 0) {
      db.prepare('INSERT INTO inventory (warehouse_id, product_id, batch_number, qty_on_hand, unit_cost) VALUES (?, ?, ?, ?, ?)').run(
        adj.warehouse_id, adj.product_id, adj.batch_number, adj.qty_change, prod.cost_price
      );
    }

    db.prepare(`
      INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, 'Adjustment', ?, ?, ?)
    `).run(adj.warehouse_id, adj.product_id, adj.batch_number, `Adjustment (${adj.reason})`, adj.qty_change, prod.cost_price, adj.adjustment_no, adj.notes, req.authUser!.id);

    const val = Number((Math.abs(adj.qty_change) * prod.cost_price).toFixed(2));
    if (val > 0 && adj.qty_change < 0) {
      postJournalEntry({
        date: new Date().toISOString().slice(0, 10),
        description: `Inventory Write-Off ${adj.adjustment_no}: ${prod.name}`,
        sourceModule: 'Inventory',
        sourceId: adj.adjustment_no,
        createdBy: req.authUser!.id,
        lines: [
          { accountCode: '5100', debit: val, credit: 0, memo: adj.reason },
          { accountCode: '1200', debit: 0, credit: val, memo: 'Stock adjustment reduction' },
        ],
      });
    }

    db.prepare("UPDATE stock_adjustments SET status = 'Approved', approved_by = ? WHERE id = ?").run(req.authUser!.id, id);
    logAudit(req.authUser!, 'Stock Adjustments', 'Approved Stock Adjustment', 'StockAdjustment', adj.adjustment_no);
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

// ---------------- SUPPLIERS & PURCHASING ----------------
opsRouter.get('/suppliers', requireAuth, (_req, res) => {
  res.json(db.prepare(`
    SELECT s.*,
           (SELECT COUNT(*) FROM purchase_orders po WHERE po.supplier_id = s.id) as po_count,
           (SELECT COALESCE(SUM(po.total_amount), 0) FROM purchase_orders po WHERE po.supplier_id = s.id) as total_ordered
    FROM suppliers s ORDER BY s.id ASC
  `).all());
});

opsRouter.post('/suppliers', requireAuth, requirePermission('suppliers', 'create'), (req, res) => {
  const { name, contactPerson, phone, email, address, tinNumber, paymentTerms } = req.body || {};
  if (!name || !contactPerson || !phone) {
    res.status(400).json({ error: 'Supplier name, contact person, and phone are required.' });
    return;
  }
  const code = `SUP-${Math.floor(100 + Math.random() * 900)}`;
  const r = db.prepare(`
    INSERT INTO suppliers (code, name, contact_person, phone, email, address, tin_number, payment_terms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(code, name.trim(), contactPerson.trim(), phone.trim(), email || null, address || null, tinNumber || null, paymentTerms || 'Net 30');
  logAudit(req.authUser!, 'Suppliers', 'Created Supplier', 'Supplier', code, name);
  res.json(db.prepare('SELECT * FROM suppliers WHERE id = ?').get(Number(r.lastInsertRowid)));
});

opsRouter.get('/purchase-orders', requireAuth, (_req, res) => {
  const pos = db.prepare(`
    SELECT po.*, s.name as supplier_name, s.phone as supplier_phone, s.tin_number as supplier_tin, s.address as supplier_address,
           b.name as branch_name, b.address as branch_address, b.phone as branch_phone,
           w.name as warehouse_name,
           u.full_name as created_by_name, u2.full_name as approved_by_name
    FROM purchase_orders po
    JOIN suppliers s ON s.id = po.supplier_id
    JOIN branches b ON b.id = po.branch_id
    JOIN warehouses w ON w.id = po.warehouse_id
    LEFT JOIN users u ON u.id = po.created_by
    LEFT JOIN users u2 ON u2.id = po.approved_by
    ORDER BY po.id DESC
  `).all();
  const itemStmt = db.prepare(`
    SELECT i.*, p.name as product_name, p.code as product_code, p.unit
    FROM purchase_order_items i
    JOIN products p ON p.id = i.product_id
    WHERE i.po_id = ?
  `);
  res.json(pos.map((p: any) => ({ ...p, items: itemStmt.all(p.id) })));
});

opsRouter.post('/purchase-orders', requireAuth, requirePermission('purchasing', 'create'), (req, res) => {
  const { supplierId, branchId, warehouseId, expectedDate, items, notes } = req.body || {};
  if (!supplierId || !warehouseId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Supplier, warehouse, and at least one line item are required.' });
    return;
  }
  db.exec('BEGIN');
  try {
    let subtotal = 0;
    let taxAmount = 0;
    for (const it of items) {
      const lineSub = Number(it.qtyOrdered) * Number(it.unitCost);
      const lineTax = (lineSub * Number(it.taxRate ?? 15)) / 100;
      subtotal += lineSub;
      taxAmount += lineTax;
    }
    const totalAmount = Number((subtotal + taxAmount).toFixed(2));
    const poNo = `PO-${new Date().getFullYear()}-${Math.floor(200 + Math.random() * 799)}`;
    const r = db.prepare(`
      INSERT INTO purchase_orders (po_number, supplier_id, branch_id, warehouse_id, order_date, expected_date, status, subtotal, tax_amount, total_amount, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, 'Pending Approval', ?, ?, ?, ?, ?)
    `).run(poNo, Number(supplierId), Number(branchId || 1), Number(warehouseId), new Date().toISOString().slice(0, 10), expectedDate || null, Number(subtotal.toFixed(2)), Number(taxAmount.toFixed(2)), totalAmount, notes || '', req.authUser!.id);
    const poId = Number(r.lastInsertRowid);
    const ins = db.prepare('INSERT INTO purchase_order_items (po_id, product_id, qty_ordered, unit_cost, tax_rate) VALUES (?, ?, ?, ?, ?)');
    for (const it of items) {
      ins.run(poId, Number(it.productId), Number(it.qtyOrdered), Number(it.unitCost), Number(it.taxRate ?? 15));
    }
    createNotification('Purchase Order Pending Approval', `${poNo} (${totalAmount.toLocaleString()} ETB) requires approval.`, 'Warning', 'Purchasing');
    logAudit(req.authUser!, 'Purchasing', 'Created Purchase Order', 'PurchaseOrder', poNo, `Total: ${totalAmount} ETB`);
    db.exec('COMMIT');
    res.json(db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId));
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

opsRouter.post('/purchase-orders/:id/approve', requireAuth, requirePermission('purchasing', 'approve'), (req, res) => {
  const id = Number(req.params.id);
  const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(id) as any;
  if (!po || po.status !== 'Pending Approval') {
    res.status(400).json({ error: 'Purchase order not found or already processed.' });
    return;
  }
  db.prepare("UPDATE purchase_orders SET status = 'Approved', approved_by = ? WHERE id = ?").run(req.authUser!.id, id);
  logAudit(req.authUser!, 'Purchasing', 'Approved Purchase Order', 'PurchaseOrder', po.po_number);
  res.json({ ok: true });
});

opsRouter.post('/purchase-orders/:id/receive', requireAuth, requirePermission('stock_receiving', 'create'), (req, res) => {
  const poId = Number(req.params.id);
  const { batchPrefix, expiryDate, generateBarcodes, notes } = req.body || {};
  const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(poId) as any;
  if (!po || !['Approved', 'Partially Received'].includes(po.status)) {
    res.status(400).json({ error: 'Purchase order must be Approved before goods receiving.' });
    return;
  }
  db.exec('BEGIN');
  try {
    const items = db.prepare('SELECT * FROM purchase_order_items WHERE po_id = ?').all(poId) as any[];
    const grnNo = `GRN-${new Date().getFullYear()}-${Math.floor(100 + Math.random() * 899)}`;
    let totalReceivedValue = 0;
    const generatedLabels: any[] = [];

    for (const item of items) {
      const qtyToReceive = Number(item.qty_ordered - item.qty_received);
      if (qtyToReceive <= 0) continue;
      const batchNo = `${batchPrefix || 'BATCH'}-${po.id}-${item.product_id}`;

      db.prepare(`
        INSERT INTO inventory (warehouse_id, product_id, batch_number, expiry_date, qty_on_hand, unit_cost)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(warehouse_id, product_id, batch_number) DO UPDATE SET
          qty_on_hand = qty_on_hand + excluded.qty_on_hand,
          unit_cost = excluded.unit_cost,
          expiry_date = COALESCE(excluded.expiry_date, inventory.expiry_date)
      `).run(po.warehouse_id, item.product_id, batchNo, expiryDate || null, qtyToReceive, item.unit_cost);

      db.prepare(`
        INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by)
        VALUES (?, ?, ?, 'GRN Receive', ?, ?, 'GRN', ?, ?, ?)
      `).run(po.warehouse_id, item.product_id, batchNo, qtyToReceive, item.unit_cost, grnNo, notes || `Received from ${po.po_number}`, req.authUser!.id);

      // Weighted average cost update on product master & cascade to recipes/inventory valuations
      db.prepare('UPDATE products SET cost_price = ? WHERE id = ?').run(roundMoney(Number(item.unit_cost || 0)), item.product_id);
      propagateProductCostChange(Number(item.product_id), Number(item.unit_cost || 0), { updateInventoryBatches: true });
      db.prepare('UPDATE purchase_order_items SET qty_received = qty_ordered WHERE id = ?').run(item.id);
      totalReceivedValue += qtyToReceive * item.unit_cost;

      if (generateBarcodes !== false) {
        const prod = db.prepare('SELECT code, name FROM products WHERE id = ?').get(item.product_id) as { code: string; name: string };
        const barVal = `FKR-${prod.code}-${batchNo}`;
        const dup = db.prepare('SELECT id FROM barcodes WHERE barcode_value = ?').get(barVal);
        if (!dup) {
          db.prepare('INSERT INTO barcodes (product_id, barcode_value, format, batch_number, expiry_date) VALUES (?, ?, ?, ?, ?)').run(
            item.product_id, barVal, 'CODE128', batchNo, expiryDate || null
          );
          generatedLabels.push({ productName: prod.name, barcode: barVal, batchNumber: batchNo });
        }
      }
    }

    const grnRes = db.prepare(`
      INSERT INTO goods_received_notes (grn_number, po_id, supplier_id, warehouse_id, received_date, total_value, received_by, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(grnNo, poId, po.supplier_id, po.warehouse_id, new Date().toISOString().slice(0, 10), po.total_amount, req.authUser!.id, notes || '');

    const invNo = `SINV-${Date.now().toString().slice(-5)}`;
    const due = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    db.prepare(`
      INSERT INTO supplier_invoices (invoice_no, supplier_id, grn_id, invoice_date, due_date, total_amount, paid_amount, status)
      VALUES (?, ?, ?, ?, ?, ?, 0, 'Unpaid')
    `).run(invNo, po.supplier_id, Number(grnRes.lastInsertRowid), new Date().toISOString().slice(0, 10), due, po.total_amount);

    db.prepare('UPDATE suppliers SET balance = balance + ? WHERE id = ?').run(po.total_amount, po.supplier_id);
    db.prepare("UPDATE purchase_orders SET status = 'Received' WHERE id = ?").run(poId);

    postJournalEntry({
      date: new Date().toISOString().slice(0, 10),
      description: `Goods Received ${grnNo} (${po.po_number})`,
      sourceModule: 'Purchasing',
      sourceId: grnNo,
      branchId: po.branch_id,
      createdBy: req.authUser!.id,
      lines: [
        { accountCode: '1200', debit: Number(po.total_amount), credit: 0, memo: `Inventory received (${grnNo})` },
        { accountCode: '2000', debit: 0, credit: Number(po.total_amount), memo: `Accounts Payable (${invNo})` },
      ],
    });

    logAudit(req.authUser!, 'Stock Receiving', 'Received Goods (GRN)', 'GRN', grnNo, `PO: ${po.po_number}, Total: ${po.total_amount} ETB`);
    db.exec('COMMIT');
    res.json({ ok: true, grnNumber: grnNo, generatedLabels });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

opsRouter.post('/grns/direct', requireAuth, requirePermission('stock_receiving', 'create'), (req, res) => {
  const { supplierId, branchId, warehouseId, receivedDate, batchPrefix, expiryDate, generateBarcodes, notes, items } = req.body || {};
  if (!supplierId || !warehouseId || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Supplier, warehouse, and at least one received item are required.' });
    return;
  }
  const bId = Number(branchId || 1);
  const whId = Number(warehouseId);
  const recDate = receivedDate || new Date().toISOString().slice(0, 10);

  db.exec('BEGIN');
  try {
    let subtotal = 0;
    let taxAmount = 0;
    for (const it of items) {
      const qty = Number(it.qtyReceived || 0);
      const cost = Number(it.unitCost || 0);
      if (qty <= 0) throw new Error('Received quantity must be positive for all line items.');
      const lineSub = qty * cost;
      const lineTax = (lineSub * Number(it.taxRate ?? 15)) / 100;
      subtotal += lineSub;
      taxAmount += lineTax;
    }
    const totalAmount = Number((subtotal + taxAmount).toFixed(2));
    const suffix = `${Math.floor(100 + Math.random() * 899)}${Date.now().toString().slice(-2)}`;
    const poNo = `PO-DIR-${suffix}`;
    const grnNo = `GRN-${new Date().getFullYear()}-${suffix}`;

    const poRes = db.prepare(`
      INSERT INTO purchase_orders (po_number, supplier_id, branch_id, warehouse_id, order_date, expected_date, status, subtotal, tax_amount, total_amount, notes, created_by, approved_by)
      VALUES (?, ?, ?, ?, ?, ?, 'Received', ?, ?, ?, ?, ?, ?)
    `).run(poNo, Number(supplierId), bId, whId, recDate, recDate, Number(subtotal.toFixed(2)), Number(taxAmount.toFixed(2)), totalAmount, notes || 'Direct Receiving Order', req.authUser!.id, req.authUser!.id);
    const poId = Number(poRes.lastInsertRowid);

    const insPoi = db.prepare('INSERT INTO purchase_order_items (po_id, product_id, qty_ordered, qty_received, unit_cost, tax_rate) VALUES (?, ?, ?, ?, ?, ?)');
    for (const it of items) {
      const prodId = Number(it.productId);
      const qty = Number(it.qtyReceived);
      const cost = Number(it.unitCost);
      const taxRate = Number(it.taxRate ?? 15);
      insPoi.run(poId, prodId, qty, qty, cost, taxRate);

      const batchNo = `${batchPrefix || 'GRN'}-${poId}-${prodId}`;
      db.prepare(`
        INSERT INTO inventory (warehouse_id, product_id, batch_number, expiry_date, qty_on_hand, unit_cost)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(warehouse_id, product_id, batch_number) DO UPDATE SET
          qty_on_hand = qty_on_hand + excluded.qty_on_hand,
          unit_cost = excluded.unit_cost,
          expiry_date = COALESCE(excluded.expiry_date, inventory.expiry_date)
      `).run(whId, prodId, batchNo, expiryDate || null, qty, cost);

      db.prepare(`
        INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by)
        VALUES (?, ?, ?, 'GRN Receive', ?, ?, 'GRN', ?, ?, ?)
      `).run(whId, prodId, batchNo, qty, cost, grnNo, notes || 'Direct receiving order', req.authUser!.id);

      db.prepare('UPDATE products SET cost_price = ? WHERE id = ?').run(roundMoney(cost), prodId);
      propagateProductCostChange(prodId, cost, { updateInventoryBatches: true });

      if (generateBarcodes !== false) {
        const prod = db.prepare('SELECT code FROM products WHERE id = ?').get(prodId) as { code: string } | undefined;
        if (prod) {
          const barVal = `FKR-${prod.code}-${batchNo}`;
          const dup = db.prepare('SELECT id FROM barcodes WHERE barcode_value = ?').get(barVal);
          if (!dup) {
            db.prepare('INSERT INTO barcodes (product_id, barcode_value, format, batch_number, expiry_date) VALUES (?, ?, ?, ?, ?)').run(
              prodId, barVal, 'CODE128', batchNo, expiryDate || null
            );
          }
        }
      }
    }

    const grnRes = db.prepare(`
      INSERT INTO goods_received_notes (grn_number, po_id, supplier_id, warehouse_id, received_date, total_value, received_by, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(grnNo, poId, Number(supplierId), whId, recDate, totalAmount, req.authUser!.id, notes || '');

    const invNo = `SINV-${Date.now().toString().slice(-5)}`;
    const due = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    db.prepare(`
      INSERT INTO supplier_invoices (invoice_no, supplier_id, grn_id, invoice_date, due_date, total_amount, paid_amount, status)
      VALUES (?, ?, ?, ?, ?, ?, 0, 'Unpaid')
    `).run(invNo, Number(supplierId), Number(grnRes.lastInsertRowid), recDate, due, totalAmount);

    db.prepare('UPDATE suppliers SET balance = balance + ? WHERE id = ?').run(totalAmount, Number(supplierId));

    postJournalEntry({
      date: recDate,
      description: `Direct Receiving Order ${grnNo}`,
      sourceModule: 'Purchasing',
      sourceId: grnNo,
      branchId: bId,
      createdBy: req.authUser!.id,
      lines: [
        { accountCode: '1200', debit: totalAmount, credit: 0, memo: `Inventory received (${grnNo})` },
        { accountCode: '2000', debit: 0, credit: totalAmount, memo: `Accounts Payable (${invNo})` },
      ],
    });

    logAudit(req.authUser!, 'Stock Receiving', 'Created Direct Receiving Order', 'GRN', grnNo, `Total: ${totalAmount} ETB`);
    db.exec('COMMIT');
    res.json({ ok: true, grnNumber: grnNo, poNumber: poNo });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

opsRouter.get('/grns', requireAuth, (_req, res) => {
  const rows = db.prepare(`
    SELECT g.*, po.po_number, po.order_date, po.subtotal, po.tax_amount, po.total_amount,
           po.branch_id, b.name as branch_name, b.address as branch_address, b.phone as branch_phone,
           s.name as supplier_name, s.phone as supplier_phone, s.tin_number as supplier_tin,
           w.name as warehouse_name,
           u.full_name as received_by_name, u2.full_name as approved_by_name
    FROM goods_received_notes g
    JOIN purchase_orders po ON po.id = g.po_id
    JOIN branches b ON b.id = po.branch_id
    JOIN suppliers s ON s.id = g.supplier_id
    JOIN warehouses w ON w.id = g.warehouse_id
    LEFT JOIN users u ON u.id = g.received_by
    LEFT JOIN users u2 ON u2.id = po.approved_by
    ORDER BY g.id DESC
  `).all() as any[];

  const itemStmt = db.prepare(`
    SELECT i.*, p.name as product_name, p.code as product_code, p.unit,
           (SELECT sm.batch_number FROM stock_movements sm WHERE sm.reference_id = ? AND sm.product_id = i.product_id LIMIT 1) as batch_number
    FROM purchase_order_items i
    JOIN products p ON p.id = i.product_id
    WHERE i.po_id = ?
  `);

  res.json(rows.map((g) => ({ ...g, items: itemStmt.all(g.grn_number, g.po_id) })));
});

// ---------------- STOCK ISSUING ORDERS (SIV) ----------------
opsRouter.get('/issue-orders', requireAuth, (_req, res) => {
  const orders = db.prepare(`
    SELECT io.*, b.name as branch_name, b.address as branch_address, b.phone as branch_phone,
           w.name as warehouse_name,
           u1.full_name as requested_by_name, u2.full_name as approved_by_name
    FROM stock_issue_orders io
    JOIN branches b ON b.id = io.branch_id
    JOIN warehouses w ON w.id = io.warehouse_id
    LEFT JOIN users u1 ON u1.id = io.requested_by
    LEFT JOIN users u2 ON u2.id = io.approved_by
    ORDER BY io.id DESC
  `).all() as any[];

  const itemStmt = db.prepare(`
    SELECT ii.*, p.name as product_name, p.code as product_code, p.unit
    FROM stock_issue_items ii
    JOIN products p ON p.id = ii.product_id
    WHERE ii.issue_id = ?
  `);

  res.json(orders.map((o) => ({ ...o, items: itemStmt.all(o.id) })));
});

opsRouter.post('/issue-orders', requireAuth, requirePermission('stock_issuing', 'create'), (req, res) => {
  const { branchId, warehouseId, departmentName, recipientName, issueDate, notes, items } = req.body || {};
  if (!warehouseId || !departmentName || !recipientName || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Warehouse, department, recipient, and at least one item are required.' });
    return;
  }
  const whId = Number(warehouseId);
  const bId = Number(branchId || 1);
  const dateStr = issueDate || new Date().toISOString().slice(0, 10);

  db.exec('BEGIN');
  try {
    let totalCost = 0;
    const prepared: { productId: number; batchNumber: string; qty: number; unitCost: number; lineTotal: number }[] = [];

    for (const it of items) {
      const prodId = Number(it.productId);
      const qty = Number(it.qty || 0);
      if (!prodId || qty <= 0) throw new Error('All issuing items must have a valid product and positive quantity.');
      const prod = db.prepare('SELECT id, name, cost_price, unit FROM products WHERE id = ?').get(prodId) as any;
      if (!prod) throw new Error(`Product ID ${prodId} not found.`);

      const availRow = db.prepare('SELECT COALESCE(SUM(qty_on_hand), 0) as q FROM inventory WHERE warehouse_id = ? AND product_id = ?').get(whId, prodId) as { q: number };
      if ((availRow?.q || 0) < qty) {
        throw new Error(`Insufficient stock for ${prod.name}. Available: ${availRow?.q || 0} ${prod.unit}`);
      }

      const unitCost = Number(prod.cost_price || 0);
      const lineTotal = Number((qty * unitCost).toFixed(2));
      totalCost += lineTotal;
      prepared.push({
        productId: prodId,
        batchNumber: (it.batchNumber && String(it.batchNumber).trim()) || 'AUTO-FIFO',
        qty,
        unitCost,
        lineTotal,
      });
    }

    const issNo = `ISS-${new Date().getFullYear()}-${Math.floor(310 + Math.random() * 689)}`;
    const r = db.prepare(`
      INSERT INTO stock_issue_orders (issue_number, branch_id, warehouse_id, department_name, recipient_name, issue_date, status, total_cost, notes, requested_by)
      VALUES (?, ?, ?, ?, ?, ?, 'Pending Approval', ?, ?, ?)
    `).run(issNo, bId, whId, departmentName.trim(), recipientName.trim(), dateStr, Number(totalCost.toFixed(2)), notes || '', req.authUser!.id);
    const issueId = Number(r.lastInsertRowid);

    const insItem = db.prepare('INSERT INTO stock_issue_items (issue_id, product_id, batch_number, qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?)');
    for (const p of prepared) {
      insItem.run(issueId, p.productId, p.batchNumber, p.qty, p.unitCost, p.lineTotal);
    }

    createNotification('Stock Issuing Order Pending Approval', `${issNo} for ${departmentName} (${totalCost.toLocaleString()} ETB) awaits approval.`, 'Info', 'Inventory');
    logAudit(req.authUser!, 'Stock Issuing', 'Created Issuing Order', 'StockIssueOrder', issNo, `${departmentName} → ${recipientName}`);
    db.exec('COMMIT');
    res.json(db.prepare('SELECT * FROM stock_issue_orders WHERE id = ?').get(issueId));
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

opsRouter.post('/issue-orders/:id/approve', requireAuth, requirePermission('stock_issuing', 'approve'), (req, res) => {
  const id = Number(req.params.id);
  const ord = db.prepare('SELECT * FROM stock_issue_orders WHERE id = ?').get(id) as any;
  if (!ord || ord.status !== 'Pending Approval') {
    res.status(400).json({ error: 'Issuing order not found or already issued.' });
    return;
  }

  db.exec('BEGIN');
  try {
    const items = db.prepare('SELECT * FROM stock_issue_items WHERE issue_id = ?').all(id) as any[];
    for (const item of items) {
      const prod = db.prepare('SELECT name, unit FROM products WHERE id = ?').get(item.product_id) as { name: string; unit: string };
      const batches = db.prepare(`
        SELECT * FROM inventory
        WHERE warehouse_id = ? AND product_id = ? AND qty_on_hand > 0
        ORDER BY CASE WHEN batch_number = ? THEN 0 ELSE 1 END, COALESCE(expiry_date, '9999-12-31') ASC, id ASC
      `).all(ord.warehouse_id, item.product_id, item.batch_number || '') as any[];

      const avail = batches.reduce((s, b) => s + b.qty_on_hand, 0);
      if (avail < item.qty) {
        throw new Error(`Insufficient stock for ${prod.name}. Available: ${avail} ${prod.unit}`);
      }

      let remaining = Number(item.qty);
      for (const batch of batches) {
        if (remaining <= 0) break;
        const deduct = Math.min(batch.qty_on_hand, remaining);
        db.prepare('UPDATE inventory SET qty_on_hand = qty_on_hand - ? WHERE id = ?').run(deduct, batch.id);
        db.prepare(`
          INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by)
          VALUES (?, ?, ?, 'Stock Issue', ?, ?, 'IssueOrder', ?, ?, ?)
        `).run(ord.warehouse_id, item.product_id, batch.batch_number, -deduct, batch.unit_cost, ord.issue_number, `Issued to ${ord.department_name} (${ord.recipient_name})`, req.authUser!.id);
        remaining -= deduct;
      }
    }

    db.prepare("UPDATE stock_issue_orders SET status = 'Issued', approved_by = ?, issued_at = datetime('now') WHERE id = ?").run(req.authUser!.id, id);
    logAudit(req.authUser!, 'Stock Issuing', 'Approved & Issued Stock Order', 'StockIssueOrder', ord.issue_number, `Dept: ${ord.department_name}`);
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

opsRouter.get('/supplier-invoices', requireAuth, (_req, res) => {
  res.json(db.prepare(`
    SELECT si.*, s.name as supplier_name
    FROM supplier_invoices si
    JOIN suppliers s ON s.id = si.supplier_id
    ORDER BY si.id DESC
  `).all());
});

opsRouter.post('/supplier-payments', requireAuth, requirePermission('accounting', 'create'), (req, res) => {
  const { invoiceId, amount, paymentAccountCode } = req.body || {};
  const payAmt = Number(amount || 0);
  const inv = db.prepare('SELECT * FROM supplier_invoices WHERE id = ?').get(Number(invoiceId)) as any;
  if (!inv || payAmt <= 0) {
    res.status(400).json({ error: 'Valid invoice and positive payment amount required.' });
    return;
  }
  const sup = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(inv.supplier_id) as any;
  db.exec('BEGIN');
  try {
    const newPaid = Math.min(inv.total_amount, inv.paid_amount + payAmt);
    const nextStatus = newPaid >= inv.total_amount ? 'Paid' : 'Partial';
    db.prepare('UPDATE supplier_invoices SET paid_amount = ?, status = ? WHERE id = ?').run(newPaid, nextStatus, inv.id);
    db.prepare('UPDATE suppliers SET balance = MAX(0, balance - ?) WHERE id = ?').run(payAmt, inv.supplier_id);
    postJournalEntry({
      date: new Date().toISOString().slice(0, 10),
      description: `Supplier Payment ${inv.invoice_no} (${sup.name})`,
      sourceModule: 'Purchasing',
      sourceId: inv.invoice_no,
      createdBy: req.authUser!.id,
      lines: [
        { accountCode: '2000', debit: payAmt, credit: 0, memo: `Payable settlement ${inv.invoice_no}` },
        { accountCode: paymentAccountCode || '1010', debit: 0, credit: payAmt, memo: `Payment to ${sup.name}` },
      ],
    });
    logAudit(req.authUser!, 'Purchasing', 'Paid Supplier Invoice', 'SupplierInvoice', inv.invoice_no, `Amount: ${payAmt} ETB`);
    db.exec('COMMIT');
    res.json({ ok: true });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

// ---------------- RECIPES & PRODUCTION ----------------
opsRouter.get('/recipes', requireAuth, (req, res) => {
  const includeArchived = req.query.includeArchived === '1';
  const recipes = db.prepare(`
    SELECT r.*, p.name as product_name, p.code as product_code, p.selling_price, p.cost_price as product_cost_price
    FROM recipes r
    JOIN products p ON p.id = r.product_id
    ${includeArchived ? '' : 'WHERE r.is_active = 1'}
    ORDER BY LOWER(r.name) ASC, r.id ASC
  `).all();
  const ingStmt = db.prepare(`
    SELECT ri.*, p.name as ingredient_name, p.code as ingredient_code, p.cost_price, p.unit as stock_unit
    FROM recipe_ingredients ri
    JOIN products p ON p.id = ri.ingredient_product_id
    WHERE ri.recipe_id = ?
    ORDER BY LOWER(p.name) ASC
  `);
  const verStmt = db.prepare('SELECT * FROM recipe_versions WHERE recipe_id = ? ORDER BY version DESC');
  res.json(recipes.map((r: any) => ({ ...r, ingredients: ingStmt.all(r.id), versions: verStmt.all(r.id) })));
});

opsRouter.post('/recipes', requireAuth, requirePermission('recipes', 'create'), (req, res) => {
  const {
    productId, name, expectedYield, yieldUnit, prepTimeMin, bakeTimeMin,
    unitWeightGrams, unitWeightUnit, instructions, ingredients,
  } = req.body || {};
  if (!productId || !name || !Array.isArray(ingredients) || ingredients.length === 0) {
    res.status(400).json({ error: 'Product, recipe name, and at least one ingredient are required.' });
    return;
  }
  db.exec('BEGIN');
  try {
    let totalCost = 0;
    for (const ing of ingredients) {
      const qty = Number(ing.qty || 0);
      if (qty <= 0) throw new Error('Ingredient quantity must be greater than zero.');
      const p = db.prepare('SELECT cost_price FROM products WHERE id = ?').get(Number(ing.ingredientProductId)) as { cost_price: number } | undefined;
      totalCost += Number(p?.cost_price || 0) * qty;
    }
    const y = Math.max(0.01, Number(expectedYield || 1));
    const unitCost = roundMoney(totalCost / y);
    const weightVal = Math.max(0, Number(unitWeightGrams || 0));
    const weightUnit = String(unitWeightUnit || 'g').trim() || 'g';
    const code = `REC-${Date.now().toString().slice(-5)}`;
    const r = db.prepare(`
      INSERT INTO recipes (code, product_id, name, version, expected_yield, yield_unit, prep_time_min, bake_time_min, unit_weight_grams, unit_weight_unit, instructions, total_ingredient_cost, unit_cost, is_active)
      VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
    `).run(
      code,
      Number(productId),
      String(name).trim(),
      y,
      String(yieldUnit || 'pcs').trim() || 'pcs',
      Number(prepTimeMin || 0),
      Number(bakeTimeMin || 25),
      weightVal,
      weightUnit,
      String(instructions || '').trim(),
      roundMoney(totalCost),
      unitCost
    );
    const recId = Number(r.lastInsertRowid);
    const insIng = db.prepare('INSERT INTO recipe_ingredients (recipe_id, ingredient_product_id, qty, unit) VALUES (?, ?, ?, ?)');
    for (const ing of ingredients) {
      insIng.run(recId, Number(ing.ingredientProductId), Number(ing.qty), ing.unit || 'kg');
    }
    db.prepare('INSERT INTO recipe_versions (recipe_id, version, snapshot_json, changed_by) VALUES (?, 1, ?, ?)').run(
      recId,
      JSON.stringify({ expected_yield: y, unit_weight_grams: weightVal, unit_weight_unit: weightUnit, unit_cost: unitCost, ingredients }),
      req.authUser!.full_name
    );
    db.prepare('UPDATE products SET cost_price = ? WHERE id = ?').run(unitCost, Number(productId));
    const propagation = propagateProductCostChange(Number(productId), unitCost, { updateInventoryBatches: true });
    logAudit(req.authUser!, 'Recipes', 'Created Recipe', 'Recipe', code, `${name} · Base cost ${unitCost} ETB`);
    db.exec('COMMIT');
    res.json({ ...(db.prepare('SELECT * FROM recipes WHERE id = ?').get(recId) as any), costPropagation: propagation });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

opsRouter.put('/recipes/:id', requireAuth, requirePermission('recipes', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Recipe not found.' });
    return;
  }
  const {
    productId, name, expectedYield, yieldUnit, prepTimeMin, bakeTimeMin,
    unitWeightGrams, unitWeightUnit, instructions, ingredients,
  } = req.body || {};
  if (!name || !Array.isArray(ingredients) || ingredients.length === 0) {
    res.status(400).json({ error: 'Recipe name and at least one ingredient are required.' });
    return;
  }
  const targetProdId = Number(productId || existing.product_id);
  db.exec('BEGIN');
  try {
    let totalCost = 0;
    for (const ing of ingredients) {
      const qty = Number(ing.qty || 0);
      if (qty <= 0) throw new Error('Ingredient quantity must be greater than zero.');
      const p = db.prepare('SELECT cost_price FROM products WHERE id = ?').get(Number(ing.ingredientProductId)) as { cost_price: number } | undefined;
      totalCost += Number(p?.cost_price || 0) * qty;
    }
    const y = Math.max(0.01, Number(expectedYield || existing.expected_yield || 1));
    const unitCost = roundMoney(totalCost / y);
    const nextVer = Number(existing.version || 1) + 1;
    const weightVal = Math.max(0, Number(unitWeightGrams ?? existing.unit_weight_grams ?? 0));
    const weightUnit = String(unitWeightUnit || existing.unit_weight_unit || 'g').trim() || 'g';

    db.prepare(`
      UPDATE recipes
      SET product_id = ?, name = ?, version = ?, expected_yield = ?, yield_unit = ?,
          prep_time_min = ?, bake_time_min = ?, unit_weight_grams = ?, unit_weight_unit = ?,
          instructions = ?, total_ingredient_cost = ?, unit_cost = ?, is_active = 1, updated_at = datetime('now')
      WHERE id = ?
    `).run(
      targetProdId,
      String(name).trim(),
      nextVer,
      y,
      String(yieldUnit || existing.yield_unit || 'pcs').trim() || 'pcs',
      Number(prepTimeMin ?? existing.prep_time_min ?? 0),
      Number(bakeTimeMin ?? existing.bake_time_min ?? 25),
      weightVal,
      weightUnit,
      String(instructions ?? '').trim(),
      roundMoney(totalCost),
      unitCost,
      id
    );
    db.prepare('DELETE FROM recipe_ingredients WHERE recipe_id = ?').run(id);
    const insIng = db.prepare('INSERT INTO recipe_ingredients (recipe_id, ingredient_product_id, qty, unit) VALUES (?, ?, ?, ?)');
    for (const ing of ingredients) {
      insIng.run(id, Number(ing.ingredientProductId), Number(ing.qty), ing.unit || 'kg');
    }
    db.prepare('INSERT INTO recipe_versions (recipe_id, version, snapshot_json, changed_by) VALUES (?, ?, ?, ?)').run(
      id,
      nextVer,
      JSON.stringify({ expected_yield: y, unit_weight_grams: weightVal, unit_weight_unit: weightUnit, unit_cost: unitCost, ingredients }),
      req.authUser!.full_name
    );
    db.prepare('UPDATE products SET cost_price = ? WHERE id = ?').run(unitCost, targetProdId);
    const propagation = propagateProductCostChange(targetProdId, unitCost, { updateInventoryBatches: true });
    logAudit(req.authUser!, 'Recipes', 'Updated Recipe', 'Recipe', existing.code, `${name} v${nextVer} · Base cost ${unitCost} ETB`);
    db.exec('COMMIT');
    res.json({ ...(db.prepare('SELECT * FROM recipes WHERE id = ?').get(id) as any), costPropagation: propagation });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

opsRouter.delete('/recipes/:id', requireAuth, requirePermission('recipes', 'delete'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM recipes WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Recipe not found.' });
    return;
  }
  const usage = db.prepare('SELECT COUNT(*) as cnt FROM production_orders WHERE recipe_id = ?').get(id) as { cnt: number };
  if (usage.cnt > 0) {
    db.prepare("UPDATE recipes SET is_active = 0, updated_at = datetime('now') WHERE id = ?").run(id);
    logAudit(req.authUser!, 'Recipes', 'Archived Recipe', 'Recipe', existing.code, `${existing.name} (used in ${usage.cnt} production order(s))`);
    res.json({ ok: true, mode: 'archived', message: `Recipe "${existing.name}" removed from active list (archived to preserve ${usage.cnt} historical batch record(s)).` });
    return;
  }
  db.prepare('DELETE FROM recipes WHERE id = ?').run(id);
  logAudit(req.authUser!, 'Recipes', 'Deleted Recipe', 'Recipe', existing.code, existing.name);
  res.json({ ok: true, mode: 'deleted', message: `Recipe "${existing.name}" permanently removed.` });
});

// ---------------- DAILY FINISHED GOODS PRODUCED RECORD ----------------
opsRouter.get('/daily-production', requireAuth, requirePermission('production', 'view'), (req, res) => {
  const dateFilter = typeof req.query.date === 'string' && req.query.date ? req.query.date : null;
  const rows = db.prepare(`
    SELECT dpr.*, p.name as product_name, p.code as product_code, p.selling_price,
           b.name as branch_name, w.name as warehouse_name,
           u.full_name as created_by_name
    FROM daily_production_records dpr
    JOIN products p ON p.id = dpr.product_id
    JOIN branches b ON b.id = dpr.branch_id
    LEFT JOIN warehouses w ON w.id = dpr.warehouse_id
    LEFT JOIN users u ON u.id = dpr.created_by
    ${dateFilter ? 'WHERE dpr.production_date = ?' : ''}
    ORDER BY dpr.production_date DESC, dpr.id DESC
  `).all(...(dateFilter ? [dateFilter] : []));
  res.json(rows);
});

opsRouter.post('/daily-production', requireAuth, requirePermission('production', 'create'), (req, res) => {
  const { productionDate, branchId, warehouseId, productId, qtyProduced, wastageQty, addToStock, recordedByName, notes } = req.body || {};
  const prodId = Number(productId);
  const qty = roundQty(Number(qtyProduced || 0));
  const waste = Math.max(0, roundQty(Number(wastageQty || 0)));
  if (!prodId || qty <= 0) {
    res.status(400).json({ error: 'Finished product and positive quantity produced are required.' });
    return;
  }
  const prod = db.prepare('SELECT id, name, code, unit, cost_price FROM products WHERE id = ?').get(prodId) as any;
  if (!prod) {
    res.status(404).json({ error: 'Selected product was not found.' });
    return;
  }
  const dateStr = typeof productionDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(productionDate.trim())
    ? productionDate.trim()
    : new Date().toISOString().slice(0, 10);
  const whId = warehouseId ? Number(warehouseId) : resolveDefaultWarehouseId('Finished Good', Number(branchId || req.authUser!.branch_id || 1));
  const whRow = whId ? db.prepare('SELECT id, branch_id FROM warehouses WHERE id = ?').get(whId) as { id: number; branch_id: number } | undefined : undefined;
  const bId = Number(branchId || whRow?.branch_id || req.authUser!.branch_id || 1);
  // Prefer active recipe unit cost if available, else product base cost_price
  const recRow = db.prepare('SELECT unit_cost FROM recipes WHERE product_id = ? AND is_active = 1 ORDER BY id DESC LIMIT 1').get(prodId) as { unit_cost: number } | undefined;
  const unitCost = roundMoney(Number(recRow?.unit_cost ?? prod.cost_price ?? 0));
  const totalCost = roundMoney(qty * unitCost);
  const shouldAdd = addToStock !== false && addToStock !== 0;
  const recordNo = `DFP-${dateStr.replace(/-/g, '').slice(2)}-${Math.floor(1000 + Math.random() * 8999)}`;

  db.exec('BEGIN');
  try {
    const r = db.prepare(`
      INSERT INTO daily_production_records (record_no, production_date, branch_id, warehouse_id, product_id, qty_produced, wastage_qty, unit, unit_cost, total_cost, add_to_stock, recorded_by_name, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      recordNo,
      dateStr,
      bId,
      whRow?.id || null,
      prodId,
      qty,
      waste,
      prod.unit || 'pcs',
      unitCost,
      totalCost,
      shouldAdd ? 1 : 0,
      String(recordedByName || req.authUser!.full_name).trim(),
      String(notes || '').trim(),
      req.authUser!.id
    );
    if (shouldAdd && whRow?.id) {
      const batchNo = `DFP-${dateStr.replace(/-/g, '').slice(2)}`;
      db.prepare(`
        INSERT INTO inventory (warehouse_id, product_id, batch_number, expiry_date, qty_on_hand, unit_cost)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(warehouse_id, product_id, batch_number) DO UPDATE SET
          qty_on_hand = qty_on_hand + excluded.qty_on_hand,
          unit_cost = excluded.unit_cost
      `).run(whRow.id, prodId, batchNo, new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10), qty, unitCost);
      db.prepare(`
        INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by)
        VALUES (?, ?, ?, 'Daily Production Output', ?, ?, 'DailyProduction', ?, ?, ?)
      `).run(whRow.id, prodId, batchNo, qty, unitCost, recordNo, `Daily finished goods recorded (${waste} waste)`, req.authUser!.id);
    }
    logAudit(req.authUser!, 'Production', 'Recorded Daily Finished Production', 'DailyProduction', recordNo, `${prod.name} × ${qty} ${prod.unit}`);
    db.exec('COMMIT');
    res.status(201).json(db.prepare(`
      SELECT dpr.*, p.name as product_name, p.code as product_code, p.selling_price, b.name as branch_name, w.name as warehouse_name
      FROM daily_production_records dpr
      JOIN products p ON p.id = dpr.product_id
      JOIN branches b ON b.id = dpr.branch_id
      LEFT JOIN warehouses w ON w.id = dpr.warehouse_id
      WHERE dpr.id = ?
    `).get(Number(r.lastInsertRowid)));
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

opsRouter.delete('/daily-production/:id', requireAuth, requirePermission('production', 'delete'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM daily_production_records WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Daily production record not found.' });
    return;
  }
  db.prepare('DELETE FROM daily_production_records WHERE id = ?').run(id);
  logAudit(req.authUser!, 'Production', 'Deleted Daily Production Record', 'DailyProduction', existing.record_no, `${existing.production_date}`);
  res.json({ ok: true });
});

// ---------------- STORE REQUESTS ----------------
opsRouter.get('/store-requests', requireAuth, (_req, res) => {
  const rows = db.prepare(`
    SELECT sr.*, b.name as branch_name, w.name as warehouse_name,
           u1.full_name as created_by_name, u2.full_name as approved_by_name
    FROM store_requests sr
    JOIN branches b ON b.id = sr.branch_id
    JOIN warehouses w ON w.id = sr.warehouse_id
    LEFT JOIN users u1 ON u1.id = sr.created_by
    LEFT JOIN users u2 ON u2.id = sr.approved_by
    ORDER BY sr.id DESC
  `).all() as any[];
  const itemStmt = db.prepare(`
    SELECT sri.*, p.name as product_name, p.code as product_code, p.product_type
    FROM store_request_items sri
    JOIN products p ON p.id = sri.product_id
    WHERE sri.request_id = ?
    ORDER BY sri.id ASC
  `);
  res.json(rows.map((r) => ({ ...r, items: itemStmt.all(r.id) })));
});

opsRouter.post('/store-requests', requireAuth, (req, res) => {
  const { branchId, warehouseId, departmentName, requestedByName, requestDate, neededByDate, notes, items } = req.body || {};
  if (!warehouseId || !departmentName || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Warehouse, department, and at least one requested item are required.' });
    return;
  }
  const whId = Number(warehouseId);
  const whRow = db.prepare('SELECT id, branch_id FROM warehouses WHERE id = ?').get(whId) as { id: number; branch_id: number } | undefined;
  if (!whRow) {
    res.status(400).json({ error: 'Selected store/warehouse was not found.' });
    return;
  }
  const bId = Number(branchId || whRow.branch_id || 1);
  const dateStr = requestDate || new Date().toISOString().slice(0, 10);
  const reqNo = `SRQ-${dateStr.slice(0, 4)}-${Math.floor(1000 + Math.random() * 8999)}`;

  db.exec('BEGIN');
  try {
    let totalEst = 0;
    const prepared: Array<{ productId: number; qty: number; unit: string; unitCost: number; lineTotal: number; notes: string }> = [];
    for (const it of items) {
      const prodId = Number(it.productId);
      const qty = Number(it.qty || 0);
      if (!prodId || qty <= 0) throw new Error('Every requested item must have a valid product and positive quantity.');
      const prod = db.prepare('SELECT id, name, unit, cost_price FROM products WHERE id = ?').get(prodId) as any;
      if (!prod) throw new Error(`Product ID ${prodId} not found.`);
      const unitCost = roundMoney(Number(prod.cost_price || 0));
      const lineTotal = roundMoney(qty * unitCost);
      totalEst += lineTotal;
      prepared.push({ productId: prodId, qty, unit: String(it.unit || prod.unit || 'pcs'), unitCost, lineTotal, notes: String(it.notes || '').trim() });
    }
    const r = db.prepare(`
      INSERT INTO store_requests (request_no, branch_id, warehouse_id, department_name, requested_by_name, request_date, needed_by_date, status, total_est_cost, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'Pending', ?, ?, ?)
    `).run(
      reqNo, bId, whId, String(departmentName).trim(),
      String(requestedByName || req.authUser!.full_name).trim(),
      dateStr, neededByDate || null, roundMoney(totalEst), String(notes || '').trim(), req.authUser!.id
    );
    const reqId = Number(r.lastInsertRowid);
    const insItem = db.prepare(`
      INSERT INTO store_request_items (request_id, product_id, qty, unit, unit_cost, line_total, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of prepared) {
      insItem.run(reqId, p.productId, p.qty, p.unit, p.unitCost, p.lineTotal, p.notes);
    }
    logAudit(req.authUser!, 'Store Requests', 'Created Store Request', 'StoreRequest', reqNo, `${departmentName} · ${prepared.length} items`);
    db.exec('COMMIT');
    res.status(201).json(db.prepare('SELECT * FROM store_requests WHERE id = ?').get(reqId));
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

opsRouter.post('/store-requests/:id/approve', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM store_requests WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Store request not found.' });
    return;
  }
  db.prepare("UPDATE store_requests SET status = 'Approved', approved_by = ?, approved_at = datetime('now') WHERE id = ?").run(req.authUser!.id, id);
  logAudit(req.authUser!, 'Store Requests', 'Approved Store Request', 'StoreRequest', existing.request_no, existing.department_name);
  res.json({ ok: true });
});

opsRouter.post('/store-requests/:id/reject', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM store_requests WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Store request not found.' });
    return;
  }
  db.prepare("UPDATE store_requests SET status = 'Rejected', approved_by = ?, approved_at = datetime('now') WHERE id = ?").run(req.authUser!.id, id);
  logAudit(req.authUser!, 'Store Requests', 'Rejected Store Request', 'StoreRequest', existing.request_no, existing.department_name);
  res.json({ ok: true });
});

opsRouter.delete('/store-requests/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM store_requests WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Store request not found.' });
    return;
  }
  db.prepare('DELETE FROM store_requests WHERE id = ?').run(id);
  logAudit(req.authUser!, 'Store Requests', 'Deleted Store Request', 'StoreRequest', existing.request_no, existing.department_name);
  res.json({ ok: true });
});

opsRouter.get('/production-orders', requireAuth, (_req, res) => {
  res.json(db.prepare(`
    SELECT po.*, r.name as recipe_name, r.expected_yield, r.unit_cost, p.name as product_name, p.code as product_code, p.unit,
           b.name as branch_name, w.name as warehouse_name
    FROM production_orders po
    JOIN recipes r ON r.id = po.recipe_id
    JOIN products p ON p.id = po.product_id
    JOIN branches b ON b.id = po.branch_id
    JOIN warehouses w ON w.id = po.warehouse_id
    ORDER BY po.id DESC
  `).all());
});

opsRouter.post('/production-orders', requireAuth, requirePermission('production', 'create'), (req, res) => {
  const { recipeId, branchId, warehouseId, plannedQty, scheduledDate, assignedStaff, notes } = req.body || {};
  const recipe = db.prepare('SELECT * FROM recipes WHERE id = ?').get(Number(recipeId)) as any;
  if (!recipe || Number(plannedQty) <= 0) {
    res.status(400).json({ error: 'Valid recipe and positive planned quantity are required.' });
    return;
  }
  const orderNo = `PRD-${new Date().getFullYear()}-${Math.floor(500 + Math.random() * 499)}`;
  const estCost = Number((Number(plannedQty) * recipe.unit_cost).toFixed(2));
  const r = db.prepare(`
    INSERT INTO production_orders (order_no, recipe_id, product_id, branch_id, warehouse_id, planned_qty, scheduled_date, assigned_staff, status, total_cost, notes, created_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Planned', ?, ?, ?)
  `).run(orderNo, recipe.id, recipe.product_id, Number(branchId || 1), Number(warehouseId || 1), Number(plannedQty), scheduledDate || new Date().toISOString().slice(0, 10), assignedStaff || 'Bakery Shift Team', estCost, notes || '', req.authUser!.id);
  logAudit(req.authUser!, 'Production', 'Scheduled Production Order', 'ProductionOrder', orderNo, `Planned: ${plannedQty}`);
  res.json(db.prepare('SELECT * FROM production_orders WHERE id = ?').get(Number(r.lastInsertRowid)));
});

opsRouter.post('/production-orders/:id/start', requireAuth, requirePermission('production', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  db.prepare("UPDATE production_orders SET status = 'In Progress' WHERE id = ? AND status = 'Planned'").run(id);
  res.json({ ok: true });
});

opsRouter.post('/production-orders/:id/complete', requireAuth, requirePermission('production', 'approve'), (req, res) => {
  const id = Number(req.params.id);
  const { actualQty, wastageQty, rawWarehouseId, expiryDays } = req.body || {};
  const po = db.prepare('SELECT * FROM production_orders WHERE id = ?').get(id) as any;
  if (!po || po.status === 'Completed') {
    res.status(400).json({ error: 'Production order not found or already completed.' });
    return;
  }
  const recipe = db.prepare('SELECT * FROM recipes WHERE id = ?').get(po.recipe_id) as any;
  const ingredients = db.prepare('SELECT * FROM recipe_ingredients WHERE recipe_id = ?').all(recipe.id) as any[];
  const actual = Number(actualQty ?? po.planned_qty);
  const wastage = Math.max(0, Number(wastageQty ?? 0));
  const rawWh = Number(rawWarehouseId || 2);
  const scale = po.planned_qty / Math.max(1, recipe.expected_yield);

  db.exec('BEGIN');
  try {
    let actualIngredientCost = 0;
    // Deduct raw ingredients FIFO
    for (const ing of ingredients) {
      const reqQty = Number((ing.qty * scale).toFixed(3));
      const batches = db.prepare(`
        SELECT * FROM inventory WHERE warehouse_id = ? AND product_id = ? AND qty_on_hand > 0
        ORDER BY COALESCE(expiry_date, '9999-12-31') ASC, id ASC
      `).all(rawWh, ing.ingredient_product_id) as any[];
      const prod = db.prepare('SELECT name, cost_price FROM products WHERE id = ?').get(ing.ingredient_product_id) as { name: string; cost_price: number };
      const avail = batches.reduce((s, b) => s + b.qty_on_hand, 0);
      if (avail < reqQty) {
        throw new Error(`Insufficient raw ingredient: ${prod.name}. Required ${reqQty}, Available ${avail}`);
      }
      let rem = reqQty;
      for (const b of batches) {
        if (rem <= 0) break;
        const deduct = Math.min(b.qty_on_hand, rem);
        db.prepare('UPDATE inventory SET qty_on_hand = qty_on_hand - ? WHERE id = ?').run(deduct, b.id);
        db.prepare(`
          INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by)
          VALUES (?, ?, ?, 'Production Consume', ?, ?, 'Production', ?, ?, ?)
        `).run(rawWh, ing.ingredient_product_id, b.batch_number, -deduct, b.unit_cost, po.order_no, `Consumed for ${po.order_no}`, req.authUser!.id);
        actualIngredientCost += deduct * b.unit_cost;
        rem -= deduct;
      }
    }

    // Add finished goods batch to destination warehouse
    const expDate = new Date(Date.now() + Number(expiryDays || 3) * 86400000).toISOString().slice(0, 10);
    const finBatch = `PROD-${po.order_no}`;
    const unitCost = actual > 0 ? Number((actualIngredientCost / actual).toFixed(2)) : recipe.unit_cost;

    db.prepare(`
      INSERT INTO inventory (warehouse_id, product_id, batch_number, expiry_date, qty_on_hand, unit_cost)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(warehouse_id, product_id, batch_number) DO UPDATE SET qty_on_hand = qty_on_hand + excluded.qty_on_hand
    `).run(po.warehouse_id, po.product_id, finBatch, expDate, actual, unitCost);

    db.prepare(`
      INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by)
      VALUES (?, ?, ?, 'Production Output', ?, ?, 'Production', ?, ?, ?)
    `).run(po.warehouse_id, po.product_id, finBatch, actual, unitCost, po.order_no, `Finished batch produced (${wastage} wasted)`, req.authUser!.id);

    const wastageCost = Number((wastage * recipe.unit_cost).toFixed(2));
    db.prepare(`
      UPDATE production_orders SET status = 'Completed', actual_qty = ?, wastage_qty = ?, total_cost = ?, completed_at = datetime('now')
      WHERE id = ?
    `).run(actual, wastage, Number(actualIngredientCost.toFixed(2)), id);

    if (wastageCost > 0) {
      postJournalEntry({
        date: new Date().toISOString().slice(0, 10),
        description: `Production Wastage ${po.order_no}`,
        sourceModule: 'Production',
        sourceId: po.order_no,
        branchId: po.branch_id,
        createdBy: req.authUser!.id,
        lines: [
          { accountCode: '5100', debit: wastageCost, credit: 0, memo: `Spoilage ${wastage} units` },
          { accountCode: '1200', debit: 0, credit: wastageCost, memo: 'Ingredient wastage relief' },
        ],
      });
    }

    logAudit(req.authUser!, 'Production', 'Completed Production Order', 'ProductionOrder', po.order_no, `Actual: ${actual}, Wastage: ${wastage}, Cost: ${actualIngredientCost.toFixed(2)} ETB`);
    db.exec('COMMIT');
    res.json({ ok: true, actualQty: actual, wastageQty: wastage, totalCost: Number(actualIngredientCost.toFixed(2)) });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

// ---------------- DAILY KITCHEN MATERIAL CONSUMPTION ----------------
opsRouter.get('/kitchen-consumptions', requireAuth, requirePermission('production', 'view'), (req, res) => {
  const branchId = req.query.branchId && req.query.branchId !== 'all' ? Number(req.query.branchId) : null;
  const dateFrom = typeof req.query.dateFrom === 'string' && req.query.dateFrom ? req.query.dateFrom : null;
  const dateTo = typeof req.query.dateTo === 'string' && req.query.dateTo ? req.query.dateTo : null;

  const where: string[] = ['1=1'];
  const params: any[] = [];
  if (branchId) {
    where.push('kc.branch_id = ?');
    params.push(branchId);
  }
  if (dateFrom) {
    where.push('kc.consumption_date >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    where.push('kc.consumption_date <= ?');
    params.push(dateTo);
  }

  const rows = db.prepare(`
    SELECT kc.*, b.name as branch_name, w.name as warehouse_name, u.full_name as created_by_name
    FROM kitchen_consumptions kc
    JOIN branches b ON b.id = kc.branch_id
    JOIN warehouses w ON w.id = kc.warehouse_id
    LEFT JOIN users u ON u.id = kc.created_by
    WHERE ${where.join(' AND ')}
    ORDER BY kc.consumption_date DESC, kc.id DESC
  `).all(...params) as any[];

  const itemStmt = db.prepare(`
    SELECT kci.*, p.name as product_name, p.code as product_code, p.product_type
    FROM kitchen_consumption_items kci
    JOIN products p ON p.id = kci.product_id
    WHERE kci.consumption_id = ?
    ORDER BY kci.id ASC
  `);

  res.json(rows.map((r) => ({ ...r, items: itemStmt.all(r.id) })));
});

opsRouter.post('/kitchen-consumptions', requireAuth, requirePermission('production', 'create'), (req, res) => {
  const { branchId, warehouseId, consumptionDate, kitchenSection, recordedByName, deductStock, notes, items } = req.body || {};
  if (!warehouseId || !consumptionDate || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'Store, consumption date, and at least one material item are required.' });
    return;
  }

  const whId = Number(warehouseId);
  const whRow = db.prepare('SELECT id, branch_id FROM warehouses WHERE id = ?').get(whId) as { id: number; branch_id: number } | undefined;
  if (!whRow) {
    res.status(400).json({ error: 'Selected raw material store was not found.' });
    return;
  }
  const bId = Number(branchId || whRow.branch_id || 1);
  const dateStr = String(consumptionDate).slice(0, 10);
  const section = String(kitchenSection || 'Main Bakery Kitchen').trim();
  const recorder = String(recordedByName || req.authUser!.full_name).trim();
  const shouldDeduct = deductStock !== false && deductStock !== 0;
  const consumptionNo = `KTC-${dateStr.slice(0, 4)}-${Math.floor(1000 + Math.random() * 8999)}`;

  db.exec('BEGIN');
  try {
    let totalCost = 0;
    const preparedItems: { productId: number; qty: number; unit: string; unitCost: number; lineTotal: number; notes: string }[] = [];

    for (const it of items) {
      const prodId = Number(it.productId);
      const qty = Number(it.qty || 0);
      if (!prodId || qty <= 0) {
        throw new Error('Every consumed material row must have a valid item and positive quantity.');
      }
      const prod = db.prepare('SELECT id, name, unit, cost_price FROM products WHERE id = ?').get(prodId) as any;
      if (!prod) throw new Error(`Product ID ${prodId} not found.`);

      const unitLabel = String(it.unit || prod.unit || 'kg').trim();
      let lineTotal = 0;
      let effectiveUnitCost = Number(it.unitCost) > 0 ? Number(it.unitCost) : Number(prod.cost_price || 0);

      if (shouldDeduct) {
        const batches = db.prepare(`
          SELECT * FROM inventory WHERE warehouse_id = ? AND product_id = ? AND qty_on_hand > 0
          ORDER BY COALESCE(expiry_date, '9999-12-31') ASC, id ASC
        `).all(whId, prodId) as any[];
        const avail = batches.reduce((s, b) => s + Number(b.qty_on_hand || 0), 0);
        if (avail < qty) {
          throw new Error(`Insufficient stock in selected store for ${prod.name}. Available: ${avail} ${prod.unit}. Uncheck "Deduct from store inventory" if already issued.`);
        }
        let rem = qty;
        for (const b of batches) {
          if (rem <= 0) break;
          const deduct = Math.min(Number(b.qty_on_hand), rem);
          db.prepare('UPDATE inventory SET qty_on_hand = qty_on_hand - ? WHERE id = ?').run(deduct, b.id);
          const bCost = Number(b.unit_cost || effectiveUnitCost);
          db.prepare(`
            INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by)
            VALUES (?, ?, ?, 'Kitchen Consumption', ?, ?, 'KitchenConsumption', ?, ?, ?)
          `).run(whId, prodId, b.batch_number, -deduct, bCost, consumptionNo, `${section} (${dateStr})`, req.authUser!.id);
          lineTotal += deduct * bCost;
          rem -= deduct;
        }
        lineTotal = Number(lineTotal.toFixed(2));
        effectiveUnitCost = Number((lineTotal / qty).toFixed(2));
      } else {
        lineTotal = Number((qty * effectiveUnitCost).toFixed(2));
      }

      totalCost += lineTotal;
      preparedItems.push({
        productId: prodId,
        qty,
        unit: unitLabel,
        unitCost: effectiveUnitCost,
        lineTotal,
        notes: String(it.notes || '').trim(),
      });
    }

    totalCost = Number(totalCost.toFixed(2));
    const r = db.prepare(`
      INSERT INTO kitchen_consumptions (consumption_no, branch_id, warehouse_id, consumption_date, kitchen_section, recorded_by_name, total_cost, deduct_stock, notes, created_by)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(consumptionNo, bId, whId, dateStr, section, recorder, totalCost, shouldDeduct ? 1 : 0, String(notes || '').trim(), req.authUser!.id);
    const consumptionId = Number(r.lastInsertRowid);

    const insItem = db.prepare(`
      INSERT INTO kitchen_consumption_items (consumption_id, product_id, qty, unit, unit_cost, line_total, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    for (const p of preparedItems) {
      insItem.run(consumptionId, p.productId, p.qty, p.unit, p.unitCost, p.lineTotal, p.notes);
    }

    if (shouldDeduct && totalCost > 0) {
      const has5200 = db.prepare("SELECT id FROM accounts WHERE code = '5200'").get();
      const expCode = has5200 ? '5200' : '5100';
      postJournalEntry({
        date: dateStr,
        description: `Daily Kitchen Consumption ${consumptionNo} (${section})`,
        sourceModule: 'Production',
        sourceId: consumptionNo,
        branchId: bId,
        createdBy: req.authUser!.id,
        lines: [
          { accountCode: expCode, debit: totalCost, credit: 0, memo: `${section} daily materials used` },
          { accountCode: '1200', debit: 0, credit: totalCost, memo: 'Raw kitchen stock consumed' },
        ],
      });
    }

    logAudit(req.authUser!, 'Production', 'Logged Daily Kitchen Consumption', 'KitchenConsumption', consumptionNo, `${section} · ${preparedItems.length} items · ${totalCost.toFixed(2)} ETB`);
    db.exec('COMMIT');

    const created = db.prepare(`
      SELECT kc.*, b.name as branch_name, w.name as warehouse_name, u.full_name as created_by_name
      FROM kitchen_consumptions kc
      JOIN branches b ON b.id = kc.branch_id
      JOIN warehouses w ON w.id = kc.warehouse_id
      LEFT JOIN users u ON u.id = kc.created_by
      WHERE kc.id = ?
    `).get(consumptionId) as any;
    const createdItems = db.prepare(`
      SELECT kci.*, p.name as product_name, p.code as product_code, p.product_type
      FROM kitchen_consumption_items kci
      JOIN products p ON p.id = kci.product_id
      WHERE kci.consumption_id = ?
    `).all(consumptionId);
    res.status(201).json({ ...created, items: createdItems });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message });
  }
});

opsRouter.delete('/kitchen-consumptions/:id', requireAuth, requirePermission('production', 'delete'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM kitchen_consumptions WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Kitchen consumption record not found.' });
    return;
  }
  db.prepare('DELETE FROM kitchen_consumptions WHERE id = ?').run(id);
  logAudit(req.authUser!, 'Production', 'Deleted Kitchen Consumption Log', 'KitchenConsumption', existing.consumption_no, `${existing.consumption_date} · ${existing.total_cost} ETB`);
  res.json({ ok: true });
});

// ---------------- DAILY / WEEKLY / MONTHLY INVENTORY COUNTS ----------------
function computeCountPeriod(countType: 'Daily' | 'Weekly' | 'Monthly', rawDate?: string): {
  countDate: string;
  periodStart: string;
  periodEnd: string;
} {
  const validDate = typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate.trim())
    ? rawDate.trim()
    : new Date().toISOString().slice(0, 10);
  const [y, m, d] = validDate.split('-').map(Number);

  if (countType === 'Daily') {
    return { countDate: validDate, periodStart: validDate, periodEnd: validDate };
  }
  if (countType === 'Weekly') {
    const endDt = new Date(Date.UTC(y, m - 1, d));
    const startDt = new Date(endDt.getTime() - 6 * 86400000);
    return {
      countDate: validDate,
      periodStart: startDt.toISOString().slice(0, 10),
      periodEnd: validDate,
    };
  }
  // Monthly: 1st of month through last day of month
  const startDt = new Date(Date.UTC(y, m - 1, 1));
  const endDt = new Date(Date.UTC(y, m, 0));
  return {
    countDate: validDate,
    periodStart: startDt.toISOString().slice(0, 10),
    periodEnd: endDt.toISOString().slice(0, 10),
  };
}

function loadCountDetail(countId: number) {
  const header = db.prepare(`
    SELECT ic.*, w.name as warehouse_name, w.code as warehouse_code,
           u1.full_name as counted_by_name, u2.full_name as applied_by_name,
           (SELECT COUNT(*) FROM inventory_count_items ci WHERE ci.count_id = ic.id) as item_count
    FROM inventory_counts ic
    LEFT JOIN warehouses w ON w.id = ic.warehouse_id
    LEFT JOIN users u1 ON u1.id = ic.counted_by
    LEFT JOIN users u2 ON u2.id = ic.applied_by
    WHERE ic.id = ?
  `).get(countId) as any;
  if (!header) return null;

  const items = db.prepare(`
    SELECT ci.*, p.code as product_code, p.name as product_name, p.unit, p.product_type,
           p.selling_price, p.cost_price as current_cost_price, c.name as category_name,
           w.name as warehouse_name, w.code as warehouse_code
    FROM inventory_count_items ci
    JOIN products p ON p.id = ci.product_id
    JOIN categories c ON c.id = p.category_id
    JOIN warehouses w ON w.id = ci.warehouse_id
    WHERE ci.count_id = ?
    ORDER BY CASE WHEN p.product_type = 'Finished Good' THEN 0 ELSE 1 END,
             p.code ASC, ci.warehouse_id ASC
  `).all(countId) as any[];

  return { ...header, items };
}

opsRouter.get('/inventory/counts', requireAuth, requirePermission('inventory', 'view'), (req, res) => {
  const typeParam = typeof req.query.type === 'string' ? req.query.type.trim() : '';
  const validTypes = new Set(['Daily', 'Weekly', 'Monthly']);
  const filterType = validTypes.has(typeParam) ? typeParam : null;

  const rows = db.prepare(`
    SELECT ic.*, w.name as warehouse_name, w.code as warehouse_code,
           u1.full_name as counted_by_name, u2.full_name as applied_by_name,
           (SELECT COUNT(*) FROM inventory_count_items ci WHERE ci.count_id = ic.id) as item_count
    FROM inventory_counts ic
    LEFT JOIN warehouses w ON w.id = ic.warehouse_id
    LEFT JOIN users u1 ON u1.id = ic.counted_by
    LEFT JOIN users u2 ON u2.id = ic.applied_by
    ${filterType ? 'WHERE ic.count_type = ?' : ''}
    ORDER BY ic.id DESC
    LIMIT 100
  `).all(...(filterType ? [filterType] : []));

  res.json(rows);
});

opsRouter.get('/inventory/counts/:id', requireAuth, requirePermission('inventory', 'view'), (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid count ID.' });
    return;
  }
  const detail = loadCountDetail(id);
  if (!detail) {
    res.status(404).json({ error: 'Inventory count not found.' });
    return;
  }
  res.json(detail);
});

opsRouter.post('/inventory/counts/generate', requireAuth, requirePermission('inventory', 'create'), (req, res) => {
  const { countType, warehouseId, productType, countDate, notes } = req.body || {};
  const validTypes = new Set(['Daily', 'Weekly', 'Monthly']);
  if (!validTypes.has(countType)) {
    res.status(400).json({ error: 'Count type must be Daily, Weekly, or Monthly.' });
    return;
  }

  const typed = countType as 'Daily' | 'Weekly' | 'Monthly';
  const requestedWhId =
    warehouseId === undefined || warehouseId === null || warehouseId === '' || warehouseId === 'all'
      ? null
      : Number(warehouseId);
  if (requestedWhId !== null) {
    if (!Number.isInteger(requestedWhId) || requestedWhId <= 0) {
      res.status(400).json({ error: 'Invalid warehouse selected.' });
      return;
    }
    const whExists = db.prepare('SELECT id FROM warehouses WHERE id = ? AND is_active = 1').get(requestedWhId);
    if (!whExists) {
      res.status(400).json({ error: 'Selected warehouse was not found or is inactive.' });
      return;
    }
  }

  const validProductTypes = new Set(['all', 'all_materials', 'Finished Good', 'Raw Material', 'Packaging', 'Consumables', 'Other Materials']);
  const typeFilter = typeof productType === 'string' && validProductTypes.has(productType) ? productType : 'all';
  const { countDate: resolvedDate, periodStart, periodEnd } = computeCountPeriod(typed, countDate);
  const compactDate = resolvedDate.replace(/-/g, '');
  const prefix = `CNT-${typed.toUpperCase()}-${compactDate}`;

  db.exec('BEGIN');
  try {
    const existingCountRow = db
      .prepare('SELECT COUNT(*) as c FROM inventory_counts WHERE count_no LIKE ?')
      .get(`${prefix}-%`) as { c: number };
    let seq = Number(existingCountRow?.c || 0) + 1;
    let countNo = `${prefix}-${String(seq).padStart(3, '0')}`;
    while (db.prepare('SELECT id FROM inventory_counts WHERE count_no = ?').get(countNo)) {
      seq += 1;
      countNo = `${prefix}-${String(seq).padStart(3, '0')}`;
    }

    let prodWhere = 'is_active = 1';
    const prodParams: string[] = [];
    if (typeFilter === 'all_materials') {
      prodWhere += " AND product_type != 'Finished Good'";
    } else if (typeFilter === 'Other Materials') {
      prodWhere += " AND product_type NOT IN ('Finished Good', 'Raw Material', 'Packaging', 'Consumables')";
    } else if (typeFilter !== 'all') {
      prodWhere += ' AND product_type = ?';
      prodParams.push(typeFilter);
    }

    const products = db.prepare(`
      SELECT id, product_type, cost_price
      FROM products
      WHERE ${prodWhere}
      ORDER BY
        CASE
          WHEN product_type = 'Raw Material' THEN 0
          WHEN product_type = 'Packaging' THEN 1
          WHEN product_type = 'Consumables' THEN 2
          WHEN product_type = 'Finished Good' THEN 4
          ELSE 3
        END,
        name ASC
    `).all(...prodParams) as Array<{ id: number; product_type: string; cost_price: number }>;

    if (products.length === 0) {
      throw new Error('No active products match the selected filter.');
    }

    const hdrRes = db.prepare(`
      INSERT INTO inventory_counts (
        count_no, count_type, warehouse_id, product_type_filter,
        count_date, period_start, period_end, status,
        total_system_qty, total_counted_qty, total_variance_qty, total_variance_value,
        notes, counted_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'Draft', 0, 0, 0, 0, ?, ?)
    `).run(
      countNo,
      typed,
      requestedWhId,
      typeFilter,
      resolvedDate,
      periodStart,
      periodEnd,
      typeof notes === 'string' ? notes.trim().slice(0, 500) : '',
      req.authUser!.id
    );
    const countId = Number(hdrRes.lastInsertRowid);

    const stockByWhStmt = db.prepare(
      'SELECT COALESCE(SUM(qty_on_hand), 0) as qty FROM inventory WHERE warehouse_id = ? AND product_id = ?'
    );
    const moveByWhStmt = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN qty_change > 0 THEN qty_change ELSE 0 END), 0) as in_qty,
        COALESCE(SUM(CASE WHEN qty_change < 0 THEN ABS(qty_change) ELSE 0 END), 0) as out_qty
      FROM stock_movements
      WHERE warehouse_id = ? AND product_id = ?
        AND substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ?
    `);
    const stockAllStmt = db.prepare(
      'SELECT COALESCE(SUM(qty_on_hand), 0) as qty FROM inventory WHERE product_id = ?'
    );
    const moveAllStmt = db.prepare(`
      SELECT
        COALESCE(SUM(CASE WHEN qty_change > 0 THEN qty_change ELSE 0 END), 0) as in_qty,
        COALESCE(SUM(CASE WHEN qty_change < 0 THEN ABS(qty_change) ELSE 0 END), 0) as out_qty
      FROM stock_movements
      WHERE product_id = ?
        AND substr(created_at, 1, 10) >= ? AND substr(created_at, 1, 10) <= ?
    `);
    const insItem = db.prepare(`
      INSERT INTO inventory_count_items (
        count_id, warehouse_id, product_id, period_in_qty, period_out_qty,
        system_qty, counted_qty, variance_qty, unit_cost, variance_value, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, 0, '')
    `);

    let totalSystemQty = 0;
    for (const p of products) {
      const targetWhId =
        requestedWhId ?? resolveDefaultWarehouseId(p.product_type, req.authUser!.branch_id);
      if (!targetWhId) continue;

      const sysQty = roundQty(
        Number(
          ((requestedWhId ? stockByWhStmt.get(requestedWhId, p.id) : stockAllStmt.get(p.id)) as { qty: number })?.qty || 0
        )
      );
      const mov = (requestedWhId
        ? moveByWhStmt.get(requestedWhId, p.id, periodStart, periodEnd)
        : moveAllStmt.get(p.id, periodStart, periodEnd)) as { in_qty: number; out_qty: number };
      const inQty = roundQty(Number(mov?.in_qty || 0));
      const outQty = roundQty(Number(mov?.out_qty || 0));
      const unitCost = roundMoney(Number(p.cost_price || 0));

      insItem.run(countId, targetWhId, p.id, inQty, outQty, sysQty, sysQty, unitCost);
      totalSystemQty = roundQty(totalSystemQty + sysQty);
    }

    db.prepare(
      'UPDATE inventory_counts SET total_system_qty = ?, total_counted_qty = ? WHERE id = ?'
    ).run(totalSystemQty, totalSystemQty, countId);

    logAudit(
      req.authUser!,
      'Inventory',
      `Generated ${typed} Inventory Count`,
      'InventoryCount',
      countNo,
      `Period: ${periodStart} to ${periodEnd} · ${products.length} items`
    );

    db.exec('COMMIT');
    res.status(201).json(loadCountDetail(countId));
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message || 'Failed to generate inventory count.' });
  }
});

opsRouter.put('/inventory/counts/:id', requireAuth, requirePermission('inventory', 'edit'), (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid count ID.' });
    return;
  }
  const existing = db.prepare('SELECT * FROM inventory_counts WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Inventory count not found.' });
    return;
  }
  if (existing.status === 'Applied') {
    res.status(400).json({ error: 'Applied inventory counts are locked and cannot be edited.' });
    return;
  }

  const { items, notes } = req.body || {};
  if (!Array.isArray(items)) {
    res.status(400).json({ error: 'Items array is required.' });
    return;
  }

  db.exec('BEGIN');
  try {
    const getItemStmt = db.prepare('SELECT * FROM inventory_count_items WHERE id = ? AND count_id = ?');
    const updItemStmt = db.prepare(`
      UPDATE inventory_count_items
      SET counted_qty = ?, variance_qty = ?, variance_value = ?, notes = ?
      WHERE id = ? AND count_id = ?
    `);

    for (const raw of items) {
      const itemId = Number(raw?.id);
      if (!Number.isInteger(itemId) || itemId <= 0) continue;
      const cur = getItemStmt.get(itemId, id) as any;
      if (!cur) continue;
      const parsedCounted = Number(raw.countedQty);
      if (!Number.isFinite(parsedCounted) || parsedCounted < 0) {
        throw new Error('Counted quantity must be a valid non-negative number for all items.');
      }
      const countedQty = roundQty(parsedCounted);
      const varianceQty = roundQty(countedQty - Number(cur.system_qty || 0));
      const varianceVal = roundMoney(varianceQty * Number(cur.unit_cost || 0));
      const itemNotes = typeof raw.notes === 'string' ? raw.notes.trim().slice(0, 250) : String(cur.notes || '');
      updItemStmt.run(countedQty, varianceQty, varianceVal, itemNotes, itemId, id);
    }

    const totals = db.prepare(`
      SELECT
        COALESCE(SUM(system_qty), 0) as sys_qty,
        COALESCE(SUM(counted_qty), 0) as cnt_qty,
        COALESCE(SUM(variance_qty), 0) as var_qty,
        COALESCE(SUM(variance_value), 0) as var_val
      FROM inventory_count_items
      WHERE count_id = ?
    `).get(id) as { sys_qty: number; cnt_qty: number; var_qty: number; var_val: number };

    db.prepare(`
      UPDATE inventory_counts
      SET total_system_qty = ?, total_counted_qty = ?, total_variance_qty = ?, total_variance_value = ?,
          notes = COALESCE(?, notes), updated_at = datetime('now')
      WHERE id = ?
    `).run(
      roundQty(Number(totals.sys_qty || 0)),
      roundQty(Number(totals.cnt_qty || 0)),
      roundQty(Number(totals.var_qty || 0)),
      roundMoney(Number(totals.var_val || 0)),
      typeof notes === 'string' ? notes.trim().slice(0, 500) : null,
      id
    );

    db.exec('COMMIT');
    res.json(loadCountDetail(id));
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message || 'Failed to save inventory count.' });
  }
});

opsRouter.post('/inventory/counts/:id/apply', requireAuth, requirePermission('inventory', 'approve'), (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid count ID.' });
    return;
  }
  const count = db.prepare('SELECT * FROM inventory_counts WHERE id = ?').get(id) as any;
  if (!count) {
    res.status(404).json({ error: 'Inventory count not found.' });
    return;
  }
  if (count.status === 'Applied') {
    res.status(400).json({ error: 'This inventory count has already been applied to stock.' });
    return;
  }

  db.exec('BEGIN');
  try {
    const items = db.prepare(`
      SELECT ci.*, p.code as product_code, p.name as product_name, p.unit, p.cost_price,
             w.name as warehouse_name
      FROM inventory_count_items ci
      JOIN products p ON p.id = ci.product_id
      JOIN warehouses w ON w.id = ci.warehouse_id
      WHERE ci.count_id = ?
    `).all(id) as any[];

    let adjustedItems = 0;
    for (const item of items) {
      const targetQty = roundQty(Number(item.counted_qty || 0));
      const curWhQty = roundQty(
        Number(
          (
            db
              .prepare('SELECT COALESCE(SUM(qty_on_hand), 0) as qty FROM inventory WHERE warehouse_id = ? AND product_id = ?')
              .get(item.warehouse_id, item.product_id) as { qty: number }
          ).qty || 0
        )
      );
      if (targetQty === curWhQty) continue;

      const adj = applyWarehouseStockChange({
        productId: item.product_id,
        productCode: item.product_code,
        productUnit: item.unit,
        productCost: Number(item.cost_price ?? item.unit_cost ?? 0),
        warehouseId: item.warehouse_id,
        warehouseName: item.warehouse_name,
        mode: 'set',
        qty: targetQty,
        movementType: `${count.count_type} Inventory Count`,
        referenceType: 'InventoryCount',
        referenceId: count.count_no,
        notes: `${count.count_type} count reconciliation (${curWhQty} -> ${targetQty} ${item.unit})${item.notes ? ` · ${item.notes}` : ''}`,
        userId: req.authUser!.id,
      });
      if (adj.delta !== 0) adjustedItems += 1;
    }

    db.prepare(`
      UPDATE inventory_counts
      SET status = 'Applied', applied_by = ?, applied_at = datetime('now'), updated_at = datetime('now')
      WHERE id = ?
    `).run(req.authUser!.id, id);

    logAudit(
      req.authUser!,
      'Inventory',
      `Applied ${count.count_type} Inventory Count`,
      'InventoryCount',
      count.count_no,
      `Reconciled ${adjustedItems} item(s) · Net variance: ${count.total_variance_qty} qty (${formatVarianceMoney(count.total_variance_value)})`
    );

    db.exec('COMMIT');
    res.json({
      ok: true,
      adjustedItems,
      count: loadCountDetail(id),
      message: `${count.count_type} count ${count.count_no} applied. Adjusted ${adjustedItems} item(s) in live stock.`,
    });
  } catch (err: any) {
    db.exec('ROLLBACK');
    res.status(400).json({ error: err.message || 'Failed to apply inventory count.' });
  }
});

function formatVarianceMoney(v: number): string {
  const n = Number(v || 0);
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)} ETB`;
}

opsRouter.delete('/inventory/counts/:id', requireAuth, requirePermission('inventory', 'delete'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM inventory_counts WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Inventory count not found.' });
    return;
  }
  if (existing.status === 'Applied') {
    res.status(400).json({ error: 'Cannot delete an inventory count that has already been applied to stock.' });
    return;
  }
  db.prepare('DELETE FROM inventory_counts WHERE id = ?').run(id);
  logAudit(req.authUser!, 'Inventory', `Deleted ${existing.count_type} Inventory Count`, 'InventoryCount', existing.count_no);
  res.json({ ok: true });
});
