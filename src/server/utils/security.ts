import path from 'path';
import net from 'net';

/**
 * Masks sensitive strings such as API keys before sending records to the frontend.
 */
export function maskSecret(secret: string | null | undefined): string | null {
  if (!secret || secret.trim().length === 0) return null;
  const trimmed = secret.trim();
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`;
}

/**
 * Resolves a user/agent-supplied file path and enforces strict confinement inside workspaceRoot.
 * Prevents path traversal attacks (e.g., ../../etc/passwd).
 */
export function resolveWorkspacePath(workspaceRoot: string, targetPath: string): string {
  const baseDir = path.resolve(workspaceRoot);
  const candidate = path.isAbsolute(targetPath)
    ? path.resolve(targetPath)
    : path.resolve(baseDir, targetPath);

  if (candidate !== baseDir && !candidate.startsWith(baseDir + path.sep)) {
    throw new Error(`Access denied: path "${targetPath}" resolves outside configured workspace root.`);
  }
  return candidate;
}

/**
 * Checks whether an IPv4/IPv6 literal or hostname targets loopback, link-local, or private RFC1918 ranges.
 * Used by fetch_url and remote URL skill importers to prevent SSRF.
 */
export function assertSafeExternalUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: "${rawUrl}"`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Blocked URL scheme "${parsed.protocol}". Only http: and https: are allowed.`);
  }

  const rawHost = parsed.hostname.toLowerCase();
  const host = rawHost.startsWith('[') && rawHost.endsWith(']') ? rawHost.slice(1, -1) : rawHost;

  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '0:0:0:0:0:0:0:1' ||
    host === '0.0.0.0' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error(`Blocked internal/loopback hostname "${host}".`);
  }

  if (net.isIPv4(host)) {
    const parts = host.split('.').map(Number);
    const [a, b] = parts;
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      throw new Error(`Blocked private or link-local IP address "${host}".`);
    }
  } else if (net.isIPv6(host)) {
    if (
      host === '::' ||
      host === '::1' ||
      host.startsWith('fe80:') ||
      host.startsWith('fc') ||
      host.startsWith('fd') ||
      host.startsWith('::ffff:127.') ||
      host.startsWith('::ffff:10.') ||
      host.startsWith('::ffff:192.168.') ||
      host.startsWith('::ffff:169.254.')
    ) {
      throw new Error(`Blocked private or loopback IPv6 address "${host}".`);
    }
  }

  return parsed;
}

/**
 * Parses standard pagination query parameters with safe bounds (default pageSize = 10).
 */
export function parsePaginationParams(query: Record<string, unknown>, defaultPageSize = 10) {
  const pageRaw = Number(query.page ?? 1);
  const sizeRaw = Number(query.pageSize ?? defaultPageSize);
  const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.floor(pageRaw) : 1;
  const pageSize = Number.isFinite(sizeRaw) && sizeRaw >= 1 ? Math.min(100, Math.floor(sizeRaw)) : defaultPageSize;
  const search = typeof query.search === 'string' ? query.search.trim() : '';
  return { page, pageSize, search, offset: (page - 1) * pageSize };
}
