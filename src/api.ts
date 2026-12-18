// Optional remote backend URL when frontend is hosted statically (e.g. Vercel)
const SHARED_BACKEND_URL = 'https://ais-pre-z2bedx6ghaob5k3w75xtqr-955361579419.europe-west2.run.app';
const API_BASE_URL = String((import.meta as any).env?.VITE_API_BASE_URL || '').replace(/\/+$/, '');

function resolveApiUrl(path: string, baseOverride?: string): string {
  if (/^https?:\/\//i.test(path)) return path;
  const base = (baseOverride ?? API_BASE_URL).replace(/\/+$/, '');
  if (!base) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

function isVercelStaticHost(): boolean {
  return typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app');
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

  let res = await fetch(resolveApiUrl(path), { ...options, headers });
  if (res.status === 404 && !API_BASE_URL && path.startsWith('/api/') && isVercelStaticHost()) {
    res = await fetch(resolveApiUrl(path, SHARED_BACKEND_URL), { ...options, headers });
  }

  const text = await res.text();
  let data: any = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    if (res.status === 404 && !data?.error && path.startsWith('/api/')) {
      throw new Error('Backend API not reachable (404). Make sure the Shared ERP backend is published/accessible or open the Shared App URL.');
    }
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export async function downloadProtectedFile(path: string, fallbackFilename: string) {
  const headers: Record<string, string> = {};
  if (authToken) headers['Authorization'] = `Bearer ${authToken}`;
  let res = await fetch(resolveApiUrl(path), { headers });
  if (res.status === 404 && !API_BASE_URL && path.startsWith('/api/') && isVercelStaticHost()) {
    res = await fetch(resolveApiUrl(path, SHARED_BACKEND_URL), { headers });
  }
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
