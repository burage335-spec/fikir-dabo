import { db } from './db.ts';

export function roundQty(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

export function resolveDefaultWarehouseId(
  productType: string,
  preferredBranchId: number,
  requestedWarehouseId?: unknown
): number | null {
  if (requestedWarehouseId !== undefined && requestedWarehouseId !== null && requestedWarehouseId !== '') {
    const wid = Number(requestedWarehouseId);
    if (!Number.isInteger(wid) || wid <= 0) return null;
    const exists = db
      .prepare('SELECT id FROM warehouses WHERE id = ? AND is_active = 1')
      .get(wid) as { id: number } | undefined;
    return exists ? exists.id : null;
  }

  if (productType === 'Finished Good') {
    const branchRetail = db
      .prepare(
        "SELECT id FROM warehouses WHERE branch_id = ? AND is_active = 1 AND type LIKE '%Retail%' ORDER BY id ASC LIMIT 1"
      )
      .get(preferredBranchId) as { id: number } | undefined;
    if (branchRetail) return branchRetail.id;

    const anyRetail = db
      .prepare("SELECT id FROM warehouses WHERE is_active = 1 AND type LIKE '%Retail%' ORDER BY id ASC LIMIT 1")
      .get() as { id: number } | undefined;
    if (anyRetail) return anyRetail.id;
  } else {
    const rawWh = db
      .prepare("SELECT id FROM warehouses WHERE is_active = 1 AND type LIKE '%Raw%' ORDER BY id ASC LIMIT 1")
      .get() as { id: number } | undefined;
    if (rawWh) return rawWh.id;
  }

  const fallback = db
    .prepare('SELECT id FROM warehouses WHERE is_active = 1 ORDER BY id ASC LIMIT 1')
    .get() as { id: number } | undefined;
  return fallback ? fallback.id : null;
}

export interface NextSkuDetails {
  code: string;
  prefix: string;
  lastCode: string | null;
  categoryName: string;
  productType: string;
}

const SKU_PATTERN = /^([A-Z]+)-(\d+)$/i;

function pickDominantPrefix(rows: Array<{ code: string }>): string | null {
  const stats = new Map<string, { count: number; maxNum: number }>();
  for (const row of rows) {
    const m = String(row.code || '').trim().match(SKU_PATTERN);
    if (!m) continue;
    const prefix = m[1].toUpperCase();
    const num = parseInt(m[2], 10);
    if (!Number.isFinite(num)) continue;
    const cur = stats.get(prefix) || { count: 0, maxNum: 0 };
    cur.count += 1;
    if (num > cur.maxNum) cur.maxNum = num;
    stats.set(prefix, cur);
  }
  let bestPrefix: string | null = null;
  let bestCount = -1;
  let bestMax = -1;
  for (const [prefix, s] of stats.entries()) {
    if (s.count > bestCount || (s.count === bestCount && s.maxNum > bestMax)) {
      bestPrefix = prefix;
      bestCount = s.count;
      bestMax = s.maxNum;
    }
  }
  return bestPrefix;
}

function deriveFallbackSkuPrefix(productType: string, categoryName: string): string {
  const typeNorm = String(productType || '').trim().toLowerCase();
  const catLower = String(categoryName || '').trim().toLowerCase();

  if (typeNorm === 'raw material') return 'RAW';
  if (typeNorm === 'packaging') return 'PKG';
  if (typeNorm === 'consumables' || typeNorm === 'consumable') return 'CON';

  if (catLower.includes('injera')) return 'INJ';
  if (catLower.includes('bread') || catLower.includes('bun') || catLower.includes('loaf') || catLower.includes('roll')) {
    return 'BRD';
  }
  if (
    catLower.includes('cake') ||
    catLower.includes('pastry') ||
    catLower.includes('cookie') ||
    catLower.includes('biscuit') ||
    catLower.includes('snack') ||
    catLower.includes('dessert') ||
    catLower.includes('muffin')
  ) {
    return 'CAK';
  }
  if (catLower.includes('drink') || catLower.includes('beverage') || catLower.includes('coffee') || catLower.includes('tea')) {
    return 'BEV';
  }
  if (catLower.includes('special')) return 'SPC';

  const letters = String(categoryName || '').toUpperCase().replace(/[^A-Z]/g, '');
  if (letters.length >= 3) return letters.slice(0, 3);
  return 'FG';
}

function resolveSkuPrefixAndName(
  productType: string,
  categoryId?: number | null
): { prefix: string; categoryName: string } {
  const cleanType = String(productType || 'Finished Good').trim() || 'Finished Good';
  let categoryName = '';
  let validCatId: number | null = null;

  if (categoryId && Number.isInteger(Number(categoryId)) && Number(categoryId) > 0) {
    validCatId = Number(categoryId);
    const cat = db
      .prepare('SELECT name FROM categories WHERE id = ?')
      .get(validCatId) as { name: string } | undefined;
    categoryName = String(cat?.name || '').trim();
  }

  // 1. Follow the existing SKU prefix already used inside the same category + designation
  if (validCatId !== null) {
    const sameCatRows = db
      .prepare('SELECT code FROM products WHERE category_id = ? AND LOWER(product_type) = LOWER(?)')
      .all(validCatId, cleanType) as Array<{ code: string }>;
    const catPrefix = pickDominantPrefix(sameCatRows);
    if (catPrefix) return { prefix: catPrefix, categoryName };
  }

  // 2. For non-finished designations (Raw Material / Packaging / Consumables), follow the designation's existing prefix
  if (cleanType.toLowerCase() !== 'finished good') {
    const sameTypeRows = db
      .prepare('SELECT code FROM products WHERE LOWER(product_type) = LOWER(?)')
      .all(cleanType) as Array<{ code: string }>;
    const typePrefix = pickDominantPrefix(sameTypeRows);
    if (typePrefix) return { prefix: typePrefix, categoryName };
  }

  // 3. Fallback to a clean prefix derived from the category name / product type
  return { prefix: deriveFallbackSkuPrefix(cleanType, categoryName), categoryName };
}

export function generateNextSkuDetails(productType: string, categoryId?: number | null): NextSkuDetails {
  const cleanType = String(productType || 'Finished Good').trim() || 'Finished Good';
  const { prefix, categoryName } = resolveSkuPrefixAndName(cleanType, categoryId);
  const pattern = new RegExp(`^${prefix}-(\\d+)$`, 'i');
  const rows = db
    .prepare('SELECT code FROM products WHERE UPPER(code) LIKE UPPER(?)')
    .all(`${prefix}-%`) as Array<{ code: string }>;

  let maxNum = 0;
  let padWidth = 3;
  let lastCode: string | null = null;
  for (const row of rows) {
    const trimmed = String(row.code || '').trim();
    const m = trimmed.match(pattern);
    if (m) {
      const n = parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) {
        maxNum = n;
        padWidth = Math.max(3, m[1].length);
        lastCode = `${prefix}-${m[1]}`;
      }
    }
  }

  let candidateNum = maxNum + 1;
  const checkStmt = db.prepare('SELECT id FROM products WHERE UPPER(code) = UPPER(?)');
  while (true) {
    const candidate = `${prefix}-${String(candidateNum).padStart(padWidth, '0')}`;
    const existing = checkStmt.get(candidate);
    if (!existing) {
      return {
        code: candidate,
        prefix,
        lastCode,
        categoryName,
        productType: cleanType,
      };
    }
    candidateNum += 1;
  }
}

