import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { AiProviderId } from '@common/constants/domain.constant';

export interface ProviderCredentials {
  provider: AiProviderId;
  apiKey?: string;
  baseUrl?: string;
}

export interface ProviderInfo {
  name: string;
  /** URL dasar API default. */
  baseUrl?: string;
  needsKey: boolean;
  needsBaseUrl?: boolean;
}

export const PROVIDER_INFO: Record<AiProviderId, ProviderInfo> = {
  anthropic: { name: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1', needsKey: true },
  google: { name: 'Google Gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', needsKey: true },
  deepseek: { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', needsKey: true },
  qwen: { name: 'Alibaba Qwen', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', needsKey: true },
  moonshot: { name: 'Moonshot Kimi', baseUrl: 'https://api.moonshot.ai/v1', needsKey: true },
  mistral: { name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1', needsKey: true },
  groq: { name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1', needsKey: true },
  xai: { name: 'xAI Grok', baseUrl: 'https://api.x.ai/v1', needsKey: true },
  openai: { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1', needsKey: true },
  openrouter: { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', needsKey: true },
  compatible: { name: 'Server sendiri (kompatibel OpenAI)', needsKey: false, needsBaseUrl: true },
  'claude-cli': { name: 'Claude Code (lokal)', needsKey: false },
};

export interface ProviderErrorInfo {
  status: number;
  /** Judul pendek bahasa Indonesia, mis. "Saldo penyedia habis". */
  title: string;
  /** Langkah yang bisa dilakukan pengguna. */
  hint?: string;
  /** Pesan asli dari penyedia (sudah dirapikan). */
  detail: string;
}

export class ProviderError extends Error {
  constructor(message: string, readonly info?: ProviderErrorInfo) {
    super(message);
  }
}

/** Ambil pesan inti dari badan galat penyedia (JSON gaya OpenAI/Anthropic/Google) dan klasifikasikan. */
export function parseProviderError(status: number, raw: string): ProviderErrorInfo {
  let msg = raw;
  try {
    const j = JSON.parse(raw);
    const e = Array.isArray(j) ? j[0]?.error : j.error;
    msg = (typeof e === 'string' ? e : e?.message) ?? j.message ?? raw;
  } catch { /* bukan JSON: pakai apa adanya */ }
  const detail = String(msg).replace(/\s+/g, ' ').trim().slice(0, 240);
  const low = detail.toLowerCase();
  if (/credit balance|insufficient|quota|billing|balance|exceeded your current/.test(low) || status === 402) {
    return { status, detail, title: 'Saldo atau kuota penyedia habis', hint: 'Isi saldo di dashboard penyedia, atau pindahkan agent ini ke penyedia lain di halaman Agent.' };
  }
  if (status === 404 || /no longer available|not found|does not exist|deprecated|unknown model/.test(low)) {
    return { status, detail, title: 'Model tidak tersedia untuk akunmu', hint: 'Ganti model agent ini di halaman Agent, lalu coba lagi.' };
  }
  if (status === 401 || status === 403) return { status, detail, title: 'API key ditolak', hint: 'Periksa atau ganti API key di Pengaturan → Penyedia AI.' };
  if (status === 429) return { status, detail, title: 'Terlalu banyak permintaan', hint: 'Tunggu sebentar lalu coba lagi. Kalau terus berulang, kuota penyedia mungkin habis.' };
  if (status >= 500) return { status, detail, title: 'Penyedia sedang bermasalah', hint: 'Biasanya sementara. Coba lagi beberapa menit lagi.' };
  return { status, detail, title: 'Permintaan ditolak penyedia', hint: status === 400 ? 'Periksa pengaturan model agent ini.' : undefined };
}

/** Versi teks satu baris (untuk log dan pengujian koneksi). */
export function explainProviderError(status: number, raw: string): string {
  const i = parseProviderError(status, raw);
  return `Penyedia membalas ${status}: ${i.detail}${i.hint ? ` → ${i.hint}` : ''}`;
}

/** Pesan galat untuk dibaca pengguna di percakapan (mendukung **tebal**, `kode`, dan daftar). */
export function failureMarkdown(opts: { agentName: string; providerName?: string; model?: string; error: unknown }): string {
  const e = opts.error;
  const who = [opts.providerName, opts.model].filter(Boolean).join(' · ');
  if (e instanceof ProviderError && e.info) {
    const i = e.info;
    return [
      `⚠️ **${opts.agentName} belum bisa mengerjakan ini**`,
      `**${i.title}.**${who ? ` (${who})` : ''}`,
      ...(i.hint ? ['', `**Yang bisa dilakukan**`, `- ${i.hint}`] : []),
      '',
      `**Detail teknis**`,
      `- Kode: \`${i.status}\``,
      `- Pesan penyedia: ${i.detail}`,
    ].join('\n');
  }
  const detail = (e instanceof Error ? e.message : String(e)).replace(/\s+/g, ' ').trim().slice(0, 240);
  return [`⚠️ **${opts.agentName} belum bisa mengerjakan ini**`, '', `**Detail teknis**`, `- ${detail}`].join('\n');
}

const TIMEOUT = 15_000;

async function getJson(url: string, headers: Record<string, string>) {
  let res: Response;
  try {
    res = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT) });
  } catch (e) {
    throw new ProviderError(`Tidak bisa menghubungi ${new URL(url).host}: ${(e as Error).message}`);
  }
  if (res.status === 401 || res.status === 403) throw new ProviderError('API key ditolak penyedia (tidak valid atau tidak punya akses)');
  if (!res.ok) throw new ProviderError(`Penyedia membalas ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json() as Promise<any>;
}

/**
 * Uji kredensial dengan mengambil daftar model dari API penyedia.
 * Mengembalikan id model yang bisa dipakai untuk chat/generate.
 */
export async function listModels(c: ProviderCredentials): Promise<string[]> {
  if (c.provider === 'claude-cli') {
    await runClaude(['--version'], '', 20_000);
    return CLAUDE_CLI_MODELS;
  }
  const base = (c.baseUrl || PROVIDER_INFO[c.provider].baseUrl || '').replace(/\/$/, '');
  const bearer: Record<string, string> = c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {};
  switch (c.provider) {
    case 'anthropic': {
      const j = await getJson(`${base}/models?limit=100`, { 'x-api-key': c.apiKey!, 'anthropic-version': '2023-06-01' });
      return (j.data ?? []).map((m: { id: string }) => m.id);
    }
    case 'google': {
      const j = await getJson(`${base}/models?pageSize=200`, { 'x-goog-api-key': c.apiKey! });
      return (j.models ?? [])
        .filter((m: { supportedGenerationMethods?: string[] }) => m.supportedGenerationMethods?.includes('generateContent'))
        .map((m: { name: string }) => m.name.replace(/^models\//, ''));
    }
    case 'openrouter': {
      // Validasi key dulu (daftar model OpenRouter bersifat publik).
      await getJson(`${base}/key`, bearer);
      const j = await getJson(`${base}/models`, bearer);
      return (j.data ?? []).map((m: { id: string }) => m.id);
    }
    default: {
      // OpenAI dan semua penyedia berformat sama (DeepSeek, Qwen, Kimi, Mistral, Groq, xAI, server sendiri).
      const j = await getJson(`${base}/models`, bearer);
      return (j.data ?? []).map((m: { id: string }) => m.id);
    }
  }
}

export interface ChatResult {
  text: string;
  tokensIn: number;
  tokensOut: number;
}

async function postJson(url: string, headers: Record<string, string>, body: unknown, timeout = 120_000) {
  let res: Response;
  try {
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
  } catch (e) {
    throw new ProviderError(`Tidak bisa menghubungi ${new URL(url).host}: ${(e as Error).message}`);
  }
  if (res.status === 401 || res.status === 403) throw new ProviderError('API key ditolak penyedia');
  if (!res.ok) {
    const raw = await res.text();
    throw new ProviderError(explainProviderError(res.status, raw), parseProviderError(res.status, raw));
  }
  return res.json() as Promise<any>;
}

/** Satu permintaan teks ke model (dipakai agent menulis caption, naskah, ringkasan). */
export async function chat(c: ProviderCredentials, model: string, system: string, prompt: string, maxTokens = 1500): Promise<ChatResult> {
  if (c.provider === 'claude-cli') return chatClaudeCli(model, system, prompt);
  const base = (c.baseUrl || PROVIDER_INFO[c.provider].baseUrl || '').replace(/\/$/, '');
  switch (c.provider) {
    case 'anthropic': {
      const j = await postJson(`${base}/messages`, { 'x-api-key': c.apiKey!, 'anthropic-version': '2023-06-01' }, {
        model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: prompt }],
      });
      return {
        text: (j.content ?? []).filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text).join('\n').trim(),
        tokensIn: j.usage?.input_tokens ?? 0,
        tokensOut: j.usage?.output_tokens ?? 0,
      };
    }
    case 'google': {
      const j = await postJson(`${base}/models/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': c.apiKey! }, {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { maxOutputTokens: maxTokens },
      });
      return {
        text: (j.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? '').join('').trim(),
        tokensIn: j.usageMetadata?.promptTokenCount ?? 0,
        tokensOut: j.usageMetadata?.candidatesTokenCount ?? 0,
      };
    }
    default: {
      // OpenAI, xAI, OpenRouter, dan server kompatibel OpenAI memakai format chat/completions.
      const limit = c.provider === 'openai' ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens };
      const j = await postJson(`${base}/chat/completions`, c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {}, {
        model, ...limit, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
      });
      return {
        text: String(j.choices?.[0]?.message?.content ?? '').trim(),
        tokensIn: j.usage?.prompt_tokens ?? 0,
        tokensOut: j.usage?.completion_tokens ?? 0,
      };
    }
  }
}

