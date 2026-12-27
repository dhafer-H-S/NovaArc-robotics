/**
 * Agent tools — the concrete capabilities the agentic runtime can call.
 *
 * These are the NON-BROWSER tools (web research). Browser/computer-use tools
 * (navigate/click/type on a live page) belong to the live-browser worker in a
 * later phase. Each tool is a v5 `tool()` with a zod input schema and an
 * `execute` that returns a compact, model-friendly result. Tools are grouped by
 * the same `AgentToolGroup` ids the skills catalog uses, so an agent only gets
 * the tools its selected skills unlock.
 */
import { tool } from 'ai';
import { z } from 'zod';
import type { AgentToolGroup } from './skills-catalog';

const FETCH_TIMEOUT_MS = 12_000;
const MAX_FETCH_BYTES = 600_000;
const MAX_TEXT_CHARS = 8_000;

/** Strip HTML to readable plain text (no DOM in Workers, so regex-based). */
function htmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|section|article|li|h[1-6]|tr|br)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

/** Decode a DuckDuckGo HTML redirect (//duckduckgo.com/l/?uddg=<encoded>) to the real URL. */
function decodeDdgUrl(href: string): string {
  try {
    const u = new URL(href.startsWith('//') ? `https:${href}` : href, 'https://duckduckgo.com');
    const uddg = u.searchParams.get('uddg');
    return uddg ? decodeURIComponent(uddg) : href;
  } catch {
    return href;
  }
}

interface SearchResult {
  title: string;
  url: string;
  snippet: string;
}

/** Keyless web search via the DuckDuckGo HTML endpoint. Best-effort. */
async function duckDuckGoSearch(query: string, limit = 6): Promise<SearchResult[]> {
  const res = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      'User-Agent': 'Mozilla/5.0 (compatible; NovaArcAgent/1.0)',
    },
    body: `q=${encodeURIComponent(query)}`,
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });

  if (!res.ok) {
    throw new Error(`search returned ${res.status}`);
  }

  const html = await res.text();
  const results: SearchResult[] = [];

  // Each result: <a class="result__a" href="...">Title</a> ... <a class="result__snippet">Snippet</a>
  const linkRe = /<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const snippetRe = /<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;

  const snippets: string[] = [];
  let sm: RegExpExecArray | null;
  while ((sm = snippetRe.exec(html)) !== null) {
    snippets.push(htmlToText(sm[1]).slice(0, 300));
  }

  let lm: RegExpExecArray | null;
  let i = 0;
  while ((lm = linkRe.exec(html)) !== null && results.length < limit) {
    const url = decodeDdgUrl(lm[1]);
    const title = htmlToText(lm[2]).slice(0, 200);

    if (title && url.startsWith('http')) {
      results.push({ title, url, snippet: snippets[i] ?? '' });
    }

    i++;
  }

  return results;
}

/**
 * Build the tool set an agent is granted, based on the tool groups its skills
 * unlock. Returns `undefined` when no tools apply (so the model runs plain chat).
 */
export function buildAgentTools(groups: AgentToolGroup[]) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const tools: Record<string, any> = {};

  if (groups.includes('web')) {
    tools.web_search = tool({
      description:
        'Search the public web for up-to-date information. Returns a list of results with title, URL, and a short snippet. Use this to find sources, then web_fetch to read the most relevant ones.',
      inputSchema: z.object({
        query: z.string().describe('The search query.'),
      }),
      execute: async ({ query }: { query: string }) => {
        try {
          const results = await duckDuckGoSearch(query);

          if (results.length === 0) {
            return { ok: false, message: 'No results found.', results: [] };
          }

          return { ok: true, results };
        } catch (err) {
          return { ok: false, message: `Search failed: ${(err as Error).message}`, results: [] };
        }
      },
    });

    tools.web_fetch = tool({
      description:
        'Fetch a web page and return its readable text content. Use after web_search to read a specific source. Always cite the URL you read.',
      inputSchema: z.object({
        url: z.string().describe('The absolute http(s) URL to fetch.'),
      }),
      execute: async ({ url }: { url: string }) => {
        if (!/^https?:\/\//i.test(url)) {
          return { ok: false, message: 'Only absolute http(s) URLs are supported.' };
        }

        try {
          const res = await fetch(url, {
            headers: { 'User-Agent': 'Mozilla/5.0 (compatible; NovaArcAgent/1.0)' },
            signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
          });

          if (!res.ok) {
            return { ok: false, message: `Fetch returned ${res.status}.` };
          }

          const contentType = res.headers.get('content-type') ?? '';
          if (!/text\/html|text\/plain|application\/(xhtml|xml)/i.test(contentType)) {
            return { ok: false, message: `Unsupported content type: ${contentType || 'unknown'}.` };
          }

          const buf = await res.arrayBuffer();
          const bytes = buf.byteLength > MAX_FETCH_BYTES ? buf.slice(0, MAX_FETCH_BYTES) : buf;
          const html = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
          const text = htmlToText(html).slice(0, MAX_TEXT_CHARS);

          return { ok: true, url, text };
        } catch (err) {
          return { ok: false, message: `Fetch failed: ${(err as Error).message}` };
        }
      },
    });
  }

  return Object.keys(tools).length > 0 ? tools : undefined;
}
