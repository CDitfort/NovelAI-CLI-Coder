import { authHeader, type AppConfig } from "./config.js";
import type { ChatMessage, ChatOptions } from "./types.js";

interface NovelAIChatResponse {
  choices?: Array<{
    message?: {
      content?: string;
    };
    text?: string;
  }>;
  output?: string;
  error?: string;
}

interface NovelAICompletionResponse {
  choices?: Array<{
    text?: string;
  }>;
  output?: string;
  error?: string;
}

interface ModelsResponse {
  data?: Array<{ id?: string }>;
}

export class NovelAIError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly body?: string,
    readonly cause?: unknown,
  ) {
    super(message);
    this.name = "NovelAIError";
  }
}

const TRANSIENT_ERROR_CODES = new Set([
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_CONNECT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_RESPONSE_TIMEOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "ECONNABORTED",
  "ENOTFOUND",
  "ETIMEDOUT",
  "EAI_AGAIN",
]);

const TRANSIENT_HTTP_STATUSES = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

export function isTransientNovelAIError(error: unknown): boolean {
  if (error instanceof NovelAIError && error.status !== undefined) {
    return TRANSIENT_HTTP_STATUSES.has(error.status);
  }

  if (error instanceof Error && error.name === "AbortError") {
    return true;
  }

  const code = extractErrorCode(error);
  if (code && TRANSIENT_ERROR_CODES.has(code)) {
    return true;
  }

  const message = error instanceof Error ? error.message : String(error);
  return /\b(fetch failed|socket|timeout|timed out|aborted|other side closed|connection reset|network)\b/i.test(message);
}

export class NovelAIClient {
  constructor(
    private readonly config: Pick<
      AppConfig,
      | "apiKey"
      | "baseUrl"
      | "model"
      | "maxOutputTokens"
      | "temperature"
      | "topP"
      | "topK"
      | "minP"
      | "frequencyPenalty"
      | "presencePenalty"
      | "seed"
      | "requestTimeoutMs"
      | "requestRetries"
    >,
  ) {}

  async listModels(): Promise<string[]> {
    const response = await this.request(`${this.config.baseUrl}/oa/v1/models`, {
      headers: this.headers(),
    }, "Unable to list NovelAI models");

    if (!response.ok) {
      throw await this.toError(response, "Unable to list NovelAI models");
    }

    const data = (await response.json()) as ModelsResponse;
    return data.data?.map((model) => model.id).filter((id): id is string => Boolean(id)) ?? [];
  }

  async validateKey(): Promise<{ ok: true; models: string[] } | { ok: false; message: string; status?: number }> {
    try {
      const models = await this.listModels();
      return { ok: true, models };
    } catch (error) {
      if (error instanceof NovelAIError) {
        return { ok: false, message: error.message, status: error.status };
      }

      return { ok: false, message: (error as Error).message };
    }
  }

