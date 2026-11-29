import { z } from 'zod';
import { ToolDefinition } from '../src/server/tools/toolContract';
import { getRawSettings } from '../src/server/services/settingsService';

const schema = z.object({
  query: z.string().min(1, 'Search query is required'),
  max_results: z.number().int().min(1).max(15).optional().default(5),
});

interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

const tool: ToolDefinition<typeof schema> = {
  name: 'search_web',
  description: 'Search the web using the configured search provider (Brave, Tavily, Serper, SearXNG, or DuckDuckGo fallback).',
  inputsSchema: schema,
  require_approval: false,
  async execu(_ctx, input) {
    const settings = await getRawSettings();
    const provider = settings.search_provider || 'duckduckgo';
    const apiKey = settings.search_api_key;
    const limit = input.max_results ?? 5;
    const results: SearchHit[] = [];

    if (provider === 'brave' && apiKey) {
      const url = `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(input.query)}&count=${limit}`;
      const res = await fetch(url, {
        headers: { 'X-Subscription-Token': apiKey, Accept: 'application/json' },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) throw new Error(`Brave Search error: ${res.status}`);
      const json = (await res.json()) as { web?: { results?: Array<{ title: string; url: string; description: string }> } };
      for (const item of json.web?.results || []) {
        results.push({ title: item.title, url: item.url, snippet: item.description });
      }
      return { provider, query: input.query, results };
    }

    if (provider === 'tavily' && apiKey) {
      const res = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: apiKey, query: input.query, max_results: limit }),
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) throw new Error(`Tavily Search error: ${res.status}`);
      const json = (await res.json()) as { results?: Array<{ title: string; url: string; content: string }> };
      for (const item of json.results || []) {
        results.push({ title: item.title, url: item.url, snippet: item.content });
      }
      return { provider, query: input.query, results };
    }

    if (provider === 'serper' && apiKey) {
      const res = await fetch('https://google.serper.dev/search', {
        method: 'POST',
        headers: { 'X-API-KEY': apiKey, 'Content-Type': 'application/json' },
        body: JSON.stringify({ q: input.query, num: limit }),
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) throw new Error(`Serper Search error: ${res.status}`);
      const json = (await res.json()) as { organic?: Array<{ title: string; link: string; snippet: string }> };
      for (const item of json.organic || []) {
        results.push({ title: item.title, url: item.link, snippet: item.snippet });
      }
      return { provider, query: input.query, results };
    }

    if (provider === 'searxng' && settings.searxng_url) {
      const base = settings.searxng_url.replace(/\/+$/, '');
      const res = await fetch(`${base}/search?q=${encodeURIComponent(input.query)}&format=json`, {
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) throw new Error(`SearXNG error: ${res.status}`);
      const json = (await res.json()) as { results?: Array<{ title: string; url: string; content?: string }> };
      for (const item of (json.results || []).slice(0, limit)) {
        results.push({ title: item.title, url: item.url, snippet: item.content || '' });
      }
      return { provider, query: input.query, results };
    }

    // DuckDuckGo Instant Answer JSON fallback
    const ddgUrl = `https://api.duckduckgo.com/?q=${encodeURIComponent(input.query)}&format=json&no_html=1&skip_disambig=1`;
    const res = await fetch(ddgUrl, { signal: AbortSignal.timeout(12000) });
    if (!res.ok) throw new Error(`DuckDuckGo fallback error: ${res.status}`);
    const ddg = (await res.json()) as {
      AbstractText?: string;
      AbstractURL?: string;
      Heading?: string;
      RelatedTopics?: Array<{
        Text?: string;
        FirstURL?: string;
        Topics?: Array<{ Text?: string; FirstURL?: string }>;
      }>;
    };
    if (ddg.AbstractText && ddg.AbstractURL) {
      results.push({
        title: ddg.Heading || input.query,
        url: ddg.AbstractURL,
        snippet: ddg.AbstractText,
      });
    }
    for (const topic of ddg.RelatedTopics || []) {
      if (results.length >= limit) break;
      if (topic.Text && topic.FirstURL) {
        results.push({ title: topic.Text.slice(0, 80), url: topic.FirstURL, snippet: topic.Text });
      } else if (Array.isArray(topic.Topics)) {
        for (const sub of topic.Topics) {
          if (results.length >= limit) break;
          if (sub.Text && sub.FirstURL) {
            results.push({ title: sub.Text.slice(0, 80), url: sub.FirstURL, snippet: sub.Text });
          }
        }
      }
    }

    return { provider: 'duckduckgo', query: input.query, results };
  },
};

export default tool;
