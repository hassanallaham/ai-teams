import { z } from 'zod';
import { ToolDefinition } from '../src/server/tools/toolContract';
import { assertSafeExternalUrl } from '../src/server/utils/security';

const schema = z.object({
  url: z.string().url('A valid http/https URL is required'),
  format: z.enum(['markdown', 'text']).optional().default('markdown'),
});

/**
 * Lightweight HTML-to-readable text/markdown extractor without heavy DOM dependencies.
 */
function htmlToReadable(html: string, format: 'markdown' | 'text'): string {
  let cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, '');

  if (format === 'markdown') {
    cleaned = cleaned
      .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
      .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
      .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
      .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '\n- $1')
      .replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
      .replace(/<(p|div|br|tr)[^>]*>/gi, '\n');
  } else {
    cleaned = cleaned.replace(/<(p|div|br|li|h[1-6]|tr)[^>]*>/gi, '\n');
  }

  return cleaned
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 24000);
}

const tool: ToolDefinition<typeof schema> = {
  name: 'fetch_url',
  description: 'Fetch an external HTTP/HTTPS webpage and extract readable text or Markdown (with SSRF protection).',
  inputsSchema: schema,
  require_approval: false,
  async pre(_ctx, input) {
    assertSafeExternalUrl(input.url);
  },
  async execu(_ctx, input) {
    let currentUrl = assertSafeExternalUrl(input.url);
    let res: Response | null = null;

    for (let hop = 0; hop < 5; hop++) {
      res = await fetch(currentUrl.toString(), {
        headers: { 'User-Agent': 'ai-teams-agent/1.0' },
        redirect: 'manual',
        signal: AbortSignal.timeout(15000),
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        const nextResolved = new URL(location, currentUrl).toString();
        currentUrl = assertSafeExternalUrl(nextResolved);
        continue;
      }
      break;
    }

    if (!res) {
      throw new Error(`Failed to fetch ${currentUrl.toString()}`);
    }
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText} fetching ${currentUrl.toString()}`);
    }
    const contentType = res.headers.get('content-type') || '';
    const body = await res.text();
    const extracted = contentType.includes('html') ? htmlToReadable(body, input.format) : body.slice(0, 24000);
    return {
      url: currentUrl.toString(),
      status: res.status,
      content_type: contentType,
      content: extracted,
    };
  },
};

export default tool;