// ---------- Agent: pemanggilan dengan alat (tool use) ----------

export interface ToolSpec {
  name: string;
  description: string;
  input_schema: Record<string, unknown>;
}

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: Record<string, unknown>; sig?: string }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };

export interface AgentMessage {
  role: 'user' | 'assistant';
  content: string | ContentBlock[];
}

export interface ToolTurn {
  content: ContentBlock[];
  stopReason: string;
  tokensIn: number;
  tokensOut: number;
  cacheRead: number;
  cacheWrite: number;
}

/** Satu giliran model Anthropic dengan alat. Pemanggil yang menjalankan alat lalu mengirim hasilnya kembali. */
export async function chatWithTools(
  c: ProviderCredentials,
  model: string,
  system: string,
  messages: AgentMessage[],
  tools: ToolSpec[],
  maxTokens = 3000,
): Promise<ToolTurn> {
  if (c.provider === 'claude-cli') return chatWithToolsClaudeCli(model, system, messages, tools);
  if (c.provider === 'google') return chatWithToolsGoogle(c, model, system, messages, tools, maxTokens);
  if (c.provider !== 'anthropic') return chatWithToolsOpenAI(c, model, system, messages, tools, maxTokens);
  const base = (c.baseUrl || PROVIDER_INFO.anthropic.baseUrl || '').replace(/\/$/, '');
  let lastErr: unknown;
  // Ulangi sebentar untuk kelebihan beban (429/529) dan galat jaringan.
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const j = await postJson(
        `${base}/messages`,
        { 'x-api-key': c.apiKey!, 'anthropic-version': '2023-06-01' },
        {
          model,
          max_tokens: maxTokens,
          system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
          tools: tools.map((t, i) => (i === tools.length - 1 ? { ...t, cache_control: { type: 'ephemeral' } } : t)),
          messages,
        },
        180_000,
      );
      return {
        content: (j.content ?? []).filter((b: { type: string }) => b.type === 'text' || b.type === 'tool_use'),
        stopReason: j.stop_reason ?? 'end_turn',
        tokensIn: j.usage?.input_tokens ?? 0,
        tokensOut: j.usage?.output_tokens ?? 0,
        cacheRead: j.usage?.cache_read_input_tokens ?? 0,
        cacheWrite: j.usage?.cache_creation_input_tokens ?? 0,
      };
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : '';
      if (!/ 429| 529| 5\d\d|Tidak bisa menghubungi/.test(msg)) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw lastErr;
}

