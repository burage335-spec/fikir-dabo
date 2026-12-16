import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, getDb, googleProvider, handleFirestoreError, OperationType } from './firebase.ts';

export interface CloudSyncExportPayload {
  company: {
    name: string;
    tin: string;
    phone: string;
    email: string;
    currency: string;
  };
  counts: {
    branches: number;
    products: number;
    employees: number;
    customers: number;
    suppliers: number;
    permanentExpenses: number;
  };
  totals: {
    inventoryValue: number;
    monthlyPermanentExpenses: number;
  };
  catalog: Array<{
    id: number;
    code: string;
    barcode?: string;
    name: string;
    categoryName?: string;
    productType: string;
    unit: string;
    costPrice: number;
    sellingPrice: number;
    isActive: boolean;
  }>;
  permanentExpenses: Array<{
    id: number;
    category: string;
    title: string;
    branchName?: string;
    defaultAmount: number;
    frequency: 'Daily' | 'Weekly' | 'Monthly';
    isActive: boolean;
  }>;
}

export interface FirestoreCloudSnapshotItem {
  id: string;
  snapshotName: string;
  notes?: string;
  companyName: string;
  branchCount: number;
  productCount: number;
  employeeCount: number;
  customerCount?: number;
  supplierCount?: number;
  permanentExpenseCount?: number;
  totalInventoryValue?: number;
  createdByEmail: string;
  createdAtIso: string;
}

export interface FirestoreWorkspaceStatus {
  companyName: string;
  companyTin: string;
  branchCount: number;
  productCount: number;
  employeeCount: number;
  totalInventoryValue: number;
  totalMonthlyExpenses: number;
  syncedByEmail: string;
  syncedAtIso: string;
}

export async function signInWithGoogleForFirebase(): Promise<{ user: User; idToken: string }> {
  const credential = await signInWithPopup(auth, googleProvider);
  const idToken = await credential.user.getIdToken();
  return { user: credential.user, idToken };
}

export async function signOutFirebase(): Promise<void> {
  await signOut(auth);
}

export function subscribeFirebaseAuth(cb: (user: User | null) => void): () => void {
  return onAuthStateChanged(auth, cb);
}

function clampStr(val: unknown, max: number, fallback = ''): string {
  const s = String(val ?? fallback).trim();
  return s.slice(0, max);
}

function sanitizeDocId(raw: string | number): string {
  const clean = String(raw).replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return clean || 'doc';
}

export function formatFirebaseActionError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('NOT_FOUND') || msg.includes('database (default) does not exist')) {
    return 'Firestore database instance could not be reached. Please verify your Firebase configuration.';
  }
  if (msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions')) {
    return 'Firestore security rules denied access. Ensure you are signed in with a verified Google account authorized for this workspace.';
  }
  if (msg.includes('auth/operation-not-allowed')) {
    return 'Google Sign-In provider is not enabled yet in Firebase Console -> Authentication -> Sign-in method -> Google.';
  }
  if (msg.includes('auth/unauthorized-domain')) {
    return 'This app domain must be added under Firebase Console -> Authentication -> Settings -> Authorized domains.';
  }
  if (msg.includes('auth/popup-closed-by-user')) {
    return 'Google Sign-In popup was closed before completing authentication.';
  }
  if (msg.includes('auth/popup-blocked')) {
    return 'Browser blocked the Google Sign-In popup. Please allow popups for this site and try again.';
  }
  return msg;
}

