/**
 * Typed REST client for ai-teams backend API.
 * Centralizes error extraction and query-string serialization.
 */

export async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
    ...options,
  });

  const text = await res.text();
  let json: unknown = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: { message: text || res.statusText } };
  }

  if (!res.ok) {
    const errObj = json as { error?: { message?: string }; message?: string };
    throw new Error(errObj?.error?.message || errObj?.message || `Request failed (${res.status})`);
  }

  return json as T;
}

export function buildQueryString(params: Record<string, string | number | boolean | undefined | null>): string {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      usp.set(k, String(v));
    }
  }
  const str = usp.toString();
  return str ? `?${str}` : '';
}
