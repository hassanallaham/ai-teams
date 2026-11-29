import { db } from '../db/connection';
import { AppSettings } from '../../shared/types';
import { maskSecret } from '../utils/security';

const DEFAULTS: AppSettings & { search_api_key: string | null } = {
  workspace_root_path: process.cwd(),
  search_provider: 'duckduckgo',
  search_api_key: null,
  searxng_url: 'http://localhost:8080',
  memories_agent_llm_id: null,
  default_compaction_threshold_pct: 80,
  max_subagent_depth: 2,
  default_page_size: 10,
};

/**
 * Loads raw settings including server-side secrets (never send directly to client).
 */
export async function getRawSettings(): Promise<AppSettings & { search_api_key: string | null }> {
  const rows = await db('settings').select('key', 'value_json');
  const merged: Record<string, unknown> = { ...DEFAULTS };
  for (const row of rows) {
    try {
      merged[row.key] = JSON.parse(row.value_json);
    } catch {
      merged[row.key] = row.value_json;
    }
  }
  return merged as unknown as AppSettings & { search_api_key: string | null };
}

/**
 * Returns client-safe settings with masked search API key.
 */
export async function getPublicSettings(): Promise<AppSettings> {
  const raw = await getRawSettings();
  const { search_api_key, ...rest } = raw;
  return {
    ...rest,
    has_search_api_key: Boolean(search_api_key && search_api_key.trim().length > 0),
    search_api_key_masked: maskSecret(search_api_key),
  };
}

/**
 * Updates one or more settings keys cleanly, preserving existing search_api_key unless explicitly replaced.
 */
export async function updateSettings(patch: Record<string, unknown>): Promise<AppSettings> {
  const allowedKeys = new Set([
    'workspace_root_path',
    'search_provider',
    'search_api_key',
    'searxng_url',
    'memories_agent_llm_id',
    'default_compaction_threshold_pct',
    'max_subagent_depth',
    'default_page_size',
  ]);

  for (const [key, value] of Object.entries(patch)) {
    if (!allowedKeys.has(key)) continue;
    // Do not overwrite saved secret if frontend submits masked placeholder or undefined
    if (key === 'search_api_key' && (value === undefined || (typeof value === 'string' && value.includes('••••')))) {
      continue;
    }
    await db('settings')
      .insert({
        key,
        value_json: JSON.stringify(value),
        updated_at: db.fn.now(),
      })
      .onConflict('key')
      .merge({
        value_json: JSON.stringify(value),
        updated_at: db.fn.now(),
      });
  }

  // Keep memories_agent LLM synced if memories_agent_llm_id changed
  if (typeof patch.memories_agent_llm_id === 'number') {
    await db('agents')
      .where({ name: 'memories_agent', is_system: 1 })
      .update({ llm: patch.memories_agent_llm_id, updated_at: db.fn.now() });
  }

  return getPublicSettings();
}
