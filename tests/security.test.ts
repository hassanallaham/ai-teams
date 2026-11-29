import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  assertSafeExternalUrl,
  maskSecret,
  parsePaginationParams,
  resolveWorkspacePath,
} from '../src/server/utils/security';

describe('Security & Input Utilities', () => {
  describe('maskSecret', () => {
    it('returns null for empty or whitespace-only secrets', () => {
      expect(maskSecret(null)).toBeNull();
      expect(maskSecret(undefined)).toBeNull();
      expect(maskSecret('   ')).toBeNull();
    });

    it('masks short secrets completely and keeps prefix/suffix on longer keys', () => {
      expect(maskSecret('abcd1234')).toBe('••••••••');
      expect(maskSecret('sk-live-secret-9988')).toBe('sk-l••••9988');
    });
  });

  describe('resolveWorkspacePath', () => {
    const root = path.resolve('/tmp/workspace-root');

    it('resolves valid relative and enclosed paths', () => {
      expect(resolveWorkspacePath(root, '.')).toBe(root);
      expect(resolveWorkspacePath(root, 'src/index.ts')).toBe(path.join(root, 'src', 'index.ts'));
      expect(resolveWorkspacePath(root, path.join(root, 'notes.md'))).toBe(path.join(root, 'notes.md'));
    });

    it('blocks path traversal and sibling directory prefix bypass attempts', () => {
      expect(() => resolveWorkspacePath(root, '../../etc/passwd')).toThrow(/Access denied/);
      expect(() => resolveWorkspacePath(root, '../workspace-root-evil/file.txt')).toThrow(/Access denied/);
      expect(() => resolveWorkspacePath(root, '/etc/shadow')).toThrow(/Access denied/);
    });
  });

  describe('assertSafeExternalUrl', () => {
    it('permits public HTTP and HTTPS URLs', () => {
      expect(assertSafeExternalUrl('https://example.com/docs').hostname).toBe('example.com');
      expect(assertSafeExternalUrl('http://api.github.com/repos').protocol).toBe('http:');
    });

    it('blocks non-HTTP schemes, loopback, link-local, RFC1918, and IPv6 private ranges', () => {
      const blocked = [
        'file:///etc/passwd',
        'ftp://example.com/file',
        'http://localhost:3000/api/health',
        'http://127.0.0.1:8080',
        'http://[::1]:3000/',
        'http://[fe80::1]/',
        'http://[fd12:3456::1]/',
        'http://169.254.169.254/latest/meta-data/',
        'http://10.0.0.5/internal',
        'http://172.16.0.10/',
        'http://192.168.1.1/',
        'http://metadata.internal/',
        'http://printer.local/',
      ];
      for (const bad of blocked) {
        expect(() => assertSafeExternalUrl(bad)).toThrow();
      }
    });
  });

  describe('parsePaginationParams', () => {
    it('clamps invalid values and caps pageSize at 100', () => {
      expect(parsePaginationParams({ page: '-3', pageSize: '500', search: '  agent ' })).toEqual({
        page: 1,
        pageSize: 100,
        search: 'agent',
        offset: 0,
      });
      expect(parsePaginationParams({ page: '3', pageSize: '10' })).toEqual({
        page: 3,
        pageSize: 10,
        search: '',
        offset: 20,
      });
    });
  });
});
