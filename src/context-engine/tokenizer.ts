const DEFAULT_REMOTE_TIMEOUT_MS = 3000;

const TOKENISH_PATTERN =
  /[\u3400-\u4DBF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]|[A-Za-z0-9]+|[^\sA-Za-z0-9]/gu;
const ASCII_WORD_PATTERN = /^[A-Za-z0-9]+$/;

export type TokenCountSource = "heuristic" | "novelai";

export type TokenCountFetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

export interface TokenizerOptions {
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetch?: TokenCountFetch;
}

export interface TokenCountResult {
  tokens: number;
  source: TokenCountSource;
  model?: string;
  fallbackReason?: string;
}

export type TokenCounterOptions = TokenizerOptions;
export type CountTokensResult = TokenCountResult;

export interface Tokenizer {
  estimate(text: string): number;
  count(text: string, options?: TokenizerOptions): Promise<TokenCountResult>;
}

interface RemoteTokenCountSuccess {
  ok: true;
  tokens: number;
}

interface RemoteTokenCountFailure {
  ok: false;
  reason: string;
}

type RemoteTokenCountResult = RemoteTokenCountSuccess | RemoteTokenCountFailure;

export class TokenCounter {
  constructor(private readonly options: TokenCounterOptions = {}) {}

  async countText(text: string): Promise<CountTokensResult> {
    return countTokens(text, this.options);
  }
}

export function countHeuristicTokens(text: string): number {
  if (text.length === 0) {
    return 0;
  }

  if (text.trim().length === 0) {
    return Math.max(1, Math.ceil(text.length / 8));
  }

  let tokens = 0;
  for (const match of text.matchAll(TOKENISH_PATTERN)) {
    const piece = match[0];
    tokens += ASCII_WORD_PATTERN.test(piece) ? Math.max(1, Math.ceil(piece.length / 4)) : 1;
  }

  const newlineTokens = (text.match(/\n/g)?.length ?? 0) * 0.25;
  const indentationTokens =
    text.match(/[ \t]{2,}/g)?.reduce((sum, run) => sum + Math.floor(run.length / 8), 0) ?? 0;

  return Math.max(1, Math.ceil(tokens + newlineTokens + indentationTokens));
}

export async function countTokens(text: string, options: TokenizerOptions = {}): Promise<TokenCountResult> {
  const heuristicTokens = countHeuristicTokens(text);

  if (!hasRemoteConfig(options)) {
    return {
      tokens: heuristicTokens,
      source: "heuristic",
      fallbackReason: "NovelAI token-count is not configured",
    };
  }

  const remote = await requestNovelAiTokenCount(text, options);
  if ("tokens" in remote) {
    return {
      tokens: remote.tokens,
      source: "novelai",
      model: options.model,
    };
  }

  return {
    tokens: heuristicTokens,
    source: "heuristic",
    model: options.model,
    fallbackReason: remote.reason,
  };
}

export function createTokenizer(options: TokenizerOptions = {}): Tokenizer {
  return {
    estimate: countHeuristicTokens,
    count: (text, overrides = {}) => countTokens(text, { ...options, ...overrides }),
  };
}

export function heuristicTokenCount(text: string): CountTokensResult {
  return {
    tokens: countHeuristicTokens(text),
    source: "heuristic",
  };
}

async function requestNovelAiTokenCount(text: string, options: TokenizerOptions): Promise<RemoteTokenCountResult> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  if (!fetchImpl) {
    return { ok: false, reason: "remote token-count fetch is unavailable" };
  }

  const { signal, dispose } = makeRequestSignal(options.signal, options.timeoutMs ?? DEFAULT_REMOTE_TIMEOUT_MS);

  try {
    const response = await fetchImpl(tokenCountUrl(options.baseUrl ?? ""), {
      method: "POST",
      headers: {
        Accept: "application/json",
        Authorization: authorizationHeader(options.apiKey ?? ""),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model: options.model?.trim(),
        prompt: text,
      }),
      signal,
    });

    if (!response.ok) {
      return { ok: false, reason: `remote token-count request failed: HTTP ${response.status}` };
    }

    let data: unknown;
    try {
      data = await response.json();
    } catch {
      return { ok: false, reason: "remote token-count response was not valid JSON" };
    }

    const tokens = readTokenCount(data);
    if (tokens === undefined) {
      return { ok: false, reason: "remote token-count response did not include a token count" };
    }

    return { ok: true, tokens };
  } catch (error) {
    return { ok: false, reason: fallbackReasonForError(error) };
  } finally {
    dispose();
  }
}

function hasRemoteConfig(options: TokenizerOptions): boolean {
  return Boolean(options.baseUrl?.trim() && options.apiKey?.trim() && options.model?.trim());
}

function tokenCountUrl(baseUrl: string): string {
  return `${baseUrl.trim().replace(/\/+$/, "")}/oa/v1/internal/token-count`;
}

function authorizationHeader(apiKey: string): string {
  const trimmed = apiKey.trim();
  return trimmed.toLowerCase().startsWith("bearer ") ? trimmed : `Bearer ${trimmed}`;
}

function makeRequestSignal(
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal?: AbortSignal; dispose: () => void } {
  if (timeoutMs <= 0) {
    return { signal: parentSignal, dispose: () => undefined };
  }

  const controller = new AbortController();
  const abortFromParent = () => controller.abort(parentSignal?.reason);

  if (parentSignal?.aborted) {
    controller.abort(parentSignal.reason);
  } else {
    parentSignal?.addEventListener("abort", abortFromParent, { once: true });
  }

  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  timeout.unref?.();

  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timeout);
      parentSignal?.removeEventListener("abort", abortFromParent);
    },
  };
}

function readTokenCount(value: unknown): number | undefined {
  if (Array.isArray(value)) {
    for (const item of value) {
      const nested = readTokenCount(item);
      if (nested !== undefined) {
        return nested;
      }
    }
    return undefined;
  }

  const direct = readNumericProperty(value, ["tokens", "token_count", "tokenCount", "count", "length"]);
  if (direct !== undefined) {
    return direct;
  }

  if (!isRecord(value)) {
    return undefined;
  }

  const usage = readNumericProperty(value.usage, [
    "total_tokens",
    "totalTokens",
    "prompt_tokens",
    "promptTokens",
    "input_tokens",
    "inputTokens",
  ]);
  if (usage !== undefined) {
    return usage;
  }

  return readTokenCount(value.data);
}

function readNumericProperty(value: unknown, keys: string[]): number | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  for (const key of keys) {
    const parsed = toTokenCount(value[key]);
    if (parsed !== undefined) {
      return parsed;
    }
  }

  return undefined;
}

function toTokenCount(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return Math.ceil(value);
  }

  if (typeof value === "string" && /^\d+$/.test(value)) {
    return Number.parseInt(value, 10);
  }

  return undefined;
}

function fallbackReasonForError(error: unknown): string {
  if (isAbortError(error)) {
    return "remote token-count request timed out or was aborted";
  }

  return "remote token-count request failed";
}

function isAbortError(error: unknown): boolean {
  return isRecord(error) && error.name === "AbortError";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