export async function pushErpSnapshotToFirestore(
  payload: CloudSyncExportPayload,
  notes = 'Manual ERP Cloud Sync'
): Promise<{ snapshotId: string; syncedItems: number }> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Please connect your Google account to Firebase before syncing.');
  }

  const db = getDb();
  const uid = sanitizeDocId(user.uid);
  const email = clampStr(user.email, 200, 'unknown@fikirbakery.com');
  const workspacePath = `erpWorkspaces/${uid}`;
  const workspaceRef = doc(db, 'erpWorkspaces', uid);

  try {
    await setDoc(workspaceRef, {
      ownerUid: uid,
      companyName: clampStr(payload.company.name, 160, 'FIKIR Bakery & Pastry'),
      companyTin: clampStr(payload.company.tin, 64, '0000000000'),
      companyPhone: clampStr(payload.company.phone, 64),
      companyEmail: clampStr(payload.company.email, 160),
      currency: clampStr(payload.company.currency, 16, 'ETB'),
      branchCount: Math.max(0, Number(payload.counts.branches || 0)),
      productCount: Math.max(0, Number(payload.counts.products || 0)),
      employeeCount: Math.max(0, Number(payload.counts.employees || 0)),
      totalInventoryValue: Number(payload.totals.inventoryValue || 0),
      totalMonthlyExpenses: Number(payload.totals.monthlyPermanentExpenses || 0),
      syncedByEmail: email,
      syncedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, workspacePath);
  }

  const tsSlug = new Date().toISOString().replace(/[^0-9]/g, '').slice(0, 14);
  const snapshotId = sanitizeDocId(`snap_${tsSlug}`);
  const snapshotPath = `erpWorkspaces/${uid}/snapshots/${snapshotId}`;

  try {
    await setDoc(doc(db, 'erpWorkspaces', uid, 'snapshots', snapshotId), {
      ownerUid: uid,
      snapshotName: clampStr(`FIKIR ERP Cloud Sync (${new Date().toISOString().slice(0, 16).replace('T', ' ')})`, 160),
      notes: clampStr(notes, 500, 'ERP Cloud Sync'),
      companyName: clampStr(payload.company.name, 160, 'FIKIR Bakery & Pastry'),
      branchCount: Math.max(0, Number(payload.counts.branches || 0)),
      productCount: Math.max(0, Number(payload.counts.products || 0)),
      employeeCount: Math.max(0, Number(payload.counts.employees || 0)),
      customerCount: Math.max(0, Number(payload.counts.customers || 0)),
      supplierCount: Math.max(0, Number(payload.counts.suppliers || 0)),
      permanentExpenseCount: Math.max(0, Number(payload.counts.permanentExpenses || 0)),
      totalInventoryValue: Number(payload.totals.inventoryValue || 0),
      createdByEmail: email,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, snapshotPath);
  }

  let syncedItems = 1;
  const catalogItems = payload.catalog.slice(0, 150);
  const expenseItems = payload.permanentExpenses.slice(0, 100);

  // Write catalog and expense items in bounded Firestore batches (<= 400 ops/batch)
  const batch = writeBatch(db);
  for (const item of catalogItems) {
    const itemId = sanitizeDocId(`prod_${item.id}`);
    batch.set(doc(db, 'erpWorkspaces', uid, 'catalog', itemId), {
      ownerUid: uid,
      code: clampStr(item.code, 64, `SKU-${item.id}`),
      barcode: clampStr(item.barcode, 64),
      name: clampStr(item.name, 200, 'Item'),
      categoryName: clampStr(item.categoryName, 120),
      productType: clampStr(item.productType, 64, 'Finished Good'),
      unit: clampStr(item.unit, 32, 'pcs'),
      costPrice: Math.max(0, Number(item.costPrice || 0)),
      sellingPrice: Math.max(0, Number(item.sellingPrice || 0)),
      isActive: Boolean(item.isActive),
      updatedAt: serverTimestamp(),
    });
    syncedItems++;
  }

  for (const exp of expenseItems) {
    const expId = sanitizeDocId(`exp_${exp.id}`);
    const freq = exp.frequency === 'Daily' || exp.frequency === 'Weekly' ? exp.frequency : 'Monthly';
    batch.set(doc(db, 'erpWorkspaces', uid, 'expenses', expId), {
      ownerUid: uid,
      category: clampStr(exp.category, 100, 'General'),
      title: clampStr(exp.title, 200, 'Standing Expense'),
      branchName: clampStr(exp.branchName, 120),
      defaultAmount: Math.max(0, Number(exp.defaultAmount || 0)),
      frequency: freq,
      isActive: Boolean(exp.isActive),
      updatedAt: serverTimestamp(),
    });
    syncedItems++;
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `erpWorkspaces/${uid}/catalog`);
  }

  return { snapshotId, syncedItems };
}

export async function loadFirestoreWorkspaceStatus(): Promise<{
  summary: FirestoreWorkspaceStatus | null;
  snapshots: FirestoreCloudSnapshotItem[];
}> {
  const user = auth.currentUser;
  if (!user) return { summary: null, snapshots: [] };

  const db = getDb();
  const uid = sanitizeDocId(user.uid);
  const wsPath = `erpWorkspaces/${uid}`;
  let summary: FirestoreWorkspaceStatus | null = null;

  try {
    const wsSnap = await getDoc(doc(db, 'erpWorkspaces', uid));
    if (wsSnap.exists()) {
      const d = wsSnap.data();
      const ts = d.syncedAt?.toDate ? d.syncedAt.toDate().toISOString() : '';
      summary = {
        companyName: String(d.companyName || ''),
        companyTin: String(d.companyTin || ''),
        branchCount: Number(d.branchCount || 0),
        productCount: Number(d.productCount || 0),
        employeeCount: Number(d.employeeCount || 0),
        totalInventoryValue: Number(d.totalInventoryValue || 0),
        totalMonthlyExpenses: Number(d.totalMonthlyExpenses || 0),
        syncedByEmail: String(d.syncedByEmail || ''),
        syncedAtIso: ts,
      };
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, wsPath);
  }

  const snapsPath = `erpWorkspaces/${uid}/snapshots`;
  const snapshots: FirestoreCloudSnapshotItem[] = [];
  try {
    const q = query(collection(db, 'erpWorkspaces', uid, 'snapshots'), orderBy('createdAt', 'desc'), limit(20));
    const snapDocs = await getDocs(q);
    for (const d of snapDocs.docs) {
      const data = d.data();
      const ts = data.createdAt?.toDate ? data.createdAt.toDate().toISOString() : '';
      snapshots.push({
        id: d.id,
        snapshotName: String(data.snapshotName || d.id),
        notes: data.notes ? String(data.notes) : undefined,
        companyName: String(data.companyName || ''),
        branchCount: Number(data.branchCount || 0),
        productCount: Number(data.productCount || 0),
        employeeCount: Number(data.employeeCount || 0),
        customerCount: Number(data.customerCount || 0),
        supplierCount: Number(data.supplierCount || 0),
        permanentExpenseCount: Number(data.permanentExpenseCount || 0),
        totalInventoryValue: Number(data.totalInventoryValue || 0),
        createdByEmail: String(data.createdByEmail || ''),
        createdAtIso: ts,
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, snapsPath);
  }

  return { summary, snapshots };
}
