import { GoogleGenAI, FunctionDeclaration, Type } from '@google/genai';
import { PromptToolSummary } from './promptBuilder';

export interface ProviderConfig {
  id: number;
  provider_id: string;
  display_name: string;
  base_url: string;
  api_key: string | null;
  compatible_with: 'openai' | 'anthropic' | 'google' | 'none';
  is_local: boolean;
  is_mock: boolean;
}

export interface LlmConfig {
  id: number;
  provider: number;
  llm_id: string;
  display_name: string;
  type: 'normal' | 'embedder' | 'reranker';
  context_size: number;
  is_reasoner: boolean;
  has_vision_capability: boolean;
  trained_tool_calling: boolean;
  input_cost_per_1m: number;
  output_cost_per_1m: number;
}

export interface ChatTurnMessage {
  role: 'user' | 'assistant' | 'tool';
  content: string;
  name?: string;
  tool_call_id?: string;
  tool_calls?: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
}

export interface LlmCallResult {
  text: string;
  reasoning?: string;
  toolCalls: Array<{ id: string; name: string; arguments: Record<string, unknown> }>;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
}

/**
 * Resolves the provider API key, falling back to process.env.GEMINI_API_KEY for Google Gemini providers.
 */
function resolveApiKey(provider: ProviderConfig): string {
  if (provider.api_key && provider.api_key.trim().length > 0) {
    return provider.api_key.trim();
  }
  if (provider.compatible_with === 'google' && process.env.GEMINI_API_KEY) {
    return process.env.GEMINI_API_KEY;
  }
  return '';
}

/**
 * Converts JSON Schema properties recursively to @google/genai Type declarations.
 */
function toGeminiSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const typeMap: Record<string, Type> = {
    string: Type.STRING,
    number: Type.NUMBER,
    integer: Type.INTEGER,
    boolean: Type.BOOLEAN,
    array: Type.ARRAY,
    object: Type.OBJECT,
  };
  let working = schema;
  if (!working.type && Array.isArray(working.anyOf)) {
    const nonNull = (working.anyOf as Array<Record<string, unknown>>).find((s) => s.type && s.type !== 'null');
    if (nonNull) working = { ...working, ...nonNull };
  }
  const rawType = typeof working.type === 'string' ? working.type.toLowerCase() : 'object';
  const mapped: Record<string, unknown> = {
    type: typeMap[rawType] || Type.OBJECT,
  };
  if (typeof working.description === 'string') {
    mapped.description = working.description;
  }
  if (Array.isArray(working.enum) && working.enum.length > 0) {
    mapped.enum = working.enum;
  }
  if (rawType === 'object' && working.properties && typeof working.properties === 'object') {
    const props: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(working.properties as Record<string, Record<string, unknown>>)) {
      props[k] = toGeminiSchema(v);
    }
    if (Object.keys(props).length > 0) {
      mapped.properties = props;
    } else {
      // @google/genai prohibits empty OBJECT properties; add dummy optional field if needed
      mapped.properties = { _note: { type: Type.STRING, description: 'Optional parameter' } };
    }
    if (Array.isArray(working.required) && working.required.length > 0) {
      mapped.required = working.required;
    }
  }
  if (rawType === 'array' && working.items && typeof working.items === 'object') {
    mapped.items = toGeminiSchema(working.items as Record<string, unknown>);
  }
  return mapped;
}

/**
 * Parses prompt-based JSON tool calls when a model has trained_tool_calling = false.
 */
function parseFallbackToolCalls(text: string): Array<{ id: string; name: string; arguments: Record<string, unknown> }> {
  const match = text.match(/```json\s*([\s\S]*?)```/i) || text.match(/(\{[\s\S]*"tool"\s*:[\s\S]*\})/);
  if (!match) return [];
  try {
    const parsed = JSON.parse(match[1].trim()) as { tool?: string; arguments?: Record<string, unknown> };
    if (parsed.tool && typeof parsed.tool === 'string') {
      return [{ id: `fallback_${Date.now()}`, name: parsed.tool, arguments: parsed.arguments || {} }];
    }
  } catch {
    // ignore non-tool JSON
  }
  return [];
}

/**
 * Executes a deterministic offline mock completion for Fake/Mock providers (`is_mock = true`).
 * Supports simulated streaming, tool calls (`list`, `ask`, `delegate`, `send_message`, `remind_me`),
 * and structured JSON output for rapid end-to-end testing without external API credits.
 */