  async chat(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    if (process.env.NAICODER_USE_CHAT_ENDPOINT !== "1") {
      return this.completionFallback(messages, options);
    }

    const payload = {
      ...this.samplingPayload(options),
      enable_thinking: false,
      messages,
      stream: false,
    };

    const response = await this.request(
      `${this.config.baseUrl}/oa/v1/chat/completions`,
      {
        method: "POST",
        headers: this.headers({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
        signal: options.signal,
      },
      "NovelAI chat completion failed",
    );

    if (!response.ok) {
      throw await this.toError(response, "NovelAI chat completion failed");
    }

    const data = (await response.json()) as NovelAIChatResponse;
    const text = data.choices?.[0]?.message?.content ?? data.choices?.[0]?.text ?? data.output;

    if (text) {
      return text;
    }

    if (data.error) {
      throw new NovelAIError(`NovelAI returned no text: ${data.error}`);
    }

    return this.completionFallback(messages, options);
  }

  requestPreview(messages: ChatMessage[], options: ChatOptions = {}): { endpoint: string; payload: Record<string, unknown> } {
    if (process.env.NAICODER_USE_CHAT_ENDPOINT === "1") {
      return {
        endpoint: `${this.config.baseUrl}/oa/v1/chat/completions`,
        payload: {
          ...this.samplingPayload(options),
          enable_thinking: false,
          messages,
          stream: false,
        },
      };
    }

    return {
      endpoint: `${this.config.baseUrl}/oa/v1/completions`,
      payload: this.completionPayload(messages, options),
    };
  }

  private async completionFallback(messages: ChatMessage[], options: ChatOptions = {}): Promise<string> {
    const payload = this.completionPayload(messages, options);

    const response = await this.request(
      `${this.config.baseUrl}/oa/v1/completions`,
      {
        method: "POST",
        headers: this.headers({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
        signal: options.signal,
      },
      "NovelAI completion fallback failed",
    );

    if (!response.ok) {
      throw await this.toError(response, "NovelAI completion fallback failed");
    }

    const data = (await response.json()) as NovelAICompletionResponse;
    const text = data.choices?.[0]?.text ?? data.output;

    if (!text) {
      throw new NovelAIError(`NovelAI returned no text${data.error ? `: ${data.error}` : ""}`);
    }

    return cleanCompletionText(text);
  }

  private completionPayload(messages: ChatMessage[], options: ChatOptions = {}): Record<string, unknown> {
    return {
      ...this.samplingPayload(options),
      prompt: formatMessagesForCompletion(messages),
      stop: ["\nUser:", "\nSystem:"],
      stream: false,
    };
  }

  private samplingPayload(options: ChatOptions = {}): Record<string, unknown> {
    return pruneUndefined({
      model: options.model ?? this.config.model,
      max_tokens: Math.min(options.maxTokens ?? this.config.maxOutputTokens, 2048),
      temperature: options.temperature ?? this.config.temperature,
      top_p: options.topP ?? this.config.topP,
      top_k: options.topK ?? this.config.topK,
      min_p: options.minP ?? this.config.minP,
      frequency_penalty: options.frequencyPenalty ?? this.config.frequencyPenalty,
      presence_penalty: options.presencePenalty ?? this.config.presencePenalty,
      seed: options.seed ?? this.config.seed,
    });
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    if (!this.config.apiKey) {
      throw new Error("NOVELAI_API_KEY is not set. Run `nai-code login` first.");
    }

    return {
      Authorization: authHeader(this.config.apiKey),
      Accept: "application/json",
      ...extra,
    };
  }

  private async request(url: string, init: RequestInit, fallback: string): Promise<Response> {
    const maxRetries = Math.min(Math.max(1, this.config.requestRetries), 5);
    const method = init?.method ?? "GET";

    for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
      try {
        const timedRequest = withRequestTimeout(init, this.config.requestTimeoutMs);
        try {
          return await fetch(url, timedRequest.init);
        } finally {
          timedRequest.cleanup();
        }
      } catch (error) {
        const cause = error instanceof Error ? error : new Error(String(error));
        const details = summarizeFetchError(cause);
        const message = `${fallback} for ${method} ${url}: ${details.message}`;
        const retryable = shouldRetryError(error);

        if (retryable && attempt < maxRetries) {
          const waitMs = clampPositiveInt(process.env.NAICODER_REQUEST_RETRY_DELAY_MS, 500) * 2 ** (attempt - 1);
          await sleep(Math.min(waitMs, 3000));
          continue;
        }

        throw new NovelAIError(
          `${message} (attempt ${attempt}/${maxRetries})`,
          undefined,
          undefined,
          details,
        );
      }
    }

    throw new NovelAIError(`${fallback}: network request failed after ${maxRetries} attempts`);
  }

  private async toError(response: Response, fallback: string): Promise<NovelAIError> {
    const body = await response.text();
    let message = fallback;

    try {
      const parsed = JSON.parse(body) as { message?: string; error?: string };
      message = parsed.message ?? parsed.error ?? message;
    } catch {
      if (body.trim()) {
        message = `${message}: ${body.slice(0, 300)}`;
      }
    }

    return new NovelAIError(message, response.status, body);
  }
}

function shouldRetryError(error: unknown): boolean {
  return isTransientNovelAIError(error);
}

function summarizeFetchError(error: Error): { message: string; code?: string; cause?: unknown } {
  const cause = (error as NodeJS.ErrnoException).cause as NodeJS.ErrnoException | undefined;
  const code = typeof (error as NodeJS.ErrnoException).code === "string" ? (error as NodeJS.ErrnoException).code : undefined;
  const retryableCode =
    typeof cause?.code === "string"
      ? cause.code
      : undefined;
  const detailCode = retryableCode ?? code;

  const detailMessage = (cause instanceof Error && cause.message ? cause.message : undefined) || error.message;
  const message = detailCode ? `[${detailCode}] ${detailMessage}` : detailMessage;

  return { message, code: detailCode, cause };
}

function withRequestTimeout(init: RequestInit, timeoutMs: number): { init: RequestInit; cleanup: () => void } {
  const controller = new AbortController();
  const timeout = setTimeout(() => {
    controller.abort(new Error(`request timed out after ${timeoutMs}ms`));
  }, timeoutMs);
  const inputSignal = init.signal;

  const abortFromInput = () => controller.abort(inputSignal?.reason);
  if (inputSignal) {
    if (inputSignal.aborted) {
      abortFromInput();
    } else {
      inputSignal.addEventListener("abort", abortFromInput, { once: true });
    }
  }

  return {
    init: { ...init, signal: controller.signal },
    cleanup: () => {
      clearTimeout(timeout);
      inputSignal?.removeEventListener("abort", abortFromInput);
    },
  };
}

function extractErrorCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) {
    return undefined;
  }

  const directCode = (error as NodeJS.ErrnoException).code;
  if (typeof directCode === "string") {
    return directCode;
  }

  const directCause = (error as NodeJS.ErrnoException).cause as NodeJS.ErrnoException | undefined;
  if (typeof directCause?.code === "string") {
    return directCause.code;
  }

  const novelCause = error instanceof NovelAIError
    ? error.cause as { code?: unknown; cause?: { code?: unknown } } | undefined
    : undefined;
  if (typeof novelCause?.code === "string") {
    return novelCause.code;
  }

  if (typeof novelCause?.cause?.code === "string") {
    return novelCause.cause.code;
  }

  return undefined;
}

function clampPositiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number.parseInt(value ?? "", 10);
  if (!Number.isFinite(parsed) || parsed <= 1) {
    return Math.max(1, fallback);
  }

  return Math.min(parsed, 5);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function formatMessagesForCompletion(messages: ChatMessage[]): string {
  const transcript = messages
    .map((message) => `${labelForRole(message.role)}:\n${message.content.trim()}`)
    .join("\n\n");

  return `${transcript}\n\nAssistant:\n`;
}

function labelForRole(role: ChatMessage["role"]): string {
  switch (role) {
    case "system":
      return "System";
    case "user":
      return "User";
    case "assistant":
      return "Assistant";
  }
}

function cleanCompletionText(text: string): string {
  return text.replace(/^\s*Assistant:\s*/i, "").trim();
}

function pruneUndefined<T extends Record<string, unknown>>(value: T): T {
  for (const key of Object.keys(value)) {
    if (value[key] === undefined) {
      delete value[key];
    }
  }

  return value;
}
