// @vitest-environment jsdom
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { apiRequest, buildQueryString } from '../src/client/api';
import App from '../src/App';

describe('Frontend Client Utilities & App Shell', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('builds clean query strings skipping empty or nullish params', () => {
    expect(buildQueryString({ page: 1, pageSize: 10, search: '', tag: null, active: true })).toBe(
      '?page=1&pageSize=10&active=true'
    );
    expect(buildQueryString({ search: '   ' })).toBe('');
  });

  it('extracts JSON responses and surfaces structured backend errors in apiRequest', async () => {
    const origFetch = globalThis.fetch;
    try {
      globalThis.fetch = vi.fn(async () =>
        new Response(JSON.stringify({ ok: true }), { status: 200 })
      ) as unknown as typeof fetch;

      const data = await apiRequest<{ ok: boolean }>('/api/health');
      expect(data.ok).toBe(true);

      globalThis.fetch = vi.fn(async () =>
        new Response(JSON.stringify({ error: { message: 'Invalid payload' } }), { status: 400 })
      ) as unknown as typeof fetch;

      await expect(apiRequest('/api/llms')).rejects.toThrow('Invalid payload');
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('renders App navigation shell cleanly in jsdom', () => {
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () =>
      new Response(JSON.stringify({ data: [], pagination: { page: 1, pageSize: 10, total: 0, totalPages: 1 } }), {
        status: 200,
      })
    ) as unknown as typeof fetch;

    try {
      render(<App />);
      expect(screen.getByText('Sessions & Chat')).toBeTruthy();
      expect(screen.getByText('Teams')).toBeTruthy();
      expect(screen.getByText('Agents')).toBeTruthy();
      expect(screen.getByText('Memories')).toBeTruthy();
      expect(screen.getByText('Tools')).toBeTruthy();
      expect(screen.getByText('Remote MCPs')).toBeTruthy();
      expect(screen.getByText('Documentation')).toBeTruthy();
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