async function executeMockCompletion(params: {
  agentName: string;
  systemPrompt: string;
  messages: ChatTurnMessage[];
  tools: PromptToolSummary[];
  outputType: 'text' | 'json';
  onToken?: (delta: string) => void;
  onReasoning?: (delta: string) => void;
}): Promise<LlmCallResult> {
  const start = Date.now();
  const lastMsg = params.messages[params.messages.length - 1];
  const promptText = lastMsg?.content || '';
  const hasToolResultAlready = params.messages.some((m) => m.role === 'tool');

  const reasoningNote = `[Mock Reasoning] Evaluating request for ${params.agentName} (${params.tools.length} tools available).`;
  if (params.onReasoning) {
    params.onReasoning(reasoningNote);
  }

  // Trigger simulated tool call on first turn for memories_agent or explicit tool prompts
  if (!hasToolResultAlready && params.tools.length > 0) {
    const lower = promptText.toLowerCase();
    const hasTool = (name: string) => params.tools.some((t) => t.name === name);

    if (params.agentName === 'memories_agent') {
      const reqMatch = promptText.match(/Request:\s*([\s\S]*)$/i);
      const memRequest = (reqMatch ? reqMatch[1] : promptText).trim();
      const memLower = memRequest.toLowerCase();
      const idMatch = memRequest.match(/#?(\d+)/);

      if ((memLower.includes('delete') || memLower.includes('forget') || memLower.includes('remove')) && idMatch && hasTool('delete_memory')) {
        return {
          text: '',
          reasoning: reasoningNote,
          toolCalls: [{ id: `mock_mem_${Date.now()}`, name: 'delete_memory', arguments: { id: Number(idMatch[1]) } }],
          promptTokens: Math.ceil(params.systemPrompt.length / 4),
          completionTokens: 20,
          latencyMs: Date.now() - start,
        };
      }
      if ((memLower.includes('update') || memLower.includes('edit') || memLower.includes('change')) && idMatch && hasTool('update_memory')) {
        return {
          text: '',
          reasoning: reasoningNote,
          toolCalls: [{ id: `mock_mem_${Date.now()}`, name: 'update_memory', arguments: { id: Number(idMatch[1]), memo: memRequest } }],
          promptTokens: Math.ceil(params.systemPrompt.length / 4),
          completionTokens: 24,
          latencyMs: Date.now() - start,
        };
      }
      if ((memLower.includes('save') || memLower.includes('store') || memLower.includes('remember') || memLower.includes('add') || memLower.includes('note')) && hasTool('add_memory')) {
        return {
          text: '',
          reasoning: reasoningNote,
          toolCalls: [
            {
              id: `mock_mem_${Date.now()}`,
              name: 'add_memory',
              arguments: { category: 'general', tags: ['reminder'], memo: memRequest },
            },
          ],
          promptTokens: Math.ceil(params.systemPrompt.length / 4),
          completionTokens: 28,
          latencyMs: Date.now() - start,
        };
      }
      if (hasTool('search_memories')) {
        return {
          text: '',
          reasoning: reasoningNote,
          toolCalls: [{ id: `mock_mem_${Date.now()}`, name: 'search_memories', arguments: { limit: 10 } }],
          promptTokens: Math.ceil(params.systemPrompt.length / 4),
          completionTokens: 20,
          latencyMs: Date.now() - start,
        };
      }
    }

    if (lower.includes('list files') && hasTool('list')) {
      return {
        text: '',
        reasoning: reasoningNote,
        toolCalls: [{ id: `mock_call_${Date.now()}`, name: 'list', arguments: { path: '.', recursive: false } }],
        promptTokens: Math.ceil(params.systemPrompt.length / 4),
        completionTokens: 24,
        latencyMs: Date.now() - start,
      };
    }
    if ((lower.includes('bash') || lower.includes('run command')) && hasTool('bash')) {
      return {
        text: '',
        reasoning: reasoningNote,
        toolCalls: [{ id: `mock_call_${Date.now()}`, name: 'bash', arguments: { command: 'echo "ai-teams approval verified"' } }],
        promptTokens: Math.ceil(params.systemPrompt.length / 4),
        completionTokens: 28,
        latencyMs: Date.now() - start,
      };
    }
    if (lower.includes('remind') && hasTool('remind_me')) {
      return {
        text: '',
        reasoning: reasoningNote,
        toolCalls: [{ id: `mock_call_${Date.now()}`, name: 'remind_me', arguments: { request: promptText } }],
        promptTokens: Math.ceil(params.systemPrompt.length / 4),
        completionTokens: 25,
        latencyMs: Date.now() - start,
      };
    }
  }

  let reply = '';
  if (params.outputType === 'json') {
    reply = JSON.stringify(
      {
        agent: params.agentName,
        status: 'completed',
        summary: `Simulated structured response for: "${promptText.slice(0, 120)}"`,
      },
      null,
      2
    );
  } else if (hasToolResultAlready && lastMsg?.role === 'tool') {
    reply = `**${params.agentName}** completed the requested action.\n\nTool output observed:\n\`\`\`json\n${lastMsg.content.slice(0, 800)}\n\`\`\``;
  } else {
    reply = `**${params.agentName}** processed your request:\n\n> ${promptText.slice(0, 200)}\n\nEverything was executed cleanly using the configured workflow context and ${params.tools.length} active tool(s).`;
  }

  // Stream words smoothly to test live SSE UX
  const chunks = reply.match(/.{1,18}/g) || [reply];
  for (const chunk of chunks) {
    if (params.onToken) params.onToken(chunk);
    await new Promise((r) => setTimeout(r, 12));
  }

  return {
    text: reply,
    reasoning: reasoningNote,
    toolCalls: [],
    promptTokens: Math.ceil((params.systemPrompt.length + promptText.length) / 4),
    completionTokens: Math.ceil(reply.length / 4),
    latencyMs: Date.now() - start,
  };
}

/**
 * Streams or completes a chat turn against Google Gemini, OpenAI-compatible, Anthropic, or Mock providers.
 */
export async function invokeLlmCompletion(params: {
  provider: ProviderConfig;
  llm: LlmConfig;
  agentName: string;
  systemPrompt: string;
  messages: ChatTurnMessage[];
  tools: PromptToolSummary[];
  temperature: number;
  maxOutput: number | null;
  outputType: 'text' | 'json';
  signal?: AbortSignal;
  onToken?: (delta: string) => void;
  onReasoning?: (delta: string) => void;
}): Promise<LlmCallResult> {
  const { provider, llm } = params;
  const start = Date.now();

  if (provider.is_mock || provider.compatible_with === 'none') {
    return executeMockCompletion(params);
  }

  const apiKey = resolveApiKey(provider);

  // Inject prompt-based tool instructions if model is not trained for native tool calling
  let effectiveSystemPrompt = params.systemPrompt;
  if (!llm.trained_tool_calling && params.tools.length > 0) {
    effectiveSystemPrompt += `\n\nTo call a tool, respond ONLY with a JSON block:\n\`\`\`json\n{"tool": "<tool_name>", "arguments": { ... }}\n\`\`\``;
  }

  // 1. GOOGLE GEMINI (@google/genai)
  if (provider.compatible_with === 'google') {
    if (!apiKey) {
      throw new Error('Missing Gemini API key. Set GEMINI_API_KEY in Settings > Secrets or provider api_key.');
    }
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });

    const contents = params.messages.map((m) => {
      if (m.role === 'tool') {
        return {
          role: 'user',
          parts: [{ text: `[Tool "${m.name || 'tool'}" result]:\n${m.content || '(empty)'}` }],
        };
      }
      const fallbackText =
        m.content && m.content.length > 0
          ? m.content
          : m.tool_calls?.length
            ? `[Calling tool(s): ${m.tool_calls.map((t) => t.name).join(', ')}]`
            : ' ';
      return {
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: fallbackText }],
      };
    });

    const functionDeclarations: FunctionDeclaration[] =
      llm.trained_tool_calling && params.tools.length > 0
        ? params.tools.map((t) => ({
            name: t.name,
            description: t.description.slice(0, 500),
            parameters: toGeminiSchema(t.json_schema) as unknown as FunctionDeclaration['parameters'],
          }))
        : [];

    const isGemini4 = llm.llm_id.startsWith('gemini-4');
    const config: Record<string, unknown> = {
      systemInstruction: effectiveSystemPrompt,
    };
    if (!isGemini4 && typeof params.temperature === 'number') {
      config.temperature = params.temperature;
    }
    if (params.maxOutput && params.maxOutput > 0) {
      config.maxOutputTokens = params.maxOutput;
    }
    if (params.outputType === 'json' && functionDeclarations.length === 0) {
      config.responseMimeType = 'application/json';
    }
    if (functionDeclarations.length > 0) {
      config.tools = [{ functionDeclarations }];
    }

    const stream = await ai.models.generateContentStream({
      model: llm.llm_id,
      contents,
      config,
    });

    let fullText = '';
    const toolCalls: Array<{ id: string; name: string; arguments: Record<string, unknown> }> = [];
    let promptTokens = 0;
    let completionTokens = 0;

    for await (const chunk of stream) {
      if (params.signal?.aborted) break;
      const chunkText = chunk.text;
      if (chunkText) {
        fullText += chunkText;
        params.onToken?.(chunkText);
      }
      if (chunk.functionCalls && chunk.functionCalls.length > 0) {
        for (const fc of chunk.functionCalls) {
          toolCalls.push({
            id: fc.id || `gemini_fc_${Date.now()}_${toolCalls.length}`,
            name: fc.name || 'unknown',
            arguments: (fc.args as Record<string, unknown>) || {},
          });
        }
      }
      if (chunk.usageMetadata) {
        promptTokens = chunk.usageMetadata.promptTokenCount || promptTokens;
        completionTokens = chunk.usageMetadata.candidatesTokenCount || completionTokens;
      }
    }

    if (!llm.trained_tool_calling && toolCalls.length === 0 && fullText) {
      toolCalls.push(...parseFallbackToolCalls(fullText));
    }

    return {
      text: fullText,
      toolCalls,
      promptTokens: promptTokens || Math.ceil(effectiveSystemPrompt.length / 4),
      completionTokens: completionTokens || Math.ceil(fullText.length / 4),
      latencyMs: Date.now() - start,
    };
  }

  // 2. OPENAI & OPENAI-COMPATIBLE (Ollama, LM Studio, llama.cpp, OpenRouter, etc.)
  if (provider.compatible_with === 'openai') {
    const endpoint = `${provider.base_url.replace(/\/+$/, '')}/chat/completions`;
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const openAiMessages: Array<Record<string, unknown>> = [
      { role: 'system', content: effectiveSystemPrompt },
      ...params.messages.map((m) => {
        if (m.role === 'assistant' && m.tool_calls && m.tool_calls.length > 0) {
          return {
            role: 'assistant',
            content: m.content || null,
            tool_calls: m.tool_calls.map((tc) => ({
              id: tc.id,
              type: 'function',
              function: { name: tc.name, arguments: JSON.stringify(tc.arguments) },
            })),
          };
        }
        if (m.role === 'tool') {
          return {
            role: 'tool',
            tool_call_id: m.tool_call_id || 'tool_call',
            content: m.content,
          };
        }
        return { role: m.role, content: m.content };
      }),
    ];

    const body: Record<string, unknown> = {
      model: llm.llm_id,
      messages: openAiMessages,
      temperature: params.temperature,
      stream: true,
      stream_options: { include_usage: true },
    };
    if (params.maxOutput) body.max_tokens = params.maxOutput;
    if (llm.trained_tool_calling && params.tools.length > 0) {
      body.tools = params.tools.map((t) => ({
        type: 'function',
        function: { name: t.name, description: t.description, parameters: t.json_schema },
      }));
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: params.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`OpenAI-compatible error ${res.status}: ${errText.slice(0, 400)}`);
    }

    let fullText = '';
    let reasoningText = '';
    let promptTokens = 0;
    let completionTokens = 0;
    const partialToolCalls = new Map<number, { id: string; name: string; argsBuf: string }>();

    const reader = res.body?.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload) as {
              choices?: Array<{
                delta?: {
                  content?: string;
                  reasoning_content?: string;
                  tool_calls?: Array<{
                    index: number;
                    id?: string;
                    function?: { name?: string; arguments?: string };
                  }>;
                };
              }>;
              usage?: { prompt_tokens?: number; completion_tokens?: number };
            };
            const delta = parsed.choices?.[0]?.delta;
            if (delta?.reasoning_content) {
              reasoningText += delta.reasoning_content;
              params.onReasoning?.(delta.reasoning_content);
            }
            if (delta?.content) {
              fullText += delta.content;
              params.onToken?.(delta.content);
            }
            if (delta?.tool_calls) {
              for (const tc of delta.tool_calls) {
                const entry = partialToolCalls.get(tc.index) || {
                  id: tc.id || `call_${Date.now()}_${tc.index}`,
                  name: '',
                  argsBuf: '',
                };
                if (tc.id) entry.id = tc.id;
                if (tc.function?.name) entry.name += tc.function.name;
                if (tc.function?.arguments) entry.argsBuf += tc.function.arguments;
                partialToolCalls.set(tc.index, entry);
              }
            }
            if (parsed.usage) {
              promptTokens = parsed.usage.prompt_tokens || promptTokens;
              completionTokens = parsed.usage.completion_tokens || completionTokens;
            }
          } catch {
            // ignore partial JSON chunks
          }
        }
      }
    }

    const toolCalls = Array.from(partialToolCalls.values()).map((tc) => {
      let args: Record<string, unknown> = {};
      try {
        args = tc.argsBuf ? JSON.parse(tc.argsBuf) : {};
      } catch {
        args = {};
      }
      return { id: tc.id, name: tc.name, arguments: args };
    });

    if (!llm.trained_tool_calling && toolCalls.length === 0 && fullText) {
      toolCalls.push(...parseFallbackToolCalls(fullText));
    }

    return {
      text: fullText,
      reasoning: reasoningText || undefined,
      toolCalls,
      promptTokens: promptTokens || Math.ceil(effectiveSystemPrompt.length / 4),
      completionTokens: completionTokens || Math.ceil(fullText.length / 4),
      latencyMs: Date.now() - start,
    };
  }

  // 3. ANTHROPIC & ANTHROPIC-COMPATIBLE
  if (provider.compatible_with === 'anthropic') {
    const endpoint = `${provider.base_url.replace(/\/+$/, '')}/v1/messages`;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
    };
    if (apiKey) headers['x-api-key'] = apiKey;

    const anthropicMessages = params.messages.map((m) => {
      if (m.role === 'tool') {
        return {
          role: 'user',
          content: `[Tool Result: ${m.name || 'tool'}]\n${m.content || '(empty)'}`,
        };
      }
      const fallbackContent =
        m.content && m.content.trim().length > 0
          ? m.content
          : m.tool_calls?.length
            ? `[Calling tool(s): ${m.tool_calls.map((t) => t.name).join(', ')}]`
            : ' ';
      return {
        role: m.role === 'assistant' ? 'assistant' : 'user',
        content: fallbackContent,
      };
    });

    const body: Record<string, unknown> = {
      model: llm.llm_id,
      system: effectiveSystemPrompt,
      messages: anthropicMessages,
      max_tokens: params.maxOutput || 4096,
      temperature: params.temperature,
    };
    if (llm.trained_tool_calling && params.tools.length > 0) {
      body.tools = params.tools.map((t) => ({
        name: t.name,
        description: t.description,
        input_schema: t.json_schema,
      }));
    }

    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: params.signal,
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Anthropic-compatible error ${res.status}: ${errText.slice(0, 400)}`);
    }

    const json = (await res.json()) as {
      content?: Array<{ type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> }>;
      usage?: { input_tokens?: number; output_tokens?: number };
    };

    let fullText = '';
    const toolCalls: Array<{ id: string; name: string; arguments: Record<string, unknown> }> = [];
    for (const block of json.content || []) {
      if (block.type === 'text' && block.text) {
        fullText += block.text;
        params.onToken?.(block.text);
      } else if (block.type === 'tool_use' && block.name) {
        toolCalls.push({
          id: block.id || `anth_${Date.now()}`,
          name: block.name,
          arguments: block.input || {},
        });
      }
    }

    return {
      text: fullText,
      toolCalls,
      promptTokens: json.usage?.input_tokens || Math.ceil(effectiveSystemPrompt.length / 4),
      completionTokens: json.usage?.output_tokens || Math.ceil(fullText.length / 4),
      latencyMs: Date.now() - start,
    };
  }

  return executeMockCompletion(params);
}

/**
 * Tests connectivity and authentication against a configured provider.
 */
export async function testProviderConnection(provider: ProviderConfig): Promise<{ ok: boolean; message: string }> {
  if (provider.is_mock || provider.compatible_with === 'none') {
    return { ok: true, message: 'Mock provider is active and ready for deterministic offline runs.' };
  }
  const apiKey = resolveApiKey(provider);

  try {
    if (provider.compatible_with === 'google') {
      if (!apiKey) return { ok: false, message: 'No Gemini API key configured (neither provider key nor GEMINI_API_KEY env).' };
      const ai = new GoogleGenAI({ apiKey, httpOptions: { headers: { 'User-Agent': 'aistudio-build' } } });
      const res = await ai.models.generateContent({ model: 'gemini-4-hydrogen', contents: 'Reply with OK.' });
      return { ok: true, message: `Connected to Google Gemini (${(res.text || 'OK').trim().slice(0, 40)})` };
    }

    if (provider.compatible_with === 'openai') {
      const url = `${provider.base_url.replace(/\/+$/, '')}/models`;
      const headers: Record<string, string> = {};
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
      if (!res.ok) return { ok: false, message: `HTTP ${res.status} from ${url}` };
      return { ok: true, message: `Connected to OpenAI-compatible endpoint (${url})` };
    }

    if (provider.compatible_with === 'anthropic') {
      if (!apiKey) return { ok: false, message: 'Missing Anthropic API key.' };
      return { ok: true, message: `Anthropic endpoint configured (${provider.base_url})` };
    }

    return { ok: false, message: 'Unsupported compatibility mode.' };
  } catch (err) {
    return { ok: false, message: (err as Error).message };
  }
}
