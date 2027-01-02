import { apiFetch } from '../api.ts';

export interface ArchiveDocumentInput {
  docType?: string;
  module?: string;
  title: string;
  refNo?: string;
  docDate?: string;
  department?: string;
  status?: string;
  payload?: unknown;
}

/**
 * Automatically archives a printed or downloaded PDF/document snapshot
 * into the server's searchable document history. Fail-safe so downloads
 * and printing never break if the user is offline or viewing as a guest.
 */
export async function archiveGeneratedDocument(input: ArchiveDocumentInput): Promise<string | null> {
  try {
    const cleanTitle = String(input.title || '').trim();
    if (!cleanTitle) return null;
    const res = await apiFetch('/api/documents', {
      method: 'POST',
      body: JSON.stringify({
        docType: input.docType || 'Report',
        module: input.module || 'Reports',
        title: cleanTitle,
        refNo: input.refNo || '',
        docDate: input.docDate || new Date().toISOString().slice(0, 10),
        department: input.department || 'All Departments',
        status: input.status || 'Generated',
        payload: input.payload || {},
      }),
    });
    return res?.doc_no ? String(res.doc_no) : null;
  } catch {
    return null;
  }
}
