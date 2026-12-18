// Optional remote backend URL if frontend is served separately from the Express/Serverless API
const API_BASE_URL = String((import.meta as any).env?.VITE_API_BASE_URL || '').replace(/\/+$/, '');

function resolveApiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  if (!API_BASE_URL) return path;
  return `${API_BASE_URL}${path.startsWith('/') ? path : `/${path}`}`;
}

// In-memory session token (kept out of localStorage/sessionStorage for security)
let authToken: string | null = null;

export function setAuthToken(token: string | null) {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export async function apiFetch<T = any>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers as Record<string, string> | undefined),
  };
  if (authToken) {
    headers['Authorization'] = `Bearer ${authToken}`;
  }

  const res = await fetch(resolveApiUrl(path), { ...options, headers });
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const text = await res.text();

  if (res.status === 204) {
    return undefined as T;
  }

  let data: any = null;
  let parsedOk = false;
  if (text) {
    try {
      data = JSON.parse(text);
      parsedOk = true;
    } catch {
      parsedOk = false;
    }
  }

  if (!res.ok) {
    if (res.status === 404 && !data?.error && path.startsWith('/api/')) {
      throw new Error('Backend API endpoint not found (404). Redeploy the Vercel app so the /api serverless backend is active.');
    }
    throw new Error(data?.error || `Request failed (${res.status})`);
  }

  const looksLikeHtml = contentType.includes('text/html') || /^\s*</.test(text);
  if (looksLikeHtml || !parsedOk || data === null) {
    throw new Error(
      `Invalid response from ${path} (received ${looksLikeHtml ? 'HTML' : 'non-JSON'} instead of JSON). Please redeploy the Vercel backend API.`
    );
  }

  return data as T;
}

export async function downloadProtectedFile(path: string, fallbackFilename: string) {
  const headers: Record<string, string> = {};
  if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
  const res = await fetch(resolveApiUrl(path), { headers });
  if (!res.ok) {
    throw new Error(`Download failed (${res.status})`);
  }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fallbackFilename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
