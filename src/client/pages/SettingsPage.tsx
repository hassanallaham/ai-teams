import React, { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { AppSettings, LlmRecord, PaginatedResponse } from '../../shared/types';
import { apiRequest } from '../api';
import { RelationOption, RelationSelect } from '../components/ui/RelationSelect';

export function SettingsPage() {
  const [form, setForm] = useState<AppSettings & { search_api_key: string }>({
    workspace_root_path: '',
    search_provider: 'duckduckgo',
    search_api_key: '',
    searxng_url: 'http://localhost:8080',
    memories_agent_llm_id: null,
    default_compaction_threshold_pct: 80,
    max_subagent_depth: 2,
    default_page_size: 10,
  });
  const [normalLlms, setNormalLlms] = useState<RelationOption[]>([]);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      apiRequest<AppSettings>('/api/settings'),
      apiRequest<PaginatedResponse<LlmRecord>>('/api/llms?type=normal&pageSize=100'),
    ])
      .then(([s, llms]) => {
        setForm({ ...s, search_api_key: s.search_api_key_masked || '' });
        setNormalLlms(llms.data.map((l) => ({ id: l.id, label: l.display_name, subtitle: l.llm_id })));
      })
      .catch(() => undefined);
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedBanner(null);
    const updated = await apiRequest<AppSettings>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(form),
    });
    setForm({ ...updated, search_api_key: updated.search_api_key_masked || '' });
    setSavedBanner('Settings saved and applied.');
  };

  return (
    <div className="max-w-3xl space-y-4">
      <div>
        <h1 className="text-xl font-semibold text-slate-900 dark:text-slate-100">Application Settings</h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Configure workspace sandbox boundaries, web search provider, memories_agent LLM, and runtime guardrails.
        </p>
      </div>

      {savedBanner && (
        <div className="px-4 py-2.5 text-xs rounded-md border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
          {savedBanner}
        </div>
      )}

      <form
        onSubmit={handleSave}
        className="p-5 border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg space-y-4"
      >
        <div>
          <label className="block text-xs font-medium mb-1">Workspace Root Sandbox Path</label>
          <input
            required
            value={form.workspace_root_path}
            onChange={(e) => setForm({ ...form, workspace_root_path: e.target.value })}
            className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
          />
        </div>

        <RelationSelect
          label="Dedicated memories_agent LLM (Normal)"
          options={normalLlms}
          value={form.memories_agent_llm_id}
          onChange={(val) => setForm({ ...form, memories_agent_llm_id: val })}
          placeholder="Select normal LLM for memories_agent..."
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium mb-1">search_web Provider</label>
            <select
              value={form.search_provider}
              onChange={(e) =>
                setForm({ ...form, search_provider: e.target.value as AppSettings['search_provider'] })
              }
              className="w-full px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            >
              <option value="duckduckgo">DuckDuckGo (Fallback, no key)</option>
              <option value="brave">Brave Search</option>
              <option value="tavily">Tavily</option>
              <option value="serper">Serper</option>
              <option value="searxng">Self-Hosted SearXNG</option>
            </select>
          </div>
          {form.search_provider === 'searxng' ? (
            <div>
              <label className="block text-xs font-medium mb-1">SearXNG Instance URL</label>
              <input
                value={form.searxng_url}
                onChange={(e) => setForm({ ...form, searxng_url: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
          ) : form.search_provider !== 'duckduckgo' ? (
            <div>
              <label className="block text-xs font-medium mb-1">Search Provider API Key</label>
              <input
                type="password"
                value={form.search_api_key}
                onChange={(e) => setForm({ ...form, search_api_key: e.target.value })}
                className="w-full px-3 py-2 text-sm font-mono bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
              />
            </div>
          ) : null}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium mb-1">Auto-Compaction (%)</label>
            <input
              type="number"
              min={20}
              max={98}
              value={form.default_compaction_threshold_pct}
              onChange={(e) => setForm({ ...form, default_compaction_threshold_pct: Number(e.target.value) })}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Max Subagent Depth</label>
            <input
              type="number"
              min={1}
              max={5}
              value={form.max_subagent_depth}
              onChange={(e) => setForm({ ...form, max_subagent_depth: Number(e.target.value) })}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Default Page Size</label>
            <input
              type="number"
              min={5}
              max={50}
              value={form.default_page_size}
              onChange={(e) => setForm({ ...form, default_page_size: Number(e.target.value) })}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md"
            />
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700"
          >
            <Save className="w-3.5 h-3.5" />
            Save Settings
          </button>
        </div>
      </form>
    </div>
  );
}