/** Penyedia berformat OpenAI: terjemahkan pesan & alat gaya Anthropic ke chat/completions dan kembali. */
/** Skema JSON → subset OpenAPI yang diterima Gemini (buang kata kunci yang tidak didukung). */
function geminiSchema(n: unknown): unknown {
  if (Array.isArray(n)) return n.map(geminiSchema);
  if (!n || typeof n !== 'object') return n;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(n as Record<string, unknown>)) {
    if (['additionalProperties', '$schema', 'default', 'examples', 'title'].includes(k)) continue;
    out[k] = geminiSchema(v);
  }
  return out;
}

/** Gemini: function calling (Anthropic-format ↔ Gemini). Tidak untuk model Gemma (tanpa function calling). */
async function chatWithToolsGoogle(c: ProviderCredentials, model: string, system: string, messages: AgentMessage[], tools: ToolSpec[], maxTokens: number): Promise<ToolTurn> {
  const base = (c.baseUrl || PROVIDER_INFO.google.baseUrl || '').replace(/\/$/, '');
  const names = new Map<string, string>();
  const contents: Record<string, unknown>[] = [];
  for (const m of messages) {
    if (typeof m.content === 'string') { contents.push({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] }); continue; }
    if (m.role === 'assistant') {
      const parts: Record<string, unknown>[] = [];
      for (const b of m.content) {
        if (b.type === 'text' && b.text) parts.push({ text: b.text });
        else if (b.type === 'tool_use') { names.set(b.id, b.name); parts.push({ functionCall: { name: b.name, args: b.input ?? {} }, ...(b.sig ? { thoughtSignature: b.sig } : {}) }); }
      }
      if (parts.length) contents.push({ role: 'model', parts });
    } else {
      const parts: Record<string, unknown>[] = [];
      for (const b of m.content) {
        if (b.type === 'tool_result') parts.push({ functionResponse: { name: names.get(b.tool_use_id) ?? 'tool', response: b.is_error ? { error: b.content } : { result: b.content } } });
        else if (b.type === 'text') parts.push({ text: b.text });
      }
      if (parts.length) contents.push({ role: 'user', parts });
    }
  }
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const j = await postJson(`${base}/models/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': c.apiKey! }, {
        systemInstruction: { parts: [{ text: system }] },
        contents,
        tools: [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: geminiSchema(t.input_schema) })) }],
        generationConfig: { maxOutputTokens: maxTokens },
      }, 180_000);
      const cand = j.candidates?.[0];
      const content: ContentBlock[] = [];
      let n = 0;
      for (const p of cand?.content?.parts ?? []) {
        if (p.thought) continue;
        if (p.functionCall) content.push({ type: 'tool_use', id: `g${Date.now().toString(36)}${n++}`, name: String(p.functionCall.name), input: p.functionCall.args ?? {}, ...(p.thoughtSignature ? { sig: String(p.thoughtSignature) } : {}) });
        else if (typeof p.text === 'string' && p.text) content.push({ type: 'text', text: p.text });
      }
      const used = content.some((b) => b.type === 'tool_use');
      return {
        content,
        stopReason: used ? 'tool_use' : cand?.finishReason === 'MAX_TOKENS' ? 'max_tokens' : 'end_turn',
        tokensIn: j.usageMetadata?.promptTokenCount ?? 0,
        tokensOut: (j.usageMetadata?.candidatesTokenCount ?? 0) + (j.usageMetadata?.thoughtsTokenCount ?? 0),
        cacheRead: 0,
        cacheWrite: 0,
      };
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : '';
      if (!/ 429| 5\d\d|Tidak bisa menghubungi/.test(msg)) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function chatWithToolsOpenAI(c: ProviderCredentials, model: string, system: string, messages: AgentMessage[], tools: ToolSpec[], maxTokens: number): Promise<ToolTurn> {
  const base = (c.baseUrl || PROVIDER_INFO[c.provider].baseUrl || '').replace(/\/$/, '');
  const out: Record<string, unknown>[] = [{ role: 'system', content: system }];
  for (const m of messages) {
    if (typeof m.content === 'string') {
      out.push({ role: m.role, content: m.content });
    } else if (m.role === 'assistant') {
      const text = m.content.filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text').map((b) => b.text).join('\n');
      const calls = m.content.filter((b): b is Extract<ContentBlock, { type: 'tool_use' }> => b.type === 'tool_use')
        .map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } }));
      out.push({ role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
    } else {
      for (const b of m.content) {
        if (b.type === 'tool_result') out.push({ role: 'tool', tool_call_id: b.tool_use_id, content: b.content });
        else if (b.type === 'text') out.push({ role: 'user', content: b.text });
      }
    }
  }
  const limit = c.provider === 'openai' ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens };
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const j = await postJson(`${base}/chat/completions`, c.apiKey ? { Authorization: `Bearer ${c.apiKey}` } : {}, {
        model, ...limit, messages: out,
        tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })),
      }, 180_000);
      const choice = j.choices?.[0];
      const msg = choice?.message ?? {};
      const content: ContentBlock[] = [];
      if (msg.content) content.push({ type: 'text', text: String(msg.content) });
      for (const tc of msg.tool_calls ?? []) {
        let input: Record<string, unknown> = {};
        try { input = JSON.parse(tc.function?.arguments || '{}'); } catch { /* argumen rusak: biarkan kosong, alat akan menolaknya */ }
        content.push({ type: 'tool_use', id: String(tc.id), name: String(tc.function?.name), input });
      }
      const cached = j.usage?.prompt_cache_hit_tokens ?? j.usage?.prompt_tokens_details?.cached_tokens ?? 0;
      return {
        content,
        stopReason: msg.tool_calls?.length ? 'tool_use' : choice?.finish_reason === 'length' ? 'max_tokens' : 'end_turn',
        // prompt_tokens sudah termasuk bagian yang di-cache; pisahkan agar biaya tidak terhitung dua kali.
        tokensIn: Math.max(0, (j.usage?.prompt_tokens ?? 0) - cached),
        tokensOut: j.usage?.completion_tokens ?? 0,
        cacheRead: cached,
        cacheWrite: 0,
      };
    } catch (e) {
      lastErr = e;
      const msg = e instanceof Error ? e.message : '';
      if (!/ 429| 5\d\d|Tidak bisa menghubungi/.test(msg)) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (attempt + 1)));
    }
  }
  throw lastErr;
}

// ---------- Claude Code lokal (langganan Claude di komputer yang sama) ----------
// Hanya untuk pemakaian pribadi di mesin sendiri: menjalankan biner `claude` apa adanya dengan login yang sudah ada.
// Nonaktif kecuali ENABLE_CLAUDE_CLI=true, jadi tidak ikut aktif di server produksi.

export const CLAUDE_CLI_MODELS = ['sonnet', 'opus', 'haiku'];

let cliActive = 0;
const cliWaiters: (() => void)[] = [];
const CLI_MAX = Math.max(1, Number(process.env.CLAUDE_CLI_CONCURRENCY) || 2);
async function cliSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (cliActive >= CLI_MAX) await new Promise<void>((r) => cliWaiters.push(r));
  cliActive++;
  try {
    return await fn();
  } finally {
    cliActive--;
    cliWaiters.shift()?.();
  }
}

const CLI_TIMEOUT_MS = Math.max(60_000, Number(process.env.CLAUDE_CLI_TIMEOUT_MS) || 900_000);

function runClaude(args: string[], stdin: string, timeout = CLI_TIMEOUT_MS): Promise<string> {
  if (process.env.ENABLE_CLAUDE_CLI !== 'true') {
    return Promise.reject(new ProviderError('Mode Claude Code lokal belum diaktifkan. Isi ENABLE_CLAUDE_CLI=true di .env BE yang berjalan di komputermu, lalu jalankan ulang.'));
  }
  const bin = process.env.CLAUDE_CLI_PATH || 'claude';
  // API key dibuang dari lingkungan anak proses agar yang dipakai benar-benar login langganan, bukan tagihan API.
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  delete env.ANTHROPIC_AUTH_TOKEN;
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { cwd: tmpdir(), env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new ProviderError(`Claude Code terlalu lama menjawab (lebih dari ${Math.round(timeout / 60_000)} menit)`)); }, timeout);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(new ProviderError(e.code === 'ENOENT' ? `Perintah "${bin}" tidak ditemukan. Pasang Claude Code atau isi CLAUDE_CLI_PATH.` : `Claude Code gagal dijalankan: ${e.message}`));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve(out);
      const msg = (err || out).trim().slice(0, 300);
      reject(new ProviderError(/login|auth|credential/i.test(msg) ? 'Claude Code belum login. Jalankan `claude` di terminal lalu masuk dengan akun Claude.' : `Claude Code keluar dengan kode ${code}: ${msg}`));
    });
    child.stdin.on('error', () => undefined);
    child.stdin.end(stdin);
  });
}

async function chatClaudeCli(model: string, system: string, prompt: string): Promise<ChatResult> {
  return cliSlot(async () => {
    const raw = await runClaude(
      ['-p', '--output-format', 'json', '--model', model || 'sonnet', '--system-prompt', system, '--tools', '', '--strict-mcp-config', '--no-session-persistence'],
      prompt,
    );
    let j: any;
    try {
      j = JSON.parse(raw);
    } catch {
      throw new ProviderError('Jawaban Claude Code tidak bisa dibaca');
    }
    if (j.is_error) throw new ProviderError(String(j.result || 'Claude Code mengembalikan galat').slice(0, 300));
    return {
      text: String(j.result ?? '').trim(),
      tokensIn: (j.usage?.input_tokens ?? 0) + (j.usage?.cache_read_input_tokens ?? 0) + (j.usage?.cache_creation_input_tokens ?? 0),
      tokensOut: j.usage?.output_tokens ?? 0,
    };
  });
}

/** Alat ditiru lewat JSON di teks: Claude Code dijalankan tanpa alat bawaan, jadi tidak menyentuh file di komputermu. */
export function renderCliTranscript(messages: AgentMessage[]): string {
  return messages
    .map((m) => {
      if (typeof m.content === 'string') return `[${m.role === 'user' ? 'Masuk' : 'Kamu'}]\n${m.content}`;
      return m.content
        .map((b) => {
          if (b.type === 'text') return `[${m.role === 'user' ? 'Masuk' : 'Kamu'}]\n${b.text}`;
          if (b.type === 'tool_use') return `[Kamu memanggil alat ${b.name}]\n${JSON.stringify(b.input)}`;
          return `[Hasil alat${b.is_error ? ' (galat)' : ''}]\n${b.content}`;
        })
        .join('\n\n');
    })
    .join('\n\n');
}

function extractJsonObject(text: string, from: number): string | null {
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) return text.slice(from, i + 1);
  }
  return null;
}

export function looksLikeCliToolCall(text: string): boolean {
  return /"tool_calls"\s*:/.test(text) || /<invoke\s+name=/.test(text);
}

function parseXmlInvokes(text: string, tools: ToolSpec[]): { name: string; input: Record<string, unknown> }[] | null {
  const out: { name: string; input: Record<string, unknown> }[] = [];
  for (const m of text.matchAll(/<invoke\s+name="([^"]+)"\s*>([\s\S]*?)<\/invoke>/g)) {
    const tool = tools.find((t) => t.name === m[1]);
    if (!tool) continue;
    const props = ((tool.input_schema as { properties?: Record<string, { type?: string }> } | undefined)?.properties ?? {}) as Record<string, { type?: string }>;
    const input: Record<string, unknown> = {};
    for (const p of m[2].matchAll(/<parameter\s+name="([^"]+)"\s*>([\s\S]*?)<\/parameter>/g)) {
      const raw = p[2].trim();
      const type = props[p[1]]?.type;
      if (type && type !== 'string') {
        try { input[p[1]] = JSON.parse(raw); continue; } catch { /* tetap teks */ }
      }
      input[p[1]] = raw;
    }
    out.push({ name: m[1], input });
  }
  return out.length ? out : null;
}

function parseLenient(raw: string): any | null {
  const variants = [
    raw,
    raw.replace(/[\r\n\t]+/g, ' '),
    raw.replace(/[\r\n\t]+/g, ' ').replace(/,\s*([}\]])/g, '$1'),
    raw.replace(/[\u201C\u201D]/g, '"').replace(/[\r\n\t]+/g, ' ').replace(/,\s*([}\]])/g, '$1'),
  ];
  for (const v of variants) {
    try { return JSON.parse(v); } catch { /* coba varian berikutnya */ }
  }
  return null;
}

function pickCalls(list: any[], tools: ToolSpec[]): { name: string; input: Record<string, unknown> }[] {
  return list
    .filter((c) => c && tools.some((t) => t.name === c.name))
    .map((c) => ({ name: String(c.name), input: c.input && typeof c.input === 'object' ? c.input : {} }));
}

export function parseCliToolCalls(text: string, tools: ToolSpec[]): { name: string; input: Record<string, unknown> }[] | null {
  const cleaned = text.replace(/<\/?(?:antml:)?(?:function_calls|invoke|parameter)[^>]*>/g, ' ');
  const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced && fenced[1].includes('tool_calls') ? fenced[1] : cleaned;
  const at = candidate.search(/\{\s*"tool_calls"/);
  if (at < 0) return parseXmlInvokes(text, tools);
  const raw = extractJsonObject(candidate, at) ?? candidate.slice(at, candidate.lastIndexOf('}') + 1);
  const j = parseLenient(raw);
  if (j) {
    const ok = pickCalls(Array.isArray(j.tool_calls) ? j.tool_calls : [], tools);
    if (ok.length) return ok;
  }
  const salvaged: any[] = [];
  const body = candidate.slice(at);
  let pos = 0;
  while (true) {
    const i = body.slice(pos).search(/\{\s*"name"\s*:/);
    if (i < 0) break;
    const from = pos + i;
    const obj = extractJsonObject(body, from);
    if (!obj) break;
    const parsed = parseLenient(obj);
    if (parsed) salvaged.push(parsed);
    pos = from + obj.length;
  }
  const ok = pickCalls(salvaged, tools);
  return ok.length ? ok : null;
}

async function chatWithToolsClaudeCli(model: string, system: string, messages: AgentMessage[], tools: ToolSpec[]): Promise<ToolTurn> {
  const catalog = tools.map((t) => `- ${t.name}: ${t.description}\n  skema input: ${JSON.stringify(t.input_schema)}`).join('\n');
  const protocol = [
    system,
    '',
    '## Cara memakai alat',
    'Kamu punya alat berikut. Untuk memakai alat, balas HANYA dengan satu objek JSON tanpa teks lain:',
    '{"tool_calls":[{"name":"<nama alat>","input":{...}}]}',
    'Setelah hasil alat masuk, kamu boleh memanggil alat lagi atau memberi jawaban akhir berupa teks biasa (tanpa JSON).',
    'Jangan mengarang hasil alat. Kalau tidak perlu alat, langsung jawab dengan teks biasa.',
    'Jangan pakai format XML seperti <invoke> atau <parameter>; hanya JSON di atas.',
    '',
    '## Alat',
    catalog,
  ].join('\n');
  const transcript = `${renderCliTranscript(messages)}\n\n[Giliranmu]`;
  let r = await chatClaudeCli(model, protocol, transcript);
  let calls = parseCliToolCalls(r.text, tools);
  for (let attempt = 0; !calls && looksLikeCliToolCall(r.text) && attempt < 2; attempt++) {
    console.warn(`[claude-cli] pemanggilan alat tidak terbaca (percobaan ${attempt + 1}): ${r.text.slice(0, 300).replace(/\s+/g, ' ')} … (${r.text.length} karakter)`);
    const retry = await chatClaudeCli(
      model,
      protocol,
      `${transcript}\n\n[Sistem]\nBalasanmu sebelumnya bukan JSON alat yang valid (mungkin terlalu panjang atau ada tanda kutip yang belum di-escape). Ulangi dengan JSON valid saja, tanpa teks lain. Panggil maksimal 5 alat sekaligus; sisanya lanjutkan di giliran berikutnya setelah hasilnya masuk. Tanda kutip ganda di dalam teks harus ditulis \\" dan baris baru ditulis \\n.`,
    );
    r = { text: retry.text, tokensIn: r.tokensIn + retry.tokensIn, tokensOut: r.tokensOut + retry.tokensOut };
    calls = parseCliToolCalls(r.text, tools);
  }
  const base = { tokensIn: r.tokensIn, tokensOut: r.tokensOut, cacheRead: 0, cacheWrite: 0 };
  if (!calls) {
    const text = looksLikeCliToolCall(r.text) ? 'Maaf, aku gagal menyusun perintah itu setelah beberapa kali mencoba. Coba kirim ulang pesannya.' : r.text;
    return { content: [{ type: 'text', text }], stopReason: 'end_turn', ...base };
  }
  return {
    content: calls.map((c, i) => ({ type: 'tool_use' as const, id: `cli_${Date.now().toString(36)}_${i}`, name: c.name, input: c.input })),
    stopReason: 'tool_use',
    ...base,
  };
}