export function generateUniqueSku(productType: string, categoryId?: number | null): string {
  return generateNextSkuDetails(productType, categoryId).code;
}

export interface CostPropagationSummary {
  updatedInventoryRows: number;
  updatedRecipes: number;
  updatedProducts: number;
  updatedOpenOrders: number;
}

/**
 * Propagates a product's unit cost update across:
 * 1) inventory.unit_cost for that product's batch rows (updates valuations & dashboard)
 * 2) all recipes using the product as an ingredient (total_ingredient_cost & unit_cost)
 * 3) open (Planned / In Progress) production_orders referencing those recipes
 * 4) the finished product's cost_price, recursively cascading through nested recipes with cycle protection
 *
 * Historical completed POS invoices and posted journal entries are intentionally left untouched for accounting integrity.
 */
export function propagateProductCostChange(
  productId: number,
  rawCost: number,
  options?: { visited?: Set<number>; updateInventoryBatches?: boolean }
): CostPropagationSummary {
  const summary: CostPropagationSummary = {
    updatedInventoryRows: 0,
    updatedRecipes: 0,
    updatedProducts: 0,
    updatedOpenOrders: 0,
  };

  if (!Number.isInteger(productId) || productId <= 0) return summary;
  if (!Number.isFinite(rawCost) || rawCost < 0) return summary;

  const visited = options?.visited || new Set<number>();
  if (visited.has(productId)) return summary;
  visited.add(productId);

  const cleanCost = roundMoney(rawCost);
  const updateBatches = options?.updateInventoryBatches !== false;

  if (updateBatches) {
    const invRes = db
      .prepare('UPDATE inventory SET unit_cost = ? WHERE product_id = ?')
      .run(cleanCost, productId);
    summary.updatedInventoryRows += Number(invRes.changes || 0);
  }

  // Find every recipe that uses this product as an ingredient
  const affectedRecipes = db
    .prepare(
      `SELECT DISTINCT r.id, r.product_id, r.expected_yield
       FROM recipes r
       JOIN recipe_ingredients ri ON ri.recipe_id = r.id
       WHERE ri.ingredient_product_id = ?`
    )
    .all(productId) as Array<{ id: number; product_id: number; expected_yield: number }>;

  const sumRecipeStmt = db.prepare(
    `SELECT COALESCE(SUM(ri.qty * p.cost_price), 0) as total_cost
     FROM recipe_ingredients ri
     JOIN products p ON p.id = ri.ingredient_product_id
     WHERE ri.recipe_id = ?`
  );
  const updateRecipeStmt = db.prepare(
    `UPDATE recipes
     SET total_ingredient_cost = ?, unit_cost = ?, updated_at = datetime('now')
     WHERE id = ?`
  );
  const updateOpenOrdersStmt = db.prepare(
    `UPDATE production_orders
     SET total_cost = ROUND(planned_qty * ?, 2)
     WHERE recipe_id = ? AND status IN ('Planned', 'In Progress')`
  );
  const updateFinishedProductStmt = db.prepare(
    'UPDATE products SET cost_price = ? WHERE id = ?'
  );

  for (const rec of affectedRecipes) {
    const row = sumRecipeStmt.get(rec.id) as { total_cost: number } | undefined;
    const totalIngredientCost = roundMoney(Number(row?.total_cost || 0));
    const yieldQty = Math.max(1, Number(rec.expected_yield || 1));
    const unitCost = roundMoney(totalIngredientCost / yieldQty);

    const recRes = updateRecipeStmt.run(totalIngredientCost, unitCost, rec.id);
    summary.updatedRecipes += Number(recRes.changes || 0);

    const ordRes = updateOpenOrdersStmt.run(unitCost, rec.id);
    summary.updatedOpenOrders += Number(ordRes.changes || 0);

    if (rec.product_id && rec.product_id !== productId) {
      const prodRes = updateFinishedProductStmt.run(unitCost, rec.product_id);
      if (Number(prodRes.changes || 0) > 0) {
        summary.updatedProducts += 1;
      }
      const nested = propagateProductCostChange(rec.product_id, unitCost, {
        visited,
        updateInventoryBatches: true,
      });
      summary.updatedInventoryRows += nested.updatedInventoryRows;
      summary.updatedRecipes += nested.updatedRecipes;
      summary.updatedProducts += nested.updatedProducts;
      summary.updatedOpenOrders += nested.updatedOpenOrders;
    }
  }

  return summary;
}

export interface StockAdjustmentResult {
  previousWarehouseQty: number;
  warehouseQty: number;
  totalStock: number;
  delta: number;
}

/**
 * Adjusts a product's quantity at a specific warehouse inside an existing transaction.
 */
export function applyWarehouseStockChange(params: {
  productId: number;
  productCode: string;
  productUnit: string;
  productCost: number;
  warehouseId: number;
  warehouseName: string;
  mode: 'add' | 'deduct' | 'set';
  qty: number;
  movementType: string;
  referenceType: string;
  referenceId: string;
  notes: string;
  userId: number;
  allowNegativeFallback?: boolean;
}): StockAdjustmentResult {
  const {
    productId,
    productUnit,
    productCost,
    warehouseId,
    warehouseName,
    mode,
    qty,
    movementType,
    referenceType,
    referenceId,
    notes,
    userId,
  } = params;

  const cleanQty = roundQty(qty);
  const batches = db
    .prepare(
      `SELECT * FROM inventory
       WHERE warehouse_id = ? AND product_id = ?
       ORDER BY COALESCE(expiry_date, '9999-12-31') ASC, id ASC`
    )
    .all(warehouseId, productId) as any[];

  const currentWhQty = roundQty(batches.reduce((sum, b) => sum + Number(b.qty_on_hand || 0), 0));
  let delta = 0;
  if (mode === 'add') delta = cleanQty;
  else if (mode === 'deduct') delta = -cleanQty;
  else delta = roundQty(cleanQty - currentWhQty);

  if (delta < 0 && Math.abs(delta) > currentWhQty) {
    throw new Error(
      `Cannot deduct ${Math.abs(delta)} ${productUnit}. Only ${currentWhQty} ${productUnit} available in ${warehouseName}.`
    );
  }

  if (delta > 0) {
    const targetBatch =
      batches.find((b) => b.batch_number === 'BATCH-001') ||
      batches.find((b) => b.batch_number === 'OPENING-STOCK') ||
      batches[0];
    if (targetBatch) {
      db.prepare('UPDATE inventory SET qty_on_hand = ?, unit_cost = ? WHERE id = ?').run(
        roundQty(Number(targetBatch.qty_on_hand || 0) + delta),
        roundMoney(Number(productCost || 0)),
        targetBatch.id
      );
    } else {
      db.prepare(
        `INSERT INTO inventory (warehouse_id, product_id, batch_number, qty_on_hand, unit_cost)
         VALUES (?, ?, 'BATCH-001', ?, ?)`
      ).run(warehouseId, productId, delta, roundMoney(Number(productCost || 0)));
    }
  } else if (delta < 0) {
    let remaining = Math.abs(delta);
    for (const batch of batches) {
      if (remaining <= 0) break;
      const onHand = Number(batch.qty_on_hand || 0);
      if (onHand <= 0) continue;
      const deduct = Math.min(onHand, remaining);
      db.prepare('UPDATE inventory SET qty_on_hand = ? WHERE id = ?').run(roundQty(onHand - deduct), batch.id);
      remaining = roundQty(remaining - deduct);
    }
  }

  if (delta !== 0) {
    db.prepare(
      `INSERT INTO stock_movements (warehouse_id, product_id, batch_number, movement_type, qty_change, unit_cost, reference_type, reference_id, notes, created_by)
       VALUES (?, ?, 'BATCH-001', ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      warehouseId,
      productId,
      movementType,
      delta,
      roundMoney(Number(productCost || 0)),
      referenceType,
      referenceId,
      notes,
      userId
    );
  }

  const updatedWhQty = roundQty(
    Number(
      (
        db
          .prepare('SELECT COALESCE(SUM(qty_on_hand), 0) as qty FROM inventory WHERE warehouse_id = ? AND product_id = ?')
          .get(warehouseId, productId) as { qty: number }
      ).qty || 0
    )
  );
  const updatedTotalStock = roundQty(
    Number(
      (
        db
          .prepare('SELECT COALESCE(SUM(qty_on_hand), 0) as qty FROM inventory WHERE product_id = ?')
          .get(productId) as { qty: number }
      ).qty || 0
    )
  );

  return {
    previousWarehouseQty: currentWhQty,
    warehouseQty: updatedWhQty,
    totalStock: updatedTotalStock,
    delta,
  };
}
